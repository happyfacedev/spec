import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { writeLocalConfig } from './config-set-helpers';
import { withRunLimit } from './early-run-fixture';
import { tree } from './next-waits-fixture';
import {
  PROP, PRV, SET, SMOKE, TASK, TIMEOUT, append, check, cli, commit, config, failed, message, names, passed, proposal, put,
  selectionFixture, start, tester, waitFor,
} from './stage-selection-fixture';
import { loadClock, loadLines, loadNotice, loadPoll, testTimingLines, virtualLoad } from './test-load-fixture';

const workerEnv = { SPEC_TEST_MAX_WORKERS: '6', VITEST_MAX_WORKERS: '6' };
const workers = { workers: '2', vitestWorkers: '2' };
const line = '; maxTestRuns=1 maxWorkers=2 testLoad=3.5/off';
const rows = (...tests: ReturnType<typeof passed>[]) => JSON.stringify({ testResults: [{ assertionResults: tests }] });
afterEach(() => { vi.unstubAllEnvs(); });

it('PIP-054/S2 The local load threshold waits before the required stage command', async () => {
  vi.stubEnv(loadPoll, '20');
  vi.stubEnv(loadNotice, '40');
  vi.stubEnv('SPEC_TEST_MAX_WORKERS', '6');
  const f = selectionFixture({ select: false, configure(cfg) { delete cfg.testLoad; } });
  const primary = f.fx.repo;
  const wt = tree(f.fx, TASK);
  await start(f, 'implementer', TASK, wt);
  config(wt, (cfg) => { cfg.testCommand = 'exit 47'; cfg.testLoad = { max1m: 99, maxWaitSeconds: 0 }; });
  commit(f.fx, 'Ticket supplies different test settings', wt);
  append(wt, 'src/app.ts', '\n// Work on the ticket\n');
  writeLocalConfig(primary, { maxWorkers: 2, testLoad: { max1m: 3.5 } });
  let reading: [number, number, number] = [8, 9, 0];
  const restore = virtualLoad(() => reading);
  let stderr = '';
  let finished = false;
  const checking = cli(wt, 'spec', message('implementer'), ['check-report', 'implementer', TASK],
    workerEnv, (chunk) => { stderr += chunk; });
  void checking.then(() => { finished = true; });
  try {
    await waitFor(() => finished || f.calls().length > 0 || loadLines(stderr).length > 0, checking, 'the report check reaches load wait or starts');
    expect.soft(f.calls()).toEqual([]);
    expect.soft(existsSync(join(primary, '.git/spec-test-runs', String(process.pid)))).toBe(true);
    expect.soft(loadLines(stderr)[0] ?? '').toContain('waiting for load 8.00/9.00 to fall below 3.5/off');
    expect.soft(f.calls()).toEqual([]);
    reading = [3.5, 9, 0];
    const checked = await checking;
    expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
    expect.soft(f.calls()).toMatchObject([{ ...workers, mode: 'full', cwd: realpathSync(wt) }]);
    expect.soft(testTimingLines(stderr + checked.stderr)[0]).toContain(line);
  } finally {
    reading = [0, 0, 0];
    await checking;
    restore();
  }

  rmSync(f.kept(TASK), { force: true });
  const before = f.calls().length;
  reading = [8, 9, 0];
  const high = virtualLoad(() => reading);
  let hookErr = '';
  const hook = cli(wt, 'spec', JSON.stringify({
    cwd: wt, hook_event_name: 'SubagentStop', last_assistant_message: message('implementer'),
  }), ['hook', 'claude-code', 'subagent-stop'], workerEnv, (chunk) => { hookErr += chunk; });
  let hookFinished = false;
  void hook.then(() => { hookFinished = true; });
  try {
    await waitFor(() => f.calls().length > before || hookFinished || loadLines(hookErr).length > 0, hook, 'the finish hook reaches its gate');
    expect.soft(f.calls().length, 'finish hooks skip the load wait').toBe(before + 1);
    reading = [0, 0, 0];
    const out = await hook;
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(loadLines(hookErr + out.stderr)).toEqual([]);
    expect.soft(f.calls().slice(before)).toMatchObject([{ ...workers, mode: 'full', cwd: realpathSync(wt) }]);
  } finally {
    reading = [0, 0, 0];
    await hook;
    high();
  }

  await checkProofWorkers();
  for (const timeout of [false, true]) await checkContinuationWorkers(timeout);
}, TIMEOUT);

async function checkProofWorkers() {
  const f = await proposal('implementer', { lane: 'build' });
  f.fx.apply('reference/PROP-201.tester.patch');
  f.fx.apply('reference/PROP-201.implementer.patch');
  put(f.scratch, 'use-proof', '');
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  f.results('selected', [passed(PRV)]);
  f.results('full', inventory.map(passed));
  f.results('proof', inventory.map((name) => name === PRV || name === SET ? failed(name) : passed(name)), { code: 1 });
  writeLocalConfig(f.fx.repo, { maxWorkers: 2 });
  const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4').replace('role: tester', 'role: implementer');
  const out = await check(f, 'implementer', PROP, input, workerEnv);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(f.modes().sort()).toEqual(['full', 'proof', 'selected']);
  expect.soft(f.calls()).toMatchObject(Array.from({ length: 3 }, () => workers));
}

async function checkContinuationWorkers(timeout: boolean) {
  const f = selectionFixture({ select: false });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Work on the ticket\n');
  writeLocalConfig(f.fx.repo, { maxWorkers: 2 });
  f.sequence('full', { body: rows(failed(SMOKE)), code: 1, timeout }, { body: rows(passed(SMOKE)), code: 0 });
  const clock = loadClock();
  const running = withRunLimit('2000', () => check(f, 'implementer', TASK, message('implementer'), workerEnv));
  try {
    if (timeout) {
      await waitFor(() => existsSync(join(f.scratch, 'timeout-ready')), running, 'the command has reached the timeout barrier');
      await vi.advanceTimersByTimeAsync(2000);
    }
    const out = await running;
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(f.calls()).toMatchObject([{ ...workers, mode: 'full' }, { ...workers, mode: 'full' }]);
    const timings = testTimingLines(out.stderr);
    expect.soft(timings).toHaveLength(2);
    for (const timing of timings) expect.soft(timing).toContain('; maxTestRuns=1 maxWorkers=2 testLoad=off/off');
    expect.soft(out.stderr).toContain(timeout ? 'retrying once' : 'failed, then passed on the rerun');
    expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
  } finally {
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(2000);
    await running;
    clock();
  }
}
