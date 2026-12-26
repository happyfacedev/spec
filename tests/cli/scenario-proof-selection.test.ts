import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { validTesterMutations } from '../helpers';
import { body, callsSince, CONFIG, file, inventory, OTHER, seed, withScenarioCommand, type ResultFile } from './scenario-selection-fixture';
import {
  append, check, checkJson, cli, failed, gitOk, message, names, passed, pending, proposal, put, PROP, PRV, SET, TIMEOUT,
  type Selection,
} from './stage-selection-fixture';

/** Holds one test of PRV-001/S4. */
const A = 'tests/s4-a.test.ts';
/** Holds another test of PRV-001/S4 and the test of SET-001/S4. */
const B = 'tests/s4-b.test.ts';
/** Holds the tests of the other scenarios. */
const C = 'tests/other-scenarios.test.ts';
const STAGE_ONLY = 'src/stage-only.test.ts';
const GLOB_PATH = 'package-trigger.json';
const AGAIN = PRV + ' again';
const DUTIES = ['PRV-001', 'SET-001'];
const LOAD_ERROR = "Cannot find module '../src/gemini'";
const MUTATIONS = validTesterMutations('PRV-001/S4', 'SET-001/S4');
const NO_TEST = 'no test of PRV-001/S4 ran on the code before the build';
const ADVICE = '; write one that fails there on what it asserts, or report with lane: full';

/** A build stage whose stage tree runs the full command, with the scenario command set at the base. */
async function fullStage(force: 'glob' | 'config' = 'glob') {
  const f = await proposal('implementer', {
    lane: 'build',
    ...(force === 'config' ? { writerEdit: (dir: string) => { append(dir, CONFIG, '\n'); } } : {}),
    setup: withScenarioCommand({ setup(dir) {
      for (const path of [A, B, C]) put(dir, path, '// Scenario tests.\n');
    } }),
  });
  const rest = names(f.fx.repo, DUTIES).filter((title) => title !== PRV && title !== SET).map(passed);
  if (force === 'glob') put(f.fx.repo, GLOB_PATH, '{}\n');
  else append(f.fx.repo, 'src/app.ts', '\n// Stage change.\n');
  f.results('full', [], { files: [file(A, [passed(PRV)]), file(B, [passed(AGAIN), passed(SET)]), file(C, rest)] });
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  return { ...f, rest };
}

function proofResult(f: Selection, mode: 'proof' | 'scenario-proof', files: ResultFile[], code = 1) {
  f.results(mode, [], { files, code });
}

async function build(f: Selection, fresh = false) {
  const before = f.calls().length;
  const input = message('implementer', PROP, MUTATIONS);
  const out = fresh
    ? await cli(f.fx.repo, 'spec', input, ['check-report', 'implementer', PROP, '--fresh', '--format', 'json'])
    : await check(f, 'implementer', PROP, input);
  return { before, out, verdict: checkJson(out) };
}

const red = () => [file(A, [failed(PRV)]), file(B, [failed(AGAIN), failed(SET)])];

it('PIP-024/S1 Tests that fail first and then pass are accepted (selected proof after a full stage run)', async () => {
  const f = await fullStage();
  for (const mode of ['proof', 'scenario-proof'] as const) proofResult(f, mode, red());
  const { before, out, verdict } = await build(f);
  expect.soft(verdict, out.stdout + out.stderr).toMatchObject({ ok: true, problems: [] });
  const [, proof] = callsSince(f, before, ['full', 'scenario-proof'], []);
  expect.soft(proof?.args).toEqual([A, B]);
}, TIMEOUT);

