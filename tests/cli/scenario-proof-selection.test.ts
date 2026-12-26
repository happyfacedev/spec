import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { validTesterMutations } from '../helpers';
import { body, callsSince, CONFIG, file, inventory, OTHER, seed, withScenarioCommand, type ResultFile } from './scenario-selection-fixture';
import {
  append, check, checkJson, failed, gitOk, message, names, passed, pending, proposal, put, PROP, PRV, SET, TIMEOUT,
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

async function build(f: Selection) {
  const before = f.calls().length;
  const out = await check(f, 'implementer', PROP, message('implementer', PROP, MUTATIONS));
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
      const refused = await build(f);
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
  const sole = await build(f);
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
    const refused = await build(f);
    expect.soft(refused.verdict.ok, refused.out.stdout + refused.out.stderr).toBe(false);
    expect.soft(refused.verdict.problems).toEqual([problem]);
    callsSince(f, refused.before, ['full', 'scenario-proof', 'proof']);
  }

  proofResult(f, 'proof', red());
  proofResult(f, 'scenario-proof', [file(A, [], undefined, LOAD_ERROR), file(B, [failed(SET)])]);
  const unloaded = await build(f);
  expect.soft(unloaded.verdict.ok, unloaded.out.stdout + unloaded.out.stderr).toBe(false);
  expect.soft(unloaded.verdict.problems).toEqual([`${NO_TEST} (${A}: ${LOAD_ERROR})${ADVICE}`]);
  callsSince(f, unloaded.before, ['full', 'scenario-proof']);

  // Exit 143 ends the run early, so it gives no evidence.
  proofResult(f, 'scenario-proof', missed, 143);
  const early = await build(f);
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
