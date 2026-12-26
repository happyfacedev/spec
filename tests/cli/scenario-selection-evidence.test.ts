import { existsSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, it } from 'vitest';
import { validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { MALFORMED, NO_RESULTS, rawResult } from './early-run-fixture';
import {
  advance, append, check, checkJson, cli, commit, config, entry, failed, gitOk, implemented, message, missing,
  names, passed, proposal, put, reopened, reviewed, setTicket, start, tester, testsDone,
  PROP, PRV, SET, TASK, TIMEOUT,
} from './stage-selection-fixture';
import {
  body, callsSince, file, FIRST, inventory, records, scenarioFixture, seed, withScenarioCommand,
} from './scenario-selection-fixture';

const PRV_TEST = 'tests/PRV-001.test.ts';
const SET_TEST = 'tests/SET-001.test.ts';
const NEW_TEST = 'tests/gemini-new.test.ts';
const SET_IDS = ['PRV-001', 'SET-001'];
const MUTATIONS = validTesterMutations('PRV-001/S4', 'SET-001/S4');
const handoff = entry('implementer', {
  result: 'blocked', blockers: [{ text: 'Correct the expected message', cites: ['PRV-001/S4'], tests: true }],
});

async function proposalWithScenario(
  role: 'tester' | 'implementer',
  options: NonNullable<Parameters<typeof proposal>[1]> & { historicalProviderTests?: string[] } = {},
) {
  const f = await proposal(role, {
    ...options,
    setup: withScenarioCommand({
      ...options.setup,
      setup(dir) {
        put(dir, 'tests/unrelated.test.ts', '// Unrelated tests.\n');
        options.setup?.setup?.(dir);
      },
    }),
  });
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  const old = [...names(base, SET_IDS), ...(options.historicalProviderTests ?? [])].map(passed);
  f.results('full', [], { files: inventory([], 1000).slice(1).concat([
    file(PRV_TEST, old.filter(({ title }) => title.startsWith('PRV-')), 1000),
    file(SET_TEST, old.filter(({ title }) => title.startsWith('SET-')), 1000),
  ]) });
  await seed(f, base);
  const all = names(f.fx.repo, SET_IDS);
  put(f.fx.repo, NEW_TEST, '// New scenario tests prepared by the stage.\n');
  const rows = all.map(passed);
  const red = all.map((title) => title === PRV || title === SET ? failed(title) : passed(title));
  if (options.lane !== 'build') {
    // Keep the new test on the branch so it participates in the merge-base comparison.
    gitOk(f.fx, 'add', NEW_TEST);
    gitOk(f.fx, 'commit', '-qm', 'Keep the tests written by the previous stage');
  }
  f.results('full', [], { files: [file(NEW_TEST, rows)] });
  f.results('scenario', [], { files: [file(NEW_TEST, rows)] });
  return { ...f, base, all, rows, red };
}

it.each(['red accepted', 'retired title', 'missing red', 'duplicate error', 'implementer red', 'implementer passes rerun'] as const)(
  'PIP-041/S7 Test first and the hand-off use the stage-tree result (%s)', async (variant) => {
    const role = variant.startsWith('implementer') ? 'implementer' : 'tester';
    const f = await proposalWithScenario(role);
    const rows = variant === 'missing red' ? f.rows
      : variant === 'retired title' ? [...f.red, passed('PRV-001/S999 Retired behaviour')]
      : variant === 'duplicate error' ? [...f.red, failed(PRV, 'TypeError')] : f.red;
    f.results('scenario', [], { files: [file(NEW_TEST, rows)], code: variant === 'missing red' ? 0 : 1 });
    if (variant === 'implementer passes rerun') f.sequence('scenario',
      { body: body(file(NEW_TEST, f.red)), code: 1 },
      { body: body(file(NEW_TEST, [passed(PRV), passed(SET)])), code: 0 },
    );
    const before = f.calls().length;
    const checked = await check(f, role, PROP, message(role, PROP, role === 'tester' ? MUTATIONS : ''));
    const verdict = checkJson(checked);
    if (variant === 'red accepted' || variant === 'implementer passes rerun') {
      expect.soft(verdict, checked.stdout + checked.stderr).toMatchObject({ ok: true, problems: [] });
    }
    else {
      expect.soft(verdict.ok).toBe(false);
      expect.soft(verdict.problems.join('\n')).toMatch(
        variant === 'retired title' ? /PRV-001\/S999/ :
          variant === 'missing red' ? /PRV-001\/S4.*(?:must fail|should fail|passed|passes)|(?:must fail|should fail|passed|passes).*PRV-001\/S4/i :
            variant === 'duplicate error' ? /assertion|TypeError/i : /tests fail.*PRV-001\/S4/i,
      );
    }
    callsSince(f, before, role === 'implementer' ? ['scenario', 'scenario'] : ['scenario']);
  }, TIMEOUT);

it('PIP-041/S4 Missing scope coverage falls back to the full command (tester still lacks coverage)', async () => {
  const f = await proposalWithScenario('tester');
  const without = f.red.filter(({ title }) => title !== SET);
  for (const mode of ['scenario', 'full'] as const) f.results(mode, [], { files: [file(NEW_TEST, without)], code: 1 });
  const before = f.calls().length;
  const checked = await check(f, 'tester', PROP, tester(PROP, 'PRV-001/S4', 'SET-001/S4'));
  expect.soft(checkJson(checked).problems, checked.stdout).toContain(missing('SET-001/S4'));
  callsSince(f, before, ['scenario', 'full']);
}, TIMEOUT);

it.each(['passing', 'flaky', 'unresolved'] as const)(
  'PIP-008/S29 The tester after a hand-off records whether the tests pass (%s)', async (variant) => {
    const f = await proposalWithScenario('tester', { history: [testsDone, handoff], handoffCode: true });
    const first = f.rows.map((row) => row.title === PRV ? failed(PRV) : row);
    if (variant !== 'passing') f.sequence('scenario',
      { body: body(file(NEW_TEST, first)), code: 1 },
      { body: body(file(NEW_TEST, [variant === 'flaky' ? passed(PRV) : failed(PRV)])), code: variant === 'flaky' ? 0 : 1 },
    );
    const before = f.calls().length;
    const out = await advance(f, 'tester', PROP, tester(PROP, 'PRV-001/S4', 'SET-001/S4'));
    const pass = variant !== 'unresolved';
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(out.stdout.split('\n')[1]).toBe(pass ? 'next: reviewer' : 'next: implementer');
    expect.soft(f.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', passed: pass,
      ...(variant === 'flaky' ? { flakyTests: [PRV] } : {}) });
    callsSince(f, before, variant === 'passing' ? ['scenario'] : ['scenario', 'scenario']);
  }, TIMEOUT);

