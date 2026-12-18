// PIP-002/R6: a stage starts on the current base. When the ticket's branch lacks the base branch's
// tip, ticket start merges the base in first; conflicts only in generated files are rebuilt, any
// other conflict blocks the ticket for a person (ADR-002, H2).
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { ALP, RIGHT, LEFT, collision, mapping, renumberTrailers, subject } from './sync-renumber-fixture';
import { head, start } from './overlap-fixture';
import { barrier } from './start-barrier';
import { g, read as readTree, ticketPath } from './next-waits-fixture';
import { atRepoLock, deferredGate, stillPending } from './deferred-gate-fixture';
import { worktreeOf } from './model-lists-helpers';
import { installGitHooks } from '../../src/cli/enforcement';
import { FileTicketStore } from '../../src/io/ticket-store';
import { parseTicket } from '../../src/core/parse/tickets';
import { gitFixture } from '../helpers';
import { TASK, commitCommand, inOrder, mergeCommand, next, retryCommand, syncFixture, ticket as ticketAt, treeState, wait } from './next-waits-fixture';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
afterAll(() => {
  for (const fx of made) fx.cleanup();
});

const EXPORT = 'src/conversation/export.ts';
const read = (fx: Fx, path: string) => readFileSync(join(fx.repo, path), 'utf8');
const write = (fx: Fx, path: string, text: string) => {
  writeFileSync(join(fx.repo, path), text);
};
const commitAll = (fx: Fx, message: string) => {
  fx.git('add', '-A');
  expect(fx.git('commit', '-q', '-m', message).code).toBe(0);
};

/** ticket/TASK-101 with one commit of `onBranch`, then main with one commit of `onMain`; the tree is back on main. */
function diverged(prefix: string, onBranch: (fx: Fx) => void, onMain: (fx: Fx) => void): Fx {
  const fx = gitFixture(prefix);
  made.push(fx);
  fx.git('checkout', '-q', '-b', 'ticket/TASK-101');
  onBranch(fx);
  commitAll(fx, 'TASK-101: on the branch');
  fx.git('checkout', '-q', 'main');
  onMain(fx);
  commitAll(fx, 'main moves on');
  return fx;
}
const ticket = (fx: Fx) => parseTicket('tickets/TASK-101.md', read(fx, 'tickets/TASK-101.md')).ticket?.data;