it.each(['glob', 'config'] as const)(
  'PIP-041/S31 A proof after a full stage run runs only the files its evidence needs (%s forced the stage run)', async (force) => {
    const f = await fullStage(force);
    proofResult(f, 'proof', red());
    proofResult(f, 'scenario-proof', red());
    const accepted = await build(f);
    expect.soft(accepted.verdict, accepted.out.stdout + accepted.out.stderr).toMatchObject({ ok: true, problems: [] });
    const [, proof] = callsSince(f, accepted.before, ['full', 'scenario-proof'], []);
    expect.soft(proof?.args).toEqual([A, B]);

    for (const files of [
      [file(A, [failed(PRV, 'TypeError')]), file(B, [failed(AGAIN), failed(SET)])],
      [file(A, [passed(PRV)]), file(B, [failed(AGAIN, 'TypeError'), failed(SET)])],
    ]) {
      proofResult(f, 'scenario-proof', files);
      const refused = await build(f, true);
      expect.soft(refused.verdict.ok, refused.out.stdout + refused.out.stderr).toBe(false);
      expect.soft(refused.verdict.problems.join('\n')).toMatch(/PRV-001\/S4.*fails with an error, not an assertion/);
      callsSince(f, refused.before, ['full', 'scenario-proof']);
    }
  }, TIMEOUT);

it('PIP-041/S31 A proof after a full stage run runs only the files its evidence needs (files it cannot select)', async () => {
  const f = await fullStage();
  proofResult(f, 'proof', red());
  proofResult(f, 'scenario-proof', red());

  // One required test has no path inside the project root.
  f.results('full', [], { files: [
    file(join(f.scratch, 'elsewhere.test.ts'), [passed(PRV)]), file(B, [passed(AGAIN), passed(SET)]), file(C, f.rest),
  ] });
  const outside = await build(f);
  expect.soft(outside.verdict, outside.out.stdout + outside.out.stderr).toMatchObject({ ok: true, problems: [] });
  const [, outsideProof] = callsSince(f, outside.before, ['full', 'proof'], []);
  expect.soft(outsideProof?.args).toEqual([]);

  // None of the files is on the proof tree.
  put(f.fx.repo, STAGE_ONLY, '// Added by the build stage outside the test files.\n');
  f.results('full', [], { files: [file(STAGE_ONLY, [passed(PRV), passed(SET)]), file(C, f.rest)] });
  const absent = await build(f);
  expect.soft(absent.verdict, absent.out.stdout + absent.out.stderr).toMatchObject({ ok: true, problems: [] });
  const [, absentProof] = callsSince(f, absent.before, ['full', 'proof'], []);
  expect.soft(absentProof?.args).toEqual([]);
}, TIMEOUT);

it('PIP-041/S31 A proof after a full stage run runs only the files its evidence needs (tester\'s documented claim)', async () => {
  const passing = 'tests/doc-pass.test.ts';
  const skipped = 'tests/doc-skipped.test.ts';
  const flaky = 'tests/doc-flaky.test.ts';
  const teardown = 'tests/doc-teardown.test.ts';
  const redOnly = 'tests/red-only.test.ts';
  const others = 'tests/other-scenarios.test.ts';
  const trigger = 'tests/setup.ts';
  const later = SET + ' later';
  const again = SET + ' again';
  const f = await proposal('tester', {
    documents: ['SET-001/S4'],
    setup: withScenarioCommand({ configure(cfg) { cfg.fullSuiteGlobs = [trigger]; } }),
  });
  const rest = names(f.fx.repo, DUTIES).filter((title) => title !== PRV && title !== SET).map(passed);
  const source = (title: string, call = 'it') =>
    `import { expect, it } from 'vitest';\n${call}(${JSON.stringify(title)}, () => { expect(1).toBe(1); });\n`;
  put(f.fx.repo, trigger, '// Shared setup.\n');
  put(f.fx.repo, passing, source(SET));
  put(f.fx.repo, skipped, source(later, 'it.skip'));
  put(f.fx.repo, flaky, source(again));
  put(f.fx.repo, teardown, source(PRV));
  put(f.fx.repo, redOnly, source(PRV + ' twice'));
  put(f.fx.repo, others, '// Tests of the other scenarios.\n');
  const stageFiles = [
    file(passing, [passed(SET)]),
    file(skipped, [pending(later)]),
    file(teardown, [failed(PRV)], undefined, 'Error: the teardown hook failed'),
    file(redOnly, [failed(PRV + ' twice')]),
    file(others, rest),
  ];
  f.sequence('full',
    { body: body(...stageFiles, file(flaky, [failed(again)])), code: 1 },
    { body: body(file(flaky, [passed(again)])), code: 0 },
  );
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  const proofFiles = [file(passing, [passed(SET)]), file(skipped, [pending(later)]), file(flaky, [passed(again)])];
  for (const mode of ['proof', 'scenario-proof'] as const) proofResult(f, mode, proofFiles, 0);

  const out = await check(f, 'tester', PROP, message('tester', PROP, MUTATIONS));
  expect.soft(checkJson(out), out.stdout + out.stderr).toMatchObject({ ok: true, problems: [] });
  const calls = callsSince(f, 0, ['full', 'full', 'scenario-proof']);
  // The files come from the original stage result; the file that holds only an undocumented red test is left out.
  expect.soft(calls[2]?.args).toEqual([flaky, passing, skipped, teardown]);
}, TIMEOUT);

