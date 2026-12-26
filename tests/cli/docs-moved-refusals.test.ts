import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  DOCS, FALLBACK, FALLBACK_TEST, MOVED_FEATURE, MUTATIONS, NEW_TITLE, OLD_TITLE, S2_ASSERTION, S2_BODY,
  S2_CHANGED_ASSERTION, S2_TEST, change, expectRefusedAsUnchanged, inspect, movedTester, output, renameS2Test,
  setBothTreeResults, splitS2,
} from './docs-moved-fixture';
import { append, failed, passed, pending, put, TIMEOUT } from './stage-selection-fixture';

it('PIP-068/S3 A title that changes beyond the ID is judged as before', async () => {
  const f = await movedTester();
  const retitled = 'PRV-004/S1 Reply stops';
  renameS2Test(f, retitled);
  setBothTreeResults(f, [passed(retitled)]);

  expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS));
}, TIMEOUT);

it('PIP-068/S4 A rename without a recorded move is refused', async () => {
  const f = await movedTester({
    branchSpec(fixture) {
      change(fixture.fx.repo, FALLBACK, 'ui: [UI-001]\n---', 'ui: [UI-001]\nretired: [S2]\n---');
      change(fixture.fx.repo, FALLBACK, [
        '### S2: Fallback disabled',
        'Given providers.ProviderConfig has "claude" active, "claude" and "gpt" enabled, and no fallback',
        'When "claude" emits providers.RateLimited with retryAfterMs 500',
        'Then the reply stops',
        'And conversation.Message.meta records stopReason = "rate_limited" and retryAfterMs = 500',
        'And "gpt" is never called',
        '',
        '',
      ].join('\n'), '');
      put(fixture.fx.repo, MOVED_FEATURE, [
        '---',
        'id: PRV-004',
        'title: Stop when fallback is disabled',
        'module: providers',
        'status: active',
        'writes: [conversation.Message.meta]',
        '---',
        '## Intent',
        'Stop the reply when no fallback is configured.',
        '',
        '## Behaviour',
        '### S1: Fallback disabled',
        'Given providers.ProviderConfig has "claude" active, "claude" and "gpt" enabled, and no fallback',
        'When "claude" emits providers.RateLimited with retryAfterMs 500',
        'Then the reply stops',
        'And conversation.Message.meta records stopReason = "rate_limited" and retryAfterMs = 500',
        'And "gpt" is never called',
        '',
        '## Rules',
        'None',
        '',
        '## Out of scope',
        'None',
        '',
      ].join('\n'));
    },
  });
  renameS2Test(f);
  setBothTreeResults(f, [passed(NEW_TITLE)]);

  expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS));
}, TIMEOUT);

it('PIP-068/S5 A scenario whose steps changed needs a changed test', async () => {
  const f = await movedTester({
    async branchSpec(fixture) {
      await splitS2(fixture);
      change(fixture.fx.repo, MOVED_FEATURE, 'Then the reply stops\n', 'Then the reply stops without another request\n');
    },
  });
  renameS2Test(f);
  setBothTreeResults(f, [passed(NEW_TITLE)]);

  expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS));
}, TIMEOUT);

it('PIP-068/S7 A test that did not pass on the base is refused', async () => {
  for (const [label, baseRows] of [
    ['skipped', [pending(OLD_TITLE)]],
    ['failing', [failed(OLD_TITLE)]],
    ['passing and failing', [passed(OLD_TITLE), failed(OLD_TITLE)]],
  ] as const) {
    const f = await movedTester({ baseRows: [...baseRows] });
    renameS2Test(f);
    setBothTreeResults(f, [passed(NEW_TITLE)]);
    expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS), label);
  }
}, TIMEOUT);

it('PIP-068/S8 A renamed test that no longer passes is refused', async () => {
  const f = await movedTester();
  renameS2Test(f);
  setBothTreeResults(f, [pending(NEW_TITLE)]);

  expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS));
}, TIMEOUT);

it('PIP-068/S9 A copy beside the old test is not a rename', async () => {
  const f = await movedTester();
  append(f.fx.repo, FALLBACK_TEST, `\n${S2_TEST.replace(OLD_TITLE, NEW_TITLE)}\n`);
  setBothTreeResults(f, [passed(NEW_TITLE)]);

  expectRefusedAsUnchanged(await inspect(f, DOCS, 'tester', MUTATIONS));
}, TIMEOUT);

