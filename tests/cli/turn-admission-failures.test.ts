import childProcess from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { g } from './merge-candidate-fixture';
import { emptyWait, limit, passed, suspended, turnFixture, waiting, type Request, type TurnFixture } from './ordered-turn-fixture';
import { cli, testRunClock, waitFor } from './stage-selection-fixture';
import { rejectLaunchTurns, TURN_PROBLEM, TURN_REJECTION, withRejectedLaunches } from './turn-rejection-fixture';

const root = (repo: string) => join(repo, 'spec');
const options = { testTimeout: 120, maxTestRuns: 1, testLoad: { max1m: 1, maxWaitSeconds: 0 } };
const problemLines = (stderr: string) => stderr.split('\n').filter((line) => /test command gave no results|tests fail/.test(line));

async function withFixture(work: (f: TurnFixture) => Promise<void>, extra = options) {
  const f = turnFixture(extra);
  try {
    await work(f);
  } finally {
    vi.unstubAllEnvs();
    await f.clean();
  }
}

it('PIP-039/S13 Repeated rejection of a newly taken turn ends the invocation', async () => {
  for (const format of ['json', 'text'] as const) {
    await withFixture(async (f) => {
      vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'original');
      f.finish('original'); // The old implementation reaches the fourth turn and starts.
      const turns = rejectLaunchTurns(f.repo, (count) => count < 3);
      try {
        const running = cli(f.repo, root(f.repo), '', ['test', '--format', format]);
        await waitFor(() => turns.rejections.length > 0, running, 'the first launch ownership check');
        await vi.advanceTimersByTimeAsync(0);
        expect.soft(turns.requests).toHaveLength(1);
        expect.soft(existsSync(turns.request)).toBe(false);
        if (format === 'json' && turns.requests.length === 1) {
          const peer = f.start('peer', ['test']);
          await waitFor(() => f.names().includes('start-peer-1'), peer.done, 'the peer starts during backoff');
          expect(f.holders()).toEqual([peer.pid]);
          f.finish('peer');
          await passed(peer);
        }

        vi.setSystemTime(Date.now() - 3_600_000);
        await vi.advanceTimersByTimeAsync(99);
        expect.soft(turns.requests).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect.soft(turns.requests).toHaveLength(2);
        vi.setSystemTime(Date.now() + 7_200_000);
        await vi.advanceTimersByTimeAsync(199);
        expect.soft(turns.requests).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        const out = await running;

        const requests = turns.requests.map(({ request }) => request);
        expect.soft(requests).toHaveLength(3);
        for (const request of requests) {
          expect.soft(request).toMatchObject({ pid: process.pid, command: 'spec test', ticket: null, location: 'main', maxTestRuns: 1 });
        }
        expect.soft(new Set(requests.map(({ requestId }) => requestId)).size).toBe(3);
        expect.soft(new Set(turns.rejections.map(({ id }) => id)).size).toBe(3);
        expect.soft(turns.requests.slice(1).map(({ at }, i) => at - (turns.rejections[i]?.at ?? NaN))).toEqual([100, 200]);
        expect.soft(f.names()).not.toContain('start-original-1');
        expect.soft([existsSync(turns.request), existsSync(turns.held)]).toEqual([false, false]);
        expect.soft(out.code, out.stderr).toBe(1);
        if (format === 'json') {
          expect.soft(JSON.parse(out.stdout)).toEqual({
            exitCode: null, tests: [], error: TURN_REJECTION, elapsedSeconds: 0, limitSeconds: 120,
            startLoad: null, endLoad: null, loadWaitSeconds: 0,
          });
        } else {
          expect.soft(out.stderr.split('\n')).toContain('spec test: ' + TURN_REJECTION);
        }
      } finally {
        turns.restore();
      }
    });
  }

  await withFixture(async (f) => {
    vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'cancelled');
    f.finish('cancelled');
    const listeners = process.listeners('SIGTERM');
    const kill = process.kill.bind(process);
    const send = vi.spyOn(process, 'kill').mockImplementation((pid, signal) =>
      pid === process.pid && signal === 'SIGTERM' ? true : kill(pid, signal));
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('test intercepted process exit'); });
    const turns = rejectLaunchTurns(f.repo, (count) => count === 0);
    try {
      const running = cli(f.repo, root(f.repo), '', ['test']);
      await waitFor(() => turns.rejections.length > 0, running, 'the launch check before cancellation');
      await vi.advanceTimersByTimeAsync(50);
      const interrupt = process.listeners('SIGTERM').find((listener) => !listeners.includes(listener));
      expect.soft(interrupt, 'the original run is still waiting for its replacement').toBeDefined();
      interrupt?.('SIGTERM');
      await vi.advanceTimersByTimeAsync(300);
      await running;
      expect.soft(exit).toHaveBeenCalled();
      expect.soft(turns.requests).toHaveLength(1);
      expect.soft(f.names()).toEqual([]);
      expect.soft([existsSync(turns.request), existsSync(turns.held)]).toEqual([false, false]);
    } finally {
      turns.restore();
      exit.mockRestore();
      send.mockRestore();
    }
  });

  await withFixture(async (f) => {
    vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'retry');
    f.finish('retry', 2);
    let retrying = false;
    const turns = rejectLaunchTurns(f.repo, (count) => count < (retrying ? 4 : 2));
    try {
      const running = cli(f.repo, root(f.repo), '', ['test', '--format', 'json']);
      await waitFor(() => turns.rejections.length > 0, running, 'the first rejected turn');
      await vi.advanceTimersByTimeAsync(300);
      await waitFor(() => f.names().includes('start-retry-1'), running, 'the third turn starts the first invocation');
      const first = JSON.parse(readFileSync(join(f.scratch, 'start-retry-1'), 'utf8')) as { limit: string };
      expect(first.limit).toBe('120000');
      expect.soft(turns.requests).toHaveLength(3);
      expect.soft(f.names()).toEqual(['start-retry-1']);
      // The timeout retry must replace the turn its first invocation carried over.
      rmSync(turns.held);
      retrying = true;
      await vi.advanceTimersByTimeAsync(120_000);
      await waitFor(() => turns.rejections.length >= 3, running, 'the retry reaches its own first rejected turn');
      await vi.advanceTimersByTimeAsync(300);
      const out = await running;
      expect.soft(turns.rejections).toHaveLength(4);
      expect.soft(turns.requests).toHaveLength(6);
      expect.soft(f.names()).toEqual(['start-retry-1', 'start-retry-2']);
      expect.soft(out.code, out.stderr).toBe(0);
      expect.soft([existsSync(turns.request), existsSync(turns.held)]).toEqual([false, false]);
    } finally {
      turns.restore();
    }
  });

  for (const command of ['check-report', 'advance'] as const) {
    await withFixture(async (f) => {
      vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'stage');
      f.finish('stage');
      const id = 'TASK-101';
      const stage = await f.stage(id);
      appendFileSync(join(stage.cwd, 'src/app.ts'), '\n// implementation change\n');
      const state = () => ({
        head: g(stage.cwd, 'rev-parse', 'HEAD'),
        status: g(stage.cwd, 'status', '--porcelain'),
        stash: g(stage.cwd, 'stash', 'list'),
        ticket: readFileSync(join(stage.cwd, 'tickets', id + '.md'), 'utf8'),
      });
      const before = state();
      const attempts = loadReportRefusals(f.repo, id, 'implementer');
      const out = await withRejectedLaunches(f.repo, () => command === 'check-report'
        ? cli(stage.cwd, root(stage.cwd), '', [...stage.args, '--format', 'json'])
        : cli(stage.cwd, root(stage.cwd), readFileSync(join(f.scratch, id + '-report.md'), 'utf8'), ['ticket', 'advance', id]));
      expect.soft(f.names()).toEqual([]);
      expect.soft(state()).toEqual(before);
      expect.soft(loadReportRefusals(f.repo, id, 'implementer')).toBe(attempts);
      if (command === 'check-report') {
        expect.soft(JSON.parse(out.stdout)).toMatchObject({ ok: false, problems: [TURN_PROBLEM] });
      } else {
        expect.soft(problemLines(out.stderr)).toEqual(['the check could not run: ' + TURN_PROBLEM]);
        expect.soft(out.code, out.stderr).toBe(3);
      }
    });
  }

  await withFixture(async (f) => {
    vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'load');
    f.finish('load');
    const turns = rejectLaunchTurns(f.repo, (count) => count < 3 && performance.now() >= 1_000, [8, 9, 10]);
    try {
      const running = cli(f.repo, root(f.repo), '', ['test', '--format', 'json']);
      await waitFor(() => existsSync(turns.held), running, 'the run holds a turn while waiting for load');
      await vi.advanceTimersByTimeAsync(1_300);
      const out = await running;
      expect.soft(out.code, out.stderr).toBe(1);
      expect.soft(JSON.parse(out.stdout)).toEqual({
        exitCode: null, tests: [], error: TURN_REJECTION, elapsedSeconds: 0, limitSeconds: 180,
        startLoad: null, endLoad: null, loadWaitSeconds: 1,
      });
    } finally {
      turns.restore();
    }
  }, { ...options, testTimeout: 180, testLoad: { max1m: 1, maxWaitSeconds: 1 } });
}, limit);