interface DartFile {
  path: string;
  tests?: [name: string, result: 'success' | 'failure'][];
  /** The file does not load, so none of its tests run. */
  loadError?: string;
}

/** `flutter test --machine` output. The runner does not hide a failed load row. */
function dartReport(files: DartFile[], hiddenLoadFailure = false) {
  const events: object[] = [{ protocolVersion: '0.1.1', type: 'start' }];
  let id = 0;
  const run = (suiteID: number, name: string, result: string, hidden: boolean, error?: string) => {
    const testID = ++id;
    events.push({ type: 'testStart', test: { id: testID, suiteID, name } });
    if (result !== 'success') events.push({ type: 'error', testID, error: error ?? 'Expected: <1>', isFailure: result === 'failure' });
    events.push({ type: 'testDone', testID, result, hidden, skipped: false });
  };
  for (const [suiteID, { path, tests = [], loadError }] of files.entries()) {
    events.push({ type: 'suite', suite: { id: suiteID, path } });
    if (loadError === undefined) run(suiteID, 'loading ' + path, 'success', true);
    else run(suiteID, 'loading ' + path, 'error', hiddenLoadFailure, loadError);
    for (const [name, result] of tests) run(suiteID, name, result, false);
  }
  const failed = files.some((f) => f.loadError !== undefined || f.tests?.some(([, result]) => result !== 'success'));
  events.push({ type: 'done', success: !failed });
  return { body: events.map((event) => JSON.stringify(event)).join('\n'), code: failed ? 1 : 0 };
}

it.each([false, true])(
  'PIP-041/S31 A proof after a full stage run runs only the files its evidence needs (Dart file that does not load, hidden: %s)', async (hidden) => {
    const passing = 'tests/doc_pass_test.dart';
    const unloaded = 'tests/doc_unloaded_test.dart';
    const others = 'tests/other_scenarios_test.dart';
    const trigger = 'tests/setup.dart';
    const again = SET + ' again';
    const f = await proposal('tester', {
      documents: ['SET-001/S4'],
      setup: withScenarioCommand({ configure(cfg) { cfg.fullSuiteGlobs = [trigger]; } }),
    });
    const rest = names(f.fx.repo, DUTIES).filter((title) => title !== PRV && title !== SET);
    const source = (title: string) => `void main() {\n  test(${JSON.stringify(title)}, () {});\n}\n`;
    put(f.fx.repo, trigger, '// Shared setup.\n');
    put(f.fx.repo, passing, source(SET));
    put(f.fx.repo, unloaded, source(again));
    put(f.fx.repo, others, '// Tests of the other scenarios.\n');
    put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
    const stage = dartReport([
      { path: passing, tests: [[SET, 'success']] },
      { path: unloaded, loadError: 'Failed to load: a helper is missing' },
      { path: others, tests: [[PRV, 'failure'], ...rest.map((title): [string, 'success'] => [title, 'success'])] },
    ], hidden);

    const prove = async (result: 'success' | 'failure', fresh = false) => {
      // A second stage step serves a rerun of the failed rows.
      f.sequence('full', stage, stage);
      // On the proof tree the second file loads, and its test of the documented scenario runs.
      const proof = dartReport([
        { path: passing, tests: [[SET, 'success']] },
        { path: unloaded, tests: [[again, result]] },
      ]);
      for (const mode of ['proof', 'scenario-proof'] as const) f.sequence(mode, proof);
      const before = f.calls().length;
      const input = message('tester', PROP, MUTATIONS);
      const out = fresh
        ? await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', PROP, '--fresh', '--format', 'json'])
        : await check(f, 'tester', PROP, input);
      const proofs = f.calls().slice(before).filter(({ mode }) => mode !== 'full');
      return { out, verdict: checkJson(out), proofs };
    };

    const accepted = await prove('success');
    expect.soft(accepted.verdict, accepted.out.stdout + accepted.out.stderr).toMatchObject({ ok: true, problems: [] });
    expect.soft(accepted.proofs.map(({ mode, args }) => ({ mode, args })))
      .toEqual([{ mode: 'scenario-proof', args: [passing, unloaded] }]);

    const refused = await prove('failure', true);
    expect.soft(refused.verdict.ok, refused.out.stdout + refused.out.stderr).toBe(false);
    expect.soft(refused.verdict.problems.join('\n')).toContain('SET-001/S4');
    expect.soft(refused.proofs.map(({ args }) => args)).toEqual([[passing, unloaded]]);
  }, TIMEOUT);

