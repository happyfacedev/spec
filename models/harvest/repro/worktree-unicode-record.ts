import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, finish, inTemp, initGit, setupProject } from './_fixture';

await inTemp(async (dir) => {
  const root = join(dir, 'app');
  setupProject(root, { worktreeSetup: 'touch "café.log" "sp ace.log"' });
  initGit(root);
  const out = await cli(root, ['worktree', 'add', 'TASK-101', '--format', 'json']);
  if (out.code !== 0) throw new Error(out.stderr);
  const { project } = JSON.parse(out.stdout) as { project: string };
  const record = readFileSync(join(root, '.git/spec/setup/TASK-101.txt'), 'utf8').trimEnd().split('\n').sort();
  const start = await cli(project, ['ticket', 'start', 'TASK-101', 'implementer']);
  finish({ record, startCode: start.code, startError: start.stderr.trim() }, {
    record: ['café.log', 'sp ace.log'], startCode: 0, startError: '',
  });
});
