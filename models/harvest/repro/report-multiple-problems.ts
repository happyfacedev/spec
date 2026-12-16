import { extractReport } from '../../../src/core/report';
import { finish, print } from './_fixture';

const report = (role: string, ticket: string): string =>
  '~~~report\nrole: ' + role + '\nticket: ' + ticket + '\nresult: done\nsummary: Probe\n~~~\n';
const single = extractReport(report('wizard', 'TASK-101'));
const multiple = extractReport(report('wizard', 'task-101'));
print('One invalid field', single);
print('Two invalid fields', multiple);
finish({ report: multiple.report, problemCount: multiple.problems.length }, { report: null, problemCount: 1 });
