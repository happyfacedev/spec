// PIP-005 (role scope) and PIP-004/S3 (JSON output) where git names paths differently from the
// project: a project below the repository's top (apps/chat) and a non-ASCII file name.
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { uncommittedHunks } from '../../src/io/git';
import { stageChanges, stashStage } from '../../src/io/stash';
import { gitFixture, report, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { testGitEnv } from '../git-environment';

type Fx = ReturnType<typeof gitFixture>;
const open: Fx[] = [];
afterEach(() => {
  for (const fx of open.splice(0)) fx.cleanup();
});

const CONTRACTS = 'spec/modules/providers/contracts.md';

/** The fixture with the whole project moved to apps/chat and the ticket already in `role`. */
function nested(id: string, role: string): { fx: Fx; project: string; cli: (stdin: string, ...argv: string[]) => ReturnType<typeof run> } {
  const fx = gitFixture('spec-nested-paths', {
    setup: (dir) => {
      const file = join(dir, 'tickets', `${id}.md`);
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, `stage: ${role}`));
      mkdirSync(join(dir, 'apps/chat'), { recursive: true });
      for (const entry of readdirSync(dir)) if (entry !== 'apps') renameSync(join(dir, entry), join(dir, 'apps/chat', entry));
    },
  });
  open.push(fx);
  const project = join(fx.repo, 'apps/chat');
  const cli = (stdin: string, ...argv: string[]) => run({ argv, env: {}, cwd: project, scriptPath: undefined, stdin: () => Promise.resolve(stdin), now: () => '2026-10-27T12:00:00.000Z' });
  return { fx, project, cli };
}