async function testsLane() {
  const f = scenarioFixture({ setup(dir) {
    put(dir, 'tickets/' + PROP + '.md', `---
id: ${PROP}
type: proposal
title: Cover the fallback
status: open
stage: null
lane: tests
touches: [PRV-002]
history: ${JSON.stringify([entry('spec-writer', { lane: 'tests' })])}
---
Add tests only.
`);
  }, configure(cfg, _selected, _full, scratch) {
    cfg.checkCommands = [`test ! -f "${join(scratch, 'fail-check')}"`];
  } });
  await seed(f);
  await start(f, 'tester', PROP);
  append(f.fx.repo, FIRST, '\n// Cover fallback.\n');
  gitOk(f.fx, 'add', FIRST);
  gitOk(f.fx, 'commit', '-qm', 'Commit the tests-lane test changes');
  return f;
}

it.each(['pass', 'flaky'] as const)('PIP-021/S2 A tests-lane proposal runs spec-writer, tester, reviewer (%s)', async (variant) => {
  const f = await testsLane();
  const title = f.rows[0]?.title ?? 'PRV-002/S1 Fallback enabled';
  if (variant === 'flaky') f.sequence('scenario',
    { body: body(file(FIRST, [failed(title), ...f.rows.slice(1)])), code: 1 },
    { body: body(file(FIRST, [passed(title)])), code: 0 },
  );
  const before = f.calls().length;
  const out = await advance(f, 'tester', PROP, tester(PROP));
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(out.stdout).toContain('next: reviewer');
  expect.soft(f.fx.ticket(PROP)?.lane).toBe('tests');
  callsSince(f, before, variant === 'pass' ? ['scenario'] : ['scenario', 'scenario']);
}, TIMEOUT);

