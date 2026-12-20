// PIP-022 / INV-015: a test run that gave no results is a check that could not run. `spec ticket
// advance` then records nothing, counts no refusal and exits 3. Each fixture's test command is a
// script driven by a `mode` file outside the repository: pass, fail (PRV-001/S1 fails), red (the
// bug's PRV-002/S3 fails), noreport (exit 0, no report), garbage (a report in no known format).
// Timeout cases use the actual runner. A command that cannot start and the handoff while a
// report is being checked are simulated with a spawn error for a command that names the fixture.
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type * as ChildProcess from 'node:child_process';
import { join } from 'node:path';
import { afterAll, expect, onTestFinished, vi } from 'vitest';
import { partitionedDescribe, partitionedIt } from './partitioned-it';
const describe = partitionedDescribe(2, 'PIP-022 a check that could not run is not a refused report');
const it = partitionedIt(2);
import { run } from '../../src/cli/run';
import { withRunLimit } from './early-run-fixture';
import { parseTicket } from '../../src/core/parse/tickets';
import { loadReport, loadReportRefusals, loadTranscriptPath, saveReport } from '../../src/io/report-store';
import { startLockPath } from '../../src/io/lock';
import { saveStageStart } from '../../src/io/ticket-state';
import { observeAdvance } from './advance-lock-observer';
import { config, quote, waitFor } from './stage-selection-fixture';
import { writeLocalConfig } from './config-set-helpers';
import { editBase } from './short-route-fixture';
import { TURN_PROBLEM, TURN_REJECTION, withRejectedLaunches } from './turn-rejection-fixture';
import { FIXTURE_NOW, gitFixture, report, testerMutations, validSpecWriterChecklist, validTesterMutations, tempDir, writeFixtureReport } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
type Mode = 'pass' | 'fail' | 'red' | 'noreport' | 'garbage' | 'timeout' | 'nostart' | 'hold' | 'paused';

const scratches = new Set<string>();
const fixtures: Fx[] = [];
const worktrees: { fx: Fx; path: string }[] = [];

const SCRIPT = [
  'dir=$1; out=$2',
  'echo x >> "$dir/count"',
  'mode=$(cat "$dir/mode")',
  'case "$mode" in',
  '  noreport) exit 0 ;;',
  '  paused) if [ -z "$SPEC_TEST_COMPETING_ADVANCE" ]; then',
  '    touch "$dir/entered"',
  '    until [ -f "$dir/release" ]; do sleep 0.02; done',
  '    exit 0',
  '  fi ;;',
  '  timeout) exec sleep 30 ;;',
  '  garbage) echo "this is not a test report" > "$out"; exit 0 ;;',
  '  fail)',
  '    echo \'{"testResults":[{"assertionResults":[{"title":"PRV-001/S1 Streams tokens","status":"failed"}]}]}\' > "$out"',
  '    exit 1 ;;',
  '  red)',
  '    echo \'{"testResults":[{"assertionResults":[{"title":"PRV-002/S1 Fallback enabled","status":"passed"},{"title":"PRV-002/S2 Fallback disabled","status":"passed"},{"title":"PRV-002/S3 Fallback provider also rate-limits","status":"failed"},{"title":"PRV-002/S4 Fallback provider not enabled","status":"passed"}]}]}\' > "$out"',
  '    exit 1 ;;',
  'esac',
  'echo \'{"testResults":[{"assertionResults":[{"title":"PRV-001/S1 Streams tokens","status":"passed"}]}]}\' > "$out"',
  'exit 0',
  '',
].join('\n');

afterAll(() => {
  for (const { fx, path } of worktrees) fx.git('worktree', 'remove', '--force', path);
  for (const fx of fixtures) fx.cleanup();
  for (const s of scratches) rmSync(s, { recursive: true, force: true });
});

interface Env {
  fx: Fx;
  scratch: string;
  mode(m: Mode): void;
  runs(): number;
}

/** A git copy of chat-mini whose test command is the script, driven by the mode file. */
function make(prefix: string, tweak: (dir: string) => void = () => undefined): Env {
  const scratch = tempDir(`${prefix}-`);
  scratches.add(scratch);
  const script = join(scratch, 'runner.sh');
  writeFileSync(script, SCRIPT);
  writeFileSync(join(scratch, 'mode'), 'pass');
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = `sh '${script}' '${scratch}' "{report}"`;
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
      tweak(dir);
    },
  });
  fixtures.push(fx);
  return {
    fx,
    scratch,
    mode: (m) => {
      writeFileSync(join(scratch, 'mode'), m);
    },
    runs: () => (existsSync(join(scratch, 'count')) ? readFileSync(join(scratch, 'count'), 'utf8').split('\n').filter(Boolean).length : 0),
  };
}

