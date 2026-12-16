import { cli, cliScenarioUsage, finish, firstLine, inTemp, setupProject } from './_fixture';

await inTemp(async (dir) => {
  setupProject(dir);
  const { code, stderr } = await cli(dir, ['ticket', 'start', 'TASK-101']);
  const unknown = await cli(dir, ['ticket', 'start', 'TASK-109', 'implementer']);
  finish({ code, usage: firstLine(stderr), unknown: [unknown.code, firstLine(unknown.stderr)] }, {
    code: 2, usage: cliScenarioUsage('S17').trimEnd(), unknown: [2, 'Unknown TASK-109. Did you mean TASK-101?'],
  });
});
