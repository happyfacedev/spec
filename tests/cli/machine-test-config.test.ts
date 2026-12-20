import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { safeJson } from './build-lane-fixture';
import { configCli, LOCAL, writeLocalConfig } from './config-set-helpers';
import { FIRST, finish, g, main, noCandidate, project, readMergeTicket } from './merge-candidate-fixture';
import { TASK, TIMEOUT, advance, append, check, selectionFixture, start } from './stage-selection-fixture';
import { loadLines, testTimingLines, virtualLoad } from './test-load-fixture';

const firstLine = (text: string) => text.split('\n')[0];

it('PIP-054/S5 Invalid machine policy gives no test results', async () => {
  const stage = selectionFixture({ select: false, configure(cfg) { cfg.testLoad = { max1m: 1, maxWaitSeconds: 0.05 }; } });
  await start(stage, 'implementer');
  append(stage.fx.repo, 'src/app.ts', '\n// Work on the ticket\n');
  const primed = await check(stage);
  expect(primed.code, primed.stdout + primed.stderr).toBe(0);
  const retained = fs.readFileSync(stage.kept(TASK), 'utf8');
  const ticket = stage.fx.ticket(TASK);
  const calls = stage.calls().length;

  const merge = project({ configure(cfg) { cfg.testLoad = { max1m: 1, maxWaitSeconds: 0.05 }; } });
  const tip = finish(merge);
  const base = main(merge);
  const done = readMergeTicket(merge.repo, FIRST);
  const heldLock = `${process.pid} fixture-holder\n`;
  fs.mkdirSync(join(merge.repo, '.git/spec'), { recursive: true });
  fs.writeFileSync(merge.lock, heldLock);
  const lockLinks = vi.spyOn(fs, 'linkSync');
  syncBuiltinESMExports();
  const restore = virtualLoad(() => [8, 9, 0]);
  const cases = [
    { key: 'maxTestRun', raw: '{"maxTestRun":1}' },
    { key: 'max15m', raw: '{"testLoad":{"max15m":2}}' },
    { key: 'maxTestRuns', raw: '{"maxTestRuns":0}' },
    { key: 'maxTestRuns', raw: '{"maxTestRuns":"2"}' },
    { key: 'maxWorkers', raw: '{"maxWorkers":1.5}' },
    { key: 'maxWorkers', raw: '{"maxWorkers":0}' },
    { key: 'max1m', raw: '{"testLoad":{"max1m":-1}}' },
    { key: '', raw: '{"maxWorkers":' },
    { key: '', raw: null },
  ];
  try {
    for (const { key, raw } of cases) {
      for (const repo of [stage.fx.repo, merge.repo]) {
        writeLocalConfig(repo, {});
        const path = join(repo, LOCAL);
        if (raw !== null) fs.writeFileSync(path, raw);
        else if (process.getuid?.() !== 0 && process.platform !== 'win32') fs.chmodSync(path, 0);
        else {
          // A directory cannot be read as a JSON file, even by root.
          fs.rmSync(path);
          fs.mkdirSync(path);
        }
      }
      const label = raw ?? 'unreadable local file';
      const mergeCalls = merge.events().length;
      try {
        const lint = await merge.spec(['lint', '--format', 'json']);
        expect.soft(lint.code, label).toBe(1);
        const findings = safeJson<{ findings: { rule: string; severity: string; file: string; message: string }[] }>(lint.stdout)?.findings ?? [];
        expect.soft(findings.some(({ rule, severity, file, message }) =>
          rule === 'L001' && severity === 'error' && /(?:^|\/)config\.local\.json$/.test(file) && (!key || message.includes(key))), label).toBe(true);

        lockLinks.mockClear();
        const test = await merge.spec(['test', 'PRV-001/S1', '--format', 'json']);
        const diagnostic = firstLine(test.stderr);
        expect.soft(test.code, label).toBe(1);
        expect.soft(test.stdout, label).toBe('');
        expect.soft(diagnostic, label).toContain('config.local.json');
        if (key) expect.soft(diagnostic, label).toContain(key);

        const gaps = await merge.spec(['gaps', '--format', 'json']);
        expect.soft(gaps.code, label).toBe(1);
        expect.soft(gaps.stdout, label).toBe('');
        expect.soft(gaps.stderr, label).toContain(diagnostic ?? '');
        for (const out of [test, gaps]) {
          expect.soft(loadLines(out.stderr), label).toEqual([]);
          expect.soft(testTimingLines(out.stderr), label).toEqual([]);
        }
        expect.soft(fs.existsSync(join(merge.repo, '.git/spec-test-requests')), label).toBe(false);
        expect.soft(fs.existsSync(join(merge.repo, '.git/spec-test-runs')), label).toBe(false);

        const checked = await check(stage);
        expect.soft(checked.code, label).toBe(1);
        expect.soft(checked.stderr + checked.stdout, label).toContain('config.local.json');
        expect.soft(checked.stderr + checked.stdout, label).not.toContain('tests: reused');
        expect.soft(loadLines(checked.stderr), label).toEqual([]);
        expect.soft(testTimingLines(checked.stderr), label).toEqual([]);

        lockLinks.mockClear();
        const merged = await merge.spec(['merge', FIRST], { env: { SPEC_MERGE_LOCK_TIMEOUT_MS: '1' } });
        expect.soft(merged.code, label).toBe(2);
        expect.soft(firstLine(merged.stderr), label).toBe(diagnostic);
        expect.soft(lockLinks.mock.calls.map(([, target]) => target), label).not.toContain(merge.lock);
        expect.soft(loadLines(merged.stderr), label).toEqual([]);
        expect.soft(merge.events().length, label).toBe(mergeCalls);
        expect.soft(fs.readFileSync(merge.lock, 'utf8'), label).toBe(heldLock);
        expect.soft(main(merge), label).toBe(base);
        expect.soft(g(merge.repo, 'rev-parse', 'ticket/' + FIRST), label).toBe(tip);
        expect.soft(readMergeTicket(merge.repo, FIRST), label).toEqual(done);
        noCandidate(merge);
      } finally {
        // Keep subsequent cases independent, including if the current CLI accepts one bad value.
        fs.rmSync(join(merge.repo, LOCAL), { recursive: true, force: true });
        fs.rmSync(join(stage.fx.repo, LOCAL), { recursive: true, force: true });
      }
    }

    writeLocalConfig(stage.fx.repo, { maxTestRun: 1 });
    fs.rmSync(stage.kept(TASK), { force: true });
    const fresh = await check(stage);
    expect.soft(fresh.code, fresh.stdout + fresh.stderr).toBe(1);
    expect.soft(fresh.stdout + fresh.stderr).toContain('maxTestRun');
    expect.soft(stage.calls().length).toBe(calls);
    fs.writeFileSync(stage.kept(TASK), retained);
    const advanced = await advance(stage);
    expect.soft(advanced.code, advanced.stdout + advanced.stderr).toBe(3);
    expect.soft(advanced.stderr).toContain('the check could not run');
    expect.soft(advanced.stderr).toContain('config.local.json');
    expect.soft(advanced.stderr).toContain('maxTestRun');
    expect.soft(advanced.stderr).not.toContain('report refused (attempt');
    expect.soft(advanced.stderr).not.toContain('tests: reused');
    expect.soft(stage.calls().length).toBe(calls);
    expect.soft(stage.fx.ticket(TASK)).toEqual(ticket);
    expect.soft(loadReportRefusals(stage.fx.repo, TASK, 'implementer')).toBe(0);
  } finally {
    restore();
    lockLinks.mockRestore();
    syncBuiltinESMExports();
  }
}, TIMEOUT);

