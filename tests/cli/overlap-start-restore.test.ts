import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import * as stash from '../../src/io/stash';
import { tempDir } from '../helpers';
import { stageRecordPath } from './model-lists-helpers';
import { commit, fixture, g, invoke, next, read, replace, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import { CONTRACT, PROP, SECOND, TASK, YOUNGER_SOURCE, finishedHistory, head, history, mergeEntries, overlapRepo, setState, start } from './overlap-fixture';
import { barrier } from './start-barrier';

const APP = 'src/app.ts';
const EXTRA = 'src/saved-extra.ts';
const SAVED = 'src/state.ts';
const UNRELATED = YOUNGER_SOURCE;
const TIMEOUT = 120_000;
const kept = (dir: string) => g(dir, 'stash', 'list', '--format=%H %gs');
const repoLock = (repo: string) => join(realpathSync(repo), '.git/spec/start.lock');
const undoDiagnostic = `Could not undo the sync of ticket/${SECOND}; its work was kept.`;
const answered = (dir: string, id: string, role: string) => {
  replace(dir, ticketPath(id), 'questions: []',
    `questions: [{ id: Q1, kind: blocker, text: Choose a behavior, default: null, cites: [], answer: selected, raised_by: ${role} }]`);
  commit(dir, 'Answer the blocker', ticketPath(id));
};

it('PIP-027/S12 Losing admission after a sync preserves work', async () => {
  for (const variant of ['clean', 'next', 'unrelated', 'synced-file-edited', 'switched']) {
    const r = overlapRepo('admission-undo-' + variant, {
      first: { history: history(PROP, 'spec-writer', 'spec-review'), changed: [CONTRACT] },
      second: { history: [...history(SECOND, 'spec-writer', 'spec-review'),
        ...history(SECOND, 'tester').map((record) => ({ ...record, at: '2026-10-28T13:00:00.000Z', result: 'blocked' as const }))] },
    });
    answered(r.younger, SECOND, 'tester');
    const beforeTip = head(r.younger);
    const beforeTicket = read(r.younger, ticketPath(SECOND));
    const beforeApp = read(r.younger, APP);
    const beforeSaved = read(r.younger, SAVED);
    write(r.younger, SAVED, beforeSaved + '\n// stashed tester work\n');
    write(r.younger, EXTRA, '// a stashed test file\n');
    g(r.younger, 'stash', 'push', '-u', '-m', SECOND + ' tester: blocked');
    const saved = kept(r.younger);
    expect(saved).toContain(SECOND + ' tester: blocked');
    const baseApp = beforeApp + '\n// base change\n';
    write(r.fx.repo, APP, baseApp);
    const baseTip = commit(r.fx.repo, 'Main changes app', APP);
    expect(g(r.younger, 'status', '--porcelain')).toBe('');

    const ready = barrier();
    const admit = barrier();
    const originalWait = locks.waitForLock;
    let paused = false;
    const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (path, ms) => {
      if (!paused && path === repoLock(r.fx.repo)) {
        paused = true;
        ready.resolve();
        await admit.promise;
      }
      return originalWait(path, ms);
    });
    const contender = variant === 'next' ? next(r.fx.repo, SECOND) : start(r.younger, SECOND, 'tester');
    try {
      expect(await Promise.race([ready.promise.then(() => 'admission'), contender.then(() => 'returned')])).toBe('admission');
      const syncTip = head(r.younger);
      expect(g(r.younger, 'log', '-1', '--format=%P')).toBe(beforeTip + ' ' + baseTip);
      expect(read(r.younger, APP)).toBe(baseApp);
      const local = '// private edit made after the sync\n';
      if (variant === 'synced-file-edited') write(r.younger, APP, local);
      if (variant === 'unrelated') write(r.younger, UNRELATED, local);
      if (variant === 'switched') g(r.younger, 'switch', '--detach', syncTip);

      const winner = await start(r.older, PROP, 'tester');
      expect(winner.code, winner.stderr).toBe(0);
      expect(ticket(r.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'tester' });
      admit.resolve();
      const refused = await contender;
      if (variant === 'next') {
        expect(wait(refused, SECOND, 'overlap').reason?.tickets).toEqual([PROP]);
      } else {
        expect(refused.code, refused.stderr).toBe(1);
        if (variant === 'switched') {
          expect(refused.stderr).toMatch(/^ticket\/PROP-202 is no longer checked out in this tree; try again/);
        } else {
          expect(refused.stderr).toContain(SECOND + ' must wait for ' + PROP);
        }
        if (variant === 'switched' || variant === 'synced-file-edited') {
          expect(refused.stderr.trimEnd().endsWith(undoDiagnostic)).toBe(true);
        } else {
          expect(refused.stderr).not.toContain(undoDiagnostic);
        }
      }
      const keptSync = variant === 'switched' || variant === 'synced-file-edited';
      expect.soft(g(r.younger, 'rev-parse', 'ticket/' + SECOND), variant).toBe(keptSync ? syncTip : beforeTip);
      expect.soft(head(r.younger), variant).toBe(keptSync ? syncTip : beforeTip);
      expect.soft(g(r.younger, 'branch', '--show-current')).toBe(variant === 'switched' ? '' : 'ticket/' + SECOND);
      expect.soft(read(r.younger, APP), variant).toBe(variant === 'synced-file-edited' ? local : keptSync ? baseApp : beforeApp);
      expect.soft(read(r.younger, SAVED)).toBe(beforeSaved);
      expect.soft(existsSync(join(r.younger, EXTRA))).toBe(false);
      expect.soft(kept(r.younger)).toBe(saved);
      expect.soft(read(r.younger, ticketPath(SECOND))).toBe(beforeTicket);
      expect.soft(existsSync(stageRecordPath(r.fx, SECOND))).toBe(false);
      if (variant === 'unrelated') expect(read(r.younger, UNRELATED)).toBe(local);
      expect.soft(g(r.younger, 'status', '--porcelain'), variant).toBe(variant === 'synced-file-edited' ? ' M ' + APP
        : variant === 'unrelated' ? ' M ' + UNRELATED : '');
    } finally {
      admit.resolve();
      await Promise.allSettled([contender]);
      spy.mockRestore();
    }
  }
}, TIMEOUT);

