import { existsSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { FileTicketStore } from '../../src/io/ticket-store';
import * as workspace from '../../src/io/workspace';
import { stageRecordPath } from './model-lists-helpers';
import { delegate, entry, g, invoke, next, noStage, ticket, wait } from './next-waits-fixture';
import { CONTRACT, PROP, SECOND, history, overlapRepo, reviewRepo, stateOf } from './overlap-fixture';
import { barrier, raceAtAdmission } from './start-barrier';

const TIMEOUT = 120_000;
const lockFor = (repo: string, id: string) => join(realpathSync(repo), '.git/spec/start', id + '.lock');
const deadOwner = '99999999 stale\n';

it('PIP-027/S5 Two calls cannot start the same review', async () => {
  const r = reviewRepo('review-start-race', 'spec-review');
  const originalWait = locks.waitForLock;
  const race = await raceAtAdmission(r.fx.repo, SECOND,
    () => next(r.fx.repo, SECOND), () => next(r.younger, SECOND));
  delegate(race.winner, SECOND, 'spec-review');
  expect(wait(race.contender, SECOND, 'running').reason?.tickets).toEqual([SECOND]);
  expect.soft(race.busyWaits).toBe(0);
  expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });

  const closing = reviewRepo('review-close-race', 'spec-review');
  const closePath = lockFor(closing.fx.repo, SECOND);
  const mergePath = join(realpathSync(closing.fx.repo), '.git/spec/merge.lock');
  const closeLocked = barrier();
  const finishClose = barrier();
  const loadWorkspace = workspace.loadWorkspace;
  let pausedClose = false;
  const readSpy = vi.spyOn(workspace, 'loadWorkspace').mockImplementation(async (...args) => {
    if (!pausedClose && locks.lockHeld(closePath) && locks.lockHeld(mergePath)) {
      pausedClose = true;
      closeLocked.resolve();
      await finishClose.promise;
    }
    return loadWorkspace(...args);
  });
  const waitSpy = vi.spyOn(locks, 'waitForLock').mockImplementation((file, timeout) =>
    originalWait(file, file === closePath ? 0 : timeout));
  const before = stateOf(closing);
  const close = invoke(closing.fx.repo, ['ticket', 'close', SECOND, '--resolved-by', closing.baseTip]);
  let request: typeof close | undefined;
  try {
    expect(await Promise.race([closeLocked.promise.then(() => 'locked'), close.then(() => 'finished')])).toBe('locked');
    request = next(closing.younger, SECOND);
    const refused = await request;
    expect(wait(refused, SECOND, 'busy').reason?.tickets).toEqual([SECOND]);
    finishClose.resolve();
    const absorbed = await close;
    expect(absorbed.code, absorbed.stderr || absorbed.stdout).toBe(0);
    expect(ticket(closing.fx.repo, SECOND)).toMatchObject({ status: 'absorbed', stage: null });
    expect(entry(refused).action).not.toBe('delegate');
    expect(existsSync(stageRecordPath(closing.fx, SECOND))).toBe(false);
    expect(stateOf(closing)).toMatchObject({ older: before.older, younger: before.younger });
  } finally {
    finishClose.resolve();
    await Promise.allSettled(request ? [close, request] : [close]);
    readSpy.mockRestore();
    waitSpy.mockRestore();
  }
}, TIMEOUT);

it('PIP-027/S7 Exactly one of two concurrent conflicting writers starts', async () => {
  for (const stale of [false, true]) {
    const r = overlapRepo('conflicting-start-race', {
      secondEdits: true,
      first:{ history: history(PROP, 'spec-writer', 'spec-review'), changed: [CONTRACT] },
      second: { history: history(SECOND, 'spec-writer', 'spec-review') },
    });
    const before = stateOf(r);
    const repoLock = join(realpathSync(r.fx.repo), '.git/spec/start.lock');
    const mine = new Set([lockFor(r.fx.repo, PROP), lockFor(r.fx.repo, SECOND)]);
    // Both contenders reach the shared lock with their own ticket lock held.
    const alias = join(r.dir, 'aliased-spec');
    symlinkSync(join(r.younger, 'spec'), alias, 'dir');
    const allAtStart = barrier();
    const go = barrier();
    let reached = 0;
    const originalWait = locks.waitForLock;
    const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (file, timeout) => {
      if (file === repoLock) {
        if (++reached === 2) allAtStart.resolve();
        await go.promise;
      }
      return originalWait(file, timeout);
    });
    const marks: { id: string; repositoryLockHeld: boolean }[] = [];
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const update = FileTicketStore.prototype.update;
    const updates = vi.spyOn(FileTicketStore.prototype, 'update').mockImplementation(function (this: FileTicketStore, ...args) {
      if (args[1].status === 'in_progress') marks.push({ id: args[0], repositoryLockHeld: locks.lockHeld(repoLock) });
      return update.apply(this, args);
    });
    const pending = [
      next(r.older, PROP), invoke(r.younger, ['next', SECOND, '--format', 'json'], { root: alias }),
    ];
    try {
      expect(await Promise.race([allAtStart.promise.then(() => 'both at start'), Promise.race(pending).then(() => 'finished')])).toBe('both at start');
      for (const ticketLock of mine) expect(locks.lockHeld(ticketLock)).toBe(true);
      expect(stateOf(r)).toEqual(before);
      if (stale) writeFileSync(repoLock, deadOwner);
      go.resolve();
      const outs = await Promise.all(pending);
      const actions = outs.map((out) => entry(out).action);
      expect(actions.sort()).toEqual(['delegate', 'waiting']);
      const winner = outs.find((out) => entry(out).action === 'delegate');
      const loser = outs.find((out) => entry(out).action === 'waiting');
      if (!winner || !loser) throw new Error('expected exactly one delegate and one wait');
      const won = entry(winner).ticket;
      const lost = entry(loser).ticket;
      delegate(winner, won, 'tester');
      expect(wait(loser, lost, 'overlap').reason?.tickets).toEqual([won]);
      const wonTree = won === PROP ? r.older : r.younger;
      const lostTree = lost === PROP ? r.older : r.younger;
      expect(ticket(wonTree, won)).toMatchObject({ status: 'in_progress', stage: 'tester' });
      noStage(lostTree, lost);
      expect(g(lostTree, 'rev-parse', 'HEAD')).toBe(lost === PROP ? before.older.tip : before.younger.tip);
      expect(existsSync(stageRecordPath(r.fx, lost))).toBe(false);
      expect(marks).toEqual([{ id: won, repositoryLockHeld: true }]);
      expect(existsSync(repoLock)).toBe(false);
    } finally {
      go.resolve();
      await Promise.allSettled(pending);
      spy.mockRestore();
      updates.mockRestore();
    }
  }
}, TIMEOUT);