it.each(['unresolved', 'stub', 'check command'] as const)(
  'PIP-021/S5 A tests-lane tester is checked as any tester first, then against the implementer\'s checks (%s)', async (variant) => {
    const f = await testsLane();
    const title = f.rows[0]?.title ?? 'PRV-002/S1 Fallback enabled';
    if (variant === 'unresolved') f.results('scenario', [], { files: [
      file(FIRST, [failed(title), ...f.rows.slice(1)]),
    ], code: 1 });
    if (variant === 'stub') {
      append(f.fx.repo, 'src/app.ts', '\nexport function extra(): never { throw new Error("SPEC-STUB PROP-201"); }\n');
      gitOk(f.fx, 'add', 'src/app.ts');
      gitOk(f.fx, 'commit', '-qm', 'Keep the branch stub for the lane guard');
    }
    if (variant === 'check command') {
      // Alter the executable input, keeping the stage config unchanged.
      put(f.scratch, 'fail-check', '');
    }
    const before = f.calls().length;
    const out = await advance(f, 'tester', PROP, tester(PROP));
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(out.stdout).toContain('next: implementer');
    expect.soft(f.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'tester', lane: 'full' });
    callsSince(f, before, variant === 'unresolved' ? ['scenario', 'scenario'] : ['scenario']);
  }, TIMEOUT);

async function buildProof(historicalExtra?: string) {
  const absentOnProof = 'src/stage-only.test.ts';
  const f = await proposalWithScenario('implementer', { lane: 'build', setup: { setup(dir) {
    if (historicalExtra) put(dir, historicalExtra, '// An extra copy of a scenario test.\n');
  }, configure(cfg) {
    cfg.alwaysRunTestGlobs = [absentOnProof];
  } } });
  f.fx.apply('reference/PROP-201.implementer.patch');
  put(f.fx.repo, absentOnProof, '// A stage-only path outside the proof test overlay.\n');
  const otherPrv = f.rows.filter(({ title }) => title.startsWith('PRV-') && title !== PRV);
  const otherSet = f.rows.filter(({ title }) => title.startsWith('SET-') && title !== SET);
  const added = [passed(PRV), passed(SET)];
  const stageFiles = [file(PRV_TEST, otherPrv), file(SET_TEST, otherSet), file(NEW_TEST, added)];
  f.results('scenario', [], { files: stageFiles });
  f.results('full', [], { files: stageFiles });
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  f.results('scenario-proof', [], { files: [file(NEW_TEST, f.red)], code: 1 });
  f.results('proof', [], { files: [file(NEW_TEST, f.red)], code: 1 });
  return { ...f, absentOnProof, otherPrv, otherSet, added, stageFiles, input: message('implementer', PROP, MUTATIONS) };
}

