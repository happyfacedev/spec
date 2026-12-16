import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { expect, it } from 'vitest';
import type { Finding } from '../../src/core/findings';
import { gitFixture, installPinnedCli, LINT_BASE, REPO } from '../helpers';
import { commit, g, invoke, read, replace, ticketPath, tree, write } from './next-waits-fixture';
import { testGitEnv } from '../git-environment';

const lintModes = [[], ['--ci']];
const findingsOf = (stdout: string): Finding[] => (JSON.parse(stdout) as { findings: Finding[] }).findings;

async function buildIndex(fx: ReturnType<typeof gitFixture>): Promise<void> {
  const built = await fx.spec('', 'build');
  expect(built.code, built.stdout + built.stderr).toBe(0);
  commit(realpathSync(fx.repo), 'Build baseline index', 'spec/index.md', 'spec/_generated/graph.json');
}

function task(id: string): string {
  return `---\nid: ${id}\ntype: task\ntitle: ${id}\nstatus: open\ntouches: [ALP-001]\n---\nFixture ticket.\n`;
}

function pinCurrentCli(dir: string): void {
  installPinnedCli(dir);
  // Bundle the code under test, not the release bundle already checked into the repo.
  buildSync({
    entryPoints: [join(REPO, 'src/cli/main.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(dir, '.spec/bin/spec.cjs'),
  });
}

function pinned(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, [join(dir, '.spec/bin/spec'), '--root', join(dir, 'spec'), ...args], {
    env: testGitEnv(),
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
  });
}

it('LNT-014/S18 An older worktree sees the new ticket a close names', async () => {
  const fx = gitFixture('spec-lint-old-close', {
    fixture: LINT_BASE,
    setup(dir) {
      pinCurrentCli(dir);
      write(dir, ticketPath('TASK-900'), task('TASK-900').replace('ALP-001', 'BET-001'));
    },
  });
  await buildIndex(fx);
  const main = realpathSync(fx.repo);
  const old = tree(fx, 'TASK-900');
  const start = pinned(old, 'ticket', 'start', 'TASK-900', 'implementer');
  expect(start.status, start.stderr).toBe(0);

  const target = ticketPath('PROP-202');
  write(main, target, task('PROP-202').replace('type: task', 'type: proposal').replace('\n---\nFixture', '\nowner: bob\n---\nFixture'));
  commit(main, 'File PROP-202 on main', target);
  const closed = pinned(main, 'ticket', 'close', 'TASK-001', '--superseded-by', 'PROP-202');
  expect(closed.status, closed.stderr).toBe(0);
  expect(read(main, ticketPath('TASK-001'))).toMatch(/^absorbed_into: PROP-202$/m);
  expect(read(old, ticketPath('TASK-001'))).toMatch(/^status: open$/m);
  expect(existsSync(join(old, target))).toBe(false);

  const checkClose = (dir: string) => {
    for (const mode of lintModes) {
      const out = pinned(dir, 'lint', '--format', 'json', ...mode);
      expect(out.stdout, out.stderr).not.toBe('');
      const findings = findingsOf(out.stdout);
      const label = `${dir === old ? 'old worktree' : 'main'} lint ${mode.join(' ')}`;
      expect.soft(findings.filter((f) =>
        f.rule === 'L020' && f.severity === 'error' && f.id === 'TASK-001' && f.message.includes('absorbed_into')), label).toEqual([]);
      expect.soft(findings, label).toContainEqual(expect.objectContaining({
        rule: 'L020', severity: 'warning', file: target, id: 'PROP-202',
        message: 'ticket has fields this spec does not know: owner',
      }));
      expect.soft(findings, label).not.toContainEqual(expect.objectContaining({
        file: target, rule: 'L020', message: 'depends_on TASK-999, which is not a ticket',
      }));
    }
  };
  checkClose(main);
  replace(main, target, 'owner: bob', 'depends_on: [TASK-999]');
  expect(g(main, 'status', '--short', '--', target)).toBe(` M ${target}`);
  checkClose(old);
}, 120_000);

it('LNT-014/S19 Dependencies can name tickets from both live sources', async () => {
  const fx = gitFixture('spec-lint-live-deps', { fixture: LINT_BASE });
  await buildIndex(fx);
  const main = realpathSync(fx.repo);
  const old = tree(fx, 'TASK-001');
  const live = tree(fx, 'TASK-003');
  write(main, ticketPath('TASK-002'), task('TASK-002'));
  commit(main, 'File TASK-002 on main', ticketPath('TASK-002'));
  rmSync(join(main, ticketPath('TASK-002')));
  const draft = ticketPath('TASK-900');
  write(main, draft, task('TASK-900').replace('touches: [ALP-001]', 'touches: [ALP-001]\ndepends_on: [TASK-999]'));
  write(live, ticketPath('TASK-003'), task('TASK-003'));
  replace(old, ticketPath('TASK-001'), 'history: []', 'history: []\ndepends_on: [TASK-002, TASK-003]');

  expect(existsSync(join(old, ticketPath('TASK-002')))).toBe(false);
  expect(existsSync(join(old, ticketPath('TASK-003')))).toBe(false);
  expect(g(live, 'status', '--short', '--', ticketPath('TASK-003'))).toBe('?? tickets/TASK-003.md');
  expect(g(main, 'status', '--short', '--', draft)).toBe(`?? ${draft}`);

  for (const mode of lintModes) {
    const out = await invoke(old, ['lint', '--format', 'json', ...mode]);
    const findings = findingsOf(out.stdout);
    expect.soft(findings.filter((f) =>
      f.rule === 'L020' && f.id === 'TASK-001' && /^depends_on TASK-00[23], which is not a ticket$/.test(f.message)), mode.join(' ')).toEqual([]);
    expect.soft(findings.filter((f) => f.file === draft), mode.join(' ')).toEqual([]);
  }
});

it('LNT-014/S20 Standalone lint retains all ticket findings', async () => {
  const fx = gitFixture('spec-lint-all-tickets', {
    fixture: LINT_BASE,
    setup(dir) {
      write(dir, 'alternate/BUG-001.md', task('BUG-001').replace('type: task', 'type: bug').replace('touches: [ALP-001]', 'violates: []'));
      write(dir, 'alternate/TASK-002.md', task('TASK-002').replace('type: task', 'type: chore').replace('title: TASK-002\n', ''));
      write(dir, 'alternate/old-ticket.md', task('TASK-003'));
    },
  });
  await buildIndex(fx);

  for (const mode of lintModes) {
    const out = await fx.spec('', 'lint', '--tickets', 'alternate', '--format', 'json', ...mode);
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(findingsOf(out.stdout)).toEqual(expect.arrayContaining([
      expect.objectContaining({ rule: 'L020', severity: 'warning', id: 'BUG-001', file: 'alternate/BUG-001.md', message: 'a bug must name the scenario it violates; without one the behaviour is unspecified' }),
      expect.objectContaining({ rule: 'L020', severity: 'error', id: 'TASK-002', file: 'alternate/TASK-002.md', message: 'ticket is missing required field title' }),
      expect.objectContaining({ rule: 'L020', severity: 'error', id: 'TASK-002', file: 'alternate/TASK-002.md', message: 'type: Invalid option: expected one of "proposal"|"bug"|"task"' }),
      expect.objectContaining({ rule: 'L020', severity: 'error', id: 'TASK-003', file: 'alternate/old-ticket.md', message: 'ticket file old-ticket.md is not named TASK-003.md' }),
    ]));
  }
});