interface JUnitCase {
  name: string;
  fails?: 'failure' | 'error';
}

/** One suite per entry; a suite without `file` names no test file at all. */
function junitReport(suites: { name: string; file?: string; cases: JUnitCase[] }[]) {
  const attr = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  const xml = suites.map(({ name, file: path, cases }) =>
    `<testsuite name="${attr(name)}"${path === undefined ? '' : ` file="${attr(path)}"`}>${cases.map((test) =>
      `<testcase name="${attr(test.name)}">${test.fails ? `<${test.fails} message="fixture failure"/>` : ''}</testcase>`).join('')}</testsuite>`);
  const failed = suites.some(({ cases }) => cases.some((test) => test.fails));
  return { body: `<testsuites>${xml.join('')}</testsuites>`, code: failed ? 1 : 0 };
}

it('PIP-041/S31 A proof after a full stage run runs only the files its evidence needs (JUnit suite with no file)', async () => {
  const f = await fullStage();
  const inIntegration = PRV + ' in integration';
  // Every suite but "integration", which holds a test of PRV-001/S4, says which file it came from.
  const report = (fails: { listed?: 'failure'; integration?: 'failure' | 'error' }) => junitReport([
    { name: 's4-a', file: A, cases: [{ name: PRV, fails: fails.listed }] },
    { name: 's4-b', file: B, cases: [{ name: AGAIN, fails: fails.listed }, { name: SET, fails: fails.listed }] },
    { name: 'other', file: C, cases: f.rest.map(({ title }) => ({ name: title })) },
    { name: 'integration', cases: [{ name: inIntegration, fails: fails.integration }] },
  ]);
  // A selected proof would pass the checks, since it never runs the test in "integration".
  proofResult(f, 'scenario-proof', red());

  f.sequence('full', report({}));
  f.sequence('proof', report({ listed: 'failure', integration: 'failure' }));
  const accepted = await build(f);
  expect.soft(accepted.verdict, accepted.out.stdout + accepted.out.stderr).toMatchObject({ ok: true, problems: [] });
  const [, proof] = callsSince(f, accepted.before, ['full', 'proof'], []);
  expect.soft(proof?.args).toEqual([]);

  f.sequence('full', report({}));
  f.sequence('proof', report({ listed: 'failure', integration: 'error' }));
  const refused = await build(f, true);
  expect.soft(refused.verdict.ok, refused.out.stdout + refused.out.stderr).toBe(false);
  expect.soft(refused.verdict.problems.join('\n')).toMatch(/PRV-001\/S4.*fails with an error, not an assertion/);
  callsSince(f, refused.before, ['full', 'proof']);
}, TIMEOUT);

