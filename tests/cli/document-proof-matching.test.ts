import { existsSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { parseTestReport } from '../../src/core/test-report';
import { loadReportRefusals } from '../../src/io/report-store';
import { gitFixture, report, tempDir, validTesterMutations } from '../helpers';
import { buildStage, S4_PRV, S4_SET } from './build-lane-fixture';
import { insertScenario, noLiteralTitle, PRV, PRV_FILE, PRV_TITLE, PROOF_NOTICE, proofNeedsChangedTest, readCheck, SET, TICKET, unchangedSource } from './documents-fixture';
import { append, approved, commit, config, entry, failed, gitOk, names, passed, put, quote, setTicket, waitFor, withHistory } from './stage-selection-fixture';

const TIMEOUT = 120_000;
const FILE = 'tests/prv_001.test.ts';
const OTHER = 'tests/proof-copy.test.ts';
const DART_FILE = 'test/prv_test.dart';
const ABS_FILE = 'tests/core/app.test.ts';
const FALLBACK = 'PRV-002/S1';
const FALLBACK_FILE = 'tests/fallback.test.ts';
const JSX_FILE = 'tests/render.test.tsx';
const STREAM_FEATURE = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
const FALLBACK_FEATURE = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
const STUB = 'src/gemini.ts';

const definition = (title = PRV_TITLE, asserted = 'Hel') =>
  `test('${title}', () => { expect('Hello').toContain('${asserted}'); });\n`;
const ts = (body: string) => `import { expect, test } from 'vitest';\n\n${body}`;
const dart = (body: string) => `import 'package:test/test.dart';\n\nvoid main() {\n${body}\n}\n`;
const dartTest = (title: string, asserted = 'Hello') =>
  `test('${title}', () { expect('Hello', contains('${asserted}')); });`;
const fileResult = (name: string, ...titles: string[]) => ({ name, status: 'passed', assertionResults: titles.map(passed) });
const jest = (...files: { name: string; status: string; assertionResults: ReturnType<typeof passed>[]; message?: string }[]) =>
  JSON.stringify({ testResults: files });

// With no file attribute, even a suite name that looks like an existing path is not a file identity.
const junit = (title = PRV_TITLE) =>
  `<testsuites><testsuite name="tests/PRV-002.test.ts"><testcase name="${title}"/></testsuite></testsuites>`;
const dartReport = (name: string, file?: string, skipped = false, otherNames: string[] = []) => [
  { type: 'start', protocolVersion: '0.1.1' },
  ...(file ? [{ type: 'suite', suite: { id: 0, path: file } }] : []),
  ...[name, ...otherNames].flatMap((testName, i) => [
    { type: 'testStart', test: { id: i + 1, name: testName, ...(file ? { suiteID: 0 } : {}) } },
    { type: 'testDone', testID: i + 1, result: 'success', hidden: false, skipped: i === 0 && skipped },
  ]),
  { type: 'done', success: true },
].map((item) => JSON.stringify(item)).join('\n');

function source(root: string, file: string, body: string) {
  put(root, file, body);
  expect(readFileSync(join(root, file), 'utf8'), file).toBe(body);
}

// Use the report formats the CLI reads, but don't depend on a Dart or Python install.
const RUNNER = `
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const [scratch, stage, report] = process.argv.slice(2);
const cwd = realpathSync(process.cwd());
const tree = cwd === stage ? 'stage' : 'proof';
const { body, code, observe } = JSON.parse(readFileSync(join(scratch, tree + '.json'), 'utf8'));
const files = Object.fromEntries(observe.map((file) => [file, existsSync(file) ? readFileSync(file, 'utf8') : null]));
appendFileSync(join(scratch, 'calls'), JSON.stringify({ tree, cwd, files }) + '\\n');
for (let n = 0; existsSync(join(scratch, tree + '-gate')) && n < 1000; n++) await setTimeout(20);
writeFileSync(report, body.replaceAll('__PROOF_ROOT__', cwd));
process.exitCode = code;
`;

type Call = { tree: 'stage' | 'proof'; cwd: string; files: Record<string, string | null> };
type RunOptions = { code?: number; observe?: string[]; stageBody?: string; surface?: 'check' | 'advance' };

function claim(options: {
  base?: Record<string, string | Buffer>;
  fallbackName?: string;
  alias?: boolean;
  onlyTestFiles?: boolean;
  extraTestGlobs?: string[];
  baseTestGlobs?: string[];
  branchTestGlobs?: string[];
  baseTestFunctions?: string[];
  branchTestFunctions?: string[];
  build?: { addedScenario?: { id: string; text: string }; worktreeSetup?: string };
} = {}) {
  const { build } = options;
  const role = build ? 'implementer' : 'tester';
  const id = build?.addedScenario?.id ?? (options.fallbackName === undefined ? PRV : FALLBACK);
  const feature = id.split('/')[0] ?? '';
  const featureFile = id === PRV ? STREAM_FEATURE : FALLBACK_FEATURE;
  const before = id === PRV ? 'Then the reply contains "Hel"' : 'Then "gpt" is called with the same messages as "claude"';
  const after = id === PRV ? 'Then the reply contains "Hello"' : 'Then "gpt" is called with the same messages as "claude" once';
  const scratch = tempDir('spec-proof-matching-runner-');
  const runner = join(scratch, 'runner.mjs');
  source(scratch, 'runner.mjs', RUNNER);
  const fx = gitFixture('proof-matching', {
    setup(dir) {
      const writer = entry('spec-writer', build ? { lane: 'build', documents: [id] } : {});
      setTicket(dir, TICKET, (text) => withHistory(text.replace(/touches:.*/, `touches: [${feature}]`), [writer, approved]));
      if (id === PRV) insertScenario(dir, STREAM_FEATURE, `### S4: Streams from gemini\nGiven "claude" is enabled\nWhen the user sends a message\n${before}\n\n`);
      if (options.onlyTestFiles) rmSync(join(dir, 'tests'), { recursive: true, force: true });
      for (const [file, body] of Object.entries(options.base ?? {})) {
        if (typeof body === 'string') source(dir, file, body);
        else {
          put(dir, file, '');
          writeFileSync(join(dir, file), body);
        }
      }
      if (options.alias) symlinkSync('test', join(dir, 'alias'), 'dir');
    },
  });
  const root = realpathSync(fx.repo);
  config(root, (cfg) => {
    cfg.testCommand = `${quote(process.execPath)} ${quote(runner)} ${quote(scratch)} ${quote(root)} "{report}"`;
    cfg.testGlobs = options.baseTestGlobs ?? ['tests/**', 'test/**', ...(options.extraTestGlobs ?? [])];
    if (build?.worktreeSetup) cfg.worktreeSetup = build.worktreeSetup;
    if (options.baseTestFunctions) cfg.testFunctions = options.baseTestFunctions;
  });
  commit(fx, 'Configure proof runner on base');
  gitOk(fx, 'switch', '-qc', 'ticket/' + TICKET);
  if (build?.addedScenario) insertScenario(root, featureFile, build.addedScenario.text);
  else {
    const spec = readFileSync(join(root, featureFile), 'utf8');
    expect(spec).toContain(before);
    source(root, featureFile, spec.replace(before, after));
  }
  if (options.branchTestGlobs) config(root, (cfg) => { cfg.testGlobs = options.branchTestGlobs; });
  if (options.branchTestFunctions) config(root, (cfg) => { cfg.testFunctions = options.branchTestFunctions; });
  setTicket(root, TICKET, (text) => text.replace('status: open\nstage: null', `status: in_progress\nstage: ${role}`));
  commit(fx, 'Record the approved scenario change');
  const stageNames = names(root, [feature]).map((title) => title.startsWith(FALLBACK + ' ') ? options.fallbackName ?? title : title);
  const documents = build ? '' : `\ndocuments: [${id}]`;
  const message = report(`role: ${role}\nticket: ${TICKET}\nresult: done\nsummary: Check the claim\n${validTesterMutations(id)}${documents}`);

  const log = join(scratch, 'calls');
  const calls = (): Call[] => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Call);
  const run = (body: string, options: RunOptions = {}) => {
    const observe = options.observe ?? [];
    writeFileSync(log, '');
    source(scratch, 'stage.json', JSON.stringify({ body: options.stageBody ?? jest(fileResult(FILE, ...stageNames)), code: 0, observe }));
    source(scratch, 'proof.json', JSON.stringify({ body, code: options.code ?? 0, observe }));
    const argv = options.surface === 'advance' ? ['ticket', 'advance', TICKET, '--report', '-'] : ['check-report', role, TICKET, '--fresh'];
    return fx.spec(message, ...argv, '--format', 'json');
  };
  return {
    root, fx, scratch, run, calls,
    put(file: string, body: string) { source(root, file, body); },
    async check(body: string, options?: RunOptions) {
      const out = await run(body, options);
      expect(out.code, out.stderr).not.toBe(2);
      return { code: out.code, stderr: out.stderr, ...readCheck(out), calls: calls() };
    },
  };
}

