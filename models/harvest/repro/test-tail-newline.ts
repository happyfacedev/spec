import { cli, finish, inTemp, setupProject } from './_fixture';

await inTemp(async (dir) => {
  setupProject(dir, { testCommand: 'printf err1 >&2; printf "out1\nout2\n"; exit 1' });
  const { code, stderr } = await cli(dir, ['test']);
  const diagnostic = stderr.split('\n').find((line) => line.startsWith('spec test:'));
  finish({ code, diagnostic }, {
    code: 1, diagnostic: 'spec test: the test command wrote no report to {report}: err1 | out1 | out2',
  });
});
