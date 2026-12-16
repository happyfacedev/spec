import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Mode, Selection } from './stage-selection-fixture';

export const FALLBACK = 'PRV-002/S1 Fallback enabled';
export const RATE_LIMIT = 'PRV-002/S3 Fallback provider also rate-limits';
export const DART_PARTIAL = [
  { protocolVersion: '0.1.1', runnerVersion: '1.31.1', type: 'start', time: 0 },
  { test: { id: 1, name: 'loading test/prv_test.dart' }, type: 'testStart' },
  { testID: 1, result: 'success', skipped: false, hidden: true, type: 'testDone' },
  { test: { id: 3, name: 'PRV-002 S1 Fallback enabled' }, type: 'testStart' },
  { testID: 3, result: 'success', skipped: false, hidden: false, type: 'testDone' },
  { test: { id: 4, name: RATE_LIMIT }, type: 'testStart' },
  { testID: 4, error: 'Expected: <4>', type: 'error' },
  { testID: 4, result: 'failure', skipped: false, hidden: false, type: 'testDone' },
].map((event) => JSON.stringify(event)).join('\n');
export const DART_CLOSED = DART_PARTIAL + '\n{"type":"done","success":null}';
export const JUNIT_PARTIAL = `<testsuites><testsuite><testcase name="${FALLBACK}"/>`;
const jestResults = { testResults: [{ assertionResults: [{ title: FALLBACK, status: 'passed' }] }] };
export const JEST_INTERRUPTED = JSON.stringify({ wasInterrupted: true, ...jestResults });
export const JEST_RUN_ERROR = JSON.stringify({ runExecError: { message: 'Global setup failed' }, ...jestResults });

export const MISSING_DONE = /(?:Dart|Flutter).*\b(?:no|missing|without|before)\b.*\bdone\b/i;
export const JUNIT_CUTOFF = /JUnit.*(?:root.*clos|clos.*root)/i;
export const JEST_MARKER = /(?:Jest|wasInterrupted).*interrupt|interrupt.*(?:Jest|wasInterrupted)/i;
export const DART_CLOSURE = 'the Dart test runner closed before all tests completed';
export const MALFORMED = 'the report is cut off or is not valid JSON';
export const NO_RESULTS = 'the test command gave no results: ';
export const CANNOT_CHECK = 'the check could not run: ';

export async function withRunLimit<T>(milliseconds: string, run: () => Promise<T>): Promise<T> {
  const previous = process.env['SPEC_TEST_RUN_TIMEOUT_MS'];
  process.env['SPEC_TEST_RUN_TIMEOUT_MS'] = milliseconds;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env['SPEC_TEST_RUN_TIMEOUT_MS'];
    else process.env['SPEC_TEST_RUN_TIMEOUT_MS'] = previous;
  }
}

export function rawResult(f: Selection, mode: Mode, body: string, code = 0) {
  f.results(mode, [], { code });
  writeFileSync(join(f.scratch, mode + '.json'), body);
}
