import { cli, cliScenarioUsage, finish, inTemp } from './_fixture';

await inTemp(async (dir) => {
  const usage = cliScenarioUsage('S1');
  const cases = [['--help', '--local'], ['-h', '--stack', 'node'], ['--local', 'lint', '--help'], ['--stack', 'go', '-h', 'build']];
  const result = await Promise.all(cases.map(async (args) => {
    const { code, stdout, stderr } = await cli(dir, args);
    return { args, code, usage: stdout === usage, stderr };
  }));
  finish(result, cases.map((args) => ({ args, code: 0, usage: true, stderr: '' })));
});