type Checked = Awaited<ReturnType<ReturnType<typeof claim>['check']>>;
const accepted = (out: Checked, label?: string) => {
  expect.soft(out, [label, ...out.problems].filter(Boolean).join(': ')).toMatchObject({ code: 0, ok: true, problems: [] });
  expect.soft(out.stderr, label).toContain(PROOF_NOTICE);
  expect.soft(out.calls.map(({ tree }) => tree), label).toEqual(['stage', 'proof']);
};
const refused = (out: Checked, label?: string) => {
  expect.soft(out, label).toMatchObject({ code: 1, ok: false });
  expect.soft(out.problems, label).not.toHaveLength(0);
};
const unchanged = (out: Checked, label?: string) => {
  refused(out, label);
  expect.soft(out.problems.some((problem) => problem.includes(PRV) && proofNeedsChangedTest.test(problem)), label).toBe(true);
};

it('PIP-033/S4 Moving or reformatting a test does not make it new evidence', async () => {
  const original = ts(definition());
  const stage = claim({ base: { [FILE]: original } });
  const variants = [
    ['quote style', ts(`test("${PRV_TITLE}", () => { expect(\`Hello\`).toContain("Hel"); });\n`)],
    ['trailing commas', ts(`test('${PRV_TITLE}', () => { expect('Hello',).toContain('Hel',); },);\n`)],
    ['whitespace', ts(`test( '${PRV_TITLE}',\n  () => {\n    expect('Hello').toContain('Hel');\n  }\n);\n`)],
  ] as const;
  for (const [label, body] of variants) {
    stage.put(FILE, body);
    unchanged(await stage.check(jest(fileResult(FILE, PRV_TITLE))), label);
  }
  rmSync(join(stage.root, FILE));
  for (const [label, body] of [['move', original], ['move and reformat', variants[0][1]]] as const) {
    stage.put(OTHER, body);
    const out = await stage.check(jest(fileResult(OTHER, PRV_TITLE)));
    unchanged(out, label);
  }
  stage.put(OTHER, ts(definition(PRV_TITLE, 'Hello')));
  accepted(await stage.check(jest(fileResult(OTHER, PRV_TITLE))), 'move with a changed assertion');
}, TIMEOUT);

it('PIP-033/S5 An uncertain test match cannot show a change', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  const changed = definition(PRV_TITLE, 'Hello');
  stage.put(OTHER, ts(changed));
  for (const [label, body] of [
    ['no literal in the reported file', definition(PRV_TITLE + ' with another input', 'Hello')],
    ['duplicate literals in the reported file', changed + definition(PRV_TITLE, 'ell')],
    ['computed curried title', `const title = '${PRV} Streams from %s';\ntest.each(['gemini'])(title, () => { expect('Hello').toContain('Hello'); });\n`],
    ['generated title', `const provider = 'gemini';\ntest(\`${PRV} Streams from \${provider}\`, () => { expect('Hello').toContain('Hello'); });\n`],
  ] as const) {
    stage.put(FILE, ts(body));
    refused(await stage.check(jest(fileResult(FILE, PRV_TITLE))), label);
  }

  const duplicateBase = claim({ base: { [FILE]: ts(definition()), [OTHER]: ts(definition(PRV_TITLE, 'ell')) } });
  duplicateBase.put(FILE, ts(changed));
  rmSync(join(duplicateBase.root, OTHER));
  refused(await duplicateBase.check(jest(fileResult(FILE, PRV_TITLE))), 'two literal matches at the merge base');
}, TIMEOUT);

it('PIP-033/S6 A load failure names the file and the runner\'s error', async () => {
  const stage = claim();
  const missing = "Cannot find module '../src/gemini'";
  const stubError = 'SPEC-STUB: gemini is unavailable';
  stage.put(FILE, ts(definition(PRV_TITLE, 'Hello')));
  for (const message of [missing, stubError]) {
    if (message === stubError) {
      stage.put(STUB, "export function gemini(): never { throw new Error('SPEC-STUB PROP-201'); }\n");
      stage.put(FILE, `import { gemini } from '../src/gemini';\n${ts(`test('${PRV_TITLE}', () => { expect(typeof gemini).toBe('function'); });\n`)}`);
    }
    const out = await stage.check(jest({ name: FILE, status: 'failed', message, assertionResults: [] }), { code: 1, observe: [STUB] });
    refused(out, message);
    expect.soft(out.calls.map(({ tree }) => tree), message).toEqual(['stage', 'proof']);
    const problem = out.problems.find((line) => line.includes(FILE) && line.includes(message)) ?? '';
    expect.soft(problem, message).not.toBe('');
    if (message === stubError) {
      expect(out.calls[0]?.files[STUB]).toContain('SPEC-STUB PROP-201');
      expect(out.calls[1]?.files[STUB]).toBeNull();
      expect.soft(problem).toMatch(/load[^.]*without[^.]*stub/i);
    } else {
      expect.soft(out.problems.join('\n')).not.toMatch(/SPEC-STUB|without[^.]*stub/i);
    }
  }

  const loadFailure = jest({ name: FILE, status: 'failed', message: missing, assertionResults: [] });
  for (const [label, declaration] of [
    ['group-prefixed title', `import { describe } from 'vitest';\ndescribe('PRV-001', () => { ${definition('S4 Streams from gemini', 'Hello')} });\n`],
    ['declared identifier', "function test_PRV_001_S4_streams() { expect('Hello').toContain('Hel'); }\n"],
  ] as const) {
    stage.put(FILE, ts(declaration));
    // The identifier can link a load error, while a separate literal supplies possible source evidence.
    if (label === 'declared identifier') stage.put(OTHER, ts(definition(PRV_TITLE, 'Hello')));
    const out = await stage.check(loadFailure, { code: 1 });
    refused(out, label);
    expect.soft(out.calls.map(({ tree }) => tree), label).toEqual(['stage', 'proof']);
    expect.soft(out.problems.some((line) => line.includes(PRV) && line.includes(FILE) && line.includes(missing)), label).toBe(true);
    expect.soft(out.problems.join('\n'), label).not.toContain('SPEC-STUB');
  }

  stage.put(FILE, ts(definition('PRV-001/S3 The key never reaches the log')));
  const unrelated = await stage.check(loadFailure, { code: 1 });
  refused(unrelated, 'failed file does not cover the claim');
  expect.soft(unrelated.calls.map(({ tree }) => tree)).toEqual(['stage', 'proof']);
  expect.soft(unrelated.problems.some((line) => line.includes(PRV) && /no test.*pass|needs a passing (?:proof )?test/i.test(line))).toBe(true);
  expect.soft(unrelated.problems.join('\n')).not.toContain(FILE);
  expect.soft(unrelated.problems.join('\n')).not.toContain(missing);

  rmSync(join(stage.root, OTHER));
  const noSource = await stage.check(loadFailure, { code: 1 });
  refused(noSource, 'no test file covers the claim');
  expect.soft(noSource.problems.find((line) => line.includes(PRV)) ?? '').toMatch(noLiteralTitle);
  expect.soft(noSource.calls).toEqual([]);

  const build = await buildStage('proof-claim-load-failure', { documents: [PRV] });
  renameSync(join(build.fx.repo, PRV_FILE), join(build.fx.repo, FILE));
  expect(readFileSync(join(build.fx.repo, FILE), 'utf8')).toContain(PRV_TITLE);
  const providerTests = build.names.filter((name) => name.startsWith('PRV-001/'));
  source(build.scratch, 'whole.json', jest(
    fileResult(FILE, ...providerTests),
    fileResult('tests/SET-001.test.ts', ...build.names.filter((name) => !name.startsWith('PRV-001/'))),
  ));
  const omit = providerTests.map((name) => name.split(' ')[0] ?? '');
  build.setProof({ omit, failing: [{ id: SET }], failedFile: { name: FILE, message: missing } });
  const proofReport = readFileSync(join(build.scratch, 'proof.json'), 'utf8');
  expect(proofReport).not.toContain(PRV_TITLE);
  expect(proofReport).toContain(JSON.stringify({ name: FILE, status: 'failed', message: missing, assertionResults: [] }));
  const checked = await build.check();
  expect(checked).toMatchObject({ code: 1, ok: false, problems: [
    `no test of ${PRV} ran on the code before the build (${FILE}: ${missing}); write one that fails there on what it asserts, or report with lane: full`,
  ] });
}, TIMEOUT);

