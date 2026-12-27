import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { clearSavedReport, loadReport, loadReportRefusals, saveReport } from '../../src/io/report-store';
import { validTesterMutations, writeFixtureReport } from '../helpers';
import {
  advance, append, check, checkJson, cli, failed, message, missing, names, passed, pending, proposal, put,
  quote, selectionFixture, start, tester, PROP, PRV, SET, TIMEOUT,
} from './stage-selection-fixture';
import {
  CANNOT_CHECK, DART_CLOSED, DART_CLOSURE, DART_PARTIAL, FALLBACK, JEST_INTERRUPTED, JEST_MARKER, JEST_RUN_ERROR,
  JUNIT_CUTOFF, JUNIT_PARTIAL, MALFORMED, MISSING_DONE, NO_RESULTS, RATE_LIMIT, rawResult, withRunLimit,
} from './early-run-fixture';

const BUG = 'BUG-301';
const VIOLATED = 'PRV-002/S3';
const bugReport = tester(BUG, VIOLATED);
const reuse = /^tests: reused/m;

async function bugTester(configure?: NonNullable<Parameters<typeof selectionFixture>[0]>['configure']) {
  const f = selectionFixture({ select: false, ...(configure ? { configure } : {}) });
  await start(f, 'tester', BUG);
  append(f.fx.repo, 'tests/PRV-002.test.ts', '\n// Cover the regression\n');
  return f;
}

function assertUnchecked(f: Awaited<ReturnType<typeof bugTester>>, before: unknown) {
  expect(f.fx.ticket(BUG)).toEqual(before);
  expect(loadReportRefusals(f.fx.repo, BUG, 'tester')).toBe(0);
}

it('PIP-022/S5 An interrupted command cannot establish test coverage', async () => {
  for (const [end, exitCode, reason] of [['kill -TERM "$$"', null, /SIGTERM/], ['exit 143', 143, /\b143\b/]] as const) {
    const f = await bugTester((cfg, _selected, _full, scratch) => {
      cfg.testCommand = `printf x >> ${quote(join(scratch, 'starts'))}; cp ${quote(join(scratch, 'run.json'))} "{report}"; ${end}`;
    });
    put(f.scratch, 'run.json', JSON.stringify({
      testResults: [{ assertionResults: [...names(f.fx.repo, ['PRV-002']).filter((name) => name !== RATE_LIMIT).map(passed), pending('y')] }],
    }));
    const before = f.fx.ticket(BUG);
    const checked = await check(f, 'tester', BUG, bugReport);
    expect(checked.code, checked.stdout + checked.stderr).toBe(1);
    const diagnostic = new RegExp('^' + NO_RESULTS + '.*' + reason.source);
    const { ok, problems } = checkJson(checked);
    expect(ok).toBe(false);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(diagnostic);
    for (let n = 0; n < 2; n++) {
      const out = await f.fx.spec(bugReport, 'ticket', 'advance', BUG, '--format', 'json');
      expect(out.code, out.stdout + out.stderr).toBe(3);
      expect(JSON.parse(out.stdout)).toMatchObject({ next: null, status: 'in_progress', problems });
      expect(out.stderr).not.toMatch(reuse);
      assertUnchecked(f, before);
    }
    expect(readFileSync(join(f.scratch, 'starts'), 'utf8')).toBe('xxx');
    const run = await f.fx.spec('', 'test', '--format', 'json');
    expect(run.code, run.stdout + run.stderr).toBe(1);
    const result = JSON.parse(run.stdout) as { error: string | null };
    expect(result).toMatchObject({ exitCode, tests: [] });
    expect(result.error).toMatch(reason);

    put(f.scratch, 'run.json', DART_CLOSED);
    const interrupted = await check(f, 'tester', BUG, bugReport);
    expect(checkJson(interrupted).problems).toHaveLength(1);
    expect(checkJson(interrupted).problems[0]).toMatch(diagnostic);
    expect(interrupted.stdout).not.toContain(DART_CLOSURE);
    expect(existsSync(f.kept(BUG))).toBe(false);
  }
}, TIMEOUT);

