import { cli, finish, firstLine, inTemp } from './_fixture';

await inTemp(async (dir) => {
  const cases = [
    ['nope', '--bogus'], ['--bogus', 'nope'], ['nope', '--format', 'xml'],
    ['nope', '--root'], ['nope', '--depth'], ['nope', '--local'],
  ];
  const result = await Promise.all(cases.map(async (args) => {
    const { code, stdout, stderr } = await cli(dir, args);
    return { args, code, stdout, diagnostic: firstLine(stderr) };
  }));
  finish(result, cases.map((args) => ({ args, code: 2, stdout: '', diagnostic: 'unknown command nope' })));
});