it('PIP-033/S7 A retitle does not make a test new evidence', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  const title = `${PRV} Still streaming from gemini`;
  stage.put(FILE, ts(definition(title)));
  unchanged(await stage.check(jest(fileResult(FILE, title))));
}, TIMEOUT);

it('PIP-033/S8 A copy of a base test is not new evidence', async () => {
  const original = ts(definition());
  const stage = claim({ base: { [FILE]: original } });
  const title = `${PRV} Another streaming test`;
  stage.put(OTHER, ts(definition(title)));
  expect(readFileSync(join(stage.root, FILE), 'utf8')).toBe(original);
  unchanged(await stage.check(jest(fileResult(FILE, PRV_TITLE), fileResult(OTHER, title))));
}, TIMEOUT);

it('PIP-033/S9 The reported name matches a literal title after its group prefix', async () => {
  const fullName = 'PRV-002 S1 Fallback enabled';
  const simple = `group('PRV-002', () { ${dartTest('S1 Fallback enabled')} });`;
  const nested = `group('PRV-002', () { group('S1 retries', () { ${dartTest('Fallback enabled')} }); });`;
  const stage = claim({ fallbackName: fullName, base: { [DART_FILE]: dart(`group('PRV-002', () { ${dartTest('S1 Fallback enabled', 'Hel')} });`) } });
  stage.put(DART_FILE, dart(simple));
  accepted(await stage.check(dartReport(fullName)), 'one group');
  stage.put(DART_FILE, dart(nested));
  accepted(await stage.check(dartReport('PRV-002 S1 retries Fallback enabled')), 'nested groups');
  stage.put(DART_FILE, dart(`${simple}\ngroup('PRV-002', () { group('S1', () { ${dartTest('Fallback enabled')} }); });`));
  refused(await stage.check(dartReport(fullName)), 'two literal suffix matches');
  stage.put(DART_FILE, dart(`group('PRV-002', () { ${dartTest('S1 Fallback enabled later')} });`));
  refused(await stage.check(dartReport(fullName)), 'no literal suffix match');
}, TIMEOUT);

it('PIP-033/S10 An identifier-named test cannot document a scenario', async () => {
  const name = 'test_PRV_002_S1_fallback';
  const file = 'tests/fallback.test.ts';
  const stage = claim({ fallbackName: name });
  stage.put(file, `function ${name}() { expect('Hello').toContain('Hello'); }\n`);
  const out = await stage.check(jest(fileResult(file, name)));
  expect(out).toMatchObject({ code: 1, ok: false, problems: [
    `the test "${name}" needs a literal title to document an existing behaviour claim`,
  ] });
}, TIMEOUT);

it('PIP-033/S11 A reported path can name a proof test through a symlink', async () => {
  const stage = claim({ alias: true, base: { [DART_FILE]: dart(dartTest(PRV_TITLE, 'Hel')) } });
  const changed = dart(dartTest(PRV_TITLE));
  stage.put(DART_FILE, changed);
  const alias = 'alias/prv_test.dart';
  const missing = 'alias/missing_test.dart';
  expect(realpathSync(join(stage.root, alias))).toBe(join(stage.root, DART_FILE));
  expect(existsSync(join(stage.root, missing))).toBe(false);
  const out = await stage.check(jest(fileResult(alias, PRV_TITLE)), { observe: [alias, DART_FILE] });
  expect(out.calls[1]?.files).toEqual({ [alias]: changed, [DART_FILE]: changed });
  accepted(out);
  refused(await stage.check(jest(fileResult(missing, PRV_TITLE))), 'missing file behind a valid symlink');
}, TIMEOUT);

it('PIP-033/S12 A suite name alone can be matched to a unique proof definition', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  stage.put(FILE, ts(definition(PRV_TITLE, 'Hello')));
  accepted(await stage.check(junit()));
}, TIMEOUT);

it('PIP-033/S13 With no file path, a missing source match is refused', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  stage.put(FILE, ts(definition(`${PRV} Different reported title`, 'Hello')));
  refused(await stage.check(junit()));
}, TIMEOUT);

it('PIP-033/S14 With no file path, several source matches are refused', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  stage.put(FILE, ts(definition(PRV_TITLE, 'Hello')));
  stage.put(OTHER, ts(definition(PRV_TITLE, 'ell')));
  refused(await stage.check(junit()));
}, TIMEOUT);

it('PIP-033/S15 An unreadable test file or definition cannot prove a claim', async () => {
  // The fake runner says the test passes; the matching call is truncated and cannot be compared.
  const truncated = ts(`test('${PRV_TITLE}', () => { expect('Hello').toContain('Hel');\n`);
  const changed = ts(definition(PRV_TITLE, 'Hello'));
  const proofUnreadable = claim({ base: { [FILE]: ts(definition()) } });
  proofUnreadable.put(FILE, changed);
  proofUnreadable.put(OTHER, truncated);
  refused(await proofUnreadable.check(junit()), 'an unreadable matching definition in the proof tree');

  const baseUnreadable = claim({ base: { [FILE]: truncated } });
  baseUnreadable.put(FILE, changed);
  refused(await baseUnreadable.check(junit()), 'an unreadable matching definition at the merge base');
}, TIMEOUT);

it('PIP-033/S16 An absolute path inside the proof tree identifies its test file', async () => {
  const stage = claim({ base: { [ABS_FILE]: ts(definition()) } });
  const changed = ts(definition(PRV_TITLE, 'Hello'));
  stage.put(ABS_FILE, changed);
  stage.put(OTHER, ts(definition(PRV_TITLE, 'ell')));
  const out = await stage.check(jest(fileResult(`__PROOF_ROOT__/${ABS_FILE}`, PRV_TITLE)), { observe: [ABS_FILE] });
  expect(out.calls[1]?.cwd).not.toBe(stage.root);
  expect(out.calls[1]?.files[ABS_FILE]).toBe(changed);
  accepted(out);
}, TIMEOUT);