const implementerDone = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Kept the implementation unchanged');
// Refused at intake without a test run (PIP-008/R12: a run kept by a refused report would be reused by the next advance).
const wrongRole = report('role: tester\nticket: TASK-101\nresult: blocked\nsummary: Incorrect role\nblockers: [{ text: Waiting, cites: [TASK-101] }]');
const testerDone = report('role: tester\nticket: BUG-301\nresult: done\nsummary: Added the PRV-002/S3 test; it fails on main\nchanged: [PRV-002/S3]\n' + validTesterMutations('PRV-002/S3'));
const REASON = 'the test command timed out after 2s';
const verdictLines = (stderr: string) => stderr.split('\n').filter((line) => !/^(?:tests: |ran |timed out after )/.test(line));

/** Intercept only the advance that needs a simulated shell error. */
async function withSpawnError<T>(e: Env, code: 'ENOENT' | 'ETIMEDOUT', run: () => Promise<T>, during?: () => void): Promise<T> {
  const real = process.getBuiltinModule.bind(process);
  let intercepted = false;
  const patched = (id: string): unknown => {
    const mod: typeof ChildProcess = real(id as 'node:child_process');
    if (id !== 'node:child_process') return mod;
    const spawnSync = (command: string, args?: readonly string[], options?: object) => {
      if (command !== '/bin/sh' || !args?.[1]?.includes(e.scratch)) {
        return (mod.spawnSync as (c: string, a?: readonly string[], o?: object) => unknown)(command, args, options);
      }
      appendFileSync(join(e.scratch, 'count'), 'x\n');
      if (!intercepted) during?.();
      intercepted = true;
      const error = Object.assign(new Error(`spawnSync /bin/sh ${code}`), { code });
      return { error, status: null, signal: null, stdout: '', stderr: '', pid: 0, output: [null, '', ''] };
    };
    return { ...mod, spawnSync };
  };
  const spy = vi.spyOn(process, 'getBuiltinModule').mockImplementation(patched as unknown as typeof process.getBuiltinModule);
  const restore = () => {
    if (process.getBuiltinModule === spy) spy.mockRestore();
  };
  onTestFinished(restore);
  try {
    expect(process.getBuiltinModule === spy, 'the shell spy is not installed').toBe(true);
    const out = await run();
    expect(intercepted, `the fixture's shell was not intercepted for ${code}`).toBe(true);
    return out;
  } finally {
    restore();
  }
}

const timed = <T>(command: () => Promise<T>) => withRunLimit('2000', command);
const lastLine = (text: string) => text.trimEnd().split('\n').at(-1) ?? '';

