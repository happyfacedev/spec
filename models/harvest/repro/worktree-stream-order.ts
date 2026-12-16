import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cli, finish, inTemp, initGit, localize, print, setupProject } from './_fixture';

await inTemp(async (dir) => {
  const prefix = 'worktreeSetup failed in <tmp>/app.worktrees/TASK-101: ';
  const project = join(dir, 'app');
  const sameStream = 'printf "npm ERR! a\nnpm ERR! b\nnpm ERR! c\n" >&2; exit 1';
  const mixed = 'echo "npm ERR! a"; echo "npm ERR! b" >&2; echo "npm ERR! c"; exit 1';
  const mixedTail = 'echo early; echo b >&2; echo c; echo d >&2; exit 1';
  setupProject(project, { worktreeSetup: sameStream });
  initGit(project);
  const control = await cli(project, ['worktree', 'add', 'TASK-101']);
  print('Single-stream control', localize(dir, control.stderr).trimEnd());
  setupProject(project, { worktreeSetup: mixed });
  const sequence = await cli(project, ['worktree', 'add', 'TASK-101']);
  setupProject(project, { worktreeSetup: mixedTail });
  const tail = await cli(project, ['worktree', 'add', 'TASK-101']);
  const state = join(project, '.git/spec/setup/TASK-101');
  finish({
    code: sequence.code, mixed: localize(dir, sequence.stderr), mixedTail: localize(dir, tail.stderr),
    failed: existsSync(state + '.failed'), record: existsSync(state + '.txt'),
  }, {
    code: 1, mixed: prefix + 'npm ERR! a | npm ERR! b | npm ERR! c\n', mixedTail: prefix + 'b | c | d\n',
    failed: true, record: false,
  });
});
