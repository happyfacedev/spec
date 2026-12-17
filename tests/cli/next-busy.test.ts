// CLI-009/S22: a per-ticket start lock held by `spec worktree remove` or `spec ticket close` is a "busy" wait,
// not "running". Both holders are real processes: a remove paused on the worktree lock a test holds in place of
// an add (WSP-002/S8), and a close paused in its pre-commit hook (TKT-012/S14).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { fileBarrier } from '../file-barrier';
import { REPO, tempDir, trackChild } from '../helpers';
import { ID as CLOSED, fixture as closeFixture, hook as closeHook, ticketPath as closeTicketPath } from './ticket-close-fixture';
import { JSON_ARGS, TASK, entries, entry, fixture, g, hook, invoke, next, ticket, tree, treeState, ticketPath, replace, write } from './next-waits-fixture';
import { stageRecordPath } from './model-lists-helpers';
import { testGitEnv } from '../git-environment';

const TSX = join(REPO, 'node_modules/.bin/tsx');
const MAIN = join(REPO, 'src/cli/main.ts');
const TIMEOUT = 180_000;

interface Child { readonly pid: number; readonly done: Promise<{ code: number | null; stderr: string }> }

/** tsx runs the CLI in a child process, so the process that holds a lock is not the one spawned: read it from the lock. */
async function holder(repo: string, id: string): Promise<number> {
  let pid: number | null = null;
  await vi.waitFor(() => {
    pid = locks.lockOwner(startLock(repo, id))?.pid ?? null;
    expect(pid).not.toBeNull();
    expect(pid).not.toBe(process.pid);
  }, { interval: 25, timeout: 60_000 });
  return pid as unknown as number;
}

function spawnCli(repo: string, argv: string[]): Child {
  const child = trackChild(spawn(TSX, [MAIN, ...argv, '--root', join(repo, 'spec')], { env: testGitEnv(), cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }));
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
  const done = new Promise<{ code: number | null; stderr: string }>((resolve) => child.once('close', (code) => { resolve({ code, stderr }); }));
  if (child.pid === undefined) throw new Error('could not start spec');
  return { pid: child.pid, done };
}

const startLock = (repo: string, id: string) => join(realpathSync(repo), '.git/spec/start', id + '.lock');

/** A `spec worktree remove` that holds the start lock while it waits for the worktree lock this test holds as an add would. */
async function removeInProgress(repo: string, id: string) {
  const top = realpathSync(repo);
  const add = locks.tryLock(join(top, '.git/spec', `worktree-${id}.lock`));
  if (!add.ok) throw new Error('test could not take the worktree lock');
  const child = spawnCli(repo, ['worktree', 'remove', id]);
  const pid = await holder(repo, id);
  return { child: { ...child, pid }, finish: async () => { add.release(); return child.done; } };
}

const busyText = (id: string, command: string, pid: number, repo: string) =>
  `${id} is busy: ${command} (pid ${String(pid)}) holds ${startLock(repo, id)}; try again once it ends`;

it('CLI-009/S22 A remove holding the ticket\'s lock is busy, not running', async () => {
  const fx = fixture('next-busy-remove', [TASK]);
  const wt = tree(fx, TASK);
  const before = treeState(wt, [ticketPath(TASK)]);
  const held = await removeInProgress(fx.repo, TASK);
  try {
    const out = await next(fx.repo, TASK);
    expect(out.code, out.stderr).toBe(1);
    const answer = entry(out);
    expect(answer.action).toBe('waiting');
    expect(answer.reason).toEqual({ kind: 'busy', tickets: [TASK] });
    expect(answer.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, 'spec worktree remove', held.child.pid, fx.repo) }));

    const text = await invoke(fx.repo, ['next', TASK]);
    expect(text.code).toBe(1);
    expect(text.stdout).toContain('busy');
    expect(text.stdout).toContain(TASK);
    expect(text.stdout).not.toMatch(/running/);

    const denied = await hook(fx, TASK);
    expect(denied.decision).toBe('deny');
    expect(denied.reason).toContain(busyText(TASK, 'spec worktree remove', held.child.pid, fx.repo));
    expect(denied.reason).not.toMatch(/running|already starting/);
    expect(denied.prompt).toBeUndefined();

    expect(ticket(wt, TASK)).toMatchObject({ status: 'open', stage: null });
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
    expect(locks.lockOwner(startLock(fx.repo, TASK))?.pid).toBe(held.child.pid);
  } finally {
    await held.finish();
  }
}, TIMEOUT);

