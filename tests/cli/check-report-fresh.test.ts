// PIP-066 S8–S11: `--fresh` repeats every required test run, discards kept evidence before running, and never lets a concurrent check reuse an in-progress run.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { REPO, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { buildStage, cleanupAll, lines, safeJson } from './build-lane-fixture';
import { withRunLimit } from './early-run-fixture';
import {
  append, cli, message, passed, put, selectionFixture, start, waitFor, TASK, TIMEOUT, type Selection,
} from './stage-selection-fixture';

afterAll(cleanupAll);

const T1 = '2026-12-26T09:00:00.000Z';
const T3 = '2026-12-26T10:00:00.000Z';
const REUSE_T3 = `tests: reused the test run made at ${T3} on this tree`;
const RUNNING = 'tests: running the test command';
const PROOF = 'tests: running the proof run on the code before the build';
const WAITING = 'waiting for a test run to finish';
const REUSED = /^tests: reused/m;
const TSX = join(REPO, 'node_modules/tsx/dist/cli.mjs');
const MAIN = join(REPO, 'src/cli/main.ts');
const body = (title: string) => JSON.stringify({ testResults: [{ assertionResults: [passed(title)] }] });

async function taskStage(opts: Parameters<typeof selectionFixture>[0] = {}): Promise<Selection> {
  const f = selectionFixture({ select: false, ...opts });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Implementer change.\n');
  return f;
}

const checkTask = (f: Selection, now: string, ...extra: string[]) =>
  cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK, ...extra], {}, undefined, now);

interface Spawned {
  child: ReturnType<typeof spawn>;
  done: Promise<{ code: number | null; stdout: string; stderr: string }>;
  readonly stderr: string;
}

function spawnCheck(repo: string, env: NodeJS.ProcessEnv, ...argv: string[]): Spawned {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete childEnv['SPEC_ROOT'];
  delete childEnv['CLAUDE_PROJECT_DIR'];
  delete childEnv['SPEC_CLI_DELEGATED'];
  delete childEnv['SPEC_PLUGIN_VERSION'];
  const child = trackChild(spawn(process.execPath, [TSX, MAIN, ...argv, '--root', join(repo, 'spec')], {
    cwd: repo, env: testGitEnv(childEnv), stdio: ['ignore', 'pipe', 'pipe'],
  }));
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => { resolve({ code, stdout, stderr }); });
  });
  return { child, done, get stderr() { return stderr; } };
}

it('PIP-066/S8 --fresh runs the tests again', async () => {
  const f = await taskStage();
  const first = await checkTask(f, T1);
  expect(first.code, first.stderr).toBe(0);
  expect(f.calls()).toHaveLength(1);

  const fresh = await checkTask(f, T3, '--fresh');
  expect(fresh.code, fresh.stderr).toBe(0);
  expect(f.calls()).toHaveLength(2);
  expect(fresh.stderr).not.toMatch(REUSED);

  const next = await checkTask(f, T3);
  expect(next.code, next.stderr).toBe(0);
  expect(f.calls()).toHaveLength(2);
  expect(next.stderr.split('\n')[0]).toBe(REUSE_T3);
}, TIMEOUT);

