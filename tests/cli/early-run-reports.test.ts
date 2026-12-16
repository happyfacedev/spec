import { expect, it } from 'vitest';
import { selectionFixture, TIMEOUT } from './stage-selection-fixture';
import {
  DART_CLOSED, DART_CLOSURE, DART_PARTIAL, FALLBACK, JEST_INTERRUPTED, JEST_MARKER, JEST_RUN_ERROR, MALFORMED, MISSING_DONE, rawResult,
} from './early-run-fixture';

function runner() {
  const f = selectionFixture({ select: false });
  const use = (body: string) => { rawResult(f, 'full', body); };
  return { spec: f.fx.spec, use };
}

async function noResults(f: ReturnType<typeof runner>, report: string, reason: string | RegExp) {
  f.use(report);
  const text = await f.spec('', 'test');
  const json = await f.spec('', 'test', '--format', 'json');
  expect(text.code, text.stdout + text.stderr).toBe(1);
  const lines = text.stderr.trimEnd().split('\n');
  const timing = /^ran \d+(?:\.\d{0,2}[1-9])?s of a 600s limit$/;
  expect(lines.filter((line) => timing.test(line))).toHaveLength(1);
  expect(json.code, json.stdout + json.stderr).toBe(1);
  const result = JSON.parse(json.stdout) as { error: string | null };
  expect(result).toMatchObject({ exitCode: 0, tests: [] });
  if (typeof reason === 'string') expect(result.error).toBe(reason);
  else expect(result.error).toMatch(reason);
  expect(lines.filter((line) => !timing.test(line)).join('\n')).toBe('spec test: ' + String(result.error));
}

it('PIP-010/S16 A Dart or Flutter stream ends before the run is done', async () => {
  await noResults(runner(), DART_PARTIAL, MISSING_DONE);
}, TIMEOUT);

it('PIP-010/S17 A JSON report is cut off or malformed', async () => {
  const f = runner();
  for (const partial of ['{"success":', '{"testResults":[', '{"testResults":,}']) {
    await noResults(f, partial, MALFORMED);
  }
}, TIMEOUT);

it('PIP-010/S18 Jest marks an otherwise readable report as interrupted', async () => {
  await noResults(runner(), JEST_INTERRUPTED, JEST_MARKER);
}, TIMEOUT);

it('PIP-010/S19 A Jest run-level error leaves no results', async () => {
  const f = runner();
  await noResults(f, JEST_RUN_ERROR, /Global setup failed/);
  await noResults(f, JEST_RUN_ERROR.replace('Global setup failed', '\\nGlobal setup failed\\n  at globalSetup'), /^(?![\s\S]*at globalSetup)[\s\S]*Global setup failed/);
}, TIMEOUT);

it('PIP-010/S20 An XML suite failure is a failed result even without a failed test case', async () => {
  const f = runner();
  for (const tag of ['error', 'failure']) {
    f.use(`<testsuites><testsuite name="unit"><testcase name="${FALLBACK}"/></testsuite><testsuite name="integration"><${tag} message="Cannot load integration suite"/></testsuite></testsuites>`);
    const out = await f.spec('', 'test', '--format', 'json');
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(JSON.parse(out.stdout)).toMatchObject({
      exitCode: 0, error: null, tests: [{ name: FALLBACK, status: 'passed' }],
    });
  }
}, TIMEOUT);

it('PIP-010/S21 The Dart runner says it closed before all tests completed', async () => {
  await noResults(runner(), DART_CLOSED, DART_CLOSURE);
}, TIMEOUT);

it('ADP-003/S11 An early end does not establish gaps', async () => {
  const f = runner();
  f.use(DART_PARTIAL);
  const out = await f.spec('', 'gaps');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout).toMatch(/## Scenarios without a test\s+Not checked \(no test run\)\.\nspec gaps: the test command ended early: [^\n]*\bdone\b/i);
  expect(out.stdout).not.toContain('PRV-002/S3');
  expect(out.stdout).not.toContain('## Tests for no scenario');
  expect(out.stdout).not.toMatch(/^[-*] [A-Z]{3}-\d+\/S\d+/m);
  const json = await f.spec('', 'gaps', '--format', 'json');
  expect(json.code, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout)).toMatchObject({ scenariosWithoutTests: null, testsWithoutScenario: null });
}, TIMEOUT);