it('PIP-022/S6 A report that ended early cannot establish test coverage', async () => {
  const f = await bugTester();
  const before = f.fx.ticket(BUG);
  const cases = [
    [DART_PARTIAL, MISSING_DONE],
    [JUNIT_PARTIAL, JUNIT_CUTOFF],
    ['{"success":', MALFORMED],
    [JEST_INTERRUPTED, JEST_MARKER],
    [JEST_RUN_ERROR, /Global setup failed/],
    [DART_CLOSED, DART_CLOSURE],
  ] as const;
  const reportFile = join(f.scratch, 'final.md');
  writeFixtureReport(reportFile, bugReport);
  for (const [body, reason] of cases) {
    rawResult(f, 'full', body, 1);
    const checked = await check(f, 'tester', BUG, bugReport);
    expect(checked.code, checked.stdout + checked.stderr).toBe(1);
    const problems = checkJson(checked).problems;
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^the test command gave no results: /);
    const detail = problems[0]?.slice(NO_RESULTS.length);
    if (typeof reason === 'string') expect(detail).toBe(reason);
    else expect(detail).toMatch(reason);

    for (const [source, input, flags] of [
      ['file', '', ['--report-file', reportFile]], ['stdin', bugReport, []], ['stored', '', []],
    ] as const) {
      if (source === 'stored') saveReport(f.fx.repo, BUG, bugReport);
      const out = await f.fx.spec(input, 'ticket', 'advance', BUG, ...flags, '--format', 'json');
      expect(out.code, out.stdout + out.stderr).toBe(3);
      expect(JSON.parse(out.stdout)).toMatchObject({ status: 'in_progress', next: null, problems });
      assertUnchecked(f, before);
      expect(loadReport(f.fx.repo, BUG)).toBe(source === 'stored' ? bugReport : null);
    }
    clearSavedReport(f.fx.repo, BUG);
  }

  rawResult(f, 'full', JSON.stringify({
    success: false,
    testResults: [{ assertionResults: names(f.fx.repo, ['PRV-002']).filter((name) => name !== RATE_LIMIT).map(passed) }],
  }));
  expect(checkJson(await check(f, 'tester', BUG, bugReport)).problems).toEqual([missing(VIOLATED)]);

  const build = await proposal('implementer', { lane: 'build', setup: { select: false } });
  build.fx.apply('reference/PROP-201.tester.patch');
  build.fx.apply('reference/PROP-201.implementer.patch');
  put(build.scratch, 'use-proof', '');
  build.results('full', names(build.fx.repo, ['PRV-001', 'SET-001']).map(passed));
  rawResult(build, 'proof', DART_PARTIAL, 1);
  const buildReport = message('implementer', PROP, validTesterMutations('PRV-001/S4', 'SET-001/S4'));
  const buildBefore = build.fx.ticket(PROP);
  const proof = await advance(build, 'implementer', PROP, buildReport);
  expect(proof.code, proof.stdout + proof.stderr).toBe(3);
  expect(proof.stderr).toMatch(/^the check could not run: the test command gave no results: on the code before the build: [^\n]*\bdone\b/m);
  expect(build.modes()).toEqual(['full', 'proof']);
  expect(build.fx.ticket(PROP)).toEqual(buildBefore);
  expect(loadReportRefusals(build.fx.repo, PROP, 'implementer')).toBe(0);

  const mixed = selectionFixture({ select: false, setup(dir) {
    const file = join(dir, 'tickets/PROP-205.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, 'stage: implementer'));
  } });
  put(mixed.fx.repo, 'src/conversation/copy.ts', 'export const copy = 1;\n');
  append(mixed.fx.repo, 'tests/PRV-001.test.ts', '\n// The implementer cannot edit this\n');
  rawResult(mixed, 'full', DART_CLOSED, 1);
  const refused = await mixed.fx.spec(message('implementer', 'PROP-205'), 'ticket', 'advance', 'PROP-205', '--report', '-', '--format', 'json');
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(JSON.parse(refused.stdout)).toMatchObject({
    attempt: 1,
    problems: [
      NO_RESULTS + DART_CLOSURE,
      "on a proposal the tests are the tester's and the implementer changes code only; revert tests/PRV-001.test.ts, or report a blocker that cites the scenario whose test is wrong",
    ],
  });
  expect(loadReportRefusals(mixed.fx.repo, 'PROP-205', 'implementer')).toBe(1);
}, TIMEOUT);

it('PIP-022/S8 Advance ignores an older cache entry for a partial run', async () => {
  for (const [finished, exitCode] of [[undefined, 143], [undefined, 0], [false, 143], ['true', 143], [true, 1]] as const) {
    const f = await bugTester();
    const red = names(f.fx.repo, ['PRV-002']).map((name) => name === RATE_LIMIT ? failed(name) : passed(name));
    f.results('full', red, { code: 1 });
    const current = await check(f, 'tester', BUG, bugReport);
    expect(checkJson(current), current.stderr).toMatchObject({ ok: true });
    const cache = JSON.parse(readFileSync(f.kept(BUG), 'utf8')) as { finished?: boolean | string; run: object };
    if (finished !== true) {
      cache.finished = finished;
      cache.run = { exitCode, error: null, tests: [{ name: FALLBACK, status: 'passed' }] };
      writeFileSync(f.kept(BUG), JSON.stringify(cache));
    }

    const out = await advance(f, 'tester', BUG, bugReport);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    if (finished === true) {
      expect(out.stderr).toMatch(reuse);
      expect(f.modes()).toEqual(['full']);
    } else {
      expect(out.stderr).not.toMatch(reuse);
      expect(f.modes()).toEqual(['full', 'full']);
    }
  }
}, TIMEOUT);