it('PIP-033/S17 An absolute path outside the proof tree refuses the claim', async () => {
  const stage = claim({ base: { [ABS_FILE]: ts(definition()) } });
  const changed = ts(definition(PRV_TITLE, 'Hello'));
  stage.put(ABS_FILE, changed);
  const outside = join(stage.root, ABS_FILE);
  const unexpected = fileResult(outside, PRV_TITLE);
  const inside = fileResult(`__PROOF_ROOT__/${ABS_FILE}`, PRV_TITLE);
  for (const [label, results] of [['outside only', [unexpected]], ['passing inside result first', [inside, unexpected]]] as const) {
    const out = await stage.check(jest(...results), { observe: [ABS_FILE] });
    expect(out.calls[0]?.files[ABS_FILE]).toBe(changed);
    expect(out.calls[1]?.files[ABS_FILE]).toBe(changed);
    expect.soft(out, label).toMatchObject({ code: 1, ok: false, problems: [
      `the proof test path "${outside}" is outside the proof tree`,
    ] });
  }
}, TIMEOUT);

it('PIP-033/S18 JUnit file attributes do not decide proof identity', async () => {
  const stage = claim({ base: { [FILE]: ts(definition()) } });
  stage.put(FILE, ts(definition(PRV_TITLE, 'Hello')));
  const forms = [['testcase', false, true], ['testsuite', true, false], ['both', true, true]] as const;
  const reportFor = (path: string, suite: boolean, test: boolean) => {
    const attr = ` file="${path}"`;
    return `<testsuites><testsuite name="unit"${suite ? attr : ''}><testcase name="${PRV_TITLE}"${test ? attr : ''}/></testsuite></testsuites>`;
  };
  const outside = join(stage.root, FILE);
  for (const [label, suite, test] of forms) {
    const body = reportFor(outside, suite, test);
    expect.soft(parseTestReport(body, true), label).toHaveProperty('tests.0.identity', { kind: 'suite', name: 'unit' });
    accepted(await stage.check(body), `outside file attribute on ${label}`);
  }

  stage.put(OTHER, ts(definition(PRV_TITLE, 'ell')));
  for (const [label, suite, test] of forms) {
    refused(await stage.check(reportFor(FILE, suite, test)), `ambiguous despite a file attribute on ${label}`);
  }
}, TIMEOUT);

const fallbackDefinition = (assertion: string) => "test('PRV-002/S1', () => { expect(6)." + assertion + '; });';
const originalFallback = fallbackDefinition('toBeGreaterThan(0)');
const changedFallback = fallbackDefinition('toBe(6)');

const fallbackClaim = (base: Record<string, string | Buffer>, extraTestGlobs?: string[]) =>
  claim({ base, fallbackName: FALLBACK, onlyTestFiles: true, extraTestGlobs });

function fallbackRefused(out: Checked, label: string, reason = proofNeedsChangedTest) {
  expect.soft(out, label).toMatchObject({ code: 1, ok: false });
  const problem = out.problems.find((line) => line.includes(FALLBACK)) ?? '';
  expect.soft(problem, label).toMatch(reason);
}

it('PIP-033/S19 Uncertain JSX and a moved unchanged test supply no proof of change', async () => {
  const render = (indent: string, expected: string) => [
    "test('PRV-002/S1', () => {",
    indent + "const rendered = <span>Don't</span>;",
    indent + "expect(rendered.props.children).toContain('" + expected + "');",
    '});',
  ].join('\n');
  const jsx = fallbackClaim({ [JSX_FILE]: render('  ', 'Don') });
  const renderResult = jest(fileResult(JSX_FILE, FALLBACK));
  jsx.put(JSX_FILE, render('    ', 'Don'));
  fallbackRefused(await jsx.check(renderResult), 'indentation only around JSX', /unverifiable/i);

  jsx.put(JSX_FILE, render('    ', 'on'));
  fallbackRefused(await jsx.check(renderResult), 'changed assertion around JSX', /unverifiable/i);

  const stage = fallbackClaim({ [FALLBACK_FILE]: 'const quote = /"/; ' + changedFallback });
  rmSync(join(stage.root, FALLBACK_FILE));
  stage.put(OTHER, changedFallback);
  const moved = await stage.check(jest(fileResult(OTHER, FALLBACK)));
  fallbackRefused(moved, 'moved unchanged definition after a regex in the base file');
}, TIMEOUT);

it('PIP-033/S21 Regex literals and division can appear in verifiable test files', async () => {
  const regex = String.raw`/test('PRV-002\/S1', () => {})/`;
  const prefixes = [
    String.raw`const pattern = /[\/"')},]\/x/gi;`,
    String.raw`const slashInClass = /[/]/;`,
    'const patterns = [/x/, /y/];',
    'function pattern() { return /x/; }',
    "if (true) /x/.test('x');",
    "if (true) {} /x/.test('x');",
    // Reading the slash as division exposes a second test call with the reported title.
    'if (true) ' + regex + ';',
    'while (false) ' + regex + ';',
    'const n = (12) / 3 / 2;',
    [
      regex + ';',
      'const first = (' + regex + ');',
      'const list = [' + regex + ', ' + regex + '];',
      'const obj = { pattern: ' + regex + ' };',
      'const negated = !' + regex + ';',
      'const and = 1 & ' + regex + ';',
      'const or = 0 | ' + regex + ';',
      'const choice = true ? ' + regex + ' : ' + regex + ';',
      'const make = () => ' + regex + ';',
      'const kind = typeof ' + regex + ';',
      'function returning() { return ' + regex + '; }',
      'function throwing() { throw ' + regex + '; }',
      'if (true) { ' + regex + '; } ' + regex + ';',
      'export default ' + regex + ';',
    ].join('\n'),
    'let n = (12)\n / 3 / 2; n /= 2;',
    'const n = +function () {} / 3;',
  ];
  const result = jest(fileResult(FALLBACK_FILE, FALLBACK));
  for (const prefix of prefixes) {
    const stage = fallbackClaim({ [FALLBACK_FILE]: prefix + '\n' + originalFallback });
    stage.put(FALLBACK_FILE, prefix + '\n' + changedFallback);
    expect.soft(await stage.check(result), prefix).toMatchObject({ code: 0, ok: true });
  }

  const noTitle = fallbackClaim({ [FALLBACK_FILE]: originalFallback });
  noTitle.put(FALLBACK_FILE, 'export default ' + regex + ';');
  fallbackRefused(await noTitle.check(result), 'the only literal-looking title is inside a regex', noLiteralTitle);
}, TIMEOUT);

it('PIP-033/S22 An uncertain base file blocks only when it could hold the test', async () => {
  const result = jest(fileResult(FALLBACK_FILE, FALLBACK));
  const jsx = "const view = <span>Don't</span>; ";
  const cases = [
    { label: 'unrelated JSX', file: JSX_FILE, body: jsx + "test('Other', () => {});", ok: true },
    { label: 'escaped matching title', file: JSX_FILE, body: jsx + String.raw`test('PRV-002\u002fS1', () => {});`, ok: false },
    { label: 'matching quoted span outside a test call', file: JSX_FILE, body: jsx + "const value = 'PRV-002/S1';", ok: false },
    {
      label: 'matching quoted span inside a nested template substitution',
      file: OTHER,
      body: "const label = `outer ${`inner ${'PRV-002/S1'}`}`;",
      ok: false,
    },
    { label: 'possible moved and retitled copy', file: JSX_FILE, body: jsx + "test('Old title', () => { expect(6).toBe(6); });", ok: false },
    { label: 'unresolved slash at the reported path', file: FALLBACK_FILE, body: ') /x/;', ok: false },
    { label: 'unavailable text at a different path', file: JSX_FILE, body: Buffer.from([0xff]), ok: false },
  ];
  for (const { label, file, body, ok } of cases) {
    const stage = fallbackClaim({ [FALLBACK_FILE]: originalFallback, [file]: body });
    if (file !== FALLBACK_FILE) rmSync(join(stage.root, file));
    stage.put(FALLBACK_FILE, changedFallback);
    const out = await stage.check(result);
    if (ok) expect.soft(out, label).toMatchObject({ code: 0, ok: true });
    else fallbackRefused(out, label, /unverifiable/i);
  }
}, TIMEOUT);