it.each(['proof red', 'proof green', 'unlocated fallback', 'missing coverage', 'full fallback', 'tester documents'] as const)(
  'PIP-041/S8 Stage and proof results come from their own trees (%s)', async (variant) => {
    if (variant === 'tester documents') {
      const f = await proposalWithScenario('tester', { documents: ['SET-001/S4'] });
      // PIP-048/S1: the claim needs a literal source test before any run reaches the proof tree.
      put(f.fx.repo, NEW_TEST, `import { it } from 'vitest';\n\nit(${JSON.stringify(SET)}, () => {});\n`);
      gitOk(f.fx, 'commit', '-qam', 'Name the documented scenario in the stage test');
      put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
      const otherPrv = f.rows.filter(({ title }) => title.startsWith('PRV-') && title !== PRV);
      const otherSet = f.rows.filter(({ title }) => title.startsWith('SET-') && title !== SET);
      f.results('scenario', [], { files: [
        file(PRV_TEST, otherPrv),
        file(SET_TEST, otherSet),
        file(NEW_TEST, [failed(PRV), passed(SET)]),
      ], code: 1 });
      // Both the selected proof and its full fallback lack the documented test.
      for (const mode of ['scenario-proof', 'proof'] as const) {
        f.results(mode, [], { files: [file(NEW_TEST, [failed(PRV)])], code: 1 });
      }
      const before = f.calls().length;
      const out = await check(f, 'tester', PROP, tester(PROP, 'PRV-001/S4', 'SET-001/S4'));
      expect.soft(checkJson(out).problems.join('\n')).toMatch(/SET-001\/S4.*(?:proof|pass)|(?:proof|pass).*SET-001\/S4/i);
      const calls = callsSince(f, before, ['scenario', 'scenario-proof', 'proof']);
      if (calls[0] && calls[1]) expect.soft(calls[1].cwd).not.toBe(calls[0].cwd);
      expect.soft(calls[0]?.args).toEqual([PRV_TEST, SET_TEST, NEW_TEST]);
      expect.soft(calls[1]?.args).toEqual([NEW_TEST]);
      return;
    }
    const f = await buildProof();
    if (variant === 'proof red') {
      // An existing selected file also holds a test of an added scenario; SET_TEST holds only tests of other scenarios.
      f.results('scenario', [], { files: [
        file(PRV_TEST, [...f.otherPrv, passed(PRV + ' existing')]),
        file(SET_TEST, f.otherSet),
        file(NEW_TEST, f.added),
      ] });
      f.results('scenario-proof', [], { files: [
        file(PRV_TEST, [failed(PRV + ' existing')]),
        file(NEW_TEST, [failed(PRV), failed(SET)]),
      ], code: 1 });
    }
    if (variant === 'proof green') f.results('scenario-proof', [], { files: [file(NEW_TEST, f.rows)] });
    if (variant === 'unlocated fallback') {
      // An added scenario also has a test with no path inside the project root, so the proof widens to the stage selection.
      f.results('scenario', [], { files: [
        ...f.stageFiles,
        file(join(f.scratch, 'elsewhere.test.ts'), [passed(PRV + ' outside')]),
      ] });
    }
    if (variant === 'missing coverage' || variant === 'full fallback') {
      f.results('scenario', [], { files: [file(NEW_TEST, f.rows.filter(({ title }) => title !== SET))] });
    }
    if (variant === 'missing coverage') {
      f.results('full', [], { files: [file(NEW_TEST, f.rows.filter(({ title }) => title !== SET))] });
      f.results('proof', [], { files: [file(NEW_TEST, f.rows)] });
    }
    const before = f.calls().length;
    const out = await check(f, 'implementer', PROP, f.input);
    const verdict = checkJson(out);
    const expected = variant === 'proof red' || variant === 'unlocated fallback' || variant === 'full fallback';
    expect.soft(verdict.ok, out.stdout + out.stderr).toBe(expected);
    if (variant === 'proof green') {
      expect.soft(verdict.problems).toContain(
        'no test of SET-001/S4 fails on the code before the build; write one that fails there on what it asserts',
      );
    }
    if (variant === 'missing coverage') expect.soft(verdict.problems).toContain(missing('SET-001/S4'));
    const calls = callsSince(f, before, variant === 'full fallback' ? ['scenario', 'full', 'scenario-proof'] :
      variant === 'missing coverage' ? ['scenario', 'full'] : ['scenario', 'scenario-proof']);
    // After a full stage result the proof runs the files that hold the tests its evidence needs.
    if (variant === 'full fallback') expect.soft(calls[2]?.args).toEqual([NEW_TEST]);
    if (variant === 'proof red' || variant === 'proof green' || variant === 'unlocated fallback') {
      expect.soft(calls[0]?.args).toEqual([f.absentOnProof, PRV_TEST, SET_TEST, NEW_TEST]);
      expect.soft(calls[1]?.args).toEqual(
        variant === 'proof red' ? [PRV_TEST, NEW_TEST]
          : variant === 'proof green' ? [NEW_TEST]
            : [PRV_TEST, SET_TEST, NEW_TEST],
      );
      if (calls[0] && calls[1]) expect.soft(calls[1].cwd).not.toBe(calls[0].cwd);
    }
  }, TIMEOUT);

it('PIP-024/S1 Tests that fail first and then pass are accepted (scenario selection)', async () => {
  const f = await buildProof();
  const before = f.calls().length;
  const out = await check(f, 'implementer', PROP, f.input);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  const calls = callsSince(f, before, ['scenario', 'scenario-proof']);
  expect.soft(calls[0]?.args).toEqual([f.absentOnProof, PRV_TEST, SET_TEST, NEW_TEST]);
  expect.soft(calls[1]?.args).toEqual([NEW_TEST]);
}, TIMEOUT);

it('PIP-041/S16 Ineligible runs leave the store empty (proof does not add a record)', async () => {
  const f = await buildProof();
  const retained = records(f);
  const before = f.calls().length;
  const out = await check(f, 'implementer', PROP, f.input);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario', 'scenario-proof']);
  expect.soft(records(f)).toEqual(retained);
}, TIMEOUT);

