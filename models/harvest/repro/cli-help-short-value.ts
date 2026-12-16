import { cli, cliScenarioUsage, finish, firstLine, inTemp, localize } from './_fixture';

await inTemp(async (dir) => {
  const usage = cliScenarioUsage('S1');
  const cases = [['lint', '--root', '-h'], ['lint', '--files', '-h'], ['lint', '--root', '--help']];
  const result = await Promise.all(cases.map(async (args) => {
    const { code, stdout, stderr } = await cli(dir, args);
    return { args, code, usage: stdout === usage, diagnostic: localize(dir, firstLine(stderr)) };
  }));
  finish(result, cases.map((args) => ({ args, code: 0, usage: true, diagnostic: '' })));
});
