import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { chmodSync, cpSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { REPO, tempDir } from '../helpers';
import { cli, testRunClock } from './stage-selection-fixture';
import {
  FIRST, LIMIT, SECOND, abandonedCandidate, fakeLock, finish, g, interceptGit, main, noCandidate, project, read, scratchTree,
  startCli, ticketTree, until, type Project,
} from './merge-candidate-fixture';
import { testGitEnv } from '../git-environment';

const idle = 'no merge running\n';
const unknown = 'merge running: ticket, step and start time unknown\n';
const status = (f: Project, cwd = f.root, specRoot = join(cwd, 'spec')) =>
  f.spec(['merge', '--status'], { cwd, specRoot });
const waiterLine = /^TASK-102: waiting for merge lock held by TASK-101 \((\d+)s\)$/gm;
const waitLimit = 30 * 60_000;
const release = (f: Project) => { rmSync(join(f.scratch, 'hold-1'), { force: true }); };
const busy = (f: Project) => f.spec(['merge', FIRST]);
const waiting = (f: Project, stderr?: (s: string) => void) => f.spec(['merge', SECOND], {
  env: { SPEC_MERGE_LOCK_TIMEOUT_MS: process.env.SPEC_MERGE_LOCK_TIMEOUT_MS }, stderr,
});
const beginWait = (running: Promise<unknown>) => until(() => vi.getTimerCount() > 0 ? true : undefined, running, 'the waiting merge scheduled its first lock poll');

function pair() {
  const f = project();
  const t = finish(f);
  finish(f, SECOND, () => { f.write('other-ticket.md', 'second ticket\n'); });
  f.state('hold-1');
  return { f, t };
}

it('WSP-011/S8 A waiting merge says who holds the lock', async () => {
  for (const mode of ['acquire', 'default', 'too large', 'not whole', 'lowered'] as const) {
    const { f, t } = pair();
    const b = main(f);
    const running = startCli(f, ['merge', FIRST]);
    const holder = running.done;
    let waiter: ReturnType<typeof waiting> | undefined;
    let stopClock: (() => void) | undefined;
    let stderr = '';
    try {
      const first = await until(() => f.events()[0], holder, 'the holder reached the tests step');
      const lock = read(dirname(f.lock), 'merge.lock');
      const holderCandidate = first.head;
      stopClock = testRunClock();
      // The waiter starts seven seconds after the holder. Advance only the test clock.
      vi.setSystemTime(new Date(Date.now() + 7000));
      if (mode === 'lowered') vi.stubEnv('SPEC_MERGE_LOCK_TIMEOUT_MS', '100');
      if (mode === 'default') vi.stubEnv('SPEC_MERGE_LOCK_TIMEOUT_MS', undefined);
      if (mode === 'too large') vi.stubEnv('SPEC_MERGE_LOCK_TIMEOUT_MS', '3600000');
      if (mode === 'not whole') vi.stubEnv('SPEC_MERGE_LOCK_TIMEOUT_MS', '1.5');
      waiter = waiting(f, (s) => { stderr += s; });
      await beginWait(waiter);
      if (mode === 'acquire') {
        await vi.advanceTimersByTimeAsync(59_000);
        expect([...stderr.matchAll(waiterLine)]).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(2_000);
        const firstNotice = [...stderr.matchAll(waiterLine)];
        expect(firstNotice).toHaveLength(1);
        expect(Number(firstNotice[0]?.[1])).toBeGreaterThanOrEqual(66);
        await vi.advanceTimersByTimeAsync(60_000);
        const notices = [...stderr.matchAll(waiterLine)];
        expect(notices).toHaveLength(2);
        expect(Number(notices[1]?.[1]) - Number(notices[0]?.[1])).toBe(60);
      }
      expect(f.events()).toHaveLength(1);
      expect(existsSync(scratchTree(f, SECOND, process.pid))).toBe(false);
      expect(main(f)).toBe(b);
      expect(read(dirname(f.lock), 'merge.lock')).toBe(lock);
      if (mode !== 'acquire') {
        let done: Awaited<typeof waiter> | undefined;
        void waiter.then((result) => { done = result; });
        if (mode !== 'lowered') {
          await vi.advanceTimersByTimeAsync(1000);
          expect(done, 'invalid or absent wait override leaves the default in force').toBeUndefined();
          // Keep the first poll and the deadline poll without replaying every intervening lock attempt.
          vi.setSystemTime(Date.now() + waitLimit - 2000);
        }
        await vi.advanceTimersByTimeAsync(1000);
        expect(done, 'the shortened/default lock wait has expired').toBeDefined();
        expect(done?.code).toBe(1);
        const limit = mode === 'lowered' ? '100 ms' : '30 minutes';
        expect(done?.stdout).toBe(`TASK-102: not merged, another merge (TASK-101, pid ${String(running.child.pid)}) held the lock for at least ${limit}; run spec merge TASK-102 again\n`);
        expect(f.events()).toHaveLength(1);
        expect(main(f)).toBe(b);
        expect(read(dirname(f.lock), 'merge.lock')).toBe(lock);
      }
      release(f);
      expect((await holder).code).toBe(0);
      if (mode === 'acquire') {
        await vi.advanceTimersByTimeAsync(1000);
        expect((await waiter).code).toBe(0);
        expect(f.events()).toMatchObject([{ head: holderCandidate, parents: `${b} ${t}` }, { main: holderCandidate }]);
        expect(g(f.repo, 'rev-parse', 'main^1')).toBe(holderCandidate);
      } else expect(main(f)).toBe(holderCandidate);
      noCandidate(f);
    } finally {
      release(f);
      await holder;
      if (waiter && vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1000);
      await waiter;
      stopClock?.();
      vi.unstubAllEnvs();
    }
  }
}, LIMIT);

it('WSP-011/S10 Status works from another worktree during a merge', async () => {
  const { f } = pair();
  const observer = ticketTree(f, SECOND);
  const own = ticketTree(f);
  const b = main(f);
  const started = Date.now();
  const holder = busy(f);
  let waiter: ReturnType<typeof waiting> | undefined;
  let stopClock: (() => void) | undefined;
  const cleanup: SpawnSyncReturns<string>[] = [];
  const queryAtCleanup = () => spawnSync(process.execPath, ['--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'),
    join(REPO, 'src/cli/main.ts'), 'merge', '--status', '--root', join(observer, 'spec')],
  { env: testGitEnv(), cwd: observer, encoding: 'utf8', timeout: 45_000 });
  try {
    await until(() => f.events()[0], holder, 'the holder is in the tests step');
    const before = Date.now();
    stopClock = testRunClock();
    waiter = waiting(f);
    await beginWait(waiter);
    const active = await status(f, observer);
    expect(active.code, active.stdout + active.stderr).toBe(0);
    const during = /^merge running: TASK-101, tests since (\d{4}-\d\d-\d\dT[^\s]+Z)\n$/.exec(active.stdout);
    expect(during).not.toBeNull();
    expect(Date.parse(during?.[1] ?? '')).toBeGreaterThanOrEqual(started - 1000);
    expect(Date.parse(during?.[1] ?? '')).toBeLessThanOrEqual(before);
    expect(main(f)).toBe(b);
    expect(f.events()).toHaveLength(1);
    expect(existsSync(f.lock)).toBe(true);
    interceptGit(({ args }) => {
      if (args.includes('worktree') && args.includes('remove') && (args.includes(own) || args.includes(scratchTree(f, FIRST, process.pid)))) {
        cleanup.push(queryAtCleanup());
      }
      return undefined;
    });
    await vi.advanceTimersByTimeAsync(3000);
    release(f);
    expect((await holder).code).toBe(0);
    const phase = cleanup.find((record) => record.stdout.includes('TASK-101, cleanup since '));
    expect(phase?.status, JSON.stringify(cleanup.map((r) => [r.stdout, r.stderr]))).toBe(0);
    const cleanupTime = /^merge running: TASK-101, cleanup since (\d{4}-\d\d-\d\dT[^\s]+Z)\n$/.exec(phase?.stdout ?? '');
    expect(cleanupTime).not.toBeNull();
    expect(Date.parse(cleanupTime?.[1] ?? '')).toBeGreaterThan(Date.parse(during?.[1] ?? ''));
  } finally {
    release(f);
    await holder;
    if (waiter && vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1000);
    await waiter;
    stopClock?.();
  }
  expect((await waiter).code).toBe(0);
  expect(await status(f)).toEqual({ stdout: idle, stderr: '', code: 0 });
}, LIMIT);