it.each([undefined, 'spec ticket start', 'spec next --restart'])('CLI-009/S22 A lock holder still gives running (%s)', async (command) => {
  const fx = fixture('next-busy-anonymous', [TASK]);
  tree(fx, TASK);
  const lock = locks.tryLock(startLock(fx.repo, TASK), command ? { details: command } : undefined);
  expect(lock.ok).toBe(true);
  if (!lock.ok) return;
  const waitLock = locks.waitForLock;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation((file, ms) => waitLock(file, file === startLock(fx.repo, TASK) ? 0 : ms));
  try {
    const answer = entry(await next(fx.repo, TASK));
    expect(answer.reason).toEqual({ kind: 'running', tickets: [TASK] });
    expect(answer.blockers).toContainEqual(expect.objectContaining({ text: `another start of ${TASK} (pid ${String(process.pid)}) holds ${startLock(fx.repo, TASK)}; try again once it ends` }));
  } finally {
    lock.release();
    spy.mockRestore();
  }
}, TIMEOUT);

it('CLI-009/S22 A close holding the ticket\'s lock gives the close diagnostic', async () => {
  const fx = fixture('next-busy-close', [TASK]);
  const wt = tree(fx, TASK);
  const before = treeState(wt, [ticketPath(TASK)]);
  const path = startLock(fx.repo, TASK);
  const held = locks.tryLock(path, { details: 'spec ticket close' });
  if (!held.ok) throw new Error('test could not take the ticket start lock');
  const acquire = locks.waitForLock;
  const wait = vi.spyOn(locks, 'waitForLock').mockImplementation((file, ms) => acquire(file, file === path ? 0 : ms));
  try {
    const out = await next(fx.repo, TASK);
    expect(out.code, out.stderr).toBe(1);
    const answer = entry(out);
    expect(answer).toMatchObject({ action: 'waiting', reason: { kind: 'busy', tickets: [TASK] } });
    expect(answer.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, 'spec ticket close', process.pid, fx.repo) }));
    expect(wait.mock.calls.some(([file]) => file === path)).toBe(false);
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
  } finally {
    wait.mockRestore();
    held.release();
  }
}, TIMEOUT);

it.each(['spec worktree remove', 'spec ticket close'] as const)('CLI-009/S22 A restart is busy while %s holds the lock', async (command) => {
  const fx = fixture('next-busy-restart', [TASK]);
  const wt = tree(fx, TASK);
  const started = await invoke(wt, ['ticket', 'start', TASK, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  const record = stageRecordPath(fx, TASK);
  const recordBefore = readFileSync(record, 'utf8');
  const dirtyFile = 'src/restart-work.ts';
  write(wt, dirtyFile, '// work the restart would otherwise stash\n');
  const stateBefore = treeState(wt, [ticketPath(TASK), dirtyFile]);
  const stashes = g(wt, 'stash', 'list', '--format=%H %gs');
  const held = command === 'spec worktree remove' ? await removeInProgress(fx.repo, TASK) : null;
  const close = command === 'spec ticket close' ? locks.tryLock(startLock(fx.repo, TASK), { details: command }) : null;
  if (close && !close.ok) throw new Error('test could not take the ticket start lock');
  try {
    const out = await next(fx.repo, TASK, '--restart');
    expect(out.code, out.stderr).toBe(1);
    const restart = entry(out);
    expect(restart.action).toBe('waiting');
    expect(restart.reason).toEqual({ kind: 'busy', tickets: [TASK] });
    expect(restart.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, command, held?.child.pid ?? process.pid, fx.repo) }));
    expect(treeState(wt, [ticketPath(TASK), dirtyFile])).toEqual(stateBefore);
    expect(g(wt, 'stash', 'list', '--format=%H %gs')).toBe(stashes);
    expect(readFileSync(record, 'utf8')).toBe(recordBefore);
    expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  } finally {
    close?.release();
    await held?.finish();
  }
}, TIMEOUT);

