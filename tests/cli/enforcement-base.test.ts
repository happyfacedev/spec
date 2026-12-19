import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '../helpers';
import { runCli } from '../run-cli';
import { config, g, invoke, tree, write } from './next-waits-fixture';

const CONFIG = 'spec/config.json';
const head = (dir: string) => g(dir, 'rev-parse', 'HEAD');

async function installHooks(repo: string) {
  const installed = await runCli(repo, join(repo, '.spec/bin/spec'), ['init', '.', '--name', 'chat']);
  expect(installed.status, installed.stdout + installed.stderr).toBe(0);
  for (const hook of ['pre-commit', 'pre-merge-commit']) {
    expect(readFileSync(join(repo, '.git/hooks', hook), 'utf8')).toContain('# spec-managed-hook v1');
  }
}

it('INS-015/S19 A non-spec merge into base is guarded before merge commit', async () => {
  const fx = gitFixture('pre-merge-committed-base', {
    setup(dir) { config(dir, { baseBranch: 'main', enforce: { commits: true } }); },
  });
  await installHooks(fx.repo);
  const side = 'feature/unauthorized';
  const path = 'src/unauthorized-merge.ts';
  g(fx.repo, 'branch', 'side');
  g(fx.repo, 'switch', '-qc', side);
  config(fx.repo, { baseBranch: 'side' });
  write(fx.repo, path, 'export const unauthorized = true;\n');
  g(fx.repo, 'add', '--', path, CONFIG);
  g(fx.repo, 'commit', '-qm', 'Propose a new base in an ordinary merge');
  g(fx.repo, 'switch', '-q', 'main');

  const before = head(fx.repo);
  const merged = fx.git('merge', '--no-ff', '-m', 'Unauthorized merge', side);
  expect.soft(merged.code).not.toBe(0);
  expect.soft(merged.stderr).toContain('spec refused this base-branch commit');
  expect.soft(head(fx.repo)).toBe(before);
});

it('PIP-046/S18 Worktree creation and commit hooks use the committed project base', async () => {
  const fx = gitFixture('committed-project-base', {
    setup(dir) { config(dir, { baseBranch: 'refs/heads/main', enforce: { commits: true } }); },
  });
  await installHooks(fx.repo);
  const checkout = tree(fx, 'TASK-101');
  config(checkout, { baseBranch: 'side' });
  g(checkout, 'add', '--', CONFIG);
  g(checkout, 'commit', '-qm', 'Ticket names another base');
  g(fx.repo, 'branch', 'side', 'ticket/TASK-101');
  const before = head(fx.repo);
  config(fx.repo, { baseBranch: 'side' });
  g(fx.repo, 'add', '--', CONFIG);

  const created = await invoke(checkout, ['worktree', 'add', 'BUG-301']);
  expect.soft(created.code, created.stderr || created.stdout).toBe(0);
  const newTip = fx.git('rev-parse', '--verify', 'refs/heads/ticket/BUG-301');
  expect.soft(newTip.stdout.trim()).toBe(before);
  expect.soft(newTip.stdout.trim()).not.toBe(head(checkout));

  const committed = fx.git('commit', '-qm', 'Change the base without authorization');
  expect.soft(committed.code).not.toBe(0);
  expect.soft(committed.stderr).toContain('spec refused this base-branch commit');
  expect.soft(head(fx.repo)).toBe(before);
});

it('PIP-046/S19 The commit hook refuses a governed commit when the committed base ref is missing', async () => {
  const fx = gitFixture('missing-committed-base', {
    setup(dir) { config(dir, { baseBranch: 'release', enforce: { commits: true } }); },
  });
  g(fx.repo, 'branch', 'release');
  await installHooks(fx.repo);
  g(fx.repo, 'branch', '-D', 'release');
  const before = head(fx.repo);
  const path = 'spec/core/overview.md';
  write(fx.repo, path, readFileSync(join(fx.repo, path), 'utf8') + '\nA governed change.\n');
  g(fx.repo, 'add', '--', path);

  const committed = fx.git('commit', '-qm', 'Change the spec with no base ref');
  expect.soft(committed.code).not.toBe(0);
  expect.soft(committed.stderr).toContain('base ref release does not exist');
  expect.soft(head(fx.repo)).toBe(before);
});
