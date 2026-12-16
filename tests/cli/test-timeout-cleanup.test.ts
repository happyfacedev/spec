import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi, type MockInstance } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { gitFixture, tempDir } from '../helpers';
import { withRunLimit } from './early-run-fixture';
import { finish, FIRST, main, project, readMergeTicket } from './merge-candidate-fixture';
import { append, cli, config, gitOk, message, quote, TASK, TIMEOUT, waitFor } from './stage-selection-fixture';

const RETRY = 'timed out after 2s; retrying once';
const TIMING = /^ran \d+(?:\.\d{0,2}[1-9])?s of a 2s limit$/gm;
const PASS = 'a finished pass';
const FILTER = 'PRV-002/S1';

const RUNNER = [
  "const { spawn } = require('node:child_process');",
  "const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');",
  "const { join } = require('node:path');",
  "const [dir, mode, report, filter] = process.argv.slice(2);",
  "const file = (name) => join(dir, name);",
  "const ready = (name) => existsSync(file(name));",
  "const mark = (name, value = '') => writeFileSync(file(name), String(value));",
  "const app = 'src/app.ts';",
  "const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };",
  "const wait = (gate, next) => { const timer = setInterval(() => { if (!ready(gate)) return; clearInterval(timer); next(); }, 10); };",
  "const result = (title) => writeFileSync(report, JSON.stringify({ testResults: [{ assertionResults: [{ title, status: 'passed' }] }] }));",
  "if (mode === 'grandchild') {",
  "  process.on('SIGTERM', () => process.exit(0));",
  "  mark('grandchild', process.pid);",
  "  wait('release-leaf', () => process.exit(0));",
  "} else if (mode === 'leaf' && report === 'merge') {",
  "  process.on('SIGTERM', () => {});",
  "  const child = spawn(process.execPath, [__filename, dir, 'grandchild'], { stdio: 'ignore' });",
  "  child.once('close', () => process.exit(0));",
  "  mark('leaf', process.pid);",
  "} else if (mode === 'leaf') {",
  "  const policy = report;",
  "  const before = readFileSync(app, 'utf8');",
  "  process.on('SIGTERM', () => {",
  "    if (policy !== 'stuck') writeFileSync(app, before + '\\n// Edited by the timed-out child\\n');",
  "    mark('term');",
  "  });",
  "  mark('leaf', process.pid);",
  "  wait('release-leaf', () => {",
  "    if (policy === 'restore' && ready('term')) writeFileSync(app, before);",
  "    process.exit(0);",
  "  });",
  "} else {",
  "  const first = !ready('first');",
  "  const label = mode === 'filtered' && !filter ? 'waiter' : first ? 'first' : 'retry';",
  "  const previous = (name) => ready(name) && alive(Number(readFileSync(file(name), 'utf8')));",
  "  appendFileSync(file('calls'), JSON.stringify({ label, report, filter, timeout: process.env.SPEC_TEST_TIMEOUT_MS,",
  "    app: readFileSync(app, 'utf8'), oldRunnerAlive: previous('first'), oldLeafAlive: previous('leaf') }) + '\\n');",
  "  result(label === 'first' ? 'discard this partial pass' : 'a finished pass');",
  "  if (label === 'first' && mode !== 'filtered') {",
  "    process.on('SIGTERM', () => { if (mode !== 'merge') process.exit(0); });",
  "    const child = spawn(process.execPath, [__filename, dir, 'leaf', mode], { stdio: 'ignore' });",
  "    child.once('close', () => process.exit(0));",
  "  } else if (mode === 'filtered' && label !== 'waiter') {",
  "    wait('release-' + label, () => process.exit(0));",
  "  }",
  "  mark(label, process.pid);",
  "}",
].join('\n');

interface Call { label: string; report: string; filter: string; timeout?: string; app: string; oldRunnerAlive: boolean; oldLeafAlive: boolean }

function probe(mode: 'filtered' | 'merge' | 'restore' | 'edit' | 'stuck') {
  const dir = tempDir('spec-timeout-runner-');
  const script = join(dir, 'runner.cjs');
  writeFileSync(script, RUNNER);
  const marker = (name: string) => join(dir, name);
  return {
    command: 'exec ' + [process.execPath, script, dir, mode].map(quote).join(' '),
    ready: (name: string) => existsSync(marker(name)),
    pid: (name: string) => Number(readFileSync(marker(name), 'utf8')),
    mark: (name: string) => { writeFileSync(marker(name), ''); },
    calls: (): Call[] => readFileSync(marker('calls'), 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as Call),
    release() {
      for (const name of ['first', 'retry', 'leaf']) writeFileSync(marker('release-' + name), '');
    },
  };
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

// Watch OS readiness with real timers. Advance the command's virtual clock only after
// the runner and any descendants have installed their handlers and written their PID files.
function virtualClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance', 'hrtime'] });
  return () => vi.useRealTimers();
}