it('PIP-033/S23 Proof checks ignore fixtures with unlisted extensions', async () => {
  const base = {
    [FALLBACK_FILE]: originalFallback,
    'fixtures/pinned.cjs.gz': gzipSync(changedFallback),
    'fixtures/copied-test.txt': changedFallback,
  };
  const stage = fallbackClaim(base, ['fixtures/**']);
  stage.put(FALLBACK_FILE, changedFallback);
  const result = jest(fileResult(FALLBACK_FILE, FALLBACK));
  accepted(await stage.check(result), 'passing result with a file path');
  accepted(await stage.check(junit(FALLBACK)), 'passing JUnit result with a suite name alone');

  const unreadable = 'tests/unreadable.test.ts';
  const stageWithUnreadableBase = fallbackClaim({ ...base, [unreadable]: Buffer.from([0xff]) }, ['fixtures/**']);
  rmSync(join(stageWithUnreadableBase.root, unreadable));
  stageWithUnreadableBase.put(FALLBACK_FILE, changedFallback);
  fallbackRefused(await stageWithUnreadableBase.check(result), 'unreadable source at the merge base', /unverifiable/i);
}, TIMEOUT);

it('PIP-033/S24 A test call in a file with an unlisted extension supplies no evidence', async () => {
  const unlisted = 'tests/fallback.test.rb';
  const stage = fallbackClaim({ [FALLBACK_FILE]: originalFallback, [unlisted]: changedFallback });
  stage.put(FALLBACK_FILE, changedFallback);
  accepted(await stage.check(jest(fileResult(FALLBACK_FILE, FALLBACK))), 'base copy has an unlisted extension');

  const unlistedResult = jest(fileResult(unlisted, FALLBACK));
  refused(await stage.check(unlistedResult), 'reported path names a file with an unlisted extension');

  rmSync(join(stage.root, unlisted));
  symlinkSync('fallback.test.ts', join(stage.root, unlisted));
  refused(await stage.check(unlistedResult), 'reported path has an unlisted extension and resolves to listed source');
}, TIMEOUT);

it('PIP-033/S25 Every listed extension qualifies regardless of letter case', async () => {
  for (const ext of ['.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.TS']) {
    const file = `tests/fallback.test${ext}`;
    const stage = fallbackClaim({ [file]: originalFallback });
    const result = jest(fileResult(file, FALLBACK));
    stage.put(file, changedFallback);
    accepted(await stage.check(result), `${ext}: changed definition`);
    stage.put(file, originalFallback);
    fallbackRefused(await stage.check(result), `${ext}: unchanged definition`);
  }

  const file = 'test/prv_test.Dart';
  const reportedPath = 'alias/prv_test.Dart';
  const original = dart(dartTest(PRV_TITLE, 'Hel'));
  const stage = claim({ alias: true, base: { [file]: original } });
  const result = jest(fileResult(reportedPath, PRV_TITLE));
  stage.put(file, dart(dartTest(PRV_TITLE)));
  accepted(await stage.check(result), '.Dart: changed definition');
  stage.put(file, original);
  unchanged(await stage.check(result), '.Dart: unchanged definition');
}, TIMEOUT);

const originalCallback = '() => { expect(6).toBeGreaterThan(0); }';
const changedCallback = '() => { expect(6).toBe(6); }';
const providerRows = "['claude', 'gemini']";
const namedRows = "[{ name: 'claude' }]";
const providerTitle = `${FALLBACK} uses %s`;
const namedTitle = `${FALLBACK} uses $name`;
const expandedTitle = `${FALLBACK} uses claude`;
const nestedTitle = `${expandedTitle} returns a token`;
const expandedResult = (...titles: string[]) => jest(fileResult(FALLBACK_FILE, ...titles));
const eachTest = (table: string, title: string, callback: string, callee = 'it') =>
  `${callee}.each(${table})(${JSON.stringify(title)}, ${callback});\n`;
const eachGroup = (table: string, callback: string, beforeTest = '') =>
  eachTest(table, namedTitle, `() => { ${beforeTest}it('returns a token', ${callback}); }`, 'describe');
const eachCases = [
  {
    label: 'it.each %s',
    original: eachTest(providerRows, providerTitle, originalCallback),
    changed: eachTest(providerRows, providerTitle, changedCallback),
    tableEdit: eachTest("['claude', 'gpt']", providerTitle, originalCallback),
    name: expandedTitle,
  },
  {
    label: 'test.each $name',
    original: eachTest(namedRows, namedTitle, originalCallback, 'test'),
    changed: eachTest(namedRows, namedTitle, changedCallback, 'test'),
    tableEdit: eachTest("[{ name: 'claude', timeout: 1 }]", namedTitle, originalCallback, 'test'),
    name: expandedTitle,
  },
  {
    label: 'describe.each $name',
    original: eachGroup(namedRows, originalCallback),
    changed: eachGroup(namedRows, changedCallback),
    tableEdit: eachGroup("[{ name: 'claude', timeout: 1 }]", originalCallback),
    name: nestedTitle,
  },
];

it('PIP-033/S26 A changed body in a curried each declaration proves a claim', async () => {
  for (const { label, original, changed, name } of eachCases) {
    const stage = fallbackClaim({ [FALLBACK_FILE]: original });
    stage.put(FALLBACK_FILE, changed);
    accepted(await stage.check(expandedResult(name)), label);
    const wrongWord = await stage.check(expandedResult(name.replace('uses', 'skips')));
    fallbackRefused(wrongWord, `${label}: wrong fixed word`, /no matching .*?(?:definition|title)|no unique.*match/i);

    stage.put(FALLBACK_FILE, changed + changed);
    const duplicate = await stage.check(expandedResult(name));
    fallbackRefused(duplicate, `${label}: duplicate source declarations`, /ambiguous/i);
  }

  const rows = fallbackClaim({ [FALLBACK_FILE]: eachTest(providerRows, providerTitle, originalCallback) });
  rows.put(FALLBACK_FILE, eachTest(providerRows, providerTitle, changedCallback));
  accepted(await rows.check(expandedResult(expandedTitle, `${FALLBACK} uses gemini`)), 'two rows from one declaration');

  const nested = fallbackClaim({ [FALLBACK_FILE]: eachGroup(namedRows, originalCallback) });
  nested.put(FALLBACK_FILE, eachGroup("[{ name: 'claude' }, { name: 'gemini' }]", changedCallback));
  accepted(await nested.check(expandedResult(nestedTitle)), 'changed nested callback with an added row');
}, TIMEOUT);

it('PIP-033/S27 An unchanged curried each definition supplies no new evidence', async () => {
  for (const { label, original, tableEdit, name } of eachCases) {
    const stage = fallbackClaim({ [FALLBACK_FILE]: original });
    stage.put(FALLBACK_FILE, original.replace(')("', ')(\n  "').replace(');\n', ',\n);\n'));
    fallbackRefused(await stage.check(expandedResult(name)), `${label}: reformat only`, unchangedSource);
    stage.put(FALLBACK_FILE, tableEdit);
    fallbackRefused(await stage.check(expandedResult(name)), `${label}: table edit only`, unchangedSource);
  }

  const nested = fallbackClaim({ [FALLBACK_FILE]: eachGroup(namedRows, originalCallback) });
  nested.put(FALLBACK_FILE, eachGroup(namedRows, originalCallback, 'const label = "provider"; void label; '));
  fallbackRefused(await nested.check(expandedResult(nestedTitle)), 'group callback edit outside the nested test', unchangedSource);
}, TIMEOUT);

