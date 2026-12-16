import { join } from 'node:path';
import { cli, finish, inTemp, initGit, localize, setupProject } from './_fixture';

await inTemp(async (dir) => {
  const top = join(dir, 'app');
  const root = join(top, 'apps/chat');
  setupProject(root);
  initGit(top);
  const out = await cli(root, ['worktree', 'add', 'TASK-101', '--format', 'json']);
  if (out.code !== 0) throw new Error(out.stderr);
  const { path, project, created } = JSON.parse(out.stdout) as { path: string; project: string; created: boolean };
  finish({ path: localize(dir, path), project: localize(dir, project), created }, {
    path: '<tmp>/app.worktrees/TASK-101', project: '<tmp>/app.worktrees/TASK-101/apps/chat', created: true,
  });
});