it('PIP-024/S12 Advance reuses a proof run made on the same trees (selection source changes)', async () => {
  const another = 'tests/duplicate.test.ts';
  const f = await buildProof(another);
  const before = f.calls().length;
  expect.soft(checkJson(await check(f, 'implementer', PROP, f.input)).ok).toBe(true);
  const initial = callsSince(f, before, ['scenario', 'scenario-proof']);
  expect.soft(initial[0]?.args ?? []).not.toContain(another);
  expect.soft(initial[1]?.args).toEqual([NEW_TEST]);
  f.results('full', [], { files: [
    file(PRV_TEST, f.rows.filter(({ title }) => title.startsWith('PRV-')), 1000),
    file(SET_TEST, f.rows.filter(({ title }) => title.startsWith('SET-')), 1000),
    file(another, [passed('PRV-001/S1 Second matching test')], 1000),
    ...inventory([]).slice(1),
  ] });
  const proofMarker = join(f.scratch, 'use-proof');
  const stageRoot = readFileSync(proofMarker, 'utf8');
  rmSync(proofMarker);
  try {
    await seed(f, f.base, '2026-10-27T12:00:00.001Z');
    callsSince(f, before + initial.length, ['full']);
  } finally {
    put(f.scratch, 'use-proof', stageRoot);
  }
  const after = f.calls().length;
  const out = await advance(f, 'implementer', PROP, f.input);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  const calls = callsSince(f, after, ['scenario', 'scenario-proof']);
  expect.soft(calls[0]?.args ?? []).toContain(another);
  expect.soft(calls[1]?.args).toEqual([NEW_TEST]);
}, TIMEOUT);

async function docsLane() {
  const feature = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
  const f = scenarioFixture({ setup(dir) {
    setTicket(dir, PROP, (text) => text.replace(/touches: \[.*\]/, 'touches: [PRV-002]').replace('stage: null', 'stage: null\nlane: docs'));
  }, configure(cfg) {
    cfg.flakyRerun = true;
  } });
  await seed(f);
  const base = gitOk(f.fx, 'rev-parse', 'HEAD');
  const opened = await f.fx.spec('', 'ticket', 'start', PROP, 'spec-writer');
  expect(opened.code, opened.stdout + opened.stderr).toBe(0);
  const baseRoot = join(f.scratch, 'base-tip');
  gitOk(f.fx, 'worktree', 'add', '-q', baseRoot, 'main');
  config(baseRoot, (cfg) => { cfg.scenarioTestCommand = String(cfg.scenarioTestCommand) + ' && true'; });
  commit(f.fx, 'Change the scenario command at the base tip', baseRoot);
  put(f.fx.repo, feature, readFileSync(join(f.fx.repo, feature), 'utf8').replace('### S1: Fallback enabled', '### S1: Fallback is enabled'));
  expect(gitOk(f.fx, 'merge-base', 'HEAD', 'main')).toBe(base);
  const input = message('implementer', PROP, `changed: [PRV-002/S1]\n${validSpecWriterChecklist('PRV-002/S2')}`)
    .replace('role: implementer', 'role: spec-writer');
  return { ...f, input };
}

it('PIP-041/S21 The docs lane starts no selected run', async () => {
  const f = await docsLane();
  expect(gitOk(f.fx, 'show', 'main:spec/config.json')).not.toBe(gitOk(f.fx, 'show', 'HEAD:spec/config.json'));
  const before = f.calls().length;
  const out = await f.fx.spec(f.input, 'ticket', 'advance', PROP, '--report', '-');
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(f.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'spec-writer', lane: 'docs' });
  expect.soft(out.stdout).toContain('next: spec-review');
  callsSince(f, before, []);
}, TIMEOUT);

it('PIP-009/S4 The report path (scenario file selection)', async () => {
  const f = scenarioFixture();
  await seed(f);
  await start(f, 'implementer');
  const before = f.calls().length;
  for (let n = 0; n < 2; n++) {
    const out = n === 0 ? await check(f) : await cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK, '--fresh', '--format', 'json']);
    expect(out.code, out.stderr).not.toBe(2);
    expect.soft(checkJson(out).ok).toBe(true);
  }
  const calls = callsSince(f, before, ['scenario', 'scenario'], [FIRST]);
  expect.soft(new Set(calls.map(({ report }) => report)).size).toBe(2);
  for (const { report, args } of calls) {
    expect.soft(isAbsolute(report)).toBe(true);
    expect.soft(existsSync(report)).toBe(false);
    expect.soft(args).toEqual([FIRST]);
  }
}, TIMEOUT);