it('PIP-054/S8 Local config edits retain machine settings and validate the whole file', async () => {
  const f = selectionFixture({ select: false });
  const settings = {
    maxTestRuns: 1, maxWorkers: 2, testLoad: { max1m: 3.5, max5m: 4.5, maxWaitSeconds: 0 }, unavailableModels: { haiku: true },
  };
  writeLocalConfig(f.fx.repo, settings);
  const lint = await f.fx.spec('', 'lint', '--format', 'json');
  expect.soft(lint.code, lint.stdout + lint.stderr).toBe(0);
  const set = () => configCli(f.fx.repo, ['config', 'set', 'delegation.claude-code.reviewer', 'opus', '--local']);
  const changed = await set();
  expect.soft(changed.code, changed.stdout + changed.stderr).toBe(0);
  const path = join(f.fx.repo, LOCAL);
  expect.soft(JSON.parse(fs.readFileSync(path, 'utf8'))).toMatchObject({
    ...settings, delegation: { 'claude-code': { reviewer: 'opus' } },
  });

  writeLocalConfig(f.fx.repo, { ...settings, maxTestRun: 7 });
  const original = fs.readFileSync(path, 'utf8');
  const test = await f.fx.spec('', 'test');
  expect.soft(test.code, test.stdout + test.stderr).toBe(1);
  const diagnostic = firstLine(test.stderr);
  expect.soft(diagnostic).toContain('config.local.json');
  expect.soft(diagnostic).toContain('maxTestRun');
  const rejected = await set();
  expect.soft(rejected.code, rejected.stdout + rejected.stderr).toBe(2);
  expect.soft(firstLine(rejected.stderr)).toBe(diagnostic);
  expect.soft(fs.readFileSync(path, 'utf8')).toBe(original);
}, TIMEOUT);
