import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkReport, finish, inTemp, initGit, reportResult, setupProject, start, write } from './_fixture';

await inTemp(async (dir) => {
  const project = join(dir, 'apps/chat');
  setupProject(project, { protectedGlobs: ['src/locked.ts'] });
  write(project, 'src/config.ts', 'export const config = 0;\n');
  write(project, 'src/locked.ts', 'export const locked = 0;\n');
  initGit(dir);
  await start(project, 'PROP-201', 'spec-writer');
  appendFileSync(join(project, 'spec/modules/providers/contracts.md'), '\n');
  appendFileSync(join(project, 'src/config.ts'), '// edit\n');
  appendFileSync(join(project, 'src/locked.ts'), '// edit\n');
  const { problems } = reportResult(await checkReport(project, 'spec-writer', 'PROP-201'));
  finish(problems.filter((p) => p.includes('revert')), [
    'the spec-writer changes spec files only; revert src/config.ts, src/locked.ts',
    'protected files may not change: revert src/locked.ts',
  ]);
});