const SHIM = 'tests/fallback-part-1.test.ts';
const FALLBACK_SUITE = 'tests/fallback-suite.ts';
const dynamicImport = "await import('./fallback-suite');\n";
const shimResult = jest(fileResult(SHIM, FALLBACK));

function noSuiteMatch(out: Checked, label: string) {
  refused(out, label);
  const problem = out.problems.find((line) => line.includes(SHIM)) ?? '';
  expect.soft(problem, label).toMatch(/no matching/i);
  expect.soft(problem, label).toMatch(/(?:directly imported|eligible) suites?/i);
}

it('PIP-033/S28 A reported test shim identifies its partitioned suite', async () => {
  const otherSuite = 'tests/other-suite.ts';
  const stage = fallbackClaim({
    [SHIM]: dynamicImport,
    [FALLBACK_SUITE]: originalFallback,
    [otherSuite]: "test('Other', () => { expect(9).toBe(9); });",
  });
  stage.put(FALLBACK_SUITE, changedFallback);
  for (const shim of [
    dynamicImport,
    "import './fallback-suite';\n",
    "import './fallback-suite.js';\n",
    "import './fallback-suite.ts';\n",
  ]) {
    stage.put(SHIM, shim);
    accepted(await stage.check(shimResult), shim.trim());
  }

  stage.put(SHIM, dynamicImport);
  stage.put(FALLBACK_SUITE, originalFallback);
  fallbackRefused(await stage.check(shimResult), 'unchanged suite definition');

  stage.put(FALLBACK_SUITE, changedFallback);
  stage.put(SHIM, "await import('./other-suite');\n");
  noSuiteMatch(await stage.check(shimResult), 'only an unrelated suite is imported');

  for (const shim of [
    "export * from './fallback-suite';",
    "require('./fallback-suite');",
    "const suitePath = './fallback-suite'; await import(suitePath);",
    '// ' + dynamicImport,
    JSON.stringify(dynamicImport) + ';',
  ]) {
    stage.put(SHIM, shim);
    fallbackRefused(await stage.check(shimResult), shim.trim());
  }

  stage.put(SHIM, dynamicImport + fallbackDefinition('toBeLessThan(12)'));
  fallbackRefused(await stage.check(shimResult), 'matching definitions in both the shim and the suite', /ambiguous/i);
}, TIMEOUT);

it('PIP-033/S29 A newly reported row does not make an unchanged test new', async () => {
  const stage = fallbackClaim({ [FALLBACK_FILE]: eachTest(providerRows, providerTitle, originalCallback) });
  stage.put(FALLBACK_FILE, eachTest("['claude', 'gemini', 'gpt']", providerTitle, originalCallback));
  fallbackRefused(await stage.check(expandedResult(`${FALLBACK} uses gpt`)), 'new gpt row with an unchanged callback', unchangedSource);
}, TIMEOUT);

it('PIP-033/S30 Unsupported or ambiguous each titles supply no evidence', async () => {
  const blockedTitle = /literal test title|template|runtime.computed|ambiguous/i;
  for (const { table, placeholder, value } of [
    { table: '[7]', placeholder: '%d', value: '7' },
    { table: '[7]', placeholder: '%i', value: '7' },
    { table: '[7]', placeholder: '%p', value: '7' },
    { table: "['claude']", placeholder: '%#', value: '0' },
    { table: "['claude']", placeholder: '%%', value: '%' },
    { table: "[{ a: { b: 'claude' } }]", placeholder: '$a.b', value: 'claude' },
  ]) {
    const title = `${FALLBACK} uses ${placeholder}`;
    const stage = fallbackClaim({ [FALLBACK_FILE]: eachTest(table, title, originalCallback) });
    stage.put(FALLBACK_FILE, eachTest(table, title, changedCallback));
    fallbackRefused(await stage.check(expandedResult(`${FALLBACK} uses ${value}`)), placeholder, blockedTitle);
  }

  const splits = (callback: string) => eachTest("[['claude', 'gemini uses gpt']]", `${FALLBACK} %s uses %s`, callback);
  const ambiguous = fallbackClaim({ [FALLBACK_FILE]: splits(originalCallback) });
  ambiguous.put(FALLBACK_FILE, splits(changedCallback));
  fallbackRefused(await ambiguous.check(expandedResult(`${FALLBACK} claude uses gemini uses gpt`)), 'two placeholder splits', blockedTitle);

  const prefixed = (callback: string) =>
    `describe('${FALLBACK}', () => { ${eachTest("['fallback']", '%s uses claude', callback)} });`;
  const group = fallbackClaim({ [FALLBACK_FILE]: prefixed(originalCallback) });
  group.put(FALLBACK_FILE, prefixed(changedCallback));
  fallbackRefused(await group.check(expandedResult(`${FALLBACK} fallback uses claude`)), 'ambiguous group prefix', blockedTitle);
}, TIMEOUT);

it('PIP-033/S31 An indirect import cannot identify the reported test', async () => {
  const stage = fallbackClaim({
    [SHIM]: "await import('./helper-suite');\n",
    'tests/helper-suite.ts': "import './fallback-suite';\n",
    [FALLBACK_SUITE]: originalFallback,
  });
  stage.put(FALLBACK_SUITE, changedFallback);
  noSuiteMatch(await stage.check(shimResult), 'suite loaded only by an intermediate suite');
}, TIMEOUT);

it('PIP-033/S32 A suite outside the proof tree cannot identify the reported test', async () => {
  const temp = realpathSync(tempDir('spec-proof-outside-'));
  const outside = join(temp, 'fallback-suite.ts');
  source(temp, 'fallback-suite.ts', changedFallback);

  for (const { label, shim, path, worktreeSetup } of [
    { label: 'parent traversal', shim: "await import('../../fallback-suite');\n", path: '../fallback-suite.ts' },
    { label: 'symlink made by worktree setup', shim: dynamicImport, path: FALLBACK_SUITE,
      worktreeSetup: `ln -s ${quote(outside)} ${quote(FALLBACK_SUITE)}` },
  ]) {
    const stage = claim({ base: { [SHIM]: shim }, fallbackName: FALLBACK, onlyTestFiles: true, build: { worktreeSetup } });
    vi.stubEnv('TMPDIR', temp);
    try {
      const out = await stage.check(shimResult, { observe: [path] });
      expect.soft(out.calls.map(({ tree }) => tree), label).toEqual(['stage', 'proof']);
      expect.soft(out.calls[1]?.files[path], label).toBe(changedFallback);
      fallbackRefused(out, label);
    } finally {
      vi.unstubAllEnvs();
    }
  }
}, TIMEOUT);

it('PIP-033/S33 A suite excluded by the base revision\'s test globs supplies no match', async () => {
  const id = 'PRV-002/S5';
  const suite = changedFallback.replace(FALLBACK, id);
  const stage = claim({
    base: { [SHIM]: dynamicImport, [FALLBACK_SUITE]: suite },
    onlyTestFiles: true,
    baseTestGlobs: ['tests/**/*.test.ts'],
    branchTestGlobs: ['tests/**'],
    build: { addedScenario: { id, text: [
      '### S5: Fallback preserves the original message',
      'Given the active provider rate-limits',
      'When the fallback receives the conversation',
      'Then its first message is the same as the original message',
      '',
      '',
    ].join('\n') } },
  });
  const out = await stage.check(jest(fileResult(SHIM, id)), { observe: [FALLBACK_SUITE] });
  expect.soft(out.calls.map(({ tree }) => tree)).toEqual(['stage', 'proof']);
  expect.soft(out.calls[1]?.files[FALLBACK_SUITE]).toBe(suite);
  refused(out, 'suite eligible only under branch config');
  expect.soft(out.problems.find((line) => line.includes(id)) ?? '').toMatch(/needs a passing test/i);
}, TIMEOUT);

