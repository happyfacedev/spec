import { cli, cliScenarioUsage, finish, inTemp } from './_fixture';

await inTemp(async (dir) => {
  const { code, stdout, stderr } = await cli(dir, []);
  finish({ code, stderr, exactUsage: stdout === cliScenarioUsage('S1'), restart: stdout.split('\n').find((line) => line.startsWith('  --restart')) }, {
    code: 0, stderr: '', exactUsage: true,
    restart: '  --restart            restart a stage when the session confirms no subagent is still running',
  });
});
