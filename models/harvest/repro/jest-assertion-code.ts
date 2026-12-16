import { parseTestReport } from '../../../src/core/test-report';
import { finish } from './_fixture';

const firstErrorLine = 'AssertionError [ERR_ASSERTION]: boom';
const report = parseTestReport(JSON.stringify({
  testResults: [{ assertionResults: [{ title: 'a', status: 'failed', failureMessages: [firstErrorLine + '\n at x'] }] }],
}));
finish('error' in report ? report.error : report.tests, [
  { name: 'a', status: 'failed', failureKind: 'assertion', firstErrorLine },
]);