it('WSP-011/S11 A legacy or unverifiable status cannot act as a merge', async () => {
  const { f } = pair();
  fakeLock(f, process.pid);
  expect.soft(await status(f)).toEqual({ stdout: unknown, stderr: '', code: 0 });
  let notices = '';
  const stopClock = testRunClock();
  const wait = waiting(f, (s) => { notices += s; });
  try {
    await beginWait(wait);
    await vi.advanceTimersByTimeAsync(61_000);
    expect.soft(notices).toContain('TASK-102: waiting for merge lock held by unknown (unknown duration)');
    expect(f.events()).toEqual([]);
  } finally {
    rmSync(f.lock, { force: true });
    release(f);
    await vi.advanceTimersByTimeAsync(1000);
    await wait;
    stopClock();
  }

  f.state('hold-2');
  f.state('result-2', 'unnamed');
  f.state('result-3', 'unnamed');
  const holder = busy(f);
  try {
    await until(() => f.events()[1], holder, 'the current CLI reached tests');
    const active = await status(f);
    expect(active.code, active.stdout + active.stderr).toBe(0);
    expect(active.stdout).toMatch(/^merge running: TASK-101, tests since /);

    // The in-process holder is awaiting its paused runner; no other process writes this lock.
    const record = readFileSync(f.lock, 'utf8');
    expect(record, 'the live lock records its ticket').toContain(FIRST);
    expect(record, 'the live lock records its step').toMatch(/\btests\b/);
    const marker = join(f.scratch, 'ran-forged-progress');
    const bogus = `tests; touch ${marker}`;
    try {
      writeFileSync(f.lock, record.replace(/\btests\b/, bogus));
      expect(await status(f)).toEqual({ stdout: unknown, stderr: '', code: 0 });
      expect(existsSync(marker)).toBe(false);
    } finally {
      writeFileSync(f.lock, record);
    }
  } finally {
    rmSync(join(f.scratch, 'hold-2'), { force: true });
    await holder;
  }
  expect((await holder).code).toBe(1);
  expect((await holder).stdout).toContain('tests fail');

  const deadPid = 2147483647;
  const tip = main(f);
  const tree = ticketTree(f);
  const { tree: temp } = abandonedCandidate(f, FIRST, deadPid, tip);
  g(f.repo, 'update-ref', 'refs/spec/other/unrelated', tip);
  fakeLock(f, deadPid);
  expect(await status(f)).toEqual({ stdout: idle, stderr: '', code: 0 });
  expect(existsSync(f.lock)).toBe(true);
  expect(existsSync(temp)).toBe(true);
  f.state('bin/lsof', '#!/bin/sh\nexit 1\n');
  chmodSync(join(f.scratch, 'bin/lsof'), 0o755);
  vi.stubEnv('PATH', join(f.scratch, 'bin') + ':' + (process.env.PATH ?? '/usr/bin:/bin'));
  const takeover = await f.spec(['merge', SECOND]);
  expect(takeover.stdout).toContain('already merged');
  expect(existsSync(f.lock)).toBe(false);
  noCandidate(f);
  expect(existsSync(tree)).toBe(true);
  expect(g(f.repo, 'rev-parse', 'refs/spec/other/unrelated')).toBe(tip);
}, LIMIT);

it('WSP-011/S12 Status does not take a ticket argument', async () => {
  const f = project();
  finish(f);
  const b = main(f);
  const out = await f.spec(['merge', '--status', FIRST]);
  expect(out).toMatchObject({ code: 2, stdout: '' });
  expect(out.stderr).toMatch(/^usage: spec merge --status/);
  expect(existsSync(f.lock)).toBe(false);
  expect(f.events()).toEqual([]);
  expect(main(f)).toBe(b);
  noCandidate(f);

  const other = tempDir('spec-merge-no-repo-');
  for (const dir of ['spec', 'tickets']) cpSync(join(f.root, dir), join(other, dir), { recursive: true });
  const noRepo = await cli(other, join(other, 'spec'), '', ['merge', '--status']);
  expect(noRepo.code).toBe(1);
  expect(noRepo.stdout + noRepo.stderr).toContain(`${realpathSync(other)} is not a git repository`);
  expect(noRepo.stdout).not.toBe(idle);
}, LIMIT);