it('PIP-039/S14 An incomplete process check preserves the waiting order', async () => {
  await withFixture(async (f) => {
    const holder = f.start('holder', ['test']);
    await f.started('holder', holder);
    const earlier = f.start('earlier', ['test'], { stop: 'waiting for a test run to finish:' });
    const first = await waiting(f, earlier, { command: 'spec test', location: 'main' });
    await suspended(earlier);

    vi.stubEnv('SPEC_FIXTURE_TURN_NAME', 'later');
    vi.stubEnv('SPEC_TEST_RUN_NOTICE_INTERVAL_MS', '1');
    vi.stubEnv('SPEC_TEST_RUN_POLL_INTERVAL_MS', '15');
    const restoreClock = testRunClock({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
    const spawn = childProcess.spawnSync;
    const inspections: (number | undefined)[] = [];
    // The deadline with no output and with partial output, then a ps error, a nonzero exit and an output overflow.
    const incomplete: { code?: string; status: number | null; partial: boolean }[] = [
      { code: 'ETIMEDOUT', status: null, partial: false },
      { code: 'ETIMEDOUT', status: null, partial: true },
      { code: 'EAGAIN', status: null, partial: false },
      { status: 1, partial: true },
      { code: 'ENOBUFS', status: null, partial: true },
    ];
    const inspection = vi.spyOn(childProcess, 'spawnSync').mockImplementation((command, args, settings) => {
      if (command === '/bin/ps' && Array.isArray(args) && args.includes('ppid=')) {
        inspections.push(settings?.timeout);
        const outcome = incomplete[inspections.length - 1];
        if (outcome) {
          const { code, status, partial } = outcome;
          const stdout = partial ? `${earlier.pid} 1 T suspended\n` : '';
          const error = code ? Object.assign(new Error(`spawnSync /bin/ps ${code}`), { code }) : undefined;
          return { error, status, signal: code === 'ETIMEDOUT' || code === 'ENOBUFS' ? 'SIGTERM' : null, stdout, stderr: '', pid: 0, output: [null, stdout, ''] };
        }
      }
      return spawn(command, args, settings);
    });
    syncBuiltinESMExports();
    let finished = false;
    let stderr = '';
    try {
      const file = f.requestPath(process.pid);
      const read = () => JSON.parse(readFileSync(file, 'utf8')) as Request;
      f.finish('later');
      const running = cli(f.repo, root(f.repo), '', ['test', '--format', 'json'], {}, (chunk) => { stderr += chunk; })
        .then((out) => { finished = true; return out; });
      await waitFor(() => stderr.includes('waiting for a test run to finish:'), running, 'the later wait notice confirms its request');
      const later = read();
      expect(later).toMatchObject({ pid: process.pid, command: 'spec test', maxTestRuns: 1 });
      expect(later.requestedAt).toBeGreaterThan(first.requestedAt);
      f.finish('holder');
      await passed(holder);

      // Five incomplete inspections, then a completed one while the earlier waiter is still suspended.
      for (let poll = 1; poll <= incomplete.length + 1; poll++) {
        const offset = stderr.length;
        await vi.advanceTimersByTimeAsync(15);
        expect.soft(inspections).toEqual(Array<number>(poll).fill(1_000));
        expect.soft(f.holders()).toEqual([]);
        expect.soft(f.names()).toEqual(['start-holder-1']);
        expect.soft(finished).toBe(false);
        expect.soft(existsSync(file)).toBe(true);
        if (existsSync(file)) expect.soft(read()).toMatchObject({ requestId: later.requestId, requestedAt: later.requestedAt });
        expect.soft(f.request(earlier)).toMatchObject({ requestId: first.requestId, requestedAt: first.requestedAt });
        expect.soft(stderr.slice(offset).split('\n')).toContain(('spec test: ' + emptyWait).trimEnd());
      }

      inspection.mockRestore();
      syncBuiltinESMExports();
      earlier.child.kill('SIGCONT');
      await waitFor(() => f.names().includes('start-earlier-1'), earlier.done, 'the earlier waiter takes the released turn first');
      expect(f.holders()).toEqual([earlier.pid]);
      expect.soft(f.names()).toEqual(['start-earlier-1', 'start-holder-1']);
      f.finish('earlier');
      await passed(earlier);
      await vi.advanceTimersByTimeAsync(150);
      await waitFor(() => finished, running, `the later waiter finishes after release\n${stderr}`);
      const out = await running;
      expect(out.code, out.stderr).toBe(0);
      expect(f.names()).toEqual(['start-earlier-1', 'start-holder-1', 'start-later-1']);
      expect(existsSync(file)).toBe(false);
    } finally {
      inspection.mockRestore();
      syncBuiltinESMExports();
      restoreClock();
    }
  });
}, limit);