describe('ticket start syncs the branch with the base', () => {
  it('PIP-002/S23 A branch behind the base is synced before the stage starts', async () => {
    const fx = diverged(
      'spec-sync-s23',
      (f) => { write(f, 'src/branch-note.ts', 'export const branch = 1;\n'); },
      (f) => { write(f, 'src/main-note.ts', 'export const main = 1;\n'); },
    );
    const mainTip = fx.git('rev-parse', 'main').stdout.trim();
    expect(fx.git('status', '--porcelain').stdout).toBe('');
    const parentsAtAdmission: string[] = [];
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const update = FileTicketStore.prototype.update;
    const spy = vi.spyOn(FileTicketStore.prototype, 'update').mockImplementation(function (this: FileTicketStore, ...args) {
      if (args[0] === TASK && args[1].status === 'in_progress') parentsAtAdmission.push(fx.git('rev-parse', 'HEAD^2').stdout.trim());
      return update.apply(this, args);
    });
    const out = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer', '--format', 'json').finally(() => { spy.mockRestore(); });
    expect(out.code, out.stderr).toBe(0);
    expect(parentsAtAdmission).toEqual([mainTip]);
    expect(fx.git('branch', '--show-current').stdout.trim()).toBe('ticket/TASK-101');
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('TASK-101: sync with main');
    // R6, INS-016/R12: the message ends in exactly one trailer line.
    const body = fx.git('log', '-1', '--format=%B').stdout.replace(/\n+$/, '');
    expect(body.endsWith('\n\nSpec-Ticket: TASK-101')).toBe(true);
    expect(body.split('\n').filter((l) => l.startsWith('Spec-Ticket:'))).toEqual(['Spec-Ticket: TASK-101']);
    expect(fx.git('merge-base', '--is-ancestor', mainTip, 'HEAD').code).toBe(0);
    expect(existsSync(join(fx.repo, 'src/main-note.ts'))).toBe(true);
    // Only the ticket file is uncommitted: the stage starts on a clean tree.
    expect(fx.git('status', '--porcelain').stdout).toBe(' M tickets/TASK-101.md\n');
    // A branch that already holds the base's tip is not merged again.
    fx.git('checkout', '-q', '--', 'tickets');
    const synced = fx.git('rev-parse', 'HEAD').stdout.trim();
    const again = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
    expect(again.code, again.stderr).toBe(0);
    expect(fx.git('rev-parse', 'HEAD').stdout.trim()).toBe(synced);

    const hooked = diverged('spec-sync-s23-hooked',
      (f) => { write(f, 'src/branch-note.ts', 'export const branch = 1;\n'); },
      (f) => { write(f, 'src/main-note.ts', 'export const main = 1;\n'); });
    expect(installGitHooks(hooked.repo).written.length).toBeGreaterThan(0);
    const withHooks = await hooked.spec('', 'ticket', 'start', TASK, 'implementer');
    expect(withHooks.code, withHooks.stderr).toBe(0);
    const hookedMessage = g(hooked.repo, 'log', '-1', '--format=%B');
    expect(hookedMessage).toBe('TASK-101: sync with main\n\nSpec-Ticket: TASK-101');

    const admitted = collision('start-sync-collision');
    const result = await start(admitted.wt, RIGHT, 'reviewer');
    expect(result.code, result.stderr).toBe(0);
    expect.soft(g(admitted.wt, 'log', '-2', '--format=%s').split('\n')).toEqual([subject(), RIGHT + ': sync with main']);
    const actual = readTree(admitted.wt, ALP);
    expect.soft(actual).toContain('### S2: Landed second widget');
    expect.soft(actual).toContain('### S6: Ticket second widget');
    expect.soft(ticketAt(admitted.wt, RIGHT)?.stage).toBe('reviewer');

    const blocked = collision('start-sync-collision-rollback', { role: 'tester', overlap: true });
    const dirtyPaths = [ALP, ticketPath(RIGHT)];
    const before = treeState(blocked.wt, dirtyPaths);
    const paused = barrier();
    const resume = barrier();
    const original = locks.waitForLock;
    const path = join(realpathSync(blocked.fx.repo), '.git/spec/start.lock');
    let waiting = false;
    const probe = vi.spyOn(locks, 'waitForLock').mockImplementation(async (file, ms) => {
      if (file === path && !waiting) {
        waiting = true;
        paused.resolve();
        await resume.promise;
      }
      return original(file, ms);
    });
    const running = start(blocked.wt, RIGHT, 'tester');
    try {
      expect(await Promise.race([paused.promise.then(() => 'paused'), running.then(() => 'finished')])).toBe('paused');
      expect.soft(renumberTrailers(blocked.wt).toSorted()).toEqual(mapping.toSorted());
      const winner = await start(blocked.other, LEFT, 'tester');
      expect(winner.code, winner.stderr).toBe(0);
      resume.resolve();
      const refused = await running;
      expect(refused.code, refused.stderr).toBe(1);
      expect(refused.stderr).toContain(RIGHT + ' must wait for ' + LEFT);
      expect(head(blocked.wt)).toBe(blocked.tip);
      expect(treeState(blocked.wt, dirtyPaths)).toEqual(before);
    } finally {
      resume.resolve();
      await running;
      probe.mockRestore();
    }

    const timed = deferredGate('next-created-checkout-timeout', { id: TASK, touchesFeature: true, unchecked: true });
    const checkout = worktreeOf(timed.fx, TASK);
    const lock = locks.tryLock(join(timed.fx.repo, '.git/spec/start.lock'));
    if (!lock.ok) throw new Error('test could not acquire the repository start lock');
    let sawSync = false;
    const spyTimeout = atRepoLock(timed, () => {
      expect(g(checkout, 'merge-base', 'HEAD', timed.base)).toBe(timed.base);
      sawSync = true;
    });
    try {
      const stalled = await next(timed.fx.repo, TASK);
      expect.soft(sawSync).toBe(true);
      expect(wait(stalled, TASK, 'running').blockers?.map(({ text }) => text).join('\n')).toContain('another stage start');
      expect(g(checkout, 'branch', '--show-current')).toBe(timed.branch);
      stillPending(timed, checkout);
    } finally {
      spyTimeout.mockRestore();
      lock.release();
    }

    const unavailable = diverged('spec-sync-s23-unavailable-policy',
      (f) => { write(f, 'src/branch-note.ts', 'export const branch = 1;\n'); },
      (f) => { write(f, 'src/main-note.ts', 'export const main = 1;\n'); });
    const beforeSync = g(unavailable.repo, 'rev-parse', 'ticket/TASK-101');
    g(unavailable.repo, 'switch', '-qc', 'ticket/TASK-102');
    const priorBranchTip = g(unavailable.repo, 'rev-parse', 'HEAD');
    const couldNotRun = await unavailable.spec('', 'ticket', 'start', TASK, 'implementer');
    expect.soft(couldNotRun.code, couldNotRun.stderr + couldNotRun.stdout).toBe(3);
    expect.soft(couldNotRun.stderr + couldNotRun.stdout).toContain('the primary checkout is on ticket branch ticket/TASK-102');
    expect.soft(g(unavailable.repo, 'reflog', 'show', '--format=%gs', 'ticket/TASK-101')).toContain('TASK-101: sync with main');
    expect.soft(g(unavailable.repo, 'rev-parse', 'ticket/TASK-101')).toBe(beforeSync);
    expect.soft(g(unavailable.repo, 'branch', '--show-current')).toBe('ticket/TASK-102');
    expect.soft(g(unavailable.repo, 'rev-parse', 'HEAD')).toBe(priorBranchTip);
    expect.soft(g(unavailable.repo, 'status', '--porcelain')).toBe('');
  }, 120_000);

  /** Diverged as in S23, with ticket/TASK-101 checked out and another ticket's file edited, staged or not. */
  async function otherTicketEdited(prefix: string, staged: boolean) {
    const fx = diverged(
      prefix,
      (f) => { write(f, 'src/branch-note.ts', 'export const branch = 1;\n'); },
      (f) => { write(f, 'src/main-note.ts', 'export const main = 1;\n'); },
    );
    fx.git('checkout', '-q', 'ticket/TASK-101');
    const edited = read(fx, 'tickets/TASK-102.md').replace(/^title: .*$/m, 'title: Edited by a person');
    write(fx, 'tickets/TASK-102.md', edited);
    if (staged) fx.git('add', 'tickets/TASK-102.md');
    const tip = fx.git('rev-parse', 'HEAD').stdout.trim();
    return { fx, edited, tip, out: await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer') };
  }

  it('PIP-002/S28 Another ticket\'s uncommitted edit never rides in the sync', async () => {
    const { fx, edited } = await otherTicketEdited('spec-sync-s28', false);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('TASK-101: sync with main');
    // The sync commit brings only what main had; the edit is still uncommitted, as it was.
    expect(fx.git('diff', '--name-only', 'HEAD^1', 'HEAD').stdout).toBe('src/main-note.ts\n');
    expect(fx.git('show', 'HEAD:tickets/TASK-102.md').stdout).not.toContain('Edited by a person');
    expect(read(fx, 'tickets/TASK-102.md')).toBe(edited);
    expect(fx.git('status', '--porcelain', '--', 'tickets/TASK-102.md').stdout).toBe(' M tickets/TASK-102.md\n');
  }, 60_000);

  it('PIP-002/S28 a staged edit refuses the sync, and stays staged', async () => {
    const { fx, edited, tip, out } = await otherTicketEdited('spec-sync-s28-staged', true);
    expect(out.code).toBe(1);
    expect(out.stderr).toBe('cannot sync ticket/TASK-101 with main: staged changes in tickets/TASK-102.md; commit or unstage them first\n');
    expect(fx.git('rev-parse', 'HEAD').stdout.trim()).toBe(tip);
    expect(existsSync(join(fx.repo, '.git/MERGE_HEAD'))).toBe(false);
    expect(read(fx, 'tickets/TASK-102.md')).toBe(edited);
    expect(fx.git('status', '--porcelain', '--', 'tickets/TASK-102.md').stdout).toBe('M  tickets/TASK-102.md\n');
    expect(ticket(fx)).toMatchObject({ status: 'open', stage: null });
  }, 60_000);

  it('PIP-002/S24 Generated files that conflict in the sync are rebuilt', async () => {
    const fx = diverged(
      'spec-sync-s24',
      (f) => { write(f, 'spec/index.md', read(f, 'spec/index.md').replace(/^# .*$/m, '# Index edited on the branch')); },
      (f) => { write(f, 'spec/index.md', read(f, 'spec/index.md').replace(/^# .*$/m, '# Index edited on main')); },
    );
    const out = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
    expect(out.code, out.stderr).toBe(0);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('TASK-101: sync with main');
    expect(read(fx, 'spec/index.md')).not.toMatch(/edited on (the branch|main)/);
    // The sync committed what spec build writes from the merged spec.
    expect((await fx.spec('', 'build')).code).toBe(0);
    expect(fx.git('status', '--porcelain', '--', 'spec').stdout).toBe('');
  }, 60_000);

  it('PIP-002/S25 Any other conflict in the sync blocks the ticket', async () => {
    const fx = diverged(
      'spec-sync-s25',
      (f) => { write(f, EXPORT, read(f, EXPORT).replace("join('\\n\\n')", "join('\\n---\\n')")); },
      (f) => { write(f, EXPORT, read(f, EXPORT).replace("join('\\n\\n')", "join('\\n\\n\\n')")); },
    );
    const branchTip = fx.git('rev-parse', 'ticket/TASK-101').stdout.trim();
    const out = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
    expect(out.code).toBe(1);
    expect(out.stderr).toBe(`syncing ticket/TASK-101 with main conflicts in ${EXPORT}; a person must merge. TASK-101 is blocked; ticket/TASK-101 is as it was.\n`);
    expect(fx.git('rev-parse', 'HEAD').stdout.trim()).toBe(branchTip);
    expect(existsSync(join(fx.repo, '.git/MERGE_HEAD'))).toBe(false);
    expect(fx.git('status', '--porcelain').stdout).toBe(' M tickets/TASK-101.md\n');
    const t = ticket(fx);
    expect(t).toMatchObject({ status: 'blocked', stage: null });
    expect(t?.questions.at(-1)).toMatchObject({ kind: 'blocker', raised_by: 'implementer', answer: null, text: `syncing ticket/TASK-101 with main conflicts in ${EXPORT}; a person must merge` });

    const original = syncFixture('spec-sync-s25-next', { sources: [EXPORT] });
    const before = ticketAt(original.wt, TASK);
    const state = treeState(original.wt, [EXPORT]);
    const held = wait(await next(original.fx.repo, TASK), TASK, 'sync-conflict');
    expect(held.reason?.paths).toEqual([EXPORT]);
    inOrder(held.reason?.commands ?? [], [mergeCommand(original), commitCommand(original), retryCommand()]);
    expect(ticketAt(original.wt, TASK)).toEqual(before);
    expect(treeState(original.wt, [EXPORT])).toEqual(state);
  }, 120_000);
});