it('CLI-009/S22 A lock a remove took after it was read is busy, not running', async () => {
  const fx = fixture('next-busy-lost-read', [TASK]);
  const wt = tree(fx, TASK);
  const stateBefore = treeState(wt, [ticketPath(TASK)]);
  const held = await removeInProgress(fx.repo, TASK);
  // The lock reads free once, then a remove holds it: the holder, not that read, decides.
  const read = vi.spyOn(locks, 'lockOwner').mockReturnValueOnce(null);
  try {
    const lost = entry(await next(fx.repo, TASK));
    expect(lost.action).toBe('waiting');
    expect(lost.reason).toEqual({ kind: 'busy', tickets: [TASK] });
    expect(lost.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, 'spec worktree remove', held.child.pid, fx.repo) }));
    expect(ticket(wt, TASK)).toMatchObject({ status: 'open', stage: null });
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(stateBefore);
  } finally {
    read.mockRestore();
    await held.finish();
  }
}, TIMEOUT);

it('CLI-009/S22 A wave start reports a ticket busy with a remove as busy', async () => {
  const fx = fixture('next-busy-wave', [TASK]);
  const wt = tree(fx, TASK);
  const before = treeState(wt, [ticketPath(TASK)]);
  const held = await removeInProgress(fx.repo, TASK);
  try {
    const out = await invoke(fx.repo, ['next', '--start', ...JSON_ARGS]);
    const mine = entries(out).find((item) => item.ticket === TASK);
    expect(mine?.action).toBe('waiting');
    expect(mine?.reason).toEqual({ kind: 'busy', tickets: [TASK] });
    expect(mine?.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, 'spec worktree remove', held.child.pid, fx.repo) }));
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
  } finally {
    await held.finish();
  }
}, TIMEOUT);

it('CLI-009/S22 A done ticket keeps its terminal answer while a remove holds the lock', async () => {
  const fx = fixture('next-busy-done', [TASK], (dir) => {
    replace(dir, ticketPath(TASK), 'status: open', 'status: done');
  });
  tree(fx, TASK);
  const held = await removeInProgress(fx.repo, TASK);
  try {
    const answer = entry(await next(fx.repo, TASK));
    expect(answer.action).toBe('done');
  } finally {
    await held.finish();
  }
}, TIMEOUT);

const ADVANCE = 'spec ticket advance';

/** The start lock as an advance holds it: the command it names is in the lock, and this process stands in for the advance. */
function advanceHolds(repo: string, id: string, details = ADVANCE) {
  const lock = locks.tryLock(startLock(repo, id), { details });
  expect(lock.ok).toBe(true);
  if (!lock.ok) throw new Error('test could not take the start lock');
  return lock;
}

it('CLI-009/S22 An advance that has recorded its stage and holds the lock is busy, not running', async () => {
  for (const status of ['open', 'blocked']) {
    const fx = fixture('next-busy-advance-' + status, [TASK], (dir) => {
      if (status === 'blocked') replace(dir, ticketPath(TASK), 'status: open', 'status: blocked');
    });
    const wt = tree(fx, TASK);
    const before = treeState(wt, [ticketPath(TASK)]);
    const lock = advanceHolds(fx.repo, TASK);
    try {
      const out = await next(fx.repo, TASK);
      expect(out.code, out.stderr).toBe(1);
      const answer = entry(out);
      expect(answer.action).toBe('waiting');
      expect(answer.reason).toEqual({ kind: 'busy', tickets: [TASK] });
      expect(answer.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, ADVANCE, process.pid, fx.repo) }));

      const wave = entries(await invoke(fx.repo, ['next', '--start', ...JSON_ARGS])).find((item) => item.ticket === TASK);
      expect(wave?.action).toBe('waiting');
      expect(wave?.reason).toEqual({ kind: 'busy', tickets: [TASK] });
      expect(wave?.blockers).toContainEqual(expect.objectContaining({ text: busyText(TASK, ADVANCE, process.pid, fx.repo) }));

      expect(ticket(wt, TASK)).toMatchObject({ status, stage: null });
      expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
      expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
    } finally {
      lock.release();
    }
  }
}, TIMEOUT);

