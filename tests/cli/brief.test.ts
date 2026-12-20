// spec brief through the CLI: the reviewer's diff from real git, and exit 0 whatever happens.
import type { SpawnSyncReturns } from 'node:child_process';
import { cpSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/run';
import { FIXTURE, gitFixture, tempDir } from '../helpers';
import { cli, diffGroup, gitText, patches } from './reviewer-diff-helpers';

let repo = '';
const g = (...args: string[]) => gitText(repo, ...args);
const brief = (...argv: string[]) => cli(repo, ['brief', ...argv]);
const copyFixture = (dir: string) => {
  cpSync(FIXTURE, dir, { recursive: true, filter: (src) => !src.includes('/node_modules') });
};

beforeAll(() => {
  repo = realpathSync(tempDir('spec-brief-'));
  copyFixture(repo);
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'test');
  g('config', 'user.email', 'test@example.com');
  g('add', '-A');
  g('commit', '-q', '-m', 'fixture');
  g('checkout', '-q', '-b', 'ticket/TASK-101');
  writeFileSync(join(repo, 'src/providers/select.ts'), 'export const select = 1;\n');
  writeFileSync(join(repo, 'NOTES.md'), 'outside the code and test globs\n');
  g('add', '-A');
  g('commit', '-q', '-m', 'TASK-101 implementer: extract selection');
});
afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('spec brief (CLI)', () => {
  it('PIP-016/S1 The diff against the base, on code and test files', async () => {
    const out = await brief('reviewer', 'TASK-101');
    expect(out.code).toBe(0);
    const diff = diffGroup(out.stdout);
    expect(diff.startsWith('`git diff main...HEAD` on src/**, tests/**')).toBe(true);
    expect(patches(diff).split('\n')).toContain('+export const select = 1;');
    expect(out.stdout).not.toContain('NOTES.md');
  });

  it('PIP-016/S2 Another base', async () => {
    g('branch', 'release', 'main');
    const out = await brief('reviewer', 'TASK-101', '--base', 'release');
    expect(out.code).toBe(0);
    expect(diffGroup(out.stdout).startsWith('`git diff release...HEAD` on src/**, tests/**')).toBe(true);
  });

  it('PIP-016/S5 Not a repository', async () => {
    const outside = realpathSync(tempDir('spec-brief-no-git-'));
    copyFixture(outside);
    const out = await cli(outside, ['brief', 'reviewer', 'TASK-101']);
    expect(out.code).toBe(0);
    expect(diffGroup(out.stdout)).toMatch(/: unavailable \(not a git repository\)$/);
  });

  it('PIP-016/S6 Only the reviewer gets a diff', async () => {
    for (const role of ['implementer', 'tester', 'spec-writer']) {
      const out = await brief(role, 'TASK-101');
      expect(out.code, role).toBe(0);
      expect(out.stdout, role).toContain(`# Brief · ${role} · TASK-101`);
      expect(out.stdout, role).not.toMatch(/^## Diff$/m);
    }
  });

  it('INS-016/S7/S3 reviewer diff preserves a governed source renamed out of its globs', async () => {
    const fx = gitFixture('spec-brief-rename');
    const ticketTree = tempDir('spec-brief-rename-ticket-');
    try {
      gitText(fx.repo, 'worktree', 'add', '-q', '-b', 'ticket/TASK-102', ticketTree, 'main');
      gitText(ticketTree, 'mv', 'src/settings/providers.ts', 'README.providers.ts');
      gitText(ticketTree, 'commit', '-q', '-m', 'rename governed source outside its globs');
      const out = await cli(ticketTree, ['brief', 'reviewer', 'TASK-102']);
      expect(out.code).toBe(0);
      expect(out.stdout).toContain('-// SET-001 Enable providers.');
    } finally {
      fx.git('worktree', 'remove', '--force', ticketTree);
      fx.cleanup();
    }
  });

  it('PIP-016/S3 A base that does not exist', async () => {
    const base = 'no-such-branch';
    const spawn = vi.spyOn(process.getBuiltinModule('node:child_process'), 'spawnSync');
    try {
      const out = await brief('reviewer', 'TASK-101', '--base', base);
      expect(out.code).toBe(0);
      const failures = spawn.mock.calls.flatMap(([command, argv], i) => {
        if (command !== 'git' || !Array.isArray(argv) || !argv.includes('rev-parse') ||
          !(argv.includes(base) || argv.includes(`${base}^{commit}`))) return [];
        const result = spawn.mock.results[i];
        if (result?.type !== 'return') return [];
        const returned = result.value as SpawnSyncReturns<string | Buffer>;
        const error = returned.stderr.toString().trim().split('\n')[0];
        return returned.status !== 0 && error ? [error] : [];
      });
      const prefix = '`git diff no-such-branch...HEAD` on src/**, tests/**: unavailable';
      const [firstError = ''] = failures;
      expect(firstError, 'git rev-parse reported an error for the requested base').not.toBe('');
      expect(diffGroup(out.stdout)).toBe(`${prefix} (${firstError})`);
    } finally {
      spawn.mockRestore();
    }
  });

  it('exits 0 with a hint when there is no spec root or the options are wrong', async () => {
    const noRoot = await run({ argv: ['brief', 'implementer', 'TASK-101'], env: {}, cwd: tmpdir(), scriptPath: undefined });
    expect(noRoot.code).toBe(0);
    expect(noRoot.stdout).toMatch(/^no spec root/);
    expect((await brief('implementer', 'TASK-101', '--depth', 'x')).code).toBe(0);
    expect((await brief('implementer', 'TASK-101', 'extra')).stdout).toMatch(/^spec brief takes a role and one ID/);
  });

  it("the skill's empty '$0' '$1' gives the home brief", async () => {
    const out = await brief('', '');
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(/^# Brief · spec@[0-9a-f]{8}\n\n## Modules/);
  });

  it("PIP-012/S20 The spec-writer's case checklist", async () => {
    const expected = [
      'Work through every item before you finish, and report each under checklist: as { item, outcome, ids, reason }. The outcome is scenarios, invariant or question, with the IDs that cover the item, or na, with the reason it does not apply.',
      '- C1 neighbours: run spec impact PROP-201; for each feature it reaches, cite a scenario that shows the change keeps it working, or changes it with it. Use the re-verify flags from the spec and proposal scope at the merge base with the configured base branch. Leave those scenarios unchanged unless the proposal body at that merge base explicitly asks to change or remove their behaviour. For each exception, list the ID under changed and in C1 and give one line of reason naming the ID and the behaviour change the body explicitly asks for. Spec review checks each exception.',
      '- C2 environment axes: paths (symlinks, case, relative and absolute), install layouts and versions, platforms, and an upgrade from every older state.',
      '- C3 concurrency and ordering: for each state shared across an await or a process boundary, a scenario of the form: while X is in progress, a second Y happens.',
      '- C4 trust boundaries: for each input that crosses one, an invariant: who can set it, what happens if it is forged, and which side decides.',
      '- C5 fail closed: unknown, missing or unverifiable input is refused, and a scenario says so.',
      '- C6 preserved behaviour: scenarios on the unchanged path that must behave exactly as before.',
      '- C8 external facts: for each fact about another tool or service, say where you verified it; one you could not verify is a blocker marked external: true, and the stage ends blocked.',
    ].join('\n');
    const section = (text: string) => text.split('\n## Case checklist\n')[1]?.split('\n## ')[0]?.replace(/\n$/, '') ?? null;
    const groups = (text: string) => text.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3));
    const normal = gitFixture('spec-brief-case-checklist');
    const budgeted = gitFixture('spec-brief-case-checklist-budget', {
      setup: (dir) => {
        const path = join(dir, 'spec/config.json');
        const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
        writeFileSync(path, `${JSON.stringify({ ...config, budgets: { 'brief.spec-writer': 300 } }, null, 2)}\n`);
      },
    });
    try {
      const proposal = await normal.spec('', 'brief', 'spec-writer', 'PROP-201');
      expect(proposal.code).toBe(0);
      expect(section(proposal.stdout)).toBe(expected);
      const proposalGroups = groups(proposal.stdout);
      expect(proposalGroups.indexOf('Conventions')).toBeLessThan(proposalGroups.indexOf('Case checklist'));
      expect(proposalGroups.indexOf('Case checklist')).toBeLessThan(proposalGroups.indexOf('Expand'));

      for (const role of ['implementer', 'tester', 'reviewer']) {
        expect((await normal.spec('', 'brief', role, 'PROP-201')).stdout).not.toContain('## Case checklist');
      }
      for (const id of ['BUG-301', 'TASK-101', 'PRV-001']) {
        expect((await normal.spec('', 'brief', 'spec-writer', id)).stdout).not.toContain('## Case checklist');
      }

      const trimmed = await budgeted.spec('', 'brief', 'spec-writer', 'PROP-201');
      expect(trimmed.code).toBe(0);
      expect(trimmed.stdout).not.toBe(proposal.stdout);
      expect(section(trimmed.stdout)).toBe(expected);
    } finally {
      normal.cleanup();
      budgeted.cleanup();
    }
  }, 60_000);
});