it('PIP-022/S9 A finished tester run shows a suite\'s message before test problems', async () => {
  const f = await proposal('tester', { setup: { select: false } });
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  const rows = inventory.filter((name) => name !== PRV).map(passed);
  const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4');
  const typeError = 'TypeError: gemini.stream is not a function';
  const wrong = { ...failed(PRV, 'TypeError'), failureMessages: [typeError] };
  const files = [
    { name: 'tests/core/app.test.ts', status: 'failed', message: "Cannot find module './nope'", assertionResults: [] },
    { name: 'tests/core/db.test.ts', status: 'failed', message: 'db is down\n  at beforeAll', assertionResults: [pending('suite hook')] },
  ];
  const perTest = `the test "${PRV}" fails with an error, not an assertion: ${typeError}; make it fail on what it asserts`;
  for (const repeat of [false, true]) {
    f.results('full', repeat ? rows : [...rows, wrong], { code: 1, files: repeat ? [
      ...files, { name: 'tests/core/token.test.ts', status: 'failed', message: typeError, assertionResults: [wrong] },
    ] : files });
    const checked = repeat
      ? await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', PROP, '--fresh', '--format', 'json'])
      : await check(f, 'tester', PROP, input);
    expect(checked.code, checked.stdout + checked.stderr).toBe(1);
    const { problems } = checkJson(checked);
    expect(problems.join('\n')).not.toContain(NO_RESULTS);
    const output = problems.join('\n');
    const ordered = [
      "tests/core/app.test.ts: Cannot find module './nope'",
      'tests/core/db.test.ts: db is down',
      ...(repeat ? ['tests/core/token.test.ts: ' + typeError] : []),
      perTest,
    ];
    let last = -1;
    for (const detail of ordered) {
      const at = output.indexOf(detail);
      expect(at, output).toBeGreaterThan(last);
      last = at;
    }
  }
  const red = failed(PRV);
  f.results('full', rows, { code: 1, files: [
    { name: 'tests/core/token.test.ts', status: 'failed', message: red.failureMessages[0] ?? '', assertionResults: [red] },
  ] });
  const accepted = await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', PROP, '--fresh', '--format', 'json']);
  expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
  expect(checkJson(accepted)).toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);

it('PIP-026/S14 Selected and full runs both end early', async () => {
  const f = await proposal('tester');
  const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4');
  const timedOut = 'the test command timed out after 2s';
  const timeout = NO_RESULTS + timedOut;
  const before = f.fx.ticket(PROP);
  const invoke = (args: string[]) => cli(f.fx.repo, 'spec', input, args);
  await withRunLimit('2000', async () => {
    rawResult(f, 'selected', '{"success":');
    f.results('full', [], { timeout: true });
    const problems = [NO_RESULTS + MALFORMED, timeout];
    const jsonCheck = await invoke(['check-report', 'tester', PROP, '--format', 'json']);
    expect(jsonCheck.code, jsonCheck.stdout + jsonCheck.stderr).toBe(1);
    expect(checkJson(jsonCheck)).toMatchObject({ ok: false, problems });
    const jsonAdvance = await invoke(['ticket', 'advance', PROP, '--format', 'json']);
    expect(jsonAdvance.code, jsonAdvance.stdout + jsonAdvance.stderr).toBe(3);
    expect(JSON.parse(jsonAdvance.stdout)).toMatchObject({ next: null, status: 'in_progress', problems });
    const textCheck = await invoke(['check-report', 'tester', PROP]);
    expect(textCheck.code).toBe(1);
    expect(textCheck.stdout.trimEnd().split('\n')).toEqual(['report rejected:', ...problems.map((p) => '- ' + p)]);
    const textAdvance = await invoke(['ticket', 'advance', PROP]);
    expect(textAdvance.code, textAdvance.stdout + textAdvance.stderr).toBe(3);
    expect(f.modes().sort()).toEqual([...Array<string>(8).fill('full'), ...Array<string>(4).fill('selected')]);
    const diagnostics = textAdvance.stderr.split('\n').filter((line) => !/^(?:tests: |ran |timed out after )|waiting for a test run/.test(line));
    expect(diagnostics.slice(0, 2)).toEqual(problems.map((p) => CANNOT_CHECK + p));
    expect(diagnostics.filter((line) => line.startsWith(CANNOT_CHECK))).toHaveLength(2);
    expect(textAdvance.stderr.trimEnd().split('\n').at(-1)).toMatch(/same command again/i);
    f.results('selected', [passed(SET)], { timeout: true });
    const both = await invoke(['ticket', 'advance', PROP, '--format', 'json']);
    expect(both.code).toBe(3);
    expect(JSON.parse(both.stdout)).toMatchObject({ problems: [timeout, timeout] });
    expect(f.modes().slice(12).sort()).toEqual(['full', 'full', 'selected', 'selected']);
    expect(f.fx.ticket(PROP)).toEqual(before);
    expect(loadReportRefusals(f.fx.repo, PROP, 'tester')).toBe(0);
    expect(existsSync(f.kept(PROP))).toBe(false);
  });
}, TIMEOUT);