it('CLI-009/S22 An advance that has not recorded its stage yet, or a start, is still running', async () => {
  const fx = fixture('next-busy-advance-running', [TASK]);
  const wt = tree(fx, TASK);
  const started = await invoke(wt, ['ticket', 'start', TASK, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  const stateBefore = treeState(wt, [ticketPath(TASK)]);
  const lock = advanceHolds(fx.repo, TASK);
  try {
    const answer = entry(await next(fx.repo, TASK));
    expect(answer.reason).toEqual({ kind: 'running', tickets: [TASK] });
    expect(answer.blockers?.map((b) => b.text).join('\n')).not.toContain('is busy');
    expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(stateBefore);
  } finally {
    lock.release();
  }
  const open = fixture('next-busy-start-holder', [TASK]);
  tree(open, TASK);
  const start = advanceHolds(open.repo, TASK, 'spec ticket start');
  try {
    expect(entry(await next(open.repo, TASK)).reason).toEqual({ kind: 'running', tickets: [TASK] });
  } finally {
    start.release();
  }
}, TIMEOUT);

it('CLI-009/S22 A done ticket keeps its terminal answer while an advance holds the lock', async () => {
  const fx = fixture('next-busy-advance-done', [TASK], (dir) => {
    replace(dir, ticketPath(TASK), 'status: open', 'status: done');
  });
  tree(fx, TASK);
  const lock = advanceHolds(fx.repo, TASK);
  try {
    const answer = entry(await next(fx.repo, TASK));
    expect(answer.action).toBe('done');
  } finally {
    lock.release();
  }
}, TIMEOUT);

it('WSP-002/S8 A remove that waits for an add is busy to spec next, not running', async () => {
  const fx = fixture('next-busy-add', [TASK]);
  tree(fx, TASK);
  const held = await removeInProgress(fx.repo, TASK);
  try {
    const answer = entry(await next(fx.repo, TASK));
    expect(answer.reason).toEqual({ kind: 'busy', tickets: [TASK] });
    expect(answer.blockers?.map((b) => b.text).join('\n')).toContain('spec worktree remove');
    expect(answer.blockers?.map((b) => b.text).join('\n')).not.toContain('another start of');
  } finally {
    await held.finish();
  }
}, TIMEOUT);

it('TKT-012/S14 A close holding the lock is busy to spec next, not running', async () => {
  const fx = closeFixture();
  const barrier = fileBarrier(tempDir('spec-next-busy-close-'));
  closeHook(fx.repo, barrier.pauseInShell);
  const close = spawnCli(fx.repo, ['ticket', 'close', CLOSED, '--superseded-by', 'PROP-063']);
  try {
    await barrier.waitUntilReady('close did not reach its pre-commit hook', { timeout: 60_000 });
    const pid = await holder(fx.repo, CLOSED);
    const before = readFileSync(join(fx.repo, closeTicketPath(CLOSED)), 'utf8');
    const out = await invoke(fx.repo, ['next', CLOSED, ...JSON_ARGS]);
    expect(out.code, out.stderr).toBe(1);
    const answer = entry(out);
    expect(answer.reason).toEqual({ kind: 'busy', tickets: [CLOSED] });
    expect(answer.blockers).toContainEqual(expect.objectContaining({ text: busyText(CLOSED, 'spec ticket close', pid, fx.repo) }));
    expect(readFileSync(join(fx.repo, closeTicketPath(CLOSED)), 'utf8')).toBe(before);
  } finally {
    barrier.release();
    const finished = await close.done;
    expect(finished.code, finished.stderr).toBe(0);
  }
}, TIMEOUT);