it.each(['ordinary', 'build', 'recovering', 'full fallback'] as const)(
  'PIP-023/S3 A run that covers its scenarios is accepted (%s scenario stage)', async (variant) => {
    const f = variant === 'build' ? await buildProof() : await proposalWithScenario('implementer', {
      ...(variant === 'recovering' ? {
        history: [testsDone, implemented, reviewed, reopened([PRV])],
        historicalProviderTests: [PRV],
      } : {}),
    });
    if (variant === 'full fallback') f.results('scenario', [], { files: [file(NEW_TEST, f.rows.filter(({ title }) => title !== SET))] });
    const before = f.calls().length;
    const out = await check(f, 'implementer', PROP, message('implementer', PROP, variant === 'build' ? MUTATIONS : ''));
    expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
    callsSince(f, before, variant === 'full fallback' ? ['scenario', 'full'] : variant === 'build' ? ['scenario', 'scenario-proof'] : ['scenario']);
  }, TIMEOUT);

it.each(['check', 'advance'] as const)('PIP-041/S12 Partial results supply no verdict, and merge still runs the suite (%s, partial)', async (entryPoint) => {
  const f = await proposalWithScenario('tester');
  const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4');
  const before = f.calls().length;
  const previous = f.fx.ticket(PROP);
  rawResult(f, 'scenario', '{"testResults":[', 1);
  const out = entryPoint === 'check' ? await check(f, 'tester', PROP, input) : await advance(f, 'tester', PROP, input);
  expect.soft(out.code, out.stdout + out.stderr).toBe(entryPoint === 'check' ? 1 : 3);
  expect.soft(out.stdout + out.stderr).toContain(NO_RESULTS + MALFORMED);
  expect.soft(out.stdout + out.stderr).not.toMatch(/no test covers|tests fail \(exit|should fail/);
  expect.soft(f.fx.ticket(PROP)).toEqual(previous);
  callsSince(f, before, ['scenario']);
}, TIMEOUT);

it('PIP-006/S9 The test command gave no results (scenario selection)', async () => {
  const f = await proposalWithScenario('tester');
  f.results('scenario', [], { report: 'none' });
  const before = f.calls().length;
  const checked = await check(f, 'tester', PROP, tester(PROP, 'PRV-001/S4', 'SET-001/S4'));
  expect.soft(checkJson(checked)).toMatchObject({ ok: false, problems: [expect.stringContaining(NO_RESULTS)] });
  callsSince(f, before, ['scenario']);
}, TIMEOUT);

it('PIP-032/S2 A command without name selection reruns only the failing files (scenario selection)', async () => {
  const setup = ['tests/extra-a.test.ts', 'tests/extra-b.test.ts'];
  const f = scenarioFixture({ setup(dir) {
    for (const path of setup) put(dir, path, '// Also selected.\n');
  }, configure(cfg) { cfg.alwaysRunTestGlobs = setup; } });
  await seed(f);
  await start(f, 'implementer');
  const failures = setup.map((path, i) => file(path, [failed(`Failure ${i}`)]));
  f.sequence('scenario',
    { body: body(file(FIRST, f.rows), ...failures), code: 1 },
    { body: body(...setup.map((path, i) => file(path, [passed(`Failure ${i}`)]))), code: 0 },
  );
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  const calls = callsSince(f, before, ['scenario', 'scenario'], [FIRST, ...setup]);
  expect.soft(calls[1]?.args).toEqual(setup);
  expect.soft(out.stderr).toMatch(/flaky:.*Failure 0/);
  expect.soft(out.stderr).toMatch(/flaky:.*Failure 1/);
}, TIMEOUT);

it('PIP-032/S4 The required red result is not retried as a flake (scenario selection)', async () => {
  const f = await proposalWithScenario('tester');
  f.sequence('scenario', { body: body(file(NEW_TEST, f.red)), code: 1 }, { body: body(file(NEW_TEST, f.rows)), code: 0 });
  const before = f.calls().length;
  const out = await check(f, 'tester', PROP, tester(PROP, 'PRV-001/S4', 'SET-001/S4'));
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  expect.soft(out.stderr).not.toContain('flaky:');
  callsSince(f, before, ['scenario']);
}, TIMEOUT);