it('PIP-041/S32 A selected proof that misses a required test falls back to the full proof', async () => {
  const f = await fullStage();
  // PRV-001/S4 has its only test in A.
  f.results('full', [], { files: [file(A, [passed(PRV)]), file(B, [passed(SET)]), file(C, f.rest)] });
  // The scenario command runs no test of PRV-001/S4 and reports no failed file.
  const missed = [file(A, []), file(B, [passed(SET)])];
  proofResult(f, 'scenario-proof', missed, 0);
  proofResult(f, 'proof', red());
  const accepted = await build(f);
  expect.soft(accepted.verdict, accepted.out.stdout + accepted.out.stderr).toMatchObject({ ok: true, problems: [] });
  const calls = callsSince(f, accepted.before, ['full', 'scenario-proof', 'proof'], []);
  expect.soft(calls[1]?.args).toEqual([A, B]);
  expect.soft(calls[2]?.args).toEqual([]);

  // The full result is the sole proof: a red test only the selected run reported does not count.
  proofResult(f, 'scenario-proof', [file(A, []), file(B, [failed(SET)])]);
  proofResult(f, 'proof', [file(A, [failed(PRV)]), file(B, [passed(SET)])]);
  const sole = await build(f, true);
  expect.soft(sole.verdict.problems, sole.out.stdout + sole.out.stderr).toEqual([
    'no test of SET-001/S4 fails on the code before the build; write one that fails there on what it asserts',
  ]);
  proofResult(f, 'scenario-proof', missed, 0);

  for (const [full, problem] of [
    [[file(A, []), file(B, [failed(SET)])], NO_TEST + ADVICE],
    [[file(A, [passed(PRV)]), file(B, [failed(SET)])],
      'no test of PRV-001/S4 fails on the code before the build; write one that fails there on what it asserts'],
  ] as const) {
    proofResult(f, 'proof', [...full]);
    const refused = await build(f, true);
    expect.soft(refused.verdict.ok, refused.out.stdout + refused.out.stderr).toBe(false);
    expect.soft(refused.verdict.problems).toEqual([problem]);
    callsSince(f, refused.before, ['full', 'scenario-proof', 'proof']);
  }

  proofResult(f, 'proof', red());
  proofResult(f, 'scenario-proof', [file(A, [], undefined, LOAD_ERROR), file(B, [failed(SET)])]);
  const unloaded = await build(f, true);
  expect.soft(unloaded.verdict.ok, unloaded.out.stdout + unloaded.out.stderr).toBe(false);
  expect.soft(unloaded.verdict.problems).toEqual([`${NO_TEST} (${A}: ${LOAD_ERROR})${ADVICE}`]);
  callsSince(f, unloaded.before, ['full', 'scenario-proof']);

  // Exit 143 ends the run early, so it gives no evidence.
  proofResult(f, 'scenario-proof', missed, 143);
  const early = await build(f, true);
  expect.soft(early.verdict.ok, early.out.stdout + early.out.stderr).toBe(false);
  expect.soft(early.verdict.problems).toEqual([
    expect.stringContaining('the test command gave no results: on the code before the build: '),
  ]);
  callsSince(f, early.before, ['full', 'scenario-proof']);
}, TIMEOUT);

it('PIP-041/S32 A selected proof that misses a required test falls back to the full proof (selected stage run)', async () => {
  const f = await proposal('implementer', {
    lane: 'build',
    setup: withScenarioCommand({ setup(dir) {
      for (const path of [A, B, OTHER]) put(dir, path, '// Scenario tests.\n');
    } }),
  });
  const rows = names(f.fx.repo, DUTIES);
  const provider = rows.filter((title) => title.startsWith('PRV-')).map(passed);
  const settings = rows.filter((title) => title.startsWith('SET-')).map(passed);
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  f.results('full', [], { files: inventory([]).slice(1).concat([file(A, provider, 1000), file(B, settings, 1000)]) });
  await seed(f, base);
  append(f.fx.repo, 'src/app.ts', '\n// Stage change.\n');
  f.results('scenario', [], { files: [file(A, provider), file(B, settings)] });
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  proofResult(f, 'scenario-proof', [file(A, []), file(B, [failed(SET)])]);
  proofResult(f, 'proof', [file(A, [failed(PRV)]), file(B, [failed(SET)])]);

  const { before, out, verdict } = await build(f);
  expect.soft(verdict, out.stdout + out.stderr).toMatchObject({ ok: true, problems: [] });
  const calls = callsSince(f, before, ['scenario', 'scenario-proof', 'proof'], [A, B]);
  expect.soft(calls[2]?.args).toEqual([]);
}, TIMEOUT);
