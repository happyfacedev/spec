import { checkReport, finish, git, inTemp, initGit, reportResult, setupProject, start, write } from './_fixture';

await inTemp(async (dir) => {
  setupProject(dir, { protectedGlobs: ['src/locked.ts'] });
  write(dir, 'src/locked.ts', 'export {};\n');
  initGit(dir);
  await start(dir, 'TASK-101', 'implementer');
  git(dir, 'mv', 'src/locked.ts', 'src/moved.ts');
  const out = await checkReport(dir, 'implementer', 'TASK-101');
  finish({ code: out.code, pathProblems: reportResult(out).problems.filter((p) => p.includes('revert')) }, {
    code: 1, pathProblems: ['protected files may not change: revert src/locked.ts'],
  });
});