it('PIP-027/S13 A stash conflict after admission withdraws the start but keeps the sync', async () => {
  for (const named of [false, true]) {
    const fx = fixture('withdraw-conflicting-stash', [TASK, SECOND], (dir) => {
      replace(dir, ticketPath(TASK), /^touches: .*$/m, 'touches: [' + CONTRACT + ']');
    });
    const dir = tempDir('withdraw-conflicting-stash-trees-');
    const wt = tree(fx, TASK, join(dir, TASK));
    const later = tree(fx, SECOND, join(dir, SECOND));
    const initialHistory = history(TASK, 'implementer').map((record) => ({
      ...record, at: '2026-10-28T08:00:00.000Z', result: 'blocked' as const,
    }));
    setState(wt, TASK, { history: initialHistory });
    answered(wt, TASK, 'implementer');
    setState(later, SECOND, { status: 'done', history: finishedHistory(SECOND) });
    const before = ticket(wt, TASK);
    const original = read(wt, APP);
    write(wt, APP, original + '\n// stash replaces this line\n');
    write(wt, EXTRA, '// saved alongside the edit\n');
    g(wt, 'stash', 'push', '-u', '-m', TASK + ' implementer: blocked');
    const saved = kept(wt);
    const beforeTip = head(wt);
    const baseApp = original + '\n// main replaces this line\n';
    write(fx.repo, APP, baseApp);
    const baseTip = commit(fx.repo, 'Main changes the stashed line', APP);

    const earlier = () => next(fx.repo, SECOND);
    expect(wait(await earlier(), SECOND, 'overlap').reason?.tickets).toEqual([TASK]);
    const record = stageRecordPath(fx, TASK);
    expect(existsSync(record)).toBe(false);
    const duringRestore: { status?: string; stage?: string | null; recorded: boolean; locked: boolean }[] = [];
    const restore = stash.restoreStash;
    const spy = vi.spyOn(stash, 'restoreStash').mockImplementation((root, name, ...rest) => {
      if (name === TASK + ' implementer: blocked') {
        const live = ticket(wt, TASK);
        duringRestore.push({ ...(live ? { status: live.status, stage: live.stage } : {}), recorded: existsSync(record), locked: locks.lockHeld(repoLock(fx.repo)) });
      }
      return restore(root, name, ...rest);
    });
    const out = await (named ? next(fx.repo, TASK) : start(wt, TASK, 'implementer')).finally(() => { spy.mockRestore(); });
    const diagnostic = 'git stash "TASK-101 implementer: blocked" does not apply to ticket/TASK-101: it conflicts in src/app.ts.';
    if (named) {
      expect(wait(out, TASK, 'question').blockers).toContainEqual(expect.objectContaining({ text: expect.stringContaining(diagnostic) as unknown }));
    } else {
      expect(out.code).toBe(1);
      expect(out.stderr).toContain(diagnostic);
    }
    expect.soft(duringRestore).toEqual([{ status: 'in_progress', stage: 'implementer', recorded: true, locked: false }]);
    expect(g(wt, 'log', '-1', '--format=%s')).toBe(TASK + ': sync with main');
    expect(g(wt, 'log', '-1', '--format=%P')).toBe(beforeTip + ' ' + baseTip);
    expect(read(wt, APP)).toBe(baseApp);
    expect(existsSync(join(wt, EXTRA))).toBe(false);
    expect(kept(wt)).toBe(saved);
    expect(existsSync(record)).toBe(false);
    expect(g(wt, 'status', '--porcelain', '--', 'src')).toBe('');
    expect(ticket(wt, TASK)).toMatchObject({ status: 'blocked', stage: null, history: before?.history });
    expect(ticket(wt, TASK)?.questions.at(-1)).toMatchObject({
      kind: 'blocker', raised_by: 'implementer', text: expect.stringContaining(diagnostic) as unknown,
    });
    const merge = await invoke(fx.repo, ['merge', SECOND, '--format', 'json']);
    expect(merge.code).toBe(1);
    expect(mergeEntries(merge)).toMatchObject([{ ticket: SECOND, ok: false, error: 'merge ' + TASK + ' first' }]);
    expect(head(fx.repo)).toBe(baseTip);
  }
}, TIMEOUT);

