import { parseTestReport } from '../../../src/core/test-report';
import { finish } from './_fixture';

const report = parseTestReport('<testsuite><testcase name="a > b"/><testcase name="second"/></testsuite>');
finish('error' in report ? report.error : report.tests.map(({ name, status }) => ({ name, status })), [
  { name: 'a > b', status: 'passed' },
  { name: 'second', status: 'passed' },
]);