it('PIP-033/S20 An expected failure cannot document existing behaviour', async () => {
  const title = 'PRV-002/S1 Fallback enabled';
  const forms = [
    ['test.fails', 'vitest'], ['it.fails', 'vitest'], ['test.failing', '@jest/globals'], ['it.failing', '@jest/globals'],
  ] as const;
  const sourceFor = (callee: string, runner: string, name: string) =>
    `import { expect, ${callee.split('.')[0] ?? ''} } from '${runner}';\n\n${callee}('${name}', () => { expect('Hello').toBe('Hi'); });\n`;
  const stage = claim({ fallbackName: title });
  for (const [callee, runner] of forms) {
    stage.put(FILE, sourceFor(callee, runner, title));
    const out = await stage.check(jest(fileResult(FILE, title)));
    expect.soft(out, callee).toMatchObject({ code: 1, ok: false, problems: [
      `the test "${title}" is declared to fail and cannot prove an existing behaviour claim`,
    ] });
  }

  const build = await buildStage('proof-expected-red');
  rmSync(join(build.fx.repo, PRV_FILE));
  source(build.scratch, 'proof.json', jest(
    { name: FILE, status: 'failed', assertionResults: [failed(S4_PRV)] },
    { name: 'tests/SET-001.test.ts', status: 'failed', assertionResults: [failed(S4_SET)] },
  ));
  for (const [callee, runner] of forms) {
    source(build.fx.repo, FILE, sourceFor(callee, runner, S4_PRV));
    const out = await build.check();
    expect(out.stderr).toContain(PROOF_NOTICE);
    expect.soft(out, callee).toMatchObject({ code: 1, ok: false });
    expect.soft(out.problems?.some((problem) => problem.includes(PRV) && /(?:no test.*fail|(?:no|need|lack|cannot).*red evidence)/i.test(problem)), callee).toBe(true);
  }
}, TIMEOUT);

it('PIP-048/S2 A refusal distinguishes a missing match from duplicate base titles', async () => {
  const result = jest(fileResult(FALLBACK_FILE, FALLBACK));
  const duplicate = fallbackClaim({
    [FALLBACK_FILE]: originalFallback,
    [OTHER]: fallbackDefinition('toBeLessThan(12)'),
  });
  rmSync(join(duplicate.root, OTHER));
  duplicate.put(FALLBACK_FILE, changedFallback);
  const ambiguous = await duplicate.check(result);
  refused(ambiguous, 'duplicate title at the base');
  expect.soft(ambiguous.problems.find((line) => line.includes(FALLBACK)) ?? '').toMatch(/ambiguous.*base|base.*ambiguous/i);
  expect.soft(ambiguous.calls).toEqual([]);

  const stage = fallbackClaim({ [FALLBACK_FILE]: originalFallback });
  const identifier = 'test_PRV_002_S1_fallback';
  const title = `${FALLBACK} Fallback enabled`;
  const variants = [
    { source: "test('Other', () => { expect(6).toBe(6); });", name: FALLBACK, problem: noLiteralTitle },
    { source: `function ${identifier}() { expect(6).toBe(6); }`, name: identifier, problem: /needs a literal title/i },
    { source: `test.fails('${title}', () => { expect(6).toBe(7); });`, name: title, problem: /declared to fail/i },
  ];
  for (const { source, name, problem } of variants) {
    stage.put(FALLBACK_FILE, source);
    const out = await stage.check(jest(fileResult(FALLBACK_FILE, name)));
    refused(out, source);
    expect.soft(out.problems.find((line) => line.includes(name)) ?? '', source).toMatch(problem);
    expect.soft(out.calls, source).toEqual([]);
  }
}, TIMEOUT);

it('PIP-048/S3 An uncertain comparison names the files that could block proof', async () => {
  const prefix = String.raw`const pattern = /[\/"')},]\/x/gi; const n = (12) / 3 / 2;` + '\n';
  const jsx = "const view = <span>Don't</span>; ";
  const unrelated = 'tests/unrelated.test.tsx';
  const unreadable = 'tests/unreadable.test.ts';
  const certain = prefix + originalFallback;
  const possibleCopy = jsx + "test('Old title', () => { expect(6).toBe(6); });";
  const cases: { files: Record<string, string | Buffer>; blocked: string[] }[] = [
    { files: { [FALLBACK_FILE]: certain, [JSX_FILE]: possibleCopy, [unrelated]: jsx + "test('Other', () => {});" }, blocked: [JSX_FILE] },
    { files: { [FALLBACK_FILE]: ') /x/;', [JSX_FILE]: possibleCopy, [unrelated]: jsx + "test('Other', () => {});" }, blocked: [FALLBACK_FILE, JSX_FILE] },
    { files: { [FALLBACK_FILE]: certain, [unreadable]: Buffer.from([0xff]) }, blocked: [unreadable] },
    { files: { [FALLBACK_FILE]: certain, [unrelated]: jsx + "test('Other', () => {});" }, blocked: [] },
  ];
  for (const { files, blocked } of cases) {
    const stage = fallbackClaim(files);
    for (const file of Object.keys(files)) if (file !== FALLBACK_FILE) rmSync(join(stage.root, file));
    stage.put(FALLBACK_FILE, prefix + changedFallback);
    const out = await stage.check(jest(fileResult(FALLBACK_FILE, FALLBACK)));
    if (blocked.length === 0) {
      accepted(out, 'an unrelated uncertain base file');
    } else {
      const label = blocked.join(', ');
      refused(out, label);
      const problem = out.problems.filter((line) => line.includes(FALLBACK)).join('\n');
      expect.soft(problem, label).toMatch(/unverifiable/i);
      expect.soft(problem, label).toMatch(/base/i);
      for (const file of blocked) expect.soft(problem, label).toContain(file);
      expect.soft(out.problems.join('\n'), label).not.toContain(unrelated);
      expect.soft(out.calls, label).toEqual([]);
    }
  }
}, TIMEOUT);

