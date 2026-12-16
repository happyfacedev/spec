import { cli, finish, firstLine, inTemp, setupProject } from './_fixture';

await inTemp(async (dir) => {
  setupProject(dir);
  const { code, stderr } = await cli(dir, ['ticket', 'start', 'TASK-101', 'boss']);
  finish({ code, diagnostic: firstLine(stderr) }, {
    code: 2, diagnostic: 'Unknown role boss. Roles: spec-writer, spec-review, tester, implementer, reviewer',
  });
});
