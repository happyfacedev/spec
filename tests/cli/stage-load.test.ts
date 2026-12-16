import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { FIRST, DRAFT, finish, main, merge, project } from './merge-candidate-fixture';
import {
  TASK, TIMEOUT, advance, append, check, checkJson, config, failed, message, passed, selectionFixture, start, tester, waitFor,
} from './stage-selection-fixture';
import { loadClock, loadLines, startLoadLines, virtualLoad } from './test-load-fixture';

const LOAD = 'test start load 3.00/4.00';
const CAPPED = 'load wait limit reached after 1s; starting tests anyway';

it('PIP-034/S16 A refusal or a check that could not run shows the starting load', async () => {
  for (const [platform, sample, lines] of [
    ['darwin', [3, 4, 99], [LOAD]],
    ['darwin', [0, 0, 0], ['test start load 0.00/0.00']],
    ['win32', [5, 6, 99], []],
  ] as const) {
    const f = selectionFixture({ select: false, configure(cfg) {
      cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 1 };
      cfg.flakyRerun = false;
    } });
    await start(f, 'implementer');
    append(f.fx.repo, 'src/app.ts', '\n// Work to check\n');
    f.results('full', [failed('saves a draft')], { code: 1 });
    const restore = virtualLoad(() => [...sample], platform);
    try {
      const problem = 'tests fail (exit 1): saves a draft';
      const out = await check(f);
      expect(out.code).toBe(1);
      expect(checkJson(out).problems, out.stdout + out.stderr).toEqual([problem]);
      expect(startLoadLines(out.stderr)).toEqual(lines);
      expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
      const refused = await advance(f);
      expect(refused.code).toBe(1);
      expect(refused.stderr.includes('report refused (attempt 1 of 3):\n- ' + problem)).toBe(true);
      expect(startLoadLines(refused.stderr)).toEqual(lines);
      expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);

      const before = f.calls().length;
      const wrongRole = await advance(f, 'implementer', TASK, message('reviewer'));
      expect(wrongRole.code).toBe(1);
      expect(startLoadLines(wrongRole.stderr)).toEqual([]);
      expect(f.calls().length).toBe(before);
    } finally {
      restore();
    }
  }

  for (const capped of [false, true]) {
    const f = selectionFixture({ select: false, configure(cfg) {
      cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 1 };
    } });
    await start(f, 'implementer');
    append(f.fx.repo, 'src/app.ts', '\n// Work to check\n');
    f.results('full', [], { report: 'none' });
    const before = f.fx.ticket(TASK);
    let sampled = false;
    const restore = virtualLoad(() => { sampled = true; return [capped ? 8 : 3, 4, 99]; });
    const clock = loadClock();
    const advancing = advance(f);
    try {
      if (capped) {
        await waitFor(() => sampled && vi.getTimerCount() > 0, advancing, 'over-threshold check waits up to its cap');
        expect(f.calls()).toEqual([]);
        await vi.advanceTimersByTimeAsync(1000);
      }
      const out = await advancing;
      expect(out.code, out.stdout + out.stderr).toBe(3);
      expect(out.stderr.includes('the check could not run: the test command gave no results: the test command wrote no report to {report}')).toBe(true);
      expect(startLoadLines(out.stderr)).toEqual([capped ? 'test start load 8.00/4.00' : LOAD]);
      expect(loadLines(out.stderr)).toEqual(capped ? [CAPPED] : []);
      expect(f.modes()).toEqual(['full']);
      expect(f.fx.ticket(TASK)).toEqual(before);
      expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
      expect(existsSync(f.kept(TASK))).toBe(false);
    } finally {
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(1000);
      await advancing;
      restore();
      clock();
    }
  }

  for (const legacy of [false, true]) {
    const id = 'BUG-301';
    const f = selectionFixture({ select: false, configure(cfg) {
      cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 1 };
    } });
    await start(f, 'tester', id);
    append(f.fx.repo, 'tests/PRV-002.test.ts', '\n// Add the reproduction\n');
    const input = tester(id, 'PRV-002/S3');
    const problem = "the test for PRV-002/S3 passes on the current code; a bug's test must fail before the fix";
    f.results('full', [
      passed('PRV-002/S1 Fallback enabled'),
      passed('PRV-002/S2 Fallback disabled'),
      passed('PRV-002/S3 Fallback provider also rate-limits'),
      passed('PRV-002/S4 Fallback provider not enabled'),
    ]);
    let sample: [number, number, number] = [3, 4, 99];
    const restore = virtualLoad(() => sample);
    try {
      const checked = await check(f, 'tester', id, input);
      expect(checked.code).toBe(1);
      expect(checkJson(checked).problems, checked.stderr).toEqual([problem]);
      expect(existsSync(f.kept(id))).toBe(true);
      const kept = JSON.parse(readFileSync(f.kept(id), 'utf8')) as { run: Record<string, unknown> };
      expect(kept.run.startLoad).toEqual([3, 4]);
      if (legacy) {
        delete kept.run.startLoad;
        delete kept.run.endLoad;
        delete kept.run.loadWaitSeconds;
        writeFileSync(f.kept(id), JSON.stringify(kept));
      }
      sample = [8, 9, 99];
      const out = await advance(f, 'tester', id, input);
      const lines = out.stderr.split('\n');
      expect(out.code).toBe(1);
      expect(out.stderr.includes(problem)).toBe(true);
      expect(f.modes()).toEqual(['full']);
      expect(loadLines(out.stderr)).toEqual([]);
      expect(startLoadLines(out.stderr)).toEqual(legacy ? [] : [LOAD]);
      expect(lines[0]?.startsWith('tests: reused the test run made at ')).toBe(true);
      if (!legacy) expect(lines.indexOf(LOAD) > 0).toBe(true);
    } finally {
      restore();
    }
  }

  for (const inBase of [true, false]) {
    const f = project({ configure(cfg) {
      cfg.flakyRerun = false;
      if (inBase) cfg.testLoad = { max1m: 3.5 };
    } });
    finish(f, FIRST, () => {
      f.write('src/app.ts', 'ticket app\n');
      config(f.repo, (cfg) => {
        if (inBase) delete cfg.testLoad;
        else cfg.testLoad = { max1m: 0, maxWaitSeconds: 1 };
      });
    });
    const before = main(f);
    f.state('result-1', DRAFT);
    f.state('result-2', DRAFT);
    const restore = virtualLoad(() => [3, 4, 99]);
    try {
      const out = await merge(f);
      expect(out.code).toBe(1);
      expect(out.stdout.includes(`after merging ticket/${FIRST} tests fail (${DRAFT})`), out.stdout + out.stderr).toBe(true);
      expect(main(f)).toBe(before);
      expect(f.events().map(({ label }) => label)).toEqual(['tests', 'tests']);
      expect(startLoadLines(out.stderr)).toEqual(inBase ? [LOAD] : []);
      expect(loadLines(out.stderr)).toEqual([]);
    } finally {
      restore();
    }
  }
}, TIMEOUT);
