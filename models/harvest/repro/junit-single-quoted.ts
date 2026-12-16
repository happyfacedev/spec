import { parseTestReport } from '../../../src/core/test-report';
import { finish } from './_fixture';

const report = parseTestReport("<testsuite><testcase name='quoted'/></testsuite>");
finish('error' in report ? report.error : report.tests, [{ name: 'quoted', status: 'passed' }]);
