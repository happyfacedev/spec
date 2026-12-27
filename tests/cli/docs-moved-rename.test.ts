import { realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import {
  DOCS, FALLBACK, FALLBACK_TEST, MISSING_BASE_REPORT, MOVED_FEATURE, MUTATIONS, NEW_TITLE, OLD_ID, OLD_TITLE,
  S2_ASSERTION, S2_BODY, S2_CHANGED_ASSERTION, S2_TEST, change, expectRefusedAsUnchanged, inspect, movedTester,
  output, record, renameS2Test, setBothTreeResults, splitS2,
} from './docs-moved-fixture';
import type { RouteFixture } from './short-route-fixture';
import { append, gitOk, passed, pending, put, TIMEOUT } from './stage-selection-fixture';

const FENCE = String.fromCharCode(96).repeat(3);

async function retainBaseReport(f: RouteFixture, body: string) {
  // The fake runner's name filter reads Jest JSON. These reports already contain only the selected case.
  rmSync(join(f.scratch, 'filter-names'));
  gitOk(f.fx, 'switch', '-q', 'main');
  f.sequence('full', { body, code: 0 });
  const base = await f.fx.spec('', 'test');
  expect(base.code, base.stdout + base.stderr).toBe(0);
  gitOk(f.fx, 'switch', '-q', `ticket/${DOCS}`);
}

function reportOnBothTrees(f: RouteFixture, body: string) {
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  f.sequence('full', { body, code: 0 });
  f.sequence('proof', { body, code: 0 });
}

function dartReport(title: string, path: string) {
  return [
    { type: 'start', protocolVersion: '0.1.1' },
    { type: 'suite', suite: { id: 0, path } },
    { type: 'testStart', test: { id: 1, name: title, suiteID: 0 } },
    { type: 'testDone', testID: 1, result: 'success', hidden: false, skipped: false },
    { type: 'done', success: true },
  ].map((event) => JSON.stringify(event)).join('\n');
}

it('PIP-068/S1 Renaming the test is enough for a moved scenario', async () => {
  const junit = (title: string) =>
    `<testsuites><testsuite name="${FALLBACK_TEST}"><testcase name="${title}"/></testsuite></testsuites>`;
  const f = await movedTester({ baseRows: null });
  await retainBaseReport(f, junit(OLD_TITLE));
  renameS2Test(f);
  reportOnBothTrees(f, junit(NEW_TITLE));

  const checked = await inspect(f, DOCS, 'tester', MUTATIONS);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect.soft(output(checked)).toMatchObject({ ok: true, problems: [] });
  expect.soft(f.modes()).toContain('proof');

  reportOnBothTrees(f, junit(NEW_TITLE));
  const advanced = await record(f, DOCS, 'tester', MUTATIONS);
  expect.soft(advanced.code, advanced.stdout + advanced.stderr).toBe(0);
  expect.soft(output(advanced)).toMatchObject({ status: 'done', next: null });
}, TIMEOUT);

it('PIP-068/R1 A second renamed test counts when the first is skipped on the proof tree', async () => {
  const second = OLD_TITLE.replace('Fallback disabled', 'No other provider is asked');
  const f = await movedTester({
    setup(dir) {
      append(dir, FALLBACK_TEST, `\n${S2_TEST.replace(OLD_TITLE, second)}\n`);
    },
    baseRows: [passed(OLD_TITLE), passed(second)],
  });
  const secondRenamed = second.replace(OLD_ID, 'PRV-004/S1');
  renameS2Test(f);
  change(f.fx.repo, FALLBACK_TEST, second, secondRenamed);
  setBothTreeResults(f, [passed(NEW_TITLE), passed(secondRenamed)], FALLBACK_TEST, [pending(NEW_TITLE), passed(secondRenamed)]);

  const checked = await inspect(f, DOCS, 'tester', MUTATIONS);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect.soft(output(checked)).toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);

it('PIP-068/S2 A renamed test can sit in a feature group and another file', async () => {
  const oldDart = 'test/prv_002_test.dart';
  const newDart = 'test/prv_004_test.dart';
  const dartFile = (groupName: string, testTitle: string) => [
    "import 'package:test/test.dart';",
    '',
    'void main() {',
    `  group('${groupName}', () {`,
    `    test('${testTitle}', () {`,
    "      expect('rate_limited', equals('rate_limited'));",
    '    });',
    '  });',
    '}',
    '',
  ].join('\n');

  const f = await movedTester({
    configure(cfg) { cfg.testGlobs = ['tests/**', 'test/**']; },
    setup(dir) {
      change(dir, FALLBACK_TEST, `\n${S2_TEST}\n`, '\n');
      put(dir, oldDart, dartFile('PRV-002', 'S2 Fallback disabled'));
    },
    baseRows: null,
  });
  await retainBaseReport(f, dartReport('PRV-002 S2 Fallback disabled', oldDart));

  rmSync(join(f.fx.repo, oldDart));
  put(f.fx.repo, newDart, dartFile('PRV-004', 'S1 Fallback disabled'));
  reportOnBothTrees(f, dartReport('PRV-004 S1 Fallback disabled', newDart));

  const checked = await inspect(f, DOCS, 'tester', MUTATIONS);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect.soft(output(checked)).toMatchObject({ ok: true, problems: [] });
  expect.soft(f.modes()).toContain('proof');
}, TIMEOUT);

it('PIP-068/S6 Rewritten citations leave the steps the same', async () => {
  const setupBase = (dir: string, step: string) => {
    change(dir, FALLBACK, 'And "mistral" is never called (R2)', 'And "mistral" is never called');
    change(dir, FALLBACK, 'And "gpt" is never called\n', step);
  };

  const rewritten = await movedTester({
    setup(dir) { setupBase(dir, 'And "gpt" is never called (R2)\n'); },
    async branchSpec(f) { await splitS2(f, [OLD_ID, 'PRV-002/R2']); },
  });
  renameS2Test(rewritten);
  setBothTreeResults(rewritten, [passed(NEW_TITLE)]);
  const okCheck = await inspect(rewritten, DOCS, 'tester', MUTATIONS);
  expect.soft(okCheck.code, okCheck.stdout + okCheck.stderr).toBe(0);
  expect.soft(output(okCheck), 'rewritten live citation').toMatchObject({ ok: true, problems: [] });

  const wrongMapping = await movedTester({
    setup(dir) { setupBase(dir, 'And "gpt" is never called (R2)\n'); },
    async branchSpec(f) {
      await splitS2(f, [OLD_ID, 'PRV-002/R2']);
      change(f.fx.repo, FALLBACK, 'R2: PRV-004/R1', 'R2: PRV-004/R2');
      change(f.fx.repo, MOVED_FEATURE, '- R1: One fallback per reply. No chains.',
        '- R1: Stopping a reply records a reason.\n- R2: One fallback per reply. No chains.');
    },
  });
  renameS2Test(wrongMapping);
  setBothTreeResults(wrongMapping, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(wrongMapping, DOCS, 'tester', MUTATIONS), 'mismatched rule mapping');

  const quotedLiteral = await movedTester({
    setup(dir) { setupBase(dir, 'And "gpt" is never called with rule "PRV-002/R2" (R2)\n'); },
    async branchSpec(f) {
      await splitS2(f, [OLD_ID, 'PRV-002/R2']);
      change(f.fx.repo, MOVED_FEATURE, '"PRV-002/R2"', '"PRV-004/R1"');
    },
  });
  renameS2Test(quotedLiteral);
  setBothTreeResults(quotedLiteral, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(quotedLiteral, DOCS, 'tester', MUTATIONS), 'double-quoted literal changed');

  const fencedBlock = await movedTester({
    setup(dir) {
      setupBase(dir, ['And "gpt" is never called (R2)', `${FENCE}text`, 'PRV-002/R2', FENCE, ''].join('\n'));
    },
    async branchSpec(f) {
      await splitS2(f, [OLD_ID, 'PRV-002/R2']);
      change(f.fx.repo, MOVED_FEATURE, `${FENCE}text\nPRV-002/R2\n${FENCE}`, `${FENCE}text\nPRV-004/R1\n${FENCE}`);
    },
  });
  renameS2Test(fencedBlock);
  setBothTreeResults(fencedBlock, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(fencedBlock, DOCS, 'tester', MUTATIONS), 'fenced text block changed');
}, TIMEOUT);

it('PIP-068/S11 A missing base report leaves the stage running', async () => {
  const missing = await movedTester({ baseRows: null });
  renameS2Test(missing);
  setBothTreeResults(missing, [passed(NEW_TITLE)]);
  const history = missing.fx.ticket(DOCS)?.history ?? [];
  const head = gitOk(missing.fx, 'rev-parse', 'HEAD');
  const attempts = loadReportRefusals(missing.fx.repo, DOCS, 'tester');

  const refused = await record(missing, DOCS, 'tester', MUTATIONS);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(3);
  expect.soft(refused.stdout + refused.stderr).toContain(MISSING_BASE_REPORT);
  expect.soft(gitOk(missing.fx, 'rev-parse', 'HEAD')).toBe(head);
  expect.soft(loadReportRefusals(missing.fx.repo, DOCS, 'tester')).toBe(attempts);
  expect.soft(missing.fx.ticket(DOCS)).toMatchObject({ status: 'in_progress', stage: 'tester', history });

  const changedAssertion = await movedTester({ baseRows: null });
  renameS2Test(changedAssertion);
  change(changedAssertion.fx.repo, FALLBACK_TEST, S2_ASSERTION, S2_CHANGED_ASSERTION);
  setBothTreeResults(changedAssertion, [passed(NEW_TITLE)]);
  const acceptedChanged = await record(changedAssertion, DOCS, 'tester', MUTATIONS);
  expect.soft(acceptedChanged.code, acceptedChanged.stdout + acceptedChanged.stderr).toBe(0);
  expect.soft(output(acceptedChanged), 'changed assertion without base report').toMatchObject({ status: 'done', next: null });

  const extraTest = await movedTester({ baseRows: null });
  renameS2Test(extraTest);
  const addedTitle = 'PRV-004/S1 Fallback disabled rejects retry';
  append(extraTest.fx.repo, FALLBACK_TEST, `\nit('${addedTitle}', () => {\n  expect(500).toBe(500);\n});\n`);
  setBothTreeResults(extraTest, [passed(NEW_TITLE), passed(addedTitle)]);
  const acceptedExtra = await record(extraTest, DOCS, 'tester', MUTATIONS);
  expect.soft(acceptedExtra.code, acceptedExtra.stdout + acceptedExtra.stderr).toBe(0);
  expect.soft(output(acceptedExtra), 'added test beside rename without base report').toMatchObject({ status: 'done', next: null });
}, TIMEOUT);

it('PIP-068/S12 A base pass counts only for the same test', async () => {
  const changedBase = await movedTester({
    advanceBase(dir) {
      change(dir, FALLBACK_TEST, S2_ASSERTION, S2_CHANGED_ASSERTION);
    },
  });
  renameS2Test(changedBase);
  setBothTreeResults(changedBase, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(changedBase, DOCS, 'tester', MUTATIONS), 'resolved base changed assertion');

  const parameterizedBase = await movedTester({
    advanceBase(dir) {
      change(dir, FALLBACK_TEST, "import { expect, it } from 'vitest';", "import { describe, expect, it } from 'vitest';");
      change(dir, FALLBACK_TEST, S2_TEST,
        `describe.each(['PRV-002/S2'])('%s', () => {\n  it('Fallback disabled', () => {\n${S2_BODY}\n  });\n});`);
    },
  });
  renameS2Test(parameterizedBase);
  setBothTreeResults(parameterizedBase, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(parameterizedBase, DOCS, 'tester', MUTATIONS), 'resolved base converted to describe.each');

  const unchangedBase = await movedTester({
    advanceBase(dir) {
      append(dir, 'src/app.ts', '\n// Unrelated change on main\n');
    },
  });
  renameS2Test(unchangedBase);
  setBothTreeResults(unchangedBase, [passed(NEW_TITLE)]);
  const okCheck = await inspect(unchangedBase, DOCS, 'tester', MUTATIONS);
  expect.soft(okCheck.code, okCheck.stdout + okCheck.stderr).toBe(0);
  expect.soft(output(okCheck), 'resolved base left test unchanged').toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);