it("PIP-048/S6 A test declared through the project's own wrapper can prove a claim", async () => {
  const title = `${FALLBACK} Fallback enabled`;
  const helper = 'test/support.dart';
  const wrapper = (body: string) => "import 'package:flutter_test/flutter_test.dart';\n\n" +
    `void testUi(String name, Future<void> Function() body) => testWidgets(name, ${body});\n`;
  const before = '() async { expect(6, greaterThan(0)); }';
  const after = '() async { expect(6, equals(6)); }';
  const source = (body: string, { prefix = '', declared = `'${title}'`, extra = '' } = {}) =>
    `import 'support.dart'${prefix ? ' as support' : ''};\n\nvoid main() {\n  ${prefix}testUi(${declared}, ${body});\n${extra}}\n`;
  const fixture = (file: string, body: string, functions: Parameters<typeof claim>[0] = { baseTestFunctions: ['testUi'] }) =>
    claim({ ...functions, base: { [file]: body }, fallbackName: title, onlyTestFiles: true });
  const passing = dartReport(title, DART_FILE);
  // A claim deferred to the proof run is refused in the proof's words, which differ when nothing there ran.
  const noProof = /passing test.*branch.*added or changed|no test of .* passes on the code before the build/i;

  const prefixed = fixture(DART_FILE, source(before, { prefix: 'support.' }));
  prefixed.put(DART_FILE, source(after, { prefix: 'support.' }));
  accepted(await prefixed.check(passing), 'Dart support.testUi');

  const stage = fixture(DART_FILE, source(before));
  stage.put(DART_FILE, source(after));
  accepted(await stage.check(passing), 'Dart testUi');
  fallbackRefused(await stage.check(dartReport(`${title} (variant: TargetPlatform.macOS)`, DART_FILE)), 'the runner adds a suffix', noProof);
  fallbackRefused(await stage.check(dartReport('Other', DART_FILE)), 'the proof run reports no such test', noProof);
  stage.put(DART_FILE, source(after, { declared: `'${FALLBACK} $label'` }));
  fallbackRefused(await stage.check(passing), 'a title computed at run time', noProof);
  stage.put(DART_FILE, source(after, { extra: `  testWidgets('${title}', (tester) async { expect(9, equals(9)); });\n` }));
  fallbackRefused(await stage.check(passing), 'a testWidgets call with the same title', noProof);
  stage.put(DART_FILE, source(after).replace('testUi(', 'debugPrint('));
  fallbackRefused(await stage.check(passing), 'the title belongs to a call the config does not name', noLiteralTitle);

  for (const prefix of ['', 'support.']) {
    const call = (asserted: string) => `import ${prefix ? '* as support' : '{ testUi }'} from './support';\n` +
      `import { expect } from 'vitest';\n\n${prefix}testUi('${title}', () => { expect(6).${asserted}; });\n`;
    const typescript = fixture(FALLBACK_FILE, call('toBeGreaterThan(0)'));
    typescript.put(FALLBACK_FILE, call('toBe(6)'));
    const result = jest(fileResult(FALLBACK_FILE, title));
    accepted(await typescript.check(result), `TypeScript ${prefix}testUi`);
    typescript.put(FALLBACK_FILE, call('toBe(6)') + `testWidgets('${title}', () => { expect(9).toBe(9); });\n`);
    fallbackRefused(await typescript.check(result), `TypeScript ${prefix}testUi beside testWidgets`, /ambiguous/i);
  }

  const redefined = claim({
    base: { [DART_FILE]: source(before), [helper]: wrapper('failsAsItDid(body)') },
    fallbackName: title, onlyTestFiles: true, baseTestFunctions: ['testUi'],
  });
  redefined.put(helper, wrapper('body'));
  const unchangedCallback = await redefined.check(passing);
  fallbackRefused(unchangedCallback, 'only the definition of testUi changed');
  expect.soft(unchangedCallback.problems.join('\n'), 'only the definition of testUi changed').not.toMatch(noLiteralTitle);

  const branchOnly = fixture(DART_FILE, source(before), { branchTestFunctions: ['testUi'] });
  branchOnly.put(DART_FILE, source(after));
  fallbackRefused(await branchOnly.check(passing), 'only the ticket branch names testUi', noLiteralTitle);
}, TIMEOUT * 2);

it('PIP-048/S4 Possible source evidence still needs a finished proof result', async () => {
  const vitestStage = fallbackClaim({});
  const inner = "() => { it('emits tokens', () => { expect('Hello').toContain('Hello'); }); }";
  for (const { label, setup, group, title, prefix } of [
    { label: 'describe.each', setup: "const table = [['claude']];", group: 'describe.each(table)',
      title: `${FALLBACK} streams from %s`, prefix: 'streams from claude' },
    { label: 'describe.skipIf', setup: 'const cond = false;', group: 'describe.skipIf(cond)',
      title: `${FALLBACK} streams`, prefix: 'streams' },
    { label: 'describe.for', setup: "const table = ['claude'];", group: 'describe.for(table)',
      title: `${FALLBACK} streams from %s`, prefix: 'streams from claude' },
    { label: 'user-defined group', setup: `function group(title: string, fn: () => void) { describe('${FALLBACK} ' + title, fn); }`,
      group: 'group', title: 'streams', prefix: 'streams' },
  ]) {
    vitestStage.put(FALLBACK_FILE, `import { describe, expect, it } from 'vitest';\n${setup}\n${group}('${title}', ${inner});\n`);
    const name = `${FALLBACK} ${prefix} emits tokens`;
    const otherNames = names(vitestStage.root, ['PRV-002']).filter((testName) => !testName.startsWith(FALLBACK + ' '));
    const proof = jest(fileResult(FALLBACK_FILE, name));
    accepted(await vitestStage.check(proof, { stageBody: jest(fileResult(FALLBACK_FILE, name, ...otherNames)) }), label);
  }

  const file = 'test/fallback_test.Dart';
  const fullName = 'PRV-002 S1 retries Fallback enabled';
  const declaration = (group: string, assertion: string) =>
    `group(${group}, () { group('S1 retries', () { ${dartTest('Fallback enabled', assertion)} }); });`;
  const literal = dart(declaration("'PRV-002'", 'Hello'));
  const computed = dart(declaration("const String.fromEnvironment('FEATURE', defaultValue: 'PRV-002')", 'Hello'));
  const computedTitle = dart("const title = 'Fallback enabled';\n" + declaration("'PRV-002'", 'Hello').replace("test('Fallback enabled'", 'test(title'));
  const fixture = () => claim({
    fallbackName: fullName, onlyTestFiles: true, branchTestGlobs: ['tests/**'],
    base: { [file]: dart(declaration("'PRV-002'", 'Hel')) },
  });
  const stage = fixture();
  const stageBody = dartReport(fullName, file, false, names(stage.root, ['PRV-002']).filter((title) => !title.startsWith(FALLBACK + ' ')));
  const proofPass = dartReport(fullName, file);
  for (const variant of [
    { label: 'skipped proof', source: literal, proof: dartReport(fullName, file, true), passes: false },
    { label: 'passing proof', source: literal, proof: proofPass, passes: true },
    { label: 'covering runtime group', source: computed, proof: proofPass, passes: true },
    { label: 'non-covering runtime group', source: computed, proof: dartReport('Other S1 retries Fallback enabled', file), passes: false },
    { label: 'computed test title', source: computedTitle, proof: proofPass, passes: false },
  ]) {
    stage.put(file, variant.source);
    const out = await stage.check(variant.proof, { stageBody });
    if (variant.passes) accepted(out, variant.label);
    else {
      refused(out, variant.label);
      expect.soft(out.calls.map(({ tree }) => tree), variant.label).toEqual(['stage', 'proof']);
      const problem = out.problems.find((line) => line.includes(FALLBACK)) ?? '';
      expect.soft(problem, variant.label).toMatch(variant.label === 'computed test title'
        ? /literal|passing test/i : /needs.*pass.*(?:proof|before the build)|no test.*pass.*(?:proof|before the build)/i);
    }
  }

  for (const surface of ['check', 'advance'] as const) {
    const race = fixture();
    race.put(file, literal);
    const before = race.fx.ticket(TICKET)?.history.length ?? 0;
    const gate = join(race.scratch, 'proof-gate');
    writeFileSync(gate, '');
    const running = race.run(proofPass, { stageBody, surface });
    try {
      await waitFor(() => race.calls().some(({ tree }) => tree === 'proof'), running, 'the proof command starts before the stage tree changes');
      append(race.root, file, '// The tester edited the source during proof.\n');
    } finally {
      rmSync(gate, { force: true });
      await running;
    }
    const out = await running;
    expect.soft(race.calls().map(({ tree }) => tree), surface).toEqual(['stage', 'proof']);
    expect.soft(out.code, out.stdout + out.stderr).toBe(surface === 'check' ? 1 : 3);
    if (surface === 'check') expect.soft(readCheck(out).ok).toBe(false);
    else {
      expect.soft(readCheck(out)).toMatchObject({ status: 'in_progress' });
      expect.soft(loadReportRefusals(race.root, TICKET, 'tester')).toBe(0);
    }
    expect.soft(readCheck(out).problems.join('\n'), surface).toMatch(/changed.*(?:check|run)|(?:tree|input|selection).*changed/i);
    expect.soft(race.fx.ticket(TICKET)?.history).toHaveLength(before);
  }
}, TIMEOUT);
