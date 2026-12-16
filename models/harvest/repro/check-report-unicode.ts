import { join } from 'node:path';
import type { Role } from '../../../src/core/schemas';
import { checkReport, finish, firstLine, inTemp, initGit, localize, reportResult, setupProject, start, write } from './_fixture';

await inTemp(async (dir) => {
  const cases: { role: Role; ticket: string; expectedCode: number }[] = [
    { role: 'implementer', ticket: 'TASK-101', expectedCode: 0 },
    { role: 'tester', ticket: 'BUG-301', expectedCode: 1 },
  ];
  const result = [];
  for (const { role, ticket } of cases) {
    const project = join(dir, role);
    setupProject(project);
    initGit(project);
    await start(project, ticket, role);
    write(project, 'src/é.ts', 'export {};\n');
    const out = await checkReport(project, role, ticket);
    result.push({
      role, code: out.code, pathProblems: out.stdout ? reportResult(out).problems.filter((p) => p.includes('revert')) : null,
      internalError: out.stderr.startsWith('spec: internal error') ? localize(dir, firstLine(out.stderr)) : '',
    });
  }
  finish(result, cases.map(({ role, expectedCode }) => ({
    role, code: expectedCode,
    pathProblems: role === 'tester' ? ['the tester changes test files only; revert src/é.ts'] : [],
    internalError: '',
  })));
});