it('PIP-034/S6 A timeout retry has its own time and keeps the turn', async () => {
  const p = probe('filtered');
  const fx = gitFixture('spec-retry-turn', { setup(dir) {
    config(dir, (cfg) => {
      Object.assign(cfg, { testCommand: p.command + ' "{report}" "{filter}"', maxTestRuns: 1, flakyRerun: false });
    });
  } });
  const other = tempDir('spec-retry-waiter-');
  gitOk(fx, 'worktree', 'add', '-q', '--detach', other, 'HEAD');
  const turn = join(fx.repo, '.git/spec-test-runs', String(process.pid));
  const stopClock = virtualClock();
  try {
    await withRunLimit('2000', async () => {
      let stderr = '';
      let waiting = '';
      let waiter: ReturnType<typeof cli> | undefined;
      const run = cli(fx.repo, 'spec', '', ['test', FILTER, '--format', 'json'], {}, (s) => { stderr += s; });
      try {
        await waitFor(() => p.ready('first'), run, 'first filtered runner ready');
        const record = statSync(turn);
        waiter = cli(other, 'spec', '', ['test'], {}, (s) => { waiting += s; });
        await waitFor(() => waiting.includes('waiting for a test run to finish'), waiter, 'other worktree waiting for a turn');
        expect(p.calls()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2000);
        await waitFor(() => p.ready('retry'), run, 'timeout retry started');
        expect(stderr.split('\n').filter((s) => s.includes(RETRY))).toHaveLength(1);
        expect(stderr.search(TIMING)).toBeGreaterThanOrEqual(0);
        expect(stderr.search(TIMING)).toBeLessThan(stderr.indexOf(RETRY));
        expect(statSync(turn).ino).toBe(record.ino);
        expect(p.ready('waiter')).toBe(false);
        const calls = p.calls();
        expect(calls).toMatchObject([
          { label: 'first', filter: FILTER, timeout: '2000' },
          { label: 'retry', filter: FILTER, timeout: '2000', oldRunnerAlive: false },
        ]);
        expect(calls[0]?.report).not.toBe(calls[1]?.report);
        // Keep the retry ready for most of its own two seconds before letting it finish.
        await vi.advanceTimersByTimeAsync(1500);
        p.mark('release-retry');
        const out = await run;
        expect(out.code, out.stdout + out.stderr).toBe(0);
        expect(JSON.parse(out.stdout)).toMatchObject({
          elapsedSeconds: 1.5, limitSeconds: 2, tests: [{ name: PASS, status: 'passed' }], error: null,
        });
        expect(stderr.match(TIMING) ?? []).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await waiter).code).toBe(0);
        expect(p.calls().map(({ label }) => label)).toEqual(['first', 'retry', 'waiter']);
      } finally {
        p.release();
        await vi.advanceTimersByTimeAsync(3000);
        await Promise.all([run, waiter]);
      }
    });
  } finally {
    stopClock();
    gitOk(fx, 'worktree', 'remove', '--force', other);
  }
}, TIMEOUT);

it('PIP-034/S8 One timeout refuses merge without reopening', async () => {
  for (const flakyRerun of [true, false]) {
    const p = probe('merge');
    const f = project({ configure(cfg) {
      Object.assign(cfg, { flakyRerun, testCommand: p.command + ' "{report}" "{filter}"' });
    } });
    finish(f);
    const base = main(f);
    const ticket = readMergeTicket(f.repo, FIRST);
    expect(ticket.status).toBe('done');
    const stopClock = virtualClock();
    try {
      await withRunLimit('2000', async () => {
        const run = f.spec(['merge', FIRST]);
        try {
          const tree = ['first', 'leaf', 'grandchild'];
          await waitFor(() => tree.every(p.ready), run, 'merge runner and descendants ready');
          await vi.advanceTimersByTimeAsync(2000);
          await waitFor(() => tree.every((name) => !alive(p.pid(name))), run, 'the entire merge test process tree exited');
          const out = await run;
          expect(out.code).toBe(1);
          expect(out.stdout).toBe('TASK-101: not merged, after merging ticket/TASK-101 tests fail (the merge test run ended early: the test command timed out after 2s); ticket/TASK-101 stays unmerged\n');
          expect.soft(out.stderr.match(TIMING) ?? []).toHaveLength(1);
          expect(out.stderr).not.toContain(RETRY);
          expect(p.calls().map(({ label }) => label)).toEqual(['first']);
          expect(main(f)).toBe(base);
          expect(readMergeTicket(f.repo, FIRST)).toEqual(ticket);
        } finally {
          p.release();
          if (p.ready('first')) await waitFor(() => !alive(p.pid('first')), run, 'release the fixture process tree').catch(() => undefined);
          await vi.advanceTimersByTimeAsync(3000);
          await Promise.allSettled([run]);
        }
      });
    } finally {
      stopClock();
    }
  }
}, TIMEOUT);

