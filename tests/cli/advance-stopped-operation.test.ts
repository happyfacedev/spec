// PIP-008/S21 and the advance half of CLI-009/S20: recording a blocked stage sets its work aside in a stash, so it first
// refuses while Git has a stopped operation in the ticket's worktree (CLI-009/R1, PIP-008/R9).
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { gitFixture, report } from '../helpers';
import {
  CONFLICT, KINDS, dirState, expectRefusal, gitOk, operationName, stageResolution, stashCommands, stopOperation,
} from './stopped-operation-fixture';
import type { Kind } from './stopped-operation-fixture';

const TIMEOUT = 180_000;
const blocked = report('role: implementer\nticket: TASK-103\nresult: blocked\nsummary: Stuck\nblockers: [{ text: Needs a meta field, cites: [conversation.Message.meta] }]');
const fixtures: ReturnType<typeof gitFixture>[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});

function edit(repo: string): void {
  appendFileSync(join(repo, 'src/app.ts'), '// half done\n');
  writeFileSync(join(repo, 'src/extra.ts'), 'export const extra = 1;\n');
}

/** TASK-103's implementer stage is running, with a stage's edits and `kind` stopped on a conflict in the same checkout. */
async function stopped(kind: Kind) {
  const g = gitFixture('adv-stopped', { setup: (dir) => { writeFileSync(join(dir, CONFLICT), 'original\n'); } });
  fixtures.push(g);
  const base = gitOk(g.repo, 'branch', '--show-current').trim();
  gitOk(g.repo, 'checkout', '-q', '-b', 'incoming');
  writeFileSync(join(g.repo, CONFLICT), 'incoming\n');
  gitOk(g.repo, 'add', '--', CONFLICT);
  gitOk(g.repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Conflicting change');
  const incoming = gitOk(g.repo, 'rev-parse', 'HEAD').trim();
  gitOk(g.repo, 'checkout', '-q', base);

  expect((await g.spec('', 'ticket', 'start', 'TASK-103', 'implementer')).code).toBe(0);
  // A rebase needs a clean checkout, so the running stage's ticket file is committed first.
  gitOk(g.repo, 'add', '--', 'tickets/TASK-103.md');
  gitOk(g.repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Record the running stage');
  expect(gitOk(g.repo, 'status', '--porcelain', '--untracked-files=all')).toBe('');
  stopOperation(kind, g.repo, incoming);
  edit(g.repo);
  return { g, worktree: realpathSync(g.repo) };
}

type Stopped = Awaited<ReturnType<typeof stopped>>;

/** Everything a refused advance must leave as it was: the stage, its work, HEAD, index, stash and Git operation. */
const state = ({ g }: Stopped) => ({
  head: gitOk(g.repo, 'rev-parse', 'HEAD'),
  ticket: readFileSync(join(g.repo, 'tickets/TASK-103.md'), 'utf8'),
  stashes: gitOk(g.repo, 'stash', 'list'),
  status: gitOk(g.repo, 'status', '--porcelain', '--untracked-files=all'),
  index: gitOk(g.repo, 'ls-files', '--stage'),
  app: readFileSync(join(g.repo, 'src/app.ts'), 'utf8'),
  extra: existsSync(join(g.repo, 'src/extra.ts')) ? readFileSync(join(g.repo, 'src/extra.ts'), 'utf8') : null,
  gitDir: dirState(join(g.repo, '.git')),
});

async function refused(s: Stopped, kind: Kind, argv: string[], label: string) {
  const before = state(s);
  const { out, stashes } = await stashCommands(() => s.g.spec(blocked, 'ticket', 'advance', 'TASK-103', ...argv));
  expectRefusal(out, kind, s.worktree, label);
  expect.soft(stashes, label + ': stash commands').toEqual([]);
  expect.soft(state(s), label + ': nothing recorded or changed').toEqual(before);
  expect.soft(readFileSync(join(s.g.repo, 'tickets/TASK-103.md'), 'utf8'), label + ': stage still running').toContain('status: in_progress');
}

it.each(KINDS)('PIP-008/S21 A blocked stage\'s changes stay in place while a %s is stopped', async (kind) => {
  const s = await stopped(kind);
  stageResolution(s.g.repo);
  await refused(s, kind, [], `${kind}, text`);
  await refused(s, kind, ['--format', 'json'], `${kind}, json`);
}, TIMEOUT);

it.each(KINDS)('PIP-008/S21 A blocked stage is recorded and stashed once the %s has ended', async (kind) => {
  const s = await stopped(kind);
  stageResolution(s.g.repo);
  const { g } = s;
  gitOk(g.repo, 'checkout', '-q', '--', 'src/app.ts');
  rmSync(join(g.repo, 'src/extra.ts'));
  gitOk(g.repo, operationName(kind), '--abort');
  edit(g.repo);
  const out = await g.spec(blocked, 'ticket', 'advance', 'TASK-103');
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout.split('\n').slice(0, 3)).toEqual(['TASK-103 implementer: Stuck', 'status: blocked', 'stash: TASK-103 implementer: blocked']);
  expect(gitOk(g.repo, 'stash', 'list')).toContain('TASK-103 implementer: blocked');
}, TIMEOUT);

it.each(['rebase --merge', 'rebase --apply', 'cherry-pick', 'revert', 'am'] as const)('CLI-009/S20 An advance recording a blocked report names the stopped %s and the ticket worktree', async (kind) => {
  const s = await stopped(kind);
  // The conflict is still unmerged, then the person stages the resolution; the refusal is the same.
  await refused(s, kind, [], `${kind}, unmerged`);
  stageResolution(s.g.repo);
  await refused(s, kind, [], `${kind}, staged`);
}, TIMEOUT);
