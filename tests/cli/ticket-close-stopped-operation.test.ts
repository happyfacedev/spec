// TKT-012/S20 and the close half of CLI-009/S20: a running close sets the stage's work aside in a stash, so it first
// refuses while Git has a stopped operation in the ticket's worktree (CLI-009/R1, TKT-012/R9, INV-012).
import { realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  BY, ID, commit, decisionPath, decisionText, edits, fixture, get, git, head, keptStash, put, relativeRoot, snapshot, stashList,
} from './ticket-close-fixture';
import type { CloseFixture } from './ticket-close-fixture';
import {
  CONFLICT, KINDS, dirState, expectRefusal, gitOk, operationName, stashCommands, stageResolution, stopOperation,
} from './stopped-operation-fixture';
import type { Kind } from './stopped-operation-fixture';

const ADR = 'ADR-042';
const TIMEOUT = 180_000;
const reasons = { superseded: ['--superseded-by', BY], resolved: ['--resolved-by', ADR] };

function stopped(kind: Kind) {
  const fx = fixture({ files: { [CONFLICT]: 'original\n', [decisionPath(ADR)]: decisionText(ADR) } });
  fx.start();
  const incoming = commit(fx.repo, { [CONFLICT]: 'incoming\n' }, 'Conflicting change');
  const worktree = realpathSync(fx.tree);
  stopOperation(kind, fx.tree, incoming);
  edits(fx.tree);
  keptStash(fx.repo, `${ID} tester: blocked`);
  symlinkSync('spec', join(fx.repo, 'spec-alias'));
  return { fx, worktree };
}

/** Everything a refused close must leave as it was, the ticket worktree's HEAD, index and Git operation included. */
const state = (fx: CloseFixture) => ({
  ...snapshot(fx),
  treeHead: head(fx.tree),
  treeIndex: git(fx.tree, 'ls-files', '--stage'),
  gitDir: dirState(join(fx.repo, '.git')),
});

async function refused(fx: CloseFixture, kind: Kind, worktree: string, argv: string[], label: string) {
  const before = state(fx);
  const { out, stashes } = await stashCommands(() => fx.spec('ticket', 'close', ID, ...argv));
  expectRefusal(out, kind, worktree, label);
  expect.soft(stashes, label + ': stash commands').toEqual([]);
  expect.soft(state(fx), label + ': nothing changed').toEqual(before);
}

it.each(KINDS)('TKT-012/S20 Close retried after a stopped %s ends sets the work aside', async (kind) => {
  const { fx } = stopped(kind);
  stageResolution(fx.tree);
  git(fx.tree, 'reset', '-q', '--', 'staged.txt');
  git(fx.tree, 'checkout', '-q', '--', 'staged.txt', 'unstaged.txt');
  rmSync(join(fx.tree, 'new.txt'));
  gitOk(fx.tree, operationName(kind), '--abort');
  edits(fx.tree);
  const out = await fx.supersede();
  expect(out.code, out.stderr).toBe(0);
  expect(stashList(fx.repo)).toMatch(new RegExp(`spec: ${ID} closed`));
}, TIMEOUT);

it('TKT-012/S20 Close refuses to set aside work during a stopped Git operation', async () => {
  const { fx, worktree } = stopped('rebase --merge');
  expect(get(fx.tree, fx.path())).toContain('status: in_progress');
  await refused(fx, 'rebase --merge', worktree, reasons.superseded, 'rebase, unmerged');

  stageResolution(fx.tree);
  const roots: [string, string[]][] = [
    ['discovered', []],
    ['relative', ['--root', relativeRoot(fx.repo)]],
    ['absolute', ['--root', join(fx.repo, 'spec')]],
    ['symlink', ['--root', join(fx.repo, 'spec-alias')]],
  ];
  for (const [reason, reasonArgs] of Object.entries(reasons)) {
    for (const format of ['text', 'json']) {
      for (const [root, rootArgs] of roots) {
        await refused(fx, 'rebase --merge', worktree, [...reasonArgs, ...(format === 'json' ? ['--format', 'json'] : []), ...rootArgs],
          `${reason}, ${format}, ${root} root, resolution staged`);
      }
    }
  }
}, TIMEOUT);

it.each(['merge', 'cherry-pick', 'revert', 'am'] as const)('TKT-012/S20 Close refuses to set aside work during a stopped %s', async (kind) => {
  const { fx, worktree } = stopped(kind);
  stageResolution(fx.tree);
  for (const format of ['text', 'json']) {
    await refused(fx, kind, worktree, [...reasons.superseded, ...(format === 'json' ? ['--format', 'json'] : [])], `${kind}, ${format}`);
  }
  await refused(fx, kind, worktree, reasons.resolved, `${kind}, resolved-by`);
}, TIMEOUT);

it('TKT-012/S20 Close refuses when the ticket worktree\'s operation state cannot be read', async () => {
  const fx = fixture({ files: { [decisionPath(ADR)]: decisionText(ADR) } });
  fx.start();
  put(gitOk(fx.tree, 'rev-parse', '--absolute-git-dir').trim(), 'rebase-merge/head-name', 'not a Git branch ref\n');
  edits(fx.tree);
  keptStash(fx.repo, `${ID} tester: blocked`);
  for (const [label, argv] of [['text', reasons.superseded], ['json', [...reasons.superseded, '--format', 'json']], ['resolved', reasons.resolved]] as const) {
    const before = state(fx);
    const { out, stashes } = await stashCommands(() => fx.spec('ticket', 'close', ID, ...argv));
    expect.soft(out.code, label + ': ' + out.stderr).toBe(1);
    expect.soft(out.stdout, label).toBe('');
    expect.soft(out.stderr, label + ': names the failed check').toMatch(/head-name/);
    expect.soft(stashes, label).toEqual([]);
    expect.soft(state(fx), label).toEqual(before);
  }
}, TIMEOUT);

it.each(['rebase --apply', 'cherry-pick', 'revert', 'am'] as const)('CLI-009/S20 A close from the base checkout names the stopped %s and the ticket worktree', async (kind) => {
  const { fx, worktree } = stopped(kind);
  const before = state(fx);
  const ticket = get(fx.tree, fx.path());
  // The conflict is still unmerged, as in the first request of CLI-009/S20.
  await refused(fx, kind, worktree, reasons.superseded, `${kind}, unmerged`);
  expect(get(fx.tree, fx.path())).toBe(ticket);
  expect(get(fx.repo, '.git/spec/stages/' + ID + '.json')).toContain('tester');
  expect(state(fx)).toEqual(before);
  // After the resolution is staged the refusal is the same.
  stageResolution(fx.tree);
  await refused(fx, kind, worktree, reasons.superseded, `${kind}, staged`);
}, TIMEOUT);