it('PIP-027/S13 A non-conflict restore error withdraws the start without blocking', async () => {
  const fx = fixture('withdraw-busy-stash', [TASK]);
  const wt = tree(fx, TASK, join(tempDir('withdraw-busy-stash-tree-'), TASK));
  const initialHistory = history(TASK, 'implementer').map((record) => ({ ...record, result: 'blocked' as const }));
  setState(wt, TASK, { history: initialHistory });
  answered(wt, TASK, 'implementer');
  const before = ticket(wt, TASK);
  expect(before).toMatchObject({ status: 'open', stage: null });

  const original = read(wt, SAVED);
  write(wt, SAVED, original + '\n// saved implementer work\n');
  write(wt, EXTRA, '// saved alongside the edit\n');
  g(wt, 'stash', 'push', '-u', '-m', TASK + ' implementer: blocked');
  const saved = kept(wt);
  expect(saved).toContain(TASK + ' implementer: blocked');
  const beforeTip = head(wt);
  const baseApp = read(wt, APP) + '\n// unrelated base change\n';
  write(fx.repo, APP, baseApp);
  const baseTip = commit(fx.repo, 'Main changes app', APP);
  const record = stageRecordPath(fx, TASK);
  expect(existsSync(record)).toBe(false);

  const lockPath = join(realpathSync(fx.repo), '.git/spec/stash.lock');
  const held = locks.tryLock(lockPath);
  expect(held.ok).toBe(true);
  if (!held.ok) return;
  const beforeTimeout: { status?: string; stage?: string | null; recorded: boolean }[] = [];
  const waitSync = locks.waitForLockSync;
  const waits = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => {
    if (path !== lockPath) return waitSync(path, ms);
    const live = ticket(wt, TASK);
    beforeTimeout.push({ ...(live ? { status: live.status, stage: live.stage } : {}), recorded: existsSync(record) });
    return waitSync(path, 0);
  });
  const result = await start(wt, TASK, 'implementer').finally(() => {
    waits.mockRestore();
    held.release();
  });

  expect(result.code, result.stderr).toBe(1);
  expect(result.stderr).toContain(`another spec command (pid ${process.pid}) holds ${lockPath}; try again once it ends`);
  expect(beforeTimeout).toEqual([{ status: 'in_progress', stage: 'implementer', recorded: true }]);
  expect.soft(ticket(wt, TASK)).toEqual(before);
  expect.soft(result.stderr).not.toContain('is blocked');
  expect(existsSync(record)).toBe(false);
  expect(g(wt, 'branch', '--show-current')).toBe('ticket/' + TASK);
  expect(g(wt, 'log', '-1', '--format=%s')).toBe(TASK + ': sync with main');
  expect(g(wt, 'log', '-1', '--format=%P')).toBe(beforeTip + ' ' + baseTip);
  expect(read(wt, APP)).toBe(baseApp);
  expect(read(wt, SAVED)).toBe(original);
  expect(existsSync(join(wt, EXTRA))).toBe(false);
  expect(kept(wt)).toBe(saved);
  expect(g(wt, 'status', '--porcelain', '--', 'src')).toBe('');
}, TIMEOUT);