it('PIP-068/S10 An uncertain old test is refused', async () => {
  const extraFile = 'tests/PRV-002-extra.test.ts';
  const duplicate = await movedTester({
    setup(dir) {
      put(dir, extraFile, `import { expect, it } from 'vitest';\n\nit('${OLD_TITLE}', () => {\n  expect(1).toBe(1);\n});\n`);
    },
  });
  renameS2Test(duplicate);
  rmSync(join(duplicate.fx.repo, extraFile));
  setBothTreeResults(duplicate, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(duplicate, DOCS, 'tester', MUTATIONS), 'duplicate old test at merge base');

  let cleanSource = '';
  const unreadable = await movedTester({
    setup(dir) {
      const target = join(dir, FALLBACK_TEST);
      cleanSource = readFileSync(target, 'utf8');
      writeFileSync(target, Buffer.concat([Buffer.from(cleanSource, 'utf8'), Buffer.from([0x0a, 0x2f, 0x2f, 0x20, 0xff, 0xfe, 0x0a])]));
    },
  });
  put(unreadable.fx.repo, FALLBACK_TEST, cleanSource.replace(OLD_TITLE, NEW_TITLE));
  setBothTreeResults(unreadable, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(unreadable, DOCS, 'tester', MUTATIONS), 'unreadable old test file');
}, TIMEOUT);

it('PIP-068/S13 A renamed parameterized test is judged as before', async () => {
  const testEach = await movedTester({
    setup(dir) {
      change(dir, FALLBACK_TEST, "import { expect, it } from 'vitest';", "import { expect, it, test } from 'vitest';");
      change(dir, FALLBACK_TEST, S2_TEST,
        `test.each(['Fallback disabled'])('PRV-002/S2 %s', () => {\n${S2_BODY}\n});`);
    },
  });
  change(testEach.fx.repo, FALLBACK_TEST, 'PRV-002/S2 %s', 'PRV-004/S1 %s');
  setBothTreeResults(testEach, [passed(NEW_TITLE)]);
  expectRefusedAsUnchanged(await inspect(testEach, DOCS, 'tester', MUTATIONS), 'test.each rename only');

  change(testEach.fx.repo, FALLBACK_TEST, S2_ASSERTION, S2_CHANGED_ASSERTION);
  const testEachChanged = await inspect(testEach, DOCS, 'tester', MUTATIONS);
  expect.soft(testEachChanged.code, testEachChanged.stdout + testEachChanged.stderr).toBe(0);
  expect.soft(output(testEachChanged), 'test.each callback changed').toMatchObject({ ok: true, problems: [] });

  const describeEach = await movedTester({
    setup(dir) {
      change(dir, FALLBACK_TEST, "import { expect, it } from 'vitest';", "import { describe, expect, it, test } from 'vitest';");
      change(dir, FALLBACK_TEST, S2_TEST,
        `describe.each(['claude'])('PRV-002', () => {\n  test('S2 Fallback disabled', () => {\n${S2_BODY}\n  });\n});`);
    },
    baseRows: [passed('PRV-002 S2 Fallback disabled')],
  });
  change(describeEach.fx.repo, FALLBACK_TEST, "describe.each(['claude'])('PRV-002'", "describe.each(['claude'])('PRV-004'");
  change(describeEach.fx.repo, FALLBACK_TEST, "test('S2 Fallback disabled'", "test('S1 Fallback disabled'");
  setBothTreeResults(describeEach, [passed('PRV-004 S1 Fallback disabled')]);
  expectRefusedAsUnchanged(await inspect(describeEach, DOCS, 'tester', MUTATIONS), 'describe.each rename only');

  change(describeEach.fx.repo, FALLBACK_TEST, S2_ASSERTION, S2_CHANGED_ASSERTION);
  const describeEachChanged = await inspect(describeEach, DOCS, 'tester', MUTATIONS);
  expect.soft(describeEachChanged.code, describeEachChanged.stdout + describeEachChanged.stderr).toBe(0);
  expect.soft(output(describeEachChanged), 'describe.each callback changed').toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);
