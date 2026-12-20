import { existsSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { REPO, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { preSettingsBundle } from '../pinned-cli';
import { writeLocalConfig } from './config-set-helpers';
import { cli, config, gitOk, selectionFixture, setTicket, TIMEOUT, waitFor } from './stage-selection-fixture';
import { childLoad, loadClock, loadLines, loadNotice, loadPoll, testTimingLines, virtualLoad } from './test-load-fixture';

const PASS = 'PRV-001/S1 Streams tokens';
const noConfig = 'config.json has no testCommand\n';
const deadline = (seconds: number) => `load wait limit reached after ${seconds}s; starting tests anyway`;
const test = (repo: string, stderr?: (s: string) => void) => cli(repo, 'spec', '', ['test', '--format', 'json'], {}, stderr);
const loadKeys = ['max1m', 'max5m', 'maxWaitSeconds'] as const;

it('FMT-002/S28 Load wait settings are optional and nonnegative', async () => {
  const f = selectionFixture({ select: false });
  const dir = f.fx.repo;
  setTicket(dir, 'BUG-302', (body) => body.replace(/^violates: \[\]$/m, 'violates: [PRV-002/S3]'));
  const lint = () => f.fx.spec('', 'lint', '--format', 'json');
  expect((await lint()).code).toBe(0);
  const subsets = Array.from({ length: 8 }, (_, mask) =>
    Object.fromEntries(loadKeys.flatMap((key, index) => mask & (1 << index) ? [[key, (index + 1) * 0.25]] : [])));
  for (const settings of [...subsets, { max1m: 0, max5m: 0, maxWaitSeconds: 0 }]) {
    config(dir, (cfg) => { cfg.testLoad = settings; });
    const out = await lint();
    expect(out.code, JSON.stringify(settings) + '\n' + out.stdout + out.stderr).toBe(0);
  }

  const bad: [unknown, string][] = [
    [null, 'testLoad'], [[], 'testLoad'], ['high', 'testLoad'],
    [{ max15m: 5 }, 'max15m'],
    ...loadKeys.flatMap((key): [unknown, string][] => [-1, '3.5', null, 'numeric overflow'].map((value) => [{ [key]: value }, key])),
  ];
  const file = join(dir, 'spec/config.json');
  const stop = virtualLoad(() => [10, 9, 8]);
  try {
    for (const [settings, key] of bad) {
      config(dir, (cfg) => { cfg.testLoad = settings; });
      writeFileSync(file, readFileSync(file, 'utf8').replace('"numeric overflow"', '1e309'));
      const out = await lint();
      expect(out.code, out.stdout + out.stderr).toBe(1);
      const findings = (JSON.parse(out.stdout) as { findings: { rule: string; message: string }[] }).findings;
      expect(findings.some((finding) => finding.rule === 'L001' && finding.message.includes(key)), out.stdout).toBe(true);
      const refused = await f.fx.spec('', 'test');
      expect(refused.code).toBe(1);
      expect(refused.stderr).toBe(noConfig);
      expect(existsSync(join(dir, '.git/spec-test-runs'))).toBe(false);
      expect(f.calls()).toEqual([]);
    }
  } finally {
    stop();
  }

  const oldCli = join(f.scratch, 'old-spec.cjs');
  writeFileSync(oldCli, preSettingsBundle());
  const oldLint = () => spawnSync(process.execPath, [oldCli, 'lint', '--root', join(dir, 'spec')], {
    cwd: dir, encoding: 'utf8', env: testGitEnv({ ...process.env, SPEC_CLI_DELEGATED: '1' }),
  });
  config(dir, (cfg) => { cfg.testLoad = { max1m: 3.5 }; });
  const old = oldLint();
  expect(old.status, old.stdout + old.stderr).toBe(1);
  expect(old.stdout + old.stderr).toMatch(/L001[^\n]*testLoad/);
  config(dir, (cfg) => { delete cfg.testLoad; });
  const legacy = oldLint();
  expect(legacy.status, legacy.stdout + legacy.stderr).toBe(0);
}, TIMEOUT);

it('PIP-009/S31 Wait for load while holding the test turn', async () => {
  for (const local of [false, true]) {
    const thresholds = { max1m: 3.5, max5m: 4.5 };
    const f = selectionFixture({ select: false, configure(cfg) {
      cfg.testLoad = local ? { max1m: 3.5, max5m: 6 } : thresholds;
    } });
    const repo = f.fx.repo;
    if (local) writeLocalConfig(repo, { testLoad: thresholds });
    const second = tempDir('spec-load-turn-waiter-');
    gitOk(f.fx, 'worktree', 'add', '-q', '--detach', second, 'HEAD');
    config(second, (cfg) => { delete cfg.testLoad; });
    const turn = join(realpathSync(repo), '.git/spec-test-runs', String(process.pid));
    const clock = loadClock();
    const epoch = Date.now();
    const samples: number[] = [];
    const stop = virtualLoad(() => {
      const ms = Date.now() - epoch;
      samples.push(ms);
      if (ms < 45_000) return [6, 4, 0];
      if (ms < 60_000) return [3, 5.25, 0];
      return ms < 75_000 ? [3, 5, 0] : [3.5, 4.5, 0];
    });
    let doneWaiting = false;
    let stderr = '';
    let secondErr = '';
    let secondOut = '';
    let waiter: ReturnType<typeof spawn> | undefined;
    let waiterClosed: Promise<number | null> = Promise.resolve(null);
    vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '2000');
    const first = cli(repo, 'spec', '', ['test'], {}, (s) => { stderr += s; });
    try {
      await waitFor(() => samples.length > 0 && vi.getTimerCount() > 0, first, 'the first run is waiting for load after sampling');
      expect(existsSync(turn)).toBe(true);
      const inode = statSync(turn).ino;
      // A run never waits on its own turn record, so the waiting run is a separate process, as in two worktrees.
      const child = trackChild(spawn(process.execPath, [
        '--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts'),
        '--root', join(second, 'spec'), 'test',
      ], { cwd: second, env: { ...process.env, ...childLoad([0, 0, 0]).env }, stdio: ['ignore', 'pipe', 'pipe'] }));
      waiter = child;
      child.stdout.setEncoding('utf8').on('data', (s: string) => { secondOut += s; });
      child.stderr.setEncoding('utf8').on('data', (s: string) => { secondErr += s; });
      waiterClosed = new Promise((resolve) => { child.once('exit', (code) => { resolve(code); }); });
      await waitFor(() => secondErr.includes(`(pid ${process.pid})\n`), waiterClosed, 'second worktree waits for the holder');
      expect(secondErr.split('\n')[0]).toBe(`spec test: waiting for a test run to finish: "spec test" in the main checkout (pid ${process.pid})`);
      await vi.advanceTimersByTimeAsync(59_999);
      expect([...new Set(samples)]).toEqual([0, 15_000, 30_000, 45_000]);
      expect(loadLines(stderr)).toEqual([]);
      expect(f.calls()).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(loadLines(stderr)).toEqual(['waiting for load 3.00/5.00 to fall below 3.5/4.5 (60s waited)']);
      expect(f.calls()).toEqual([]);
      expect(statSync(turn).ino).toBe(inode);
      await vi.advanceTimersByTimeAsync(15_000);
      const out = await first;
      expect(out.code, stderr + out.stderr).toBe(0);
      expect(out.stdout).toBe(`PASS ${PASS}\n1 passed, 0 failed, 0 skipped (exit 0)\n`);
      // The waiter is a separate process, so once the turn is free it may already have run its own call.
      expect(f.calls().filter(({ cwd }) => cwd === realpathSync(repo)).map(({ timeoutMs }) => timeoutMs)).toEqual(['2000']);
      if (local) expect(testTimingLines(stderr + out.stderr)[0]).toContain('; maxTestRuns=1 maxWorkers=off testLoad=3.5/4.5');
      await vi.advanceTimersByTimeAsync(100);
      expect(await waiterClosed, secondErr + secondOut).toBe(0);
      doneWaiting = true;
      expect(f.calls().map(({ cwd }) => cwd)).toEqual([realpathSync(repo), realpathSync(second)]);
      expect(existsSync(turn)).toBe(false);
    } finally {
      if (!doneWaiting) {
        await vi.advanceTimersByTimeAsync(Math.max(100, 75_100 - (Date.now() - epoch)));
        await first;
        await vi.advanceTimersByTimeAsync(100);
      }
      if (waiter && waiter.exitCode === null && waiter.signalCode === null) waiter.kill('SIGTERM');
      await waiterClosed;
      stop();
      clock();
      vi.unstubAllEnvs();
      gitOk(f.fx, 'worktree', 'remove', '--force', second);
    }
  }

  const f = selectionFixture({ select: false, configure(cfg) { cfg.testLoad = { max1m: 3.5, max5m: 4.5 }; } });
  const repo = f.fx.repo;
  const second = tempDir('spec-load-interrupt-waiter-');
  gitOk(f.fx, 'worktree', 'add', '-q', '--detach', second, 'HEAD');
  config(second, (cfg) => { delete cfg.testLoad; });
  const host = childLoad([6, 4, 0]);
  // The CLI re-raises the signal after cleanup, so this case runs outside the Vitest worker.
  const holder = trackChild(spawn(process.execPath, [
    '--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'), join(REPO, 'src/cli/main.ts'),
    '--root', join(repo, 'spec'), 'test',
  ], {
    cwd: repo, env: { ...process.env, ...host.env, [loadPoll]: '50', [loadNotice]: '50' }, stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const turn = join(realpathSync(repo), '.git/spec-test-runs', String(holder.pid));
  let stdout = '';
  let stderr = '';
  holder.stdout.setEncoding('utf8').on('data', (s: string) => { stdout += s; });
  holder.stderr.setEncoding('utf8').on('data', (s: string) => { stderr += s; });
  const stopped = new Promise<void>((resolve) => { holder.once('close', () => { resolve(); }); });
  let waiter: ReturnType<typeof cli> | undefined;
  try {
    await waitFor(() => loadLines(stderr).length > 0, stopped, 'the holder is waiting for load');
    expect(existsSync(turn)).toBe(true);
    let waiterErr = '';
    waiter = cli(second, 'spec', '', ['test'], {}, (s) => { waiterErr += s; });
    await waitFor(() => waiterErr.includes('waiting for a test run to finish'), waiter, 'another worktree waits for the holder');
    expect(f.calls()).toEqual([]);
    holder.kill('SIGINT');
    await stopped;
    expect(stdout).toBe('');
    expect(testTimingLines(stderr)).toEqual([]);
    expect(existsSync(turn)).toBe(false);
    expect((await waiter).code).toBe(0);
    expect(f.calls().map(({ cwd }) => cwd)).toEqual([realpathSync(second)]);
  } finally {
    if (holder.exitCode === null && holder.signalCode === null) holder.kill('SIGTERM');
    await stopped;
    await waiter;
    gitOk(f.fx, 'worktree', 'remove', '--force', second);
  }
}, TIMEOUT);

it('PIP-009/S32 The load wait ends at its cap and is opt-in', async () => {
  const f = selectionFixture({ select: false });
  const repo = f.fx.repo;
  for (const [seconds, dropsAtDeadline] of [[65, false], [3600, false], [60, false], [65, true]] as const) {
    config(repo, (cfg) => { cfg.testLoad = { max5m: 4.5, ...(seconds === 3600 ? {} : { maxWaitSeconds: seconds }) }; });
    const clock = loadClock();
    const epoch = Date.now();
    const samples: number[] = [];
    const stop = virtualLoad(() => {
      const ms = Date.now() - epoch;
      samples.push(ms);
      return [8, dropsAtDeadline && ms >= 65_000 ? 4.5 : 5, 99];
    });
    let stderr = '';
    const before = f.calls().length;
    const running = test(repo, (s) => { stderr += s; });
    try {
      await waitFor(() => samples.length > 0 && vi.getTimerCount() > 0, running, 'the over-threshold five-minute load starts a wait');
      await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
      expect(f.calls().length).toBe(before);
      const notices = Array.from({ length: Math.floor((seconds - 1) / 60) }, (_, i) =>
        `waiting for load 8.00/5.00 to fall below off/4.5 (${(i + 1) * 60}s waited)`);
      expect(loadLines(stderr)).toEqual(notices);
      await vi.advanceTimersByTimeAsync(1);
      const out = await running;
      expect(out.code, stderr + out.stderr).toBe(0);
      expect(loadLines(stderr + out.stderr)).toEqual(dropsAtDeadline ? notices : [...notices, deadline(seconds)]);
      expect([...new Set(samples)]).toEqual([
        ...Array.from({ length: Math.ceil(seconds / 15) }, (_, i) => i * 15_000), seconds * 1000,
      ]);
      expect(f.calls().length).toBe(before + 1);
    } finally {
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(seconds * 1000);
      await running;
      stop();
      clock();
    }
  }

  for (const [poll, notice, pollFast, noticeFast] of [
    ['50', '50', true, true], ['50', '0', true, false], ['0', '50', false, true],
    ['0', '0', false, false], ['-50', '+50', false, false], [' 50', '50 ', false, false],
    ['50.0', '5e1', false, false], ['0x32', '50ms', false, false], ['15000', '60000', false, false],
    ['15001', '60001', false, false],
  ] as const) {
    config(repo, (cfg) => { cfg.testLoad = { max5m: 4.5, maxWaitSeconds: 0.175 }; });
    vi.stubEnv(loadPoll, poll);
    vi.stubEnv(loadNotice, notice);
    const clock = loadClock();
    const epoch = Date.now();
    const samples: number[] = [];
    const stop = virtualLoad(() => { samples.push(Date.now() - epoch); return [1, 5, 99]; });
    let stderr = '';
    const running = test(repo, (s) => { stderr += s; });
    try {
      await waitFor(() => samples.length > 0 && vi.getTimerCount() > 0, running, 'interval case begins a load wait');
      await vi.advanceTimersByTimeAsync(174);
      expect([...new Set(samples)]).toEqual(pollFast ? [0, 50, 100, 150] : [0]);
      const noticeLine = 'waiting for load 1.00/5.00 to fall below off/4.5 (0s waited)';
      expect(loadLines(stderr)).toEqual(noticeFast ? [noticeLine, noticeLine, noticeLine] : []);
      await vi.advanceTimersByTimeAsync(1);
      const out = await running;
      expect(out.code, out.stderr).toBe(0);
      expect(loadLines(stderr + out.stderr).at(-1)).toBe(deadline(0));
    } finally {
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(175);
      await running;
      stop();
      clock();
      vi.unstubAllEnvs();
    }
  }

  for (const [settings, fiveMinute, platform] of [
    [{ max5m: 4.5, maxWaitSeconds: 0 }, 5, 'darwin'],
    [{ maxWaitSeconds: 65 }, 5, 'darwin'],
    [{ max5m: 4.5 }, 4, 'darwin'],
    [{ max5m: 4.5 }, 5, 'win32'],
  ] as const) {
    config(repo, (cfg) => { cfg.testLoad = settings; });
    const stop = virtualLoad(() => [8, fiveMinute, 99], platform);
    const before = f.calls().length;
    const clock = loadClock();
    const running = test(repo);
    try {
      await waitFor(() => f.calls().length === before + 1, running, 'disabled, satisfied or unavailable loads do not delay the command');
      const out = await running;
      expect(out.code, out.stderr).toBe(0);
      expect(loadLines(out.stderr)).toEqual([]);
    } finally {
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(3_600_000);
      stop();
      clock();
      await running;
    }
  }
}, TIMEOUT);

interface LoadRun {
  startLoad?: number[] | null;
  endLoad?: number[] | null;
  loadWaitSeconds?: number;
  elapsedSeconds?: number;
  limitSeconds?: number;
  exitCode: number | null;
  error: string | null;
  tests: { name: string; status: string }[];
}
const parsedRun = (out: { stdout: string }) => JSON.parse(out.stdout) as LoadRun;

it('PIP-034/S15 A run records its start load, end load and wait', async () => {
  const f = selectionFixture({ select: false });
  const repo = f.fx.repo;
  const hold = join(f.scratch, 'full-gate');
  for (const [settings, platform, mode] of [
    [{ max1m: 3.5, max5m: 4.5 }, 'darwin', 'normal'],
    [{ max1m: 3.5, max5m: 4.5 }, 'darwin', 'no report'],
    [undefined, 'darwin', 'normal'],
    [{ max1m: 3.5 }, 'win32', 'normal'],
    [{ max1m: 0, max5m: 0 }, 'darwin', 'zero'],
  ] as const) {
    config(repo, (cfg) => {
      if (settings) cfg.testLoad = settings;
      else delete cfg.testLoad;
    });
    const waits = settings?.max5m === 4.5;
    const clock = loadClock();
    const epoch = Date.now();
    let end = false;
    let sampled = false;
    const stop = virtualLoad(() => {
      sampled = true;
      if (mode === 'zero') return [0, 0, 0];
      if (end) return [5, 6, 7];
      return waits && Date.now() - epoch < 30_000 ? [7, 8, 9] : [3, 4, 99];
    }, platform);
    const before = f.calls().length;
    f.results('full', [{ title: PASS, status: 'passed' }], mode === 'no report' ? { report: 'none' } : {});
    writeFileSync(hold, '');
    const running = test(repo);
    try {
      if (waits) {
        await waitFor(() => sampled && vi.getTimerCount() > 0, running, 'the run is waiting for load');
        await vi.advanceTimersByTimeAsync(30_000);
      }
      await waitFor(() => f.calls().length === before + 1, running, 'test command running after the load wait');
      expect(f.calls().at(-1)?.timeoutMs).toBe('600000');
      await vi.advanceTimersByTimeAsync(4_000);
      end = true;
      rmSync(hold);
      const out = await running;
      expect(out.code, out.stderr).toBe(mode === 'no report' ? 1 : 0);
      const result = parsedRun(out);
      expect(result.exitCode).toBe(0);
      expect(result.tests).toEqual(mode === 'no report' ? [] : [{ name: PASS, status: 'passed' }]);
      expect(result.error).toBe(mode === 'no report' ? 'the test command wrote no report to {report}' : null);
      expect(result.startLoad).toEqual(platform === 'win32' ? null : mode === 'zero' ? [0, 0] : [3, 4]);
      expect(result.endLoad).toEqual(platform === 'win32' ? null : mode === 'zero' ? [0, 0] : [5, 6]);
      expect(result.loadWaitSeconds).toBe(waits ? 30 : 0);
      expect(result.elapsedSeconds).toBe(4);
      expect(result.limitSeconds).toBe(600);
      expect(testTimingLines(out.stderr)).toEqual(['ran 4s of a 600s limit']);
    } finally {
      rmSync(hold, { force: true });
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(Math.max(0, 30_000 - (Date.now() - epoch)));
      await running;
      stop();
      clock();
    }
  }

  config(repo, (cfg) => {
    cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 30 };
    cfg.testCommand = 'exec ' + f.full;
  });
  const clock = loadClock();
  const turn = join(realpathSync(repo), '.git/spec-test-runs', String(process.pid));
  const retryHold = join(f.scratch, 'retry-hold');
  const body = (title: string) => JSON.stringify({ testResults: [{ assertionResults: [{ title, status: 'passed' }] }] });
  f.sequence('full', { body: body('discard this timely write'), code: 0, timeout: true },
    { body: body('finished retry'), code: 0, hold: 'retry-hold' });
  writeFileSync(retryHold, '');
  const before = f.calls().length;
  let sample: [number, number, number] = [7, 4, 0];
  const samples: number[] = [];
  const stop = virtualLoad(() => {
    samples.push(sample[0]);
    return sample;
  });
  vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '2000');
  let stderr = '';
  const running = test(repo, (s) => { stderr += s; });
  try {
    await waitFor(() => samples.length > 0 && vi.getTimerCount() > 0, running, 'first attempt waits for high load');
    sample = [3, 4, 0];
    await vi.advanceTimersByTimeAsync(15_000);
    await waitFor(() => existsSync(join(f.scratch, 'timeout-ready')), running, 'first attempt wrote a partial report and is now waiting to time out');
    const inode = statSync(turn).ino;
    sample = [8, 6, 0];
    await vi.advanceTimersByTimeAsync(2000);
    // Let the OS reap the stopped runner before searching for the retry's load wait.
    await waitFor(() => stderr.includes('retrying once') && samples.includes(8) && vi.getTimerCount() > 0,
      running, 'the timeout retry samples high load and starts its own wait');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(f.calls().length).toBe(before + 1);
    expect(statSync(turn).ino).toBe(inode);
    await vi.advanceTimersByTimeAsync(1);
    await waitFor(() => f.calls().length === before + 2, running, 'retry begins after its own 30-second load cap');
    expect(statSync(turn).ino).toBe(inode);
    expect(f.calls().slice(before).map(({ timeoutMs }) => timeoutMs)).toEqual(['2000', '2000']);
    sample = [5, 6, 0];
    await vi.advanceTimersByTimeAsync(1000);
    rmSync(retryHold);
    const out = await running;
    expect(out.code, stderr + out.stderr).toBe(0);
    const result = parsedRun(out);
    expect(result.tests).toEqual([{ name: 'finished retry', status: 'passed' }]);
    expect(result.startLoad).toEqual([8, 6]);
    expect(result.endLoad).toEqual([5, 6]);
    expect(result.loadWaitSeconds).toBe(30);
    expect(result.elapsedSeconds).toBe(1);
    expect(result.limitSeconds).toBe(2);
    expect(loadLines(stderr + out.stderr)).toEqual([deadline(30)]);
  } finally {
    rmSync(retryHold, { force: true });
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(35_000);
    await running;
    stop();
    clock();
    vi.unstubAllEnvs();
  }
}, TIMEOUT);