it('PIP-066/S9 --fresh also makes the proof again', async () => {
  const c = await buildStage('pip-066-s9');
  const first = await c.check();
  expect(first.code, first.stderr).toBe(0);
  expect(c.runCount()).toBe(2);

  const out = await c.fx.spec(c.implementer(), 'check-report', 'implementer', c.id, '--fresh', '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  expect(safeJson<{ ok: boolean }>(out.stdout)?.ok).toBe(true);
  expect(c.runCount()).toBe(4);
  expect(lines(out.stderr, 'tests: running ')).toEqual([RUNNING, PROOF]);
  expect(out.stderr).not.toMatch(REUSED);
}, 240_000);

it('PIP-066/S10 A fresh run without results leaves nothing to reuse', async () => {
  // Case 1: stopped with Ctrl-C (SIGINT) while the test command is running.
  const interrupted = await taskStage();
  const reportFile = join(interrupted.scratch, 'report.md');
  writeFileSync(reportFile, message('implementer'));
  const first = await checkTask(interrupted, T1);
  expect(first.code, first.stderr).toBe(0);
  expect(existsSync(interrupted.kept(TASK))).toBe(true);

  const gate = join(interrupted.scratch, 'full-gate');
  put(interrupted.scratch, 'full-gate', '');
  const running = spawnCheck(interrupted.fx.repo, {}, 'check-report', 'implementer', TASK, '--fresh', '--report-file', reportFile);
  try {
    await waitFor(() => interrupted.calls().length === 2, running.done, 'the --fresh test command started', 30_000);
    running.child.kill('SIGINT');
    await running.done;
  } finally {
    rmSync(gate, { force: true });
    await running.done.catch(() => undefined);
  }
  expect(existsSync(interrupted.kept(TASK))).toBe(false);
  const afterInterrupt = await checkTask(interrupted, T3);
  expect(afterInterrupt.code, afterInterrupt.stderr).toBe(0);
  expect(interrupted.calls()).toHaveLength(3);
  expect(afterInterrupt.stderr).not.toMatch(REUSED);

  // Case 2: test command and timeout retry both time out.
  const timed = await taskStage({ configure(cfg) { cfg.flakyRerun = false; } });
  const initial = await checkTask(timed, T1);
  expect(initial.code, initial.stderr).toBe(0);
  expect(existsSync(timed.kept(TASK))).toBe(true);

  timed.sequence('full',
    { body: body('discard first timeout'), code: 0, timeout: true },
    { body: body('discard retry timeout'), code: 0, timeout: true });
  const ready = join(timed.scratch, 'timeout-ready');
  const timedOutRuns = () => existsSync(ready) ? readFileSync(ready, 'utf8').split('\n').length - 1 : 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  const freshOut = await withRunLimit('2000', async () => {
    const check = checkTask(timed, T3, '--fresh');
    try {
      await waitFor(() => timedOutRuns() >= 1, check, 'the first fresh command reached its timeout stall');
      await vi.advanceTimersByTimeAsync(2000);
      await waitFor(() => timedOutRuns() >= 2, check, 'the retry reached its timeout stall');
      await vi.advanceTimersByTimeAsync(2000);
      return await check;
    } finally {
      vi.useRealTimers();
    }
  });
  expect(freshOut.code, freshOut.stderr).toBe(1);
  expect(existsSync(timed.kept(TASK))).toBe(false);

  const afterTimeout = await checkTask(timed, T3);
  expect(afterTimeout.code, afterTimeout.stderr).toBe(0);
  expect(timed.calls()).toHaveLength(4);
  expect(afterTimeout.stderr).not.toMatch(REUSED);
}, 240_000);

it('PIP-066/S11 A check never reuses a run still in progress', async () => {
  const f = await taskStage({ configure(cfg) { cfg.maxTestRuns = 1; } });
  const reportFile = join(f.scratch, 'report.md');
  writeFileSync(reportFile, message('implementer'));
  const first = await checkTask(f, T1);
  expect(first.code, first.stderr).toBe(0);
  expect(f.calls()).toHaveLength(1);

  const env = { SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '50', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' };
  const gate = join(f.scratch, 'full-gate');
  put(f.scratch, 'full-gate', '');
  const fresh = spawnCheck(f.fx.repo, env, 'check-report', 'implementer', TASK, '--fresh', '--report-file', reportFile);
  let second: Spawned | undefined;
  try {
    await waitFor(() => f.calls().length === 2, fresh.done, 'the --fresh check started its test command', 30_000);
    second = spawnCheck(f.fx.repo, env, 'check-report', 'implementer', TASK, '--report-file', reportFile);
    const waiting = second;
    await waitFor(() => waiting.stderr.includes(WAITING), waiting.done, 'the second check waited for the turn', 30_000);
  } finally {
    rmSync(gate, { force: true });
  }
  const [freshDone, secondDone] = await Promise.all([fresh.done, second.done]);
  expect(freshDone.code, freshDone.stderr).toBe(0);
  expect(secondDone.code, secondDone.stderr).toBe(0);
  expect(secondDone.stderr).toContain(WAITING);
  expect(secondDone.stderr).not.toMatch(REUSED);
  expect(f.calls()).toHaveLength(3);
}, 240_000);