/** TASK-101's implementer stage with src/app.ts changed, and one earlier intake of its report refused (refusal count 1). */
async function implementerStage(prefix: string, tweak?: (dir: string) => void): Promise<Env> {
  const e = make(prefix, tweak);
  expect((await e.fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
  appendFileSync(join(e.fx.repo, 'src/app.ts'), '\n// changed\n');
  const first = await e.fx.spec(wrongRole, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json');
  expect(JSON.parse(first.stdout)).toMatchObject({ attempt: 1, status: 'in_progress' });
  writeFixtureReport(join(e.fx.repo, '.git/report.md'), implementerDone);
  return e;
}

/** Everything a check that could not run must leave as it found it. */
const snapshot = (fx: Fx, id: string) => ({
  head: fx.git('rev-parse', 'HEAD').stdout,
  status: fx.git('status', '--porcelain', '--untracked-files=all').stdout,
  stash: fx.git('stash', 'list').stdout,
  ticket: fx.ticket(id),
});

/** Stores a done implementer report with a transcript, as the finish check does; returns what was stored. */
function storeReport(e: Env, summary: string, model: string, cost: number): { report: string; transcript: string } {
  const text = report(`role: implementer\nticket: TASK-101\nresult: done\nsummary: ${summary}`);
  const transcript = join(e.scratch, `${model}.jsonl`);
  writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', model, content: 'done' } })}\n${JSON.stringify({ type: 'result', total_cost_usd: cost })}\n`);
  saveReport(e.fx.repo, 'TASK-101', text, transcript);
  return { report: text, transcript };
}

/** The bytes of the stored report and of the transcript path kept beside it; null for a file that is not there. */
function storedFiles(e: Env): { report: Buffer | null; transcript: Buffer | null } {
  const read = (name: string) => (existsSync(join(e.fx.repo, '.git/spec/reports', name)) ? readFileSync(join(e.fx.repo, '.git/spec/reports', name)) : null);
  return { report: read('TASK-101.md'), transcript: read('TASK-101.transcript') };
}

const advanceFile = (e: Env, ...extra: string[]) => e.fx.spec('', 'ticket', 'advance', 'TASK-101', '--report-file', '.git/report.md', ...extra);

describe('PIP-022 a check that could not run is not a refused report', () => {
  it('PIP-022/S1 A test run that gave no results does not refuse the report', async () => {
    const e = await implementerStage('pip022-s1');
    e.mode('timeout');
    const before = snapshot(e.fx, 'TASK-101');
    const out = await timed(() => advanceFile(e));
    expect(verdictLines(out.stderr)[0]).toBe(`the check could not run: the test command gave no results: ${REASON}`);
    expect(e.runs()).toBe(2);
    expect(lastLine(out.stderr)).toMatch(/again/i);
    expect(out.code).toBe(3);
    expect(out.stderr).not.toContain('report refused');
    expect(out.stderr).not.toContain('attempt');
    const after = snapshot(e.fx, 'TASK-101');
    expect(after).toEqual(before);
    expect(after.ticket).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(after.status).toContain(' M src/app.ts');
    expect(after.stash).not.toContain('TASK-101 implementer: blocked');
    expect(loadReport(e.fx.repo, 'TASK-101')).toBeNull();
    // The refusal count is still 1: the next report refused for a failing test is attempt 2 of 3.
    e.mode('fail');
    const refused = await advanceFile(e);
    expect(refused.code).toBe(1);
    expect(verdictLines(refused.stderr)).toContain('report refused (attempt 2 of 3):');
  }, 120_000);

  it('PIP-022/S1 A test run that gave no results does not refuse the report, in JSON', async () => {
    const e = await implementerStage('pip022-s1-json');
    e.mode('timeout');
    const before = snapshot(e.fx, 'TASK-101');
    const out = await timed(() => advanceFile(e, '--format', 'json'));
    expect(e.runs()).toBe(2);
    expect(out.code).toBe(3);
    expect(JSON.parse(out.stdout)).toMatchObject({ ticket: 'TASK-101', next: null, status: 'in_progress', problems: [`the test command gave no results: ${REASON}`] });
    expect(snapshot(e.fx, 'TASK-101')).toEqual(before);
  }, 120_000);

  it('PIP-022/S1 A test run that gave no results does not refuse the report, from the primary checkout', async () => {
    const e = make('pip022-s1-primary');
    const { fx } = e;
    const next = await fx.spec('', 'next', 'TASK-101', '--format', 'json');
    expect(next.code, next.stderr).toBe(0);
    const worktree = (JSON.parse(next.stdout) as { worktree: string }).worktree;
    worktrees.push({ fx, path: worktree });
    appendFileSync(join(worktree, 'src/app.ts'), '\n// changed\n');
    writeFixtureReport(join(fx.repo, '.git/final-report.md'), implementerDone);
    const first = await fx.spec(wrongRole, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json');
    expect(JSON.parse(first.stdout)).toMatchObject({ attempt: 1, status: 'in_progress' });
    const ticketIn = () => parseTicket('tickets/TASK-101.md', readFileSync(join(worktree, 'tickets/TASK-101.md'), 'utf8')).ticket?.data;
    const state = () => ({
      head: fx.git('-C', worktree, 'rev-parse', 'HEAD').stdout,
      status: fx.git('-C', worktree, 'status', '--porcelain', '--untracked-files=all').stdout,
      stash: fx.git('stash', 'list').stdout,
      ticket: ticketIn(),
    });
    const before = state();
    expect(before.ticket).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    e.mode('timeout');
    const out = await timed(() => run({
      argv: ['ticket', 'advance', 'TASK-101', '--report-file', '.git/final-report.md', '--root', join(fx.repo, 'spec')],
      env: {},
      cwd: join(fx.repo, 'src'),
      scriptPath: undefined,
      now: () => '2026-10-30T12:00:00.000Z',
    }));
    expect(verdictLines(out.stderr)[0]).toBe(`the check could not run: the test command gave no results: ${REASON}`);
    expect(e.runs()).toBe(2);
    expect(out.code).toBe(3);
    expect(lastLine(out.stderr)).toBe('Run the same command again.');
    expect(out.stderr).not.toMatch(/report refused|attempt/);
    expect(state()).toEqual(before);
    e.mode('fail');
    const refused = await fx.spec('', 'ticket', 'advance', 'TASK-101', '--report-file', '.git/final-report.md', '--format', 'json');
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ attempt: 2 });
  }, 120_000);

  it('PIP-022/S2 The same report is accepted when the retry gets results', async () => {
    const e = await implementerStage('pip022-s2');
    editBase(e, (dir) => { config(dir, (cfg) => { cfg.reviewRiskGlobs = ['src/app.ts']; }); });
    e.mode('noreport');
    expect((await advanceFile(e)).code).toBe(3);
    e.mode('pass');
    const out = await advanceFile(e);
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual(['TASK-101 implementer: Kept the implementation unchanged', 'next: reviewer']);
    const last = e.fx.ticket('TASK-101')?.history.at(-1);
    expect(last).toMatchObject({ role: 'implementer', result: 'done', refusals: 1 });
  }, 120_000);

  it('PIP-022/S2 A report given on stdin is not stored by the run that could not check it', async () => {
    const e = await implementerStage('pip022-s2-stdin');
    const advanceStdin = () => e.fx.spec(implementerDone, 'ticket', 'advance', 'TASK-101', '--report', '-');
    e.mode('noreport');
    const out = await advanceStdin();
    expect(out.code).toBe(3);
    expect(loadReport(e.fx.repo, 'TASK-101')).toBeNull();
    e.mode('pass');
    const retry = await advanceStdin();
    expect(retry.code, retry.stderr).toBe(0);
    expect(retry.stdout.split('\n').slice(0, 2)).toEqual(['TASK-101 implementer: Kept the implementation unchanged', 'next: reviewer']);
    expect(e.fx.ticket('TASK-101')?.history.at(-1)).toMatchObject({ result: 'done', refusals: 1 });
  }, 120_000);

  it('PIP-022/S2 A report the finish check stored stays stored until the tests give results', async () => {
    const e = make('pip022-s2-stored', (dir) => {
      config(dir, (cfg) => { cfg.reviewRiskGlobs = ['src/app.ts']; });
    });
    expect((await e.fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
    appendFileSync(join(e.fx.repo, 'src/app.ts'), '\n// changed\n');
    saveReport(e.fx.repo, 'TASK-101', implementerDone);
    const stored = loadReport(e.fx.repo, 'TASK-101');
    expect(stored).not.toBeNull();
    e.mode('noreport');
    const out = await e.fx.spec('', 'ticket', 'advance', 'TASK-101');
    expect(out.code).toBe(3);
    expect(out.stderr).toMatch(/^the check could not run: the test command gave no results: the test command wrote no report/m);
    expect(loadReport(e.fx.repo, 'TASK-101')).toBe(stored);
    expect(e.fx.ticket('TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    e.mode('pass');
    const retry = await e.fx.spec('', 'ticket', 'advance', 'TASK-101');
    expect(retry.code, retry.stderr).toBe(0);
    expect(retry.stdout.split('\n').slice(0, 2)).toEqual(['TASK-101 implementer: Kept the implementation unchanged', 'next: reviewer']);
    expect(loadReport(e.fx.repo, 'TASK-101')).toBeNull();
    expect(e.fx.ticket('TASK-101')?.history.at(-1)).not.toHaveProperty('refusals');
  }, 120_000);

  it('PIP-022/S2 A stored report and its transcript survive a no-results advance that brings its own report', async () => {
    for (const via of ['--report-file', '--report -']) {
      const e = await implementerStage('pip022-s2-kept');
      const kept = storeReport(e, 'The stored one', 'stored-model', 0.05);
      const before = storedFiles(e);
      const advance = () => (via === '--report-file' ? advanceFile(e) : e.fx.spec(implementerDone, 'ticket', 'advance', 'TASK-101', '--report', '-'));
      e.mode('noreport');
      const out = await advance();
      expect(out.code, `${via}: ${out.stderr}`).toBe(3);
      expect(out.stderr.split('\n'), via).toContain('the check could not run: the test command gave no results: the test command wrote no report to {report}');
      // Byte for byte what the finish check stored, nothing rewritten, nothing deleted.
      expect(storedFiles(e), `${via}: the stored report and transcript path`).toEqual(before);
      expect(loadReport(e.fx.repo, 'TASK-101'), via).toBe(kept.report);
      expect(loadTranscriptPath(e.fx.repo, 'TASK-101'), via).toBe(kept.transcript);
      // Usable on retry: with nothing on stdin, advance records the stored report with the stored transcript.
      e.mode('pass');
      const retry = await e.fx.spec('', 'ticket', 'advance', 'TASK-101');
      expect(retry.code, `${via}: ${retry.stderr}`).toBe(0);
      expect(retry.stdout.split('\n').slice(0, 2), via).toEqual(['TASK-101 implementer: The stored one', 'next: reviewer']);
      expect(e.fx.ticket('TASK-101')?.history.at(-1), via).toMatchObject({ role: 'implementer', result: 'done', summary: 'The stored one', model: 'stored-model', cost_usd: 0.05, refusals: 1 });
      expect(loadReport(e.fx.repo, 'TASK-101'), via).toBeNull();
    }
  }, 300_000);

  it('PIP-022/S2 Another advance that records the stage meanwhile is not undone by a no-results advance', async () => {
    for (const via of ['--report-file', '--report -']) {
      const e = await implementerStage('pip022-r1-consumed', (dir) => {
        const path = join(dir, 'spec/config.json');
        const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
        // A missing start lock must not be masked by a wait for a test-run turn.
        config.maxTestRuns = 2;
        writeFileSync(path, JSON.stringify(config));
      });
      const repo = realpathSync(e.fx.repo);
      const lock = startLockPath(repo, 'TASK-101');
      if (!lock) throw new Error('test repository has no start lock path');
      storeReport(e, 'The stored one', 'stored-model', 0.05);
      const before = snapshot(e.fx, 'TASK-101');
      const stored = storedFiles(e);
      const runs = e.runs();
      const entered = join(e.scratch, 'entered');
      const release = join(e.scratch, 'release');

      const competitor = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: The competitor');
      e.mode('paused');
      const first = via === '--report-file'
        ? advanceFile(e)
        : e.fx.spec(implementerDone, 'ticket', 'advance', 'TASK-101', '--report', '-');
      let second: ReturnType<typeof observeAdvance>;
      try {
        // Check the marker itself: a missed fs.watch event would leave the first advance paused.
        await waitFor(() => existsSync(entered), first, `${via}: the first test command did not reach its barrier`);
        second = observeAdvance(repo, lock, e.scratch, ['ticket', 'advance', 'TASK-101', '--root', join(repo, 'spec')], competitor, {
          ...process.env, SPEC_TEST_COMPETING_ADVANCE: '1',
        });
        expect.soft(await second.observation, via).toBe('waiting');
        expect.soft(second.child.exitCode, via).toBeNull();
        expect.soft(e.runs(), via).toBe(runs + 1);
        expect.soft(snapshot(e.fx, 'TASK-101'), via).toEqual(before);
        expect.soft(storedFiles(e), via).toEqual(stored);
      } finally {
        writeFileSync(release, 'go\n');
        await first;
      }

      const unchecked = await first;
      expect(unchecked.code, `${via}: ${unchecked.stderr}`).toBe(3);
      const recorded = await second.done;
      expect.soft(recorded.code, `${via}: ${recorded.stderr}`).toBe(0);
      if (recorded.code !== 0) continue;
      expect(recorded.stdout.split('\n').slice(0, 2), via).toEqual(['TASK-101 implementer: The competitor', 'next: reviewer']);
      const done = e.fx.ticket('TASK-101')?.history.filter((h) => h.role === 'implementer' && h.result === 'done');
      expect(done, via).toHaveLength(1);
      expect(done?.[0], via).toMatchObject({ summary: 'The competitor', refusals: 1 });
      expect(e.fx.git('log', '-1', '--format=%s').stdout.trim(), via).toBe('TASK-101 implementer: The competitor');
      expect(loadReport(e.fx.repo, 'TASK-101'), `${via}: the consumed report came back`).toBeNull();
      expect(loadTranscriptPath(e.fx.repo, 'TASK-101'), `${via}: the consumed transcript path came back`).toBeNull();
    }
  }, 300_000);

  it('PIP-022/S2 A newer stored report is not overwritten by a no-results advance', async () => {
    for (const via of ['--report-file', '--report -']) {
      const e = await implementerStage('pip022-r1-newer');
      storeReport(e, 'The stored one', 'stored-model', 0.05);
      // While this advance waits for its test run, the finish check stores a newer report.
      const newer: { report: string; transcript: string }[] = [];
      e.mode('hold');
      const before = e.fx.ticket('TASK-101');
      await withSpawnError(e, 'ETIMEDOUT', () => via === '--report-file'
        ? advanceFile(e)
        : e.fx.spec(implementerDone, 'ticket', 'advance', 'TASK-101', '--report', '-'), () => {
        newer.push(storeReport(e, 'The newer one', 'newer-model', 0.07));
      });
      expect(newer, `${via}: the hook did not run`).toHaveLength(1);
      expect(loadReport(e.fx.repo, 'TASK-101'), `${via}: the newer report was overwritten`).toBe(newer[0]?.report);
      expect(loadTranscriptPath(e.fx.repo, 'TASK-101'), `${via}: the newer transcript path was overwritten`).toBe(newer[0]?.transcript);
      expect(e.fx.ticket('TASK-101'), via).toEqual(before);
      // And the newer one is what a retry records.
      e.mode('pass');
      const retry = await e.fx.spec('', 'ticket', 'advance', 'TASK-101');
      expect(retry.code, `${via}: ${retry.stderr}`).toBe(0);
      expect(e.fx.ticket('TASK-101')?.history.at(-1), via).toMatchObject({ summary: 'The newer one', model: 'newer-model', cost_usd: 0.07 });
    }
  }, 300_000);

  it('PIP-022/S3 Every way a run gives no results is a check that could not run', async () => {
    // The premise: with results (the bug's test red) the same report is recorded.
    const good = make('pip022-s3-good');
    await startTester(good);
    appendTest(good);
    good.mode('red');
    const recorded = await good.fx.spec(testerDone, 'ticket', 'advance', 'BUG-301');
    expect(recorded.code, recorded.stderr).toBe(0);
    expect(recorded.stdout.split('\n')[1]).toBe('next: implementer');

    const ways: { mode: Mode | 'rejected-turns'; reason: string }[] = [
      { mode: 'nostart', reason: 'spawnSync /bin/sh ENOENT' },
      { mode: 'timeout', reason: REASON },
      { mode: 'noreport', reason: 'the test command wrote no report' },
      { mode: 'garbage', reason: 'the test report is neither JSON nor JUnit XML' },
      { mode: 'rejected-turns', reason: TURN_REJECTION },
    ];
    for (const way of ways) {
      const e = make(`pip022-s3-${way.mode}`);
      await startTester(e);
      appendTest(e);
      e.mode(way.mode === 'rejected-turns' ? 'red' : way.mode);
      const before = snapshot(e.fx, 'BUG-301');
      const run = () => e.fx.spec(testerDone, 'ticket', 'advance', 'BUG-301');
      const runsBefore = e.runs();
      const out = await (way.mode === 'nostart' ? withSpawnError(e, 'ENOENT', run)
        : way.mode === 'timeout' ? timed(run)
          : way.mode === 'rejected-turns' ? withRejectedLaunches(e.fx.repo, run) : run());
      if (way.mode === 'rejected-turns') {
        expect.soft(verdictLines(out.stderr).filter((line) => /test command gave no results|tests fail/.test(line)))
          .toEqual(['the check could not run: ' + TURN_PROBLEM]);
        expect.soft(e.runs(), 'no command launched under the rejected turns').toBe(runsBefore);
      }
      expect(out.stderr, `${way.mode}: ${out.stderr}`).toMatch(/^the check could not run: the test command gave no results: /m);
      expect(out.stderr, way.mode).toContain(way.reason);
      if (way.mode === 'timeout') expect(e.runs()).toBe(2);
      expect(out.code, way.mode).toBe(3);
      expect(snapshot(e.fx, 'BUG-301'), `${way.mode}: nothing changed`).toEqual(before);
      // No refusal was counted: the record made once the tests give results has none.
      e.mode('red');
      const retry = await e.fx.spec(testerDone, 'ticket', 'advance', 'BUG-301');
      expect(retry.code, `${way.mode}: ${retry.stderr}`).toBe(0);
      const last = e.fx.ticket('BUG-301')?.history.at(-1);
      expect(last, way.mode).toMatchObject({ role: 'tester', result: 'done', mutations: testerMutations('PRV-002/S3') });
      expect(last, way.mode).not.toHaveProperty('refusals');
    }
  }, 300_000);

  it('PIP-022/S4 A run that gave results with a test failing is still refused', async () => {
    const e = make('pip022-s4-fail');
    expect((await e.fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
    writeFixtureReport(join(e.fx.repo, '.git/report.md'), implementerDone);
    e.mode('fail');
    const out = await advanceFile(e);
    expect(verdictLines(out.stderr)).toContain('report refused (attempt 1 of 3):');
    expect(out.stderr).toContain('tests fail (exit 1): PRV-001/S1 Streams tokens');
    expect(out.code).toBe(1);
  }, 120_000);

  it('PIP-022/S4 A missing checked-tree config is a counted lint refusal', async () => {
    const e = make('pip022-s4-bare');
    const started = await e.fx.spec('', 'ticket', 'start', 'PROP-201', 'spec-writer');
    expect(started.code, started.stderr).toBe(0);
    rmSync(join(e.fx.repo, 'spec/config.json'));
    const writer = report('role: spec-writer\nticket: PROP-201\nresult: done\nsummary: Finished the spec\n' + validSpecWriterChecklist());
    writeFixtureReport(join(e.fx.repo, '.git/report.md'), writer);
    const out = await e.fx.spec('', 'ticket', 'advance', 'PROP-201', '--report-file', '.git/report.md');
    expect(verdictLines(out.stderr)).toContain('report refused (attempt 1 of 3):');
    expect(out.stderr).toMatch(/L001.*the spec has no config\.json/);
    expect(out.code).toBe(1);
    expect(e.runs()).toBe(0);
  }, 120_000);

  it('PIP-022/S4 A report with another problem is still refused when the test command times out', async () => {
    const e = make('pip022-s4-mixed', (dir) => {
      const file = join(dir, 'tickets/PROP-205.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, 'stage: implementer'));
    });
    writeFileSync(join(e.fx.repo, 'src/conversation/copy.ts'), 'export const copy = 1;\n');
    appendFileSync(join(e.fx.repo, 'tests/PRV-001.test.ts'), '\n// touched\n');
    saveStageStart(e.fx.repo, 'PROP-205', 'implementer', FIXTURE_NOW);
    writeFixtureReport(join(e.fx.repo, '.git/report.md'), report('role: implementer\nticket: PROP-205\nresult: done\nsummary: Added the copy action'));
    e.mode('timeout');
    const out = await timed(() => e.fx.spec('', 'ticket', 'advance', 'PROP-205', '--report-file', '.git/report.md'));
    const lines = verdictLines(out.stderr);
    expect(e.runs()).toBe(2);
    expect(lines.slice(0, 3)).toEqual([
      'report refused (attempt 1 of 3):',
      `- the test command gave no results: ${REASON}`,
      "- on a proposal the tests are the tester's and the implementer changes code only; revert tests/PRV-001.test.ts, or report a blocker that cites the scenario whose test is wrong",
    ]);
    expect(out.stderr).not.toContain('the check could not run');
    expect(out.code).toBe(1);
  }, 120_000);

  it('PIP-022/S10 A bad local config preserves an independent report refusal', async () => {
    const id = 'PROP-205';
    const forbidden = "on a proposal the tests are the tester's and the implementer changes code only; revert tests/PRV-001.test.ts, or report a blocker that cites the scenario whose test is wrong";
    const diagnostic = /L001[^\n]*config\.local\.json[^\n]*maxWorkers/;
    const expectBothProblems = (problems: string[]) => {
      expect.soft(problems).toContain(forbidden);
      expect.soft(problems.some((problem) => diagnostic.test(problem))).toBe(true);
    };
    const message = report(`role: implementer\nticket: ${id}\nresult: done\nsummary: Added the copy action`);
    for (const input of ['report file', 'stdin'] as const) {
      const e = make('pip022-s10', (dir) => {
        const file = join(dir, `tickets/${id}.md`);
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, 'stage: implementer'));
        config(dir, (cfg) => { cfg.checkCommands = [`touch ${quote(join(dir, '.git/project-check-ran'))}`]; });
      });
      const { repo } = e.fx;
      writeFileSync(join(repo, 'src/conversation/copy.ts'), 'export const copy = 1;\n');
      const testPath = join(repo, 'tests/PRV-001.test.ts');
      const originalTest = readFileSync(testPath, 'utf8');
      appendFileSync(testPath, '\n// touched\n');
      saveStageStart(repo, id, 'implementer', FIXTURE_NOW);
      writeLocalConfig(repo, { maxWorkers: 0 });

      const reportFile = '.git/report.md';
      writeFixtureReport(join(repo, reportFile), message);
      const source = input === 'report file' ? ['--report-file', reportFile] : [];
      const stdin = input === 'stdin' ? message : '';
      const checked = await e.fx.spec(stdin, 'check-report', 'implementer', id, ...source, '--format', 'json');
      expect.soft(checked.code, checked.stdout + checked.stderr).toBe(1);
      const checkResult = JSON.parse(checked.stdout) as { ok: boolean; problems: string[] };
      expect.soft(checkResult.ok).toBe(false);
      expectBothProblems(checkResult.problems);
      expect.soft(loadReportRefusals(repo, id, 'implementer')).toBe(0);

      const advance = () => e.fx.spec(stdin, 'ticket', 'advance', id, ...source, '--format', 'json');
      const refused = await advance();
      expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
      const refusal = JSON.parse(refused.stdout) as { problems: string[] };
      expect.soft(refusal).toMatchObject({ attempt: 1, status: 'in_progress' });
      expectBothProblems(refusal.problems);
      const attempts = loadReportRefusals(repo, id, 'implementer');
      expect.soft(attempts).toBe(1);

      writeFileSync(testPath, originalTest);
      const before = snapshot(e.fx, id);
      const unavailable = await advance();
      expect.soft(unavailable.code, unavailable.stdout + unavailable.stderr).toBe(3);
      const unavailableResult = JSON.parse(unavailable.stdout) as { problems: string[] };
      expect.soft(unavailableResult).toMatchObject({ next: null, status: 'in_progress' });
      expect.soft(unavailableResult.problems).toHaveLength(1);
      expect.soft(unavailableResult.problems[0]).toMatch(diagnostic);
      expect.soft(loadReportRefusals(repo, id, 'implementer')).toBe(attempts);
      expect.soft(snapshot(e.fx, id)).toEqual(before);
      expect.soft(e.runs()).toBe(0);
      expect.soft(existsSync(join(repo, '.git/project-check-ran'))).toBe(false);
    }
  }, 120_000);

  it('PIP-022/S4 A done reviewer report is recorded although the test command would time out', async () => {
    const e = make('pip022-s4-reviewer', (dir) => {
      config(dir, (cfg) => { cfg.reviewRiskGlobs = ['src/app.ts']; });
    });
    expect((await e.fx.spec('', 'ticket', 'start', 'TASK-103', 'implementer')).code).toBe(0);
    appendFileSync(join(e.fx.repo, 'src/app.ts'), '\n// changed\n');
    const implemented = await e.fx.spec(report('role: implementer\nticket: TASK-103\nresult: done\nsummary: Updated src/app.ts'), 'ticket', 'advance', 'TASK-103');
    expect(implemented.code, implemented.stderr).toBe(0);
    expect((await e.fx.spec('', 'ticket', 'start', 'TASK-103', 'reviewer')).code).toBe(0);
    e.mode('timeout');
    const runsBefore = e.runs();
    const out = await e.fx.spec(report('role: reviewer\nticket: TASK-103\nresult: done\nsummary: Approved the app change\nverdict: approve'), 'ticket', 'advance', 'TASK-103', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ ticket: 'TASK-103', status: 'done', next: null, problems: [] });
    expect(e.runs(), 'the test command did not run for a reviewer').toBe(runsBefore);
  }, 120_000);
});

/** BUG-301's tester stage started. */
async function startTester(e: Env): Promise<Env> {
  expect((await e.fx.spec('', 'ticket', 'start', 'BUG-301', 'tester')).code).toBe(0);
  return e;
}

/** The tester's work: the bug's test, added to the test file. */
function appendTest(e: Env): void {
  appendFileSync(join(e.fx.repo, 'tests/PRV-002.test.ts'), "\nit('PRV-002/S3 Fallback provider also rate-limits', () => {\n  throw new Error('red');\n});\n");
}