async function problemsOf(cli: ReturnType<typeof nested>['cli'], role: string, id: string, fields: string): Promise<string[]> {
  const out = await cli(report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: x\n${fields}`), 'check-report', role, id, '--format', 'json');
  return (JSON.parse(out.stdout) as { problems: string[] }).problems;
}

describe('a project below the git root', () => {
  it('PIP-005/S2 The spec-writer changes spec files only, with the project in apps/chat', async () => {
    const { project, cli } = nested('PROP-201', 'spec-writer');
    appendFileSync(join(project, CONTRACTS), '\n// touched\n');
    appendFileSync(join(project, 'src/providers/config.ts'), '\n// touched\n');
    // The ticket file is the CLI's own and never counts, however git names it (S11).
    appendFileSync(join(project, 'tickets/PROP-201.md'), '\n');
    expect(await problemsOf(cli, 'spec-writer', 'PROP-201', validSpecWriterChecklist())).toEqual(['the spec-writer changes spec files only; revert src/providers/config.ts']);
  }, 60_000);

  it('PIP-005/S10 Protected files never change, with the project in apps/chat', async () => {
    const { project, cli } = nested('PROP-205', 'implementer');
    writeFileSync(join(project, 'src/conversation/copy.ts'), 'export const copy = 1;\n');
    appendFileSync(join(project, 'tests/SET-002.test.ts'), '\n// touched\n');
    expect(await problemsOf(cli, 'implementer', 'PROP-205', '')).toEqual([
      "on a proposal the tests are the tester's and the implementer changes code only; revert tests/SET-002.test.ts, or report a blocker that cites the scenario whose test is wrong",
      'protected files may not change: revert tests/SET-002.test.ts',
    ]);
  }, 60_000);
});

describe('the stage changes of a project below the git root', () => {
  it('PIP-008/S21 (R9) a blocked stage stashes its changes but never the ticket file, with the project in apps/chat', () => {
    const { fx, project } = nested('PROP-201', 'spec-writer');
    appendFileSync(join(project, 'tickets/PROP-201.md'), '\n');
    expect(stageChanges(project, 'tickets', 'PROP-201')).toEqual([]);
    appendFileSync(join(project, CONTRACTS), '\n// touched\n');
    writeFileSync(join(project, 'src/new.ts'), 'export {};\n');
    expect(stageChanges(project, 'tickets', 'PROP-201')).toEqual(['apps/chat/spec/modules/providers/contracts.md', 'apps/chat/src/new.ts']);
    expect(stashStage(project, 'tickets', 'PROP-201', 'PROP-201 spec-writer: blocked')).toEqual({ stashed: true });
    // The stage's work is set aside, and the ticket file's live edit stays where it was.
    expect(fx.git('status', '--porcelain').stdout.trim()).toBe('M apps/chat/tickets/PROP-201.md');
  }, 60_000);

  it('PIP-002/S17 An uncommitted ticket file does not stop the switch, with the project in apps/chat', async () => {
    const { fx, project, cli } = nested('PROP-201', 'spec-writer');
    appendFileSync(join(project, 'tickets/PROP-201.md'), '\n');
    const out = await cli('', 'ticket', 'start', 'PROP-201', 'spec-writer');
    expect(out.stderr + out.stdout).not.toContain('uncommitted changes');
    expect(fx.git('status', '--porcelain').stdout).not.toContain('src');
  }, 60_000);
});

describe('a non-ASCII file name', () => {
  const pass = JSON.stringify({ testResults: [{ assertionResults: [{ title: 'PRV-001/S1 Streams tokens', status: 'passed' }] }] });

  it('PIP-004/S3 JSON output for an implementer that adds src/é.ts', async () => {
    const fx = gitFixture('spec-unicode-path', {
      setup: (dir) => {
        const config = join(dir, 'spec/config.json');
        const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
        cfg.testCommand = 'cp test-report.json "{report}"';
        writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
        writeFileSync(join(dir, 'test-report.json'), pass);
      },
    });
    open.push(fx);
    expect((await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
    writeFileSync(join(fx.repo, 'src/é.ts'), 'export {};\n');
    const out = await fx.spec(report('role: implementer\nticket: TASK-101\nresult: done\nsummary: x\nchanged: [PRV-001/S1]'), 'check-report', 'implementer', 'TASK-101', '--format', 'json');
    expect(out.stderr).not.toContain('internal error');
    expect(JSON.parse(out.stdout)).toMatchObject({ ok: true, problems: [] });
  }, 120_000);

  it('PIP-005/S3 The tester changes test files only, and names an untracked non-ASCII file', async () => {
    const fx = gitFixture('spec-unicode-path');
    open.push(fx);
    expect((await fx.spec('', 'ticket', 'start', 'BUG-301', 'tester')).code).toBe(0);
    writeFileSync(join(fx.repo, 'src/é.ts'), 'export {};\n');
    const out = await fx.spec(report(`role: tester\nticket: BUG-301\nresult: done\nsummary: x\nchanged: [PRV-002/S3]\n${validTesterMutations('PRV-002/S3')}`), 'check-report', 'tester', 'BUG-301', '--format', 'json');
    expect(out.stderr).not.toContain('internal error');
    expect((JSON.parse(out.stdout) as { problems: string[] }).problems).toContain('the tester changes test files only; revert src/é.ts');
  }, 60_000);
});

describe('hunks of a non-ASCII file name', () => {
  it('PIP-004/S3 a changed tracked file and a new one are both read by their literal names', () => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'spec-unicode-hunks-'));
    try {
      const g = (...args: string[]) => execFileSync('git', args, { env: testGitEnv(), cwd: dir, stdio: 'pipe' });
      g('init', '-q', '-b', 'main');
      g('config', 'user.name', 't');
      g('config', 'user.email', 't@example.invalid');
      g('config', 'core.quotePath', 'true');
      writeFileSync(join(dir, 'é.ts'), 'a\n');
      g('add', '-A');
      g('commit', '-qm', 'x');
      appendFileSync(join(dir, 'é.ts'), 'b\n');
      writeFileSync(join(dir, 'ü.ts'), 'c\n');
      const hunks = uncommittedHunks(dir, ['é.ts', 'ü.ts']);
      expect(hunks.map((h) => [h.path, h.hunks.flatMap((x) => x.added).filter((l) => l !== '')])).toEqual([['é.ts', ['b']], ['ü.ts', ['c']]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