it.each([
  ['restore', 'check-report'], ['restore', 'advance'],
  ['edit', 'check-report'], ['edit', 'advance'],
  ['stuck', 'check-report'], ['stuck', 'advance'],
] as const)('PIP-034/S14 A retry waits until the timed-out command\'s children are gone (%s, %s)', async (mode, command) => {
  const p = probe(mode);
  const fx = gitFixture('spec-timeout-descendant', { setup(dir) {
    config(dir, (cfg) => {
      cfg.stageTestCommand = p.command + ' {report} {base} {files}';
      cfg.flakyRerun = false;
    });
  } });
  expect((await fx.spec('', 'ticket', 'start', TASK, 'implementer')).code).toBe(0);
  append(fx.repo, 'src/app.ts', '\n// Work to check\n');
  const original = readFileSync(join(fx.repo, 'src/app.ts'), 'utf8');
  const before = fx.ticket(TASK);
  const kept = join(fx.repo, '.git/spec/test-runs', TASK + '.json');
  const stopClock = virtualClock();
  try {
    await withRunLimit('2000', async () => {
      const args = command === 'check-report' ? [command, 'implementer', TASK] : ['ticket', command, TASK, '--report', '-'];
      let notices = '';
      const run = cli(fx.repo, 'spec', message('implementer'), args, {}, (s) => { notices += s; });
      const kill = process.kill.bind(process);
      let refuseKill: MockInstance | undefined;
      try {
        await waitFor(() => p.ready('first') && p.ready('leaf'), run, 'stage runner and descendant ready');
        if (mode === 'stuck') {
          const owned = [p.pid('first'), p.pid('leaf')];
          // Model an OS that will not let spec kill this one live descendant. TERM and
          // liveness checks remain real, and the fixture can still release the child.
          refuseKill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
            if (owned.includes(Math.abs(pid)) && (signal === 'SIGKILL' || signal === 9)) {
              throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
            }
            return kill(pid, signal);
          });
        }
        await vi.advanceTimersByTimeAsync(2000);
        await waitFor(() => p.ready('term') && !alive(p.pid('first')), run, 'the leader exited but the descendant received SIGTERM and remains');
        await vi.advanceTimersByTimeAsync(0);
        expect(alive(p.pid('leaf'))).toBe(true);
        expect(notices).not.toContain(RETRY);
        expect(p.calls()).toHaveLength(1);
        if (mode !== 'stuck') {
          expect(readFileSync(join(fx.repo, 'src/app.ts'), 'utf8')).toContain('// Edited by the timed-out child');
          p.mark('release-leaf');
          await waitFor(() => !alive(p.pid('leaf')), run, 'the timed-out child exited');
        }
        // Let verification and any grace-period timers finish, but not the fixture's
        // cleanup: the stuck descendant must still be alive when the CLI reports no results.
        const state = { finished: false };
        void run.then(() => { state.finished = true; });
        for (let i = 0; i < 10; i++) {
          if (state.finished) break;
          await vi.advanceTimersByTimeAsync(1000);
          if (mode !== 'stuck') break;
        }
        if (mode === 'stuck') {
          expect(alive(p.pid('leaf'))).toBe(true);
          expect(state.finished, 'CLI waited indefinitely for an unstoppable descendant').toBe(true);
        }
        const out = await run;
        if (mode === 'restore') {
          expect(out.code, out.stdout + out.stderr).toBe(0);
          expect(p.calls()).toMatchObject([
            { label: 'first', app: original },
            { label: 'retry', app: original, oldRunnerAlive: false, oldLeafAlive: false },
          ]);
          expect(readFileSync(join(fx.repo, 'src/app.ts'), 'utf8')).toBe(original);
        } else {
          expect(out.code).toBe(command === 'check-report' ? 1 : 3);
          expect(fx.ticket(TASK)).toEqual(before);
          expect(loadReportRefusals(fx.repo, TASK, 'implementer')).toBe(0);
          expect(existsSync(kept)).toBe(false);
          if (mode === 'stuck') {
            expect(notices + out.stderr).not.toContain(RETRY);
            const problem = 'the test command gave no results: the test command timed out after 2s';
            if (command === 'check-report') expect(out.stdout).toContain('- ' + problem);
            else expect(out.stderr).toContain('the check could not run: ' + problem);
            expect(p.calls()).toHaveLength(1);
          } else {
            expect(readFileSync(join(fx.repo, 'src/app.ts'), 'utf8')).toBe(original + '\n// Edited by the timed-out child\n');
          }
        }
      } finally {
        refuseKill?.mockRestore();
        p.release();
        if (p.ready('leaf')) await waitFor(() => !alive(p.pid('leaf')), run, 'release the fixture descendant').catch(() => undefined);
        await vi.advanceTimersByTimeAsync(3000);
        await Promise.allSettled([run]);
      }
    });
  } finally {
    stopClock();
  }
}, TIMEOUT);
