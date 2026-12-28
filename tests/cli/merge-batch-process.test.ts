import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  APP, FIRST, LIMIT, SECOND, checkout, g, gitAt, main, noCandidate, read, readMergeTicket,
  scratchRef, scratchTree, startCli, until, type Project,
} from './merge-candidate-fixture';
import { batch, expectChain, pair } from './merge-batch-scenarios';
import { quote, testRunClock } from './stage-selection-fixture';

const startBatch = (f: Project) => startCli(f, ['merge', FIRST, SECOND]);
const release = (f: Project) => { rmSync(join(f.scratch, 'hold-1'), { force: true }); };
const combined = { label: 'tests', app: 'ticket app\n', plan: 'second ticket plan\n' };

it('WSP-013/S2 The base moves once, to the tested commit', async () => {
  const { f, tips, base } = pair();
  f.state('hold-1');
  const startingLog = g(f.repo, 'reflog', 'show', '--format=%H', 'main');
  const running = startBatch(f);
  let tested: string;
  try {
    const gate = await until(() => f.events()[0], running.done, 'the tests reached the paused candidate');
    expect.soft(gate).toMatchObject(combined);
    tested = gate.head;
    const status = await f.spec(['merge', '--status']);
    expect(status.code, status.stderr).toBe(0);
    expect(status.stdout).toMatch(/^merge running: TASK-101, tests since \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\n$/);
    expect(main(f)).toBe(base);
    expect(checkout(f)).toBe(base);
    expect(read(f.root, APP)).toBe('base app\n');
  } finally {
    release(f);
    await running.done;
  }

  const out = await running.done;
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expectChain(f, base, tips);
  expect.soft(main(f)).toBe(tested);
  expect(g(f.repo, 'reflog', 'show', '--format=%H', 'main')).toBe(`${tested}\n${startingLog}`);
}, LIMIT);

it('WSP-013/S6 An interrupted batch lands nothing', async () => {
  const { f, base } = pair();
  f.state('hold-1');
  const running = startBatch(f);
  try {
    const gate = await until(() => f.events()[0], running.done, 'the batch reached the tests step');
    expect.soft(gate).toMatchObject(combined);
    expect(running.child.kill('SIGTERM')).toBe(true);
    const out = await running.done;
    expect(out.code).not.toBe(0);
    expect(out.stdout).not.toMatch(/^TASK-10[12]: merged/m);
    expect(out.stderr).not.toContain('merging one at a time');
    expect(f.events()).toHaveLength(1);
    expect(main(f)).toBe(base);
    for (const id of [FIRST, SECOND]) expect(readMergeTicket(f.repo, id).status).toBe('done');
    noCandidate(f);
    expect(existsSync(f.lock)).toBe(false);
  } finally {
    release(f);
    await running.done;
  }
}, LIMIT);

it('WSP-013/S17 The next merge clears what a killed batch left', async () => {
  const { f, base, tips } = pair();
  f.state('hold-1');
  const pidFile = join(f.scratch, 'runner-pid');
  f.state('action-1.sh', `printf '%s\\n' "$PPID" > ${quote(pidFile)}\n`);
  const running = startBatch(f);
  const owner = running.child.pid ?? 0;
  const temp = scratchTree(f, FIRST, owner);
  const ref = scratchRef(FIRST, owner);
  try {
    const gate = await until(() => f.events()[0], running.done, 'the batch reached the tests step');
    const pid = await until(() => {
      const value = existsSync(pidFile) ? read(f.scratch, 'runner-pid').trim() : '';
      return /^[1-9]\d*$/.test(value) ? value : undefined;
    }, running.done, 'the paused runner recorded its process ID');
    expect.soft(gate).toMatchObject({ ...combined, cwd: temp });
    expect(running.child.kill('SIGKILL')).toBe(true);
    expect((await running.done).code).toBeNull();
    release(f);
    await until(() => {
      const state = spawnSync('ps', ['-p', pid, '-o', 'stat='], { encoding: 'utf8' });
      return state.status === 1 || state.stdout.trim().startsWith('Z') ? true : undefined;
    }, new Promise(() => {}), 'the orphaned test runner stopped using the worktree');
    expect(main(f)).toBe(base);
    expect(existsSync(temp)).toBe(true);
    expect(g(f.repo, 'rev-parse', ref)).toBe(gate.head);
    expect(read(f.repo, '.git/spec/merge.lock')).toMatch(new RegExp(`^${owner} `));

    const inspected = join(f.scratch, 'lsof.args');
    f.state('bin/lsof', `#!/bin/sh\nprintf '%s\\n' "$@" > ${quote(inspected)}\nexit 1\n`);
    chmodSync(join(f.scratch, 'bin/lsof'), 0o755);
    vi.stubEnv('PATH', `${join(f.scratch, 'bin')}:${process.env.PATH ?? '/usr/bin:/bin'}`);
    f.state('action-2.sh', `set -e\ntest ! -e ${quote(temp)}\n`
      + `if git -C "$1" show-ref --verify --quiet ${quote(ref)}; then exit 1; fi\n`
      + `if grep -q '^${owner} ' "$1/.git/spec/merge.lock"; then exit 1; fi\n`);

    const out = await batch(f, FIRST, SECOND);

    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(read(f.scratch, 'lsof.args')).toBe(`+D\n${temp}\n`);
    expect(f.events().slice(1)).toMatchObject([{ ...combined, head: main(f) }]);
    expectChain(f, base, tips);
    expect(gitAt(f.repo, 'show-ref', '--verify', '--quiet', ref).status).toBe(1);
    expect(existsSync(temp)).toBe(false);
    expect(existsSync(f.lock)).toBe(false);
  } finally {
    release(f);
    await running.done;
    vi.unstubAllEnvs();
  }
}, LIMIT);

it('WSP-013/S29 A second merge waits for the whole batch', async () => {
  const { f, base } = pair();
  f.state('hold-1');
  const running = startBatch(f);
  let stopClock: (() => void) | undefined;
  let waiter: ReturnType<Project['spec']> | undefined;
  let notices = '';
  try {
    const gate = await until(() => f.events()[0], running.done, 'the holder reached the tests step');
    expect.soft(gate).toMatchObject(combined);
    stopClock = testRunClock();
    waiter = f.spec(['merge', SECOND], { stderr(s) { notices += s; } });
    await until(() => vi.getTimerCount() > 0 ? true : undefined, waiter, 'the second merge began to wait for the lock');
    await vi.advanceTimersByTimeAsync(61_000);
    expect(notices).toMatch(/^TASK-102: waiting for merge lock held by TASK-101 \(\d+s\)$/m);
    expect(main(f)).toBe(base);
    expect(f.events()).toHaveLength(1);
  } finally {
    release(f);
    await running.done;
    if (waiter) await vi.advanceTimersByTimeAsync(1_000);
    stopClock?.();
  }

  const holder = await running.done;
  expect(holder.code, holder.stdout + holder.stderr).toBe(0);
  const waiting = await waiter;
  expect(waiting.code).toBe(1);
  expect(waiting.stdout).toBe('TASK-102: not merged, ticket/TASK-102 is already merged into main\n');
  expect(f.events()).toHaveLength(1);
}, LIMIT);
