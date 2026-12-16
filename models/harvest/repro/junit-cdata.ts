import { parseTestReport } from '../../../src/core/test-report';
import { finish } from './_fixture';

const report = parseTestReport('<testsuite><testcase name="a"><failure><![CDATA[real message\nmore]]></failure></testcase></testsuite>');
finish('error' in report ? report.error : report.tests, [
  { name: 'a', status: 'failed', failureKind: 'assertion', firstErrorLine: 'real message' },
]);
