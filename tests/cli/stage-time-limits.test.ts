import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { report } from '../helpers';
import { loadReportRefusals } from '../../src/io/report-store';
import { NO_RESULTS, CANNOT_CHECK, withRunLimit } from './early-run-fixture';
import { advance, append, check, failed, message, passed, selectionFixture, start, tester, waitFor, TASK, TIMEOUT } from './stage-selection-fixture';

const TIMEOUT_REASON = 'the test command timed out after 2s';
const RETRY = 'timed out after 2s; retrying once';
const wrongRole = report('role: tester\nticket: TASK-101\nresult: blocked\nsummary: Incorrect role\nblockers: [{ text: Waiting, cites: [TASK-101] }]');
const timings = (stderr: string) => stderr.split('\n').filter((s) => /^ran \d+(?:\.\d{0,2}[1-9])?s of a \d+(?:\.\d{0,2}[1-9])?s limit$/.test(s));
const body = (...titles: string[]) => JSON.stringify({ testResults: [{ assertionResults: titles.map(passed) }] });

it('PIP-034/S7 A second timeout cannot accept or refuse an otherwise valid stage report', async () => {
  for (const [command, invoke] of [['check-report', check], ['advance', advance]] as const) {
    for (const retryFinishes of [false, true]) {
      const f = selectionFixture({ select: false, configure(cfg) { cfg.flakyRerun = false; } });
      await start(f, 'implementer');
      append(f.fx.repo, 'src/app.ts', '\n// Work to check\n');
      const earlier = await advance(f, 'implementer', TASK, wrongRole);
      expect(earlier.code, earlier.stdout + earlier.stderr).toBe(1);
      expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);
      const before = f.fx.ticket(TASK);
      const priorRuns = f.calls().length;
      f.sequence('full', { body: body('discard this pass'), code: 0, timeout: true },
        { body: body('usable retry pass'), code: 0, timeout: !retryFinishes });
      const ready = join(f.scratch, 'timeout-ready');
      const timedOutRuns = () => existsSync(ready) ? readFileSync(ready, 'utf8').split('\n').length - 1 : 0;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
      const out = await withRunLimit('2000', async () => {
        const running = command === 'check-report'
          ? f.fx.spec(message('implementer'), 'check-report', 'implementer', TASK)
          : invoke(f);
        try {
          await waitFor(() => timedOutRuns() >= 1, running, 'the first command wrote its partial report');
          await vi.advanceTimersByTimeAsync(2000);
          if (!retryFinishes) {
            await waitFor(() => timedOutRuns() >= 2, running, 'the retry wrote its partial report');
            await vi.advanceTimersByTimeAsync(2000);
          }
          return await running;
        } finally {
          vi.useRealTimers();
        }
      });
      expect.soft(f.modes().slice(priorRuns)).toEqual(['full', 'full']);
      expect.soft(out.stderr.split('\n').filter((s) => s.includes(RETRY))).toHaveLength(1);
      expect.soft(timings(out.stderr)).toHaveLength(2);
      for (const line of timings(out.stderr)) expect(line).toMatch(/ of a 2s limit$/);
      if (retryFinishes) {
        expect.soft(out.code, out.stdout + out.stderr).toBe(0);
        if (command === 'advance') expect.soft(f.fx.ticket(TASK)?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done', refusals: 1 });
        else expect.soft(out.stdout).toBe('report ok\n');
      } else {
        expect(out.code).toBe(command === 'check-report' ? 1 : 3);
        if (command === 'check-report') expect(out.stdout).toBe('report rejected:\n- ' + NO_RESULTS + TIMEOUT_REASON + '\n');
        else expect(out.stderr).toContain(CANNOT_CHECK + NO_RESULTS + TIMEOUT_REASON);
        expect(f.fx.ticket(TASK)).toEqual(before);
        expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);
        expect(existsSync(f.kept(TASK))).toBe(false);
      }
    }
  }
}, TIMEOUT);

it('PIP-034/S10 A finished failure keeps its refusal and its timing', async () => {
  const title = 'saves a draft';
  const f = selectionFixture({ select: false, configure(cfg) { cfg.flakyRerun = false; } });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Work to check\n');
  f.results('full', [failed(title)], { code: 1 });
  const result = 'tests fail (exit 1): ' + title;
  const checked = await f.fx.spec(message('implementer'), 'check-report', 'implementer', TASK);
  expect(checked.code).toBe(1);
  expect(checked.stdout).toBe('report rejected:\n- ' + result + '\n');
  expect.soft(timings(checked.stderr)).toEqual([expect.stringMatching(/ of a 600s limit$/)]);
  const out = await advance(f);
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^report refused \(attempt 1 of 3\):$/m);
  expect(out.stderr).toContain(result);
  expect.soft(timings(out.stderr)).toEqual([expect.stringMatching(/ of a 600s limit$/)]);

  const priorRuns = f.calls().length;
  // No command is attempted: a wrong-role report cannot reach a test gate.
  const refused = await advance(f, 'implementer', TASK, wrongRole);
  expect(refused.code).toBe(1);
  expect(f.calls()).toHaveLength(priorRuns);
  expect(timings(refused.stderr)).toEqual([]);
}, TIMEOUT);

it('PIP-034/S13 A refusal on reused results shows the original run\'s time', async () => {
  for (const [elapsed, limit, showsTiming] of [
    [1.25, 600, true], [undefined, undefined, false], [-1, 600, false], [1.25, -1, false],
    ['nonfinite', 600, false], [1.25, 'nonfinite', false],
  ] as const) {
    const id = 'BUG-301';
    const f = selectionFixture({ select: false });
    await start(f, 'tester', id);
    append(f.fx.repo, 'tests/PRV-002.test.ts', '\n// Add the reproduction\n');
    const input = tester(id, 'PRV-002/S3');
    f.results('full', [passed('PRV-002/S3 Fallback provider also rate-limits')]);
    const problem = "the test for PRV-002/S3 passes on the current code; a bug's test must fail before the fix";
    const checked = await check(f, 'tester', id, input);
    expect(checked.code, checked.stdout + checked.stderr).toBe(1);
    expect(checked.stdout).toContain(problem);
    const kept = JSON.parse(readFileSync(f.kept(id), 'utf8')) as { run: Record<string, unknown> };
    Object.assign(kept.run, { elapsedSeconds: elapsed, limitSeconds: limit });
    writeFileSync(f.kept(id), JSON.stringify(kept).replaceAll('"nonfinite"', '1e309'));
    const out = await withRunLimit('2000', () => advance(f, 'tester', id, input));
    const lines = out.stderr.trimEnd().split('\n');
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(out.stderr).toContain(problem);
    expect(f.modes()).toEqual(['full']);
    expect(lines[0]).toMatch(/^tests: reused the test run made at .* on this tree$/);
    expect.soft(lines.filter((line) => /^ran /.test(line))).toEqual(showsTiming ? ['ran 1.25s of a 600s limit'] : []);
    if (showsTiming) expect.soft(lines.indexOf('ran 1.25s of a 600s limit')).toBeGreaterThan(0);
  }
}, TIMEOUT);
