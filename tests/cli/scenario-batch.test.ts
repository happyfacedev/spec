// PIP-063: `spec test` takes several scenario or ticket IDs, runs their files once and says why each
// test failed; a run given IDs serves no gate (also PIP-041/S33 and PIP-044/S10).
import { appendFileSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { safeJson } from './build-lane-fixture';
import { BATCH, batchProject, CNV, CNV1, PRV, S1, S3, SET, SET1, type Row } from './scenario-batch-fixture';
import { FIRST, OTHER, file, records, runningBaseline, scenarioFixture, withScenarioCommand } from './scenario-selection-fixture';
import { begin, branch, change, DOCS, FALLBACK, record, routeFixture, selectResults, stageRecord, withCoverage } from './short-route-fixture';
import { advance, cli, commit, config, failed, gitOk, names, passed, pending, put, setTicket, start, TASK, TIMEOUT } from './stage-selection-fixture';

interface Json {
  exitCode: number | null;
  error: string | null;
  elapsedSeconds: number;
  tests: { name: string; status: string; failureKind?: string; failureMessage?: string; failureFrame?: string }[];
  scenarios?: string[];
  files?: string[];
  missingScenarios?: string[];
  turnWaitSeconds?: number;
}
const parsed = (out: { stdout: string; stderr: string }): Json => {
  const json = safeJson<Json>(out.stdout);
  expect(json, out.stdout + out.stderr).toBeTruthy();
  return json as Json;
};
const lines = (text: string) => text.split('\n');
const noTest = (...ids: string[]) => `spec test: no test ran for ${ids.join(', ')}`;
const BATCH_MEMBERS = ['scenarios', 'files', 'missingScenarios', 'turnWaitSeconds'];

it('PIP-063/S1 Several scenarios run once, in their own files', async () => {
  const f = batchProject();
  await f.seed();
  const before = f.calls().length;
  const argv = ['test', 'SET-001/S1', 'PRV-002/S3', 'PRV-002/S1', 'PRV-002/S1'];
  const out = await f.spec(argv);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const calls = f.calls().slice(before);
  expect(calls.map(({ mode, files }) => ({ mode, files }))).toEqual([{ mode: 'scenario', files: [PRV, SET] }]);
  expect(calls[0]?.turns).toHaveLength(1);
  expect(out.stdout).toBe([
    `PASS ${S1}`, `PASS ${S3}`, 'PASS PRV-001/S1 Streams tokens', `PASS ${SET1}`, 'PASS settings smoke',
    '5 passed, 0 failed, 0 skipped (exit 0)', '',
  ].join('\n'));

  // A failing test of another scenario in a file the call ran still fails the call.
  f.manifest({ ...BATCH, [SET]: { tests: [passed(SET1), failed('settings smoke')] } });
  const red = await f.spec(argv);
  expect(red.code, red.stdout + red.stderr).toBe(1);
  expect(lines(red.stdout)).toContain('FAIL settings smoke');
  expect(lines(red.stdout)).toContain('4 passed, 1 failed, 0 skipped (exit 1)');

  const single = f.calls().length;
  const one = await f.spec(['test', 'PRV-002/S1']);
  expect(one.code, one.stdout + one.stderr).toBe(0);
  expect(f.calls().slice(single).map(({ mode, files }) => ({ mode, files }))).toEqual([{ mode: 'scenario', files: [PRV] }]);
}, TIMEOUT);

it('PIP-063/S2 New and edited tests are found before any full run knows them', async () => {
  const OTHER_TEST = 'test/other.test.ts';
  const AGENT = 'test/support/agent.ts';
  const NEW = 'test/new.test.ts';
  const files = { [PRV]: { tests: [passed(S1)] }, [OTHER_TEST]: { tests: [passed('other smoke')] } };
  const sources = { [AGENT]: '// helper for PRV-002\n', [PRV]: "it('PRV-002/S1 Fallback enabled', () => {});\n" };
  const added = "describe('PRV-002', () => { it('S4 Retries', () => {}); });\n";
  const retries = passed('PRV-002 S4 Retries');

  const f = batchProject({ files, sources });
  await f.seed();
  put(f.fx.repo, NEW, added);
  appendFileSync(join(f.fx.repo, OTHER_TEST), '// edited\n');
  appendFileSync(join(f.fx.repo, AGENT), '// edited\n');
  f.manifest({ ...files, [NEW]: { tests: [retries] } });
  let before = f.calls().length;
  const out = await f.spec(['test', 'PRV-002/S1', 'PRV-002/S4']);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(f.calls().slice(before).map(({ files: given }) => given)).toEqual([[NEW, PRV]]);

  // With no usable report every test file holding the feature ID counts, in either spelling.
  const UNDER = 'test/under.test.ts';
  const none = batchProject({ files, sources });
  put(none.fx.repo, NEW, added);
  put(none.fx.repo, UNDER, 'function test_PRV_002_S1_again() {}\n');
  none.manifest({ ...files, [NEW]: { tests: [retries] } });
  const all = await none.spec(['test', 'PRV-002/S1', 'PRV-002/S4']);
  expect(all.code, all.stdout + all.stderr).toBe(0);
  expect(none.calls().map(({ files: given }) => given)).toEqual([[NEW, PRV, UNDER]]);

  // Only a full-suite file holds the new test: the feature's other files from the report run.
  const helper = batchProject({ files, sources });
  await helper.seed();
  appendFileSync(join(helper.fx.repo, AGENT), "// group 'PRV-002', test 'S4 Retries'\n");
  before = helper.calls().length;
  await helper.spec(['test', 'PRV-002/S4']);
  expect(helper.calls().slice(before).map(({ mode, files: given }) => ({ mode, files: given })))
    .toEqual([{ mode: 'scenario', files: [PRV] }]);
}, TIMEOUT);

it('PIP-063/S3 A ticket ID stands for the ticket\'s scenarios', async () => {
  let ids: string[] = [];
  const f = batchProject({
    setup(dir) {
      setTicket(dir, TASK, (text) => text.replace(/^touches: .*$/m, 'touches: [PRV-002]').replace(/^violates: .*$/m, 'violates: [SET-001/S1]'));
      setTicket(dir, 'TASK-102', (text) => text.replace(/^touches: .*$/m, 'touches: [conversation.Message.meta]'));
    },
    files(dir) {
      const prv = names(dir, ['PRV-002']);
      const set = names(dir, ['SET-001']);
      ids = [...prv, ...set].map((name) => name.split(' ')[0] ?? '');
      return { [PRV]: { tests: prv.map(passed) }, [SET]: { tests: set.map(passed) }, [CNV]: { tests: [passed(CNV1)] } };
    },
  });
  await f.seed();
  // TASK-101 violates only SET-001/S1: every scenario of both features in its scope is asked for.
  expect(ids).toEqual(expect.arrayContaining(['PRV-002/S4', 'SET-001/S2']));

  let before = f.calls().length;
  const out = await f.spec(['test', TASK, '--format', 'json']);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(parsed(out).scenarios).toEqual(ids);
  expect(f.calls().slice(before).map(({ files }) => files)).toEqual([[PRV, SET]]);

  before = f.calls().length;
  const more = await f.spec(['test', TASK, 'CNV-001/S1', '--format', 'json']);
  expect(more.code, more.stdout + more.stderr).toBe(0);
  expect(parsed(more).scenarios).toEqual(['CNV-001/S1', ...ids]);
  expect(f.calls().slice(before).map(({ files }) => files)).toEqual([[CNV, PRV, SET]]);

  const unknown = await f.whileHeld(['test', 'PRV-002/S1', 'TASK-999']);
  expect(unknown.code).toBe(2);
  expect(unknown.stderr.startsWith('Unknown TASK-999. spec test takes scenario IDs, ticket IDs, or nothing for every test.'), unknown.stderr).toBe(true);

  const empty = await f.whileHeld(['test', 'TASK-102']);
  expect(empty.code).toBe(1);
  expect(lines(empty.stderr)).toContain('spec test: TASK-102 has no scenario in its scope');
}, TIMEOUT);

it('PIP-063/S4 A scenario that no test ran for fails the call', async () => {
  const later = 'PRV-002/S10 Later';
  const files = { [PRV]: { tests: [passed(S1), passed(later)] } };
  const f = batchProject({ files });
  await f.seed();

  const out = await f.spec(['test', 'PRV-002/S1', 'PRV-002/S9', '--format', 'json']);
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(lines(out.stderr)).toContain(noTest('PRV-002/S9'));
  expect(parsed(out).missingScenarios).toEqual(['PRV-002/S9']);
  expect(parsed(out).tests.map(({ name, status }) => [name, status])).toEqual([[S1, 'passed'], [later, 'passed']]);

  f.manifest({ [PRV]: { tests: [passed(later)] } });
  const longer = await f.spec(['test', 'PRV-002/S1', '--format', 'json']);
  expect(longer.code, longer.stdout + longer.stderr).toBe(1);
  expect(lines(longer.stderr)).toContain(noTest('PRV-002/S1'));
  expect(parsed(longer).missingScenarios).toEqual(['PRV-002/S1']);

  f.manifest({ [PRV]: { tests: [pending(S1)] } });
  const skipped = await f.spec(['test', 'PRV-002/S1', '--format', 'json']);
  expect(skipped.code, skipped.stdout + skipped.stderr).toBe(0);
  expect(parsed(skipped)).not.toHaveProperty('missingScenarios');
  expect(skipped.stderr).not.toContain('no test ran for');

  // One ID run through testCommand is checked the same way.
  const plain = batchProject({ files, fileCommand: false });
  const absent = await plain.spec(['test', 'PRV-002/S9', '--format', 'json']);
  expect(absent.code, absent.stdout + absent.stderr).toBe(1);
  expect(plain.calls().map(({ mode, filter }) => ({ mode, filter }))).toEqual([{ mode: 'full', filter: 'PRV-002/S9' }]);
  expect(lines(absent.stderr)).toContain(noTest('PRV-002/S9'));
  expect(parsed(absent).missingScenarios).toEqual(['PRV-002/S9']);
  plain.manifest({ [PRV]: { tests: [passed(later)] } });
  const prefix = await plain.spec(['test', 'PRV-002/S1', '--format', 'json']);
  expect(prefix.code, prefix.stdout + prefix.stderr).toBe(1);
  expect(parsed(prefix).missingScenarios).toEqual(['PRV-002/S1']);

  // No file for any requested scenario: no results, no test command and no turn.
  const nothing = await f.whileHeld(['test', 'CNV-002/S1', '--format', 'json']);
  expect(nothing.code, nothing.stdout + nothing.stderr).toBe(1);
  expect(parsed(nothing).error).toBe('no test ran for CNV-002/S1');
  expect(parsed(nothing)).not.toHaveProperty('files');
}, TIMEOUT);

// Long enough to hold every line a failure frame below names.
const SOURCE = '// line\n'.repeat(20);

/** A project with only testCommand, holding the files the failure frames of PIP-063/S5 and S6 name. */
function failureProject() {
  const f = batchProject({
    fileCommand: false,
    files: { [PRV]: { tests: [passed(S1)] } },
    sources: {
      [PRV]: SOURCE,
      'test/prv_test.dart': SOURCE,
      'test/cart_test.dart': SOURCE,
      'test/cart.test.ts': SOURCE,
      'lib/cart.dart': SOURCE,
      'pubspec.yaml': 'name: shop\n',
    },
  });
  // A real project file under node_modules, in place of the fixture's link to this repository's.
  unlinkSync(join(f.fx.repo, 'node_modules'));
  mkdirSync(join(f.fx.repo, 'node_modules/chai'), { recursive: true });
  writeFileSync(join(f.fx.repo, 'node_modules/chai/index.js'), '// chai\n'.repeat(20));
  return f;
}

/** A Dart or Flutter JSON event stream holding one suite's failed tests. */
function dart(suite: string, failures: { name: string; error: string; stack: string; print?: string | string[] }[]) {
  const events = [
    { protocolVersion: '0.1.1', type: 'start', time: 0 },
    { type: 'suite', suite: { id: 0, path: suite }, time: 0 },
    ...failures.flatMap(({ name, error, stack, print }, i) => [
      { type: 'testStart', test: { id: i + 1, name, suiteID: 0 }, time: 1 },
      ...[print ?? []].flat().map((message) => ({ type: 'print', testID: i + 1, messageType: 'print', message, time: 2 })),
      { type: 'error', testID: i + 1, error, stackTrace: stack, isFailure: print === undefined, time: 2 },
      { type: 'testDone', testID: i + 1, result: print === undefined ? 'failure' : 'error', hidden: false, skipped: false, time: 3 },
    ]),
    { type: 'done', success: false, time: 4 },
  ];
  return events.map((event) => JSON.stringify(event)).join('\n') + '\n';
}

it('PIP-063/S5 The same call says why each test failed', async () => {
  const f = failureProject();
  const name = 'PRV-002/S3 Falls back';
  const red = (message: string): Row => ({ title: name, status: 'failed', failureMessages: [message] });
  const report = (row: Row) => { f.manifest({ [PRV]: { tests: [row] } }); };
  report(red([
    'AssertionError: expected 1 to be 2',
    `    at ${f.root}/node_modules/chai/index.js:10:3`,
    `    at ${f.root}/test/prv.test.ts:12:5`,
  ].join('\n')));

  const text = await f.spec(['test', 'PRV-002/S3']);
  expect(text.code, text.stdout + text.stderr).toBe(1);
  expect(text.stdout).toContain(`FAIL ${name}\n  assertion: AssertionError: expected 1 to be 2\n  at test/prv.test.ts:12\n`);
  const json = await f.spec(['test', 'PRV-002/S3', '--format', 'json']);
  expect(parsed(json).tests).toMatchObject([{
    name, failureKind: 'assertion', failureMessage: 'AssertionError: expected 1 to be 2', failureFrame: 'test/prv.test.ts:12',
  }]);

  // With no ID the same report prints and returns neither.
  const bare = await f.spec(['test']);
  expect(bare.stdout).toBe(`FAIL ${name}\n0 passed, 1 failed, 0 skipped (exit 1)\n`);
  const bareJson = await f.spec(['test', '--format', 'json']);
  expect(parsed(bareJson).tests[0]).not.toHaveProperty('failureMessage');
  expect(parsed(bareJson).tests[0]).not.toHaveProperty('failureFrame');

  // 25 lines, with colour codes: the first 20 and a count of the rest.
  const numbered = Array.from({ length: 24 }, (_, i) => `line ${i + 2}`);
  report(red(['Error: \u001b[31mline 1\u001b[39m', ...numbered, `    at ${f.root}/test/prv.test.ts:3:1`].join('\n')));
  const kept = ['Error: line 1', ...numbered.slice(0, 19), '... 5 more lines'];
  const long = await f.spec(['test', 'PRV-002/S3', '--format', 'json']);
  expect(parsed(long).tests[0]?.failureMessage).toBe(kept.join('\n'));
  const longText = await f.spec(['test', 'PRV-002/S3']);
  expect(longText.stdout).toContain(`FAIL ${name}\n  error: ${kept.join('\n  ')}\n  at test/prv.test.ts:3\n`);
  expect(longText.stdout).not.toContain('\u001b');

  // A Dart failure, whose message holds its own expected and actual lines.
  f.raw(dart(`${f.root}/test/prv_test.dart`, [{
    name,
    error: 'Expected: <2>\n  Actual: <1>\n',
    stack: 'package:matcher                                     expect\ntest/prv_test.dart 6:33                             main.<fn>\n',
  }]));
  const dartText = await f.spec(['test', 'PRV-002/S3']);
  expect(dartText.stdout).toContain(`FAIL ${name}\n  assertion: Expected: <2>\n    Actual: <1>\n  at test/prv_test.dart:6\n`);

  // The project's own package path counts as its file under lib.
  f.raw(dart(`${f.root}/test/prv_test.dart`, [{
    name,
    error: 'Expected: <3>\n  Actual: <4>\n',
    stack: 'package:shop/cart.dart 1:15                        total\ntest/prv_test.dart 3:1                              main.<fn>\n',
  }]));
  const own = await f.spec(['test', 'PRV-002/S3', '--format', 'json']);
  expect(parsed(own).tests[0]?.failureFrame).toBe('lib/cart.dart:1');
}, TIMEOUT);

it('PIP-063/S6 Failures reported outside the test are explained too', async () => {
  const f = failureProject();
  const name = 'PRV-002/S3 Falls back';
  const where = `file://${f.root}/test/cart_test.dart`;
  const bar = '═'.repeat(60);
  f.raw(dart(`${f.root}/test/cart_test.dart`, [{
    name,
    error: `Test failed. See exception logs above.\nThe test description was: ${name}`,
    stack: '',
    print: [
      '══╡ EXCEPTION CAUGHT BY FLUTTER TEST FRAMEWORK ╞' + bar,
      'The following TestFailure was thrown running a test:',
      'Expected: exactly one matching candidate',
      '  Actual: _TextWidgetFinder:<Found 0 widgets>',
      '',
      'When the exception was thrown, this was the stack:',
      '#4      fail (package:matcher/src/expect/expect.dart:149:31)',
      `#5      main.<anonymous closure> (${where}:10:5)`,
      '<asynchronous suspension>',
      '',
      'The test description was:',
      `  ${name}`,
      bar,
    ].join('\n'),
  }]));
  const widget = await f.spec(['test', 'PRV-002/S3', '--format', 'json']);
  expect(widget.code, widget.stdout + widget.stderr).toBe(1);
  const test = parsed(widget).tests[0];
  expect(test?.failureMessage ?? '').toContain('Expected: exactly one matching candidate\n  Actual: _TextWidgetFinder:<Found 0 widgets>');
  expect(test?.failureFrame).toBe('test/cart_test.dart:10');

  // Two printed exceptions, as `flutter test --machine` writes a layout overflow followed by a
  // failed find: the message and the frame both come from the first, never the frame of the second.
  const caught = (library: string, ...body: string[]) =>
    [`══╡ EXCEPTION CAUGHT BY ${library} ╞${bar}`, ...body, bar].join('\n');
  f.raw(dart(`${f.root}/test/cart_test.dart`, [{
    name,
    error: `Test failed. See exception logs above.\nThe test description was: ${name}`,
    stack: '',
    print: [
      caught('RENDERING LIBRARY',
        'The following assertion was thrown during layout:',
        'A RenderFlex overflowed by 4200 pixels on the right.',
        '',
        'The relevant error-causing widget was:',
        '  Row',
        `  Row:${where}:17:48`,
        '',
        'The overflowing RenderFlex has an orientation of Axis.horizontal.'),
      caught('FLUTTER TEST FRAMEWORK',
        'The following TestFailure was thrown running a test:',
        'Expected: exactly one matching candidate',
        '  Actual: _TextWidgetFinder:<Found 0 widgets>',
        '',
        'When the exception was thrown, this was the stack:',
        `#4      main.<anonymous closure> (${where}:18:5)`,
        '<asynchronous suspension>',
        '',
        'The test description was:',
        `  ${name}`),
      caught('FLUTTER TEST FRAMEWORK',
        'The following message was thrown:',
        'Multiple exceptions (2) were detected during the running of the current test, and at least one was',
        'unexpected.'),
    ],
  }]));
  const two = await f.spec(['test', 'PRV-002/S3', '--format', 'json']);
  expect(two.code, two.stdout + two.stderr).toBe(1);
  expect(parsed(two).tests[0]?.failureMessage).toBe('A RenderFlex overflowed by 4200 pixels on the right.');
  expect(parsed(two).tests[0]?.failureFrame).toBe('test/cart_test.dart:17');

  // A file that fails to load has no test to show it under: it is named on stderr.
  f.raw(JSON.stringify({ testResults: [{
    name: `${f.root}/test/cart.test.ts`, status: 'failed', message: "Cannot find module './nope'", assertionResults: [],
  }] }));
  for (const format of [[], ['--format', 'json']]) {
    const load = await f.spec(['test', 'PRV-002/S3', ...format]);
    expect(load.code, load.stdout + load.stderr).toBe(1);
    expect(lines(load.stderr)).toContain("spec test: test/cart.test.ts: Cannot find module './nope'");
    expect(lines(load.stderr)).toContain(noTest('PRV-002/S3'));
  }
}, TIMEOUT);

it('PIP-063/S7 Without a file command, several scenarios run every test once', async () => {
  const name = 'PRV-002/S3 Falls back';
  const f = batchProject({
    fileCommand: false,
    files: { [PRV]: { tests: [passed(S1)] }, [SET]: { tests: [passed('settings smoke')] } },
    sources: { [PRV]: SOURCE },
  });
  f.manifest({
    [PRV]: { tests: [passed(S1), {
      title: name, status: 'failed',
      failureMessages: [`AssertionError: expected 1 to be 2\n    at ${f.root}/test/prv.test.ts:12:5`],
    }] },
    [SET]: { tests: [passed('settings smoke')] },
  });
  const out = await f.spec(['test', 'PRV-002/S1', 'SET-001/S1', '--format', 'json']);
  expect(f.calls().map(({ mode, filter }) => ({ mode, filter }))).toEqual([{ mode: 'full', filter: '' }]);
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(lines(out.stderr)).toContain(noTest('SET-001/S1'));
  expect(parsed(out).missingScenarios).toEqual(['SET-001/S1']);
  // The run passed the command no file, so the member is left out rather than empty (R7).
  expect(parsed(out).scenarios).toEqual(['PRV-002/S1', 'SET-001/S1']);
  expect(parsed(out)).not.toHaveProperty('files');
  expect(parsed(out).tests).toContainEqual(expect.objectContaining({
    name, failureKind: 'assertion', failureMessage: 'AssertionError: expected 1 to be 2', failureFrame: 'test/prv.test.ts:12',
  }));
  const text = await f.spec(['test', 'PRV-002/S1', 'SET-001/S1']);
  expect(text.stdout).toContain(`FAIL ${name}\n  assertion: AssertionError: expected 1 to be 2\n  at test/prv.test.ts:12\n`);

  const before = f.calls().length;
  const one = await f.spec(['test', 'PRV-002/S1']);
  expect(one.code, one.stdout + one.stderr).toBe(0);
  expect(f.calls().slice(before).map(({ mode, filter }) => ({ mode, filter }))).toEqual([{ mode: 'full', filter: 'PRV-002/S1' }]);
}, TIMEOUT);

it.each(['the other files pass', 'a file the call did not run fails'])('PIP-063/S8 A batch satisfies no gate (%s)', async (variant) => {
  const fails = variant === 'a file the call did not run fails';
  const f = scenarioFixture();
  await start(f, 'implementer');
  // A clean, committed tree on the base: the state in which an unfiltered run would be retained.
  runningBaseline(f);
  expect(records(f)).toEqual([]);

  const batch = await cli(f.fx.repo, 'spec', '', ['test', TASK]);
  expect(batch.code, batch.stdout + batch.stderr).toBe(0);
  expect(f.calls().map(({ mode, args }) => ({ mode, args }))).toEqual([{ mode: 'scenario', args: [FIRST] }]);
  expect(records(f)).toEqual([]);

  if (fails) f.results('full', [], { code: 1, files: [file(FIRST, f.rows), file(OTHER, [failed('unrelated smoke')])] });
  const before = f.calls().length;
  const out = await advance(f);
  const calls = f.calls().slice(before);
  // The full command's second slot is its name filter.
  expect(calls[0]).toMatchObject({ mode: 'full', base: '' });
  expect(lines(out.stderr).filter((line) => line.startsWith('tests: reused'))).toEqual([]);
  if (fails) {
    expect(out.code, out.stdout + out.stderr).not.toBe(0);
    expect(out.stdout + out.stderr).toContain('unrelated smoke');
  } else {
    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(f.fx.ticket(TASK)?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
  }
}, TIMEOUT);

it('PIP-063/S9 Each call records what it ran and how long it waited', async () => {
  const f = batchProject();
  await f.seed();
  const ran = /^spec test: ran PRV-002\/S1, SET-001\/S1 in test\/prv\.test\.ts, test\/set\.test\.ts; waited (\d+(?:\.\d{1,3})?)s for a turn$/;
  const ranLines = (stderr: string) => lines(stderr).filter((line) => line.startsWith('spec test: ran '));
  const argv = ['test', 'SET-001/S1', 'PRV-002/S1'];

  const holder = await f.holdTurn();
  let release: NodeJS.Timeout | undefined;
  let asked = 0;
  let held = 0;
  const out = await f.spec([...argv, '--format', 'json'], (live) => {
    if (release || !live.includes('waiting for a test')) return;
    asked = performance.now();
    release = setTimeout(() => {
      held = (performance.now() - asked) / 1000;
      holder.release();
    }, 4_000);
  });
  clearTimeout(release);
  holder.release();
  await holder.done;
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const json = parsed(out);
  expect(json.scenarios).toEqual(['PRV-002/S1', 'SET-001/S1']);
  expect(json.files).toEqual([PRV, SET]);
  expect(held).toBeGreaterThan(0);
  expect(json.turnWaitSeconds).toBeGreaterThanOrEqual(held);
  expect(json.elapsedSeconds).toBeLessThan(held);
  expect(ranLines(out.stderr)).toHaveLength(1);
  expect(Number(ran.exec(ranLines(out.stderr)[0] ?? '')?.[1])).toBeCloseTo(json.turnWaitSeconds ?? -1, 2);

  const text = await f.spec(argv);
  expect(ranLines(text.stderr)).toHaveLength(1);
  expect(ranLines(text.stderr)[0]).toMatch(ran);

  for (const format of [[], ['--format', 'json']]) {
    const bare = await f.spec(['test', ...format]);
    expect(bare.code, bare.stdout + bare.stderr).toBe(0);
    expect(ranLines(bare.stderr)).toEqual([]);
    if (format.length) for (const member of BATCH_MEMBERS) expect(parsed(bare)).not.toHaveProperty(member);
  }
}, TIMEOUT);

it('PIP-041/S33 A standalone run of chosen scenarios uses its own config and seeds no report', async () => {
  const f = batchProject({ sources: { [PRV]: "// 'PRV-002'\n", [SET]: "// 'SET-001'\n" } });
  gitOk(f.fx, 'switch', '-qc', 'work');
  // The checked-out commit names another scenario command than the base revision's.
  config(f.fx.repo, (cfg) => { cfg.scenarioTestCommand = f.scenarioCommand('checked-out'); });
  commit(f.fx, 'Change the scenario command on this branch');
  expect(gitOk(f.fx, 'status', '--porcelain')).toBe('');
  expect(f.records()).toEqual([]);

  const out = await f.spec(['test', 'PRV-002/S1', 'SET-001/S1']);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(f.calls().map(({ mode, files }) => ({ mode, files }))).toEqual([{ mode: 'checked-out', files: [PRV, SET] }]);
  expect(f.records()).toEqual([]);

  const bare = await f.spec(['test']);
  expect(bare.code, bare.stdout + bare.stderr).toBe(0);
  expect(f.calls().slice(1).map(({ mode, filter }) => ({ mode, filter }))).toEqual([{ mode: 'full', filter: '' }]);
  expect(f.records()).toHaveLength(1);
}, TIMEOUT);

const MISSING = 'docs lane: no complete coverage report for the resolved base';
const APPROVE = 'verdict: approve';
const docsProposal = { lane: 'docs', history: [] as object[] };
const changeFirst = (dir: string) => {
  change(dir, FALLBACK, 'Then "gpt" is called with the same messages as "claude"',
    'Then "gpt" is called with exactly the same messages as "claude"');
};

/** A docs proposal in spec review that changes only PRV-002/S1. */
async function inReview(f: ReturnType<typeof routeFixture>) {
  branch(f, DOCS);
  // The running CLI's own route for the writer, before the approved spec delta.
  await begin(f, DOCS, 'spec-writer');
  const written = await record(f, DOCS, 'spec-writer');
  expect(written.code, written.stdout + written.stderr).toBe(0);
  changeFirst(f.fx.repo);
  commit(f.fx, 'Write the docs proposal');
  await begin(f, DOCS, 'spec-review');
}

/** A clean checkout of the base branch beside the ticket's. */
function baseTree(f: ReturnType<typeof routeFixture>) {
  const tree = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', tree, 'main');
  return tree;
}

it.each(['by file', 'several IDs through testCommand'])('PIP-044/S10 A run of chosen scenarios on the base is not coverage (%s)', async (variant) => {
  const byFile = variant === 'by file';
  const runner = byFile ? withScenarioCommand() : {};
  const f = routeFixture(DOCS, docsProposal, runner);
  const chosen = names(f.fx.repo, ['PRV-002']).filter((name) => /\/S[13] /.test(name)).map(passed);
  const set = names(f.fx.repo, ['SET-001']).map(passed);
  if (byFile) {
    f.results('scenario', [], { files: [file(FIRST, [...chosen, ...set])] });
    // Timed, so a report of the full run maps the later batch to its file.
    f.results('full', [], { files: [file(FIRST, withCoverage(), 1000)] });
  } else selectResults(f, chosen);
  await inReview(f);
  const base = baseTree(f);

  const batch = await cli(base, 'spec', '', ['test', 'PRV-002/S1', 'PRV-002/S3']);
  expect(batch.code, batch.stdout + batch.stderr).toBe(0);
  expect(f.calls().map(({ mode }) => mode)).toEqual([byFile ? 'scenario' : 'full']);
  if (byFile) expect(f.calls()[0]?.args).toEqual([FIRST]);
  else expect(f.calls()[0]?.base).toBe('');

  const history = f.fx.ticket(DOCS)?.history;
  const refused = await record(f, DOCS, 'spec-review', APPROVE);
  expect(refused.code, refused.stdout + refused.stderr).toBe(3);
  expect(refused.stdout + refused.stderr).toContain(MISSING);
  expect(f.fx.ticket(DOCS)).toMatchObject({ status: 'in_progress', stage: 'spec-review', history });
  if (!byFile) return;

  const full = await cli(base, 'spec', '', ['test']);
  expect(full.code, full.stdout + full.stderr).toBe(0);
  const later = await cli(base, 'spec', '', ['test', 'SET-001/S1']);
  expect(later.code, later.stdout + later.stderr).toBe(0);
  const calls = f.calls().length;
  const approved = await record(f, DOCS, 'spec-review', APPROVE);
  expect(approved.code, approved.stdout + approved.stderr).toBe(0);
  expect(safeJson(approved.stdout)).toMatchObject({ status: 'done', next: null });
  expect(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', []);
  expect(f.calls()).toHaveLength(calls);
}, TIMEOUT);
