import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BYPASS_LOG } from '../../src/io/bypass-log';
import { git } from '../../src/io/git';
import { gitFixture, installPinnedCli, tempDir } from '../helpers';
import { asPerson, personEnv } from '../person-terminal-helpers';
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

  // With the committed base ref unresolvable, the refusal tells the person how to open a bypass.
  const lost = gitFixture('pre-merge-missing-base', {
    setup(dir) { config(dir, { baseBranch: 'release', enforce: { commits: true } }); },
  });
  g(lost.repo, 'branch', 'release');
  await installHooks(lost.repo);
  g(lost.repo, 'branch', '-D', 'release');
  g(lost.repo, 'switch', '-qc', side);
  write(lost.repo, path, 'export const unauthorized = true;\n');
  g(lost.repo, 'add', '--', path);
  g(lost.repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Governed work on a side branch');
  g(lost.repo, 'switch', '-q', 'main');
  const lostBefore = head(lost.repo);
  const refused = lost.git('merge', '--no-ff', '-m', 'Merge without a resolvable base', side);
  expect.soft(refused.code).not.toBe(0);
  expect.soft(refused.stderr).toContain('base ref release does not exist');
  expect.soft(refused.stderr).toContain('spec bypass "<reason>"');
  expect.soft(refused.stderr).toContain('from their own terminal in the primary checkout');
  expect.soft(refused.stderr).not.toContain('--approved-by-person');
  expect.soft(head(lost.repo)).toBe(lostBefore);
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

it('PIP-046/S19 An approved bypass permits repair of a missing committed base ref', async () => {
  const fx = gitFixture('missing-committed-base', {
    setup(dir) { config(dir, { baseBranch: 'release', enforce: { commits: true } }); },
  });
  g(fx.repo, 'branch', 'release');
  await installHooks(fx.repo);
  g(fx.repo, 'branch', '-D', 'release');
  const before = head(fx.repo);
  config(fx.repo, { baseBranch: 'main' });
  g(fx.repo, 'add', '--', CONFIG);

  const commitArgs = ['commit', '-qm', 'Repair the deleted base ref'];
  const refused = fx.git(...commitArgs);
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain('base ref release does not exist');
  expect(head(fx.repo)).toBe(before);
  expect.soft(refused.stderr).toContain('spec bypass "<reason>"');
  expect.soft(refused.stderr).toContain('from their own terminal in the primary checkout');
  expect.soft(refused.stderr).not.toContain('--approved-by-person');
  expect.soft(refused.stderr).toMatch(/\b(?:repair|baseBranch|corrected config)\b/i);
  expect.soft(refused.stderr).toMatch(/\bcommit\s+.*\bhooks\s+(?:still\s+)?enabled\b/is);

  const reason = 'Repair the deleted base ref';
  const cli = join(fx.repo, '.spec/bin/spec');
  // The person runs it from their own terminal (INS-025/S5).
  const opened = await asPerson(() => runCli(fx.repo, cli, ['bypass', reason, '--format', 'json'], personEnv()));
  expect(opened.status, opened.stderr).toBe(0);
  const { id } = JSON.parse(opened.stdout) as { id: string };
  expect(id).toMatch(/^BYPASS-[0-9a-f]{32}$/);

  const repaired = fx.git(...commitArgs);
  expect(repaired.code, repaired.stderr).toBe(0);
  expect(g(fx.repo, 'rev-parse', 'HEAD^')).toBe(before);
  expect(JSON.parse(g(fx.repo, 'show', `HEAD:${CONFIG}`))).toMatchObject({ baseBranch: 'main' });
  expect(g(fx.repo, 'log', '-1', '--format=%(trailers:key=Spec-Bypass)')).toBe(`Spec-Bypass: ${id}`);
  expect(JSON.parse(g(fx.repo, 'show', `HEAD:${BYPASS_LOG}`))).toMatchObject({
    id, reason, who: { approvedByPerson: true }, scope: { parent: before, paths: [CONFIG] },
  });
  const bypass = await runCli(fx.repo, cli, ['bypass', '--status', '--format', 'json']);
  expect(bypass.status, bypass.stderr).toBe(0);
  expect(JSON.parse(bypass.stdout)).toMatchObject({ active: false });
});

it('PIP-046/S20 Setup uses the configured branch before the first committed config', async () => {
  const freshMaster = async (prefix: string) => {
    const repo = tempDir(prefix);
    g(repo, 'init', '-q', '-b', 'master');
    g(repo, 'config', 'user.name', 'test');
    g(repo, 'config', 'user.email', 'test@example.com');
    installPinnedCli(repo);
    await installHooks(repo);
    return repo;
  };

  const withOverride = await freshMaster('setup-non-base-');
  config(withOverride, { baseBranch: 'main' });
  g(withOverride, 'add', '-A');
  g(withOverride, 'commit', '-qm', 'Set up spec with main configured');
  expect(g(withOverride, 'rev-list', '--count', 'master')).toBe('1');
  expect(JSON.parse(g(withOverride, 'show', `master:${CONFIG}`))).toMatchObject({ baseBranch: 'main' });

  const repo = await freshMaster('setup-on-base-');
  expect(JSON.parse(readFileSync(join(repo, CONFIG), 'utf8'))).toMatchObject({ baseBranch: 'master' });
  g(repo, 'add', '-A');
  const opened = await asPerson(() => runCli(repo, join(repo, '.spec/bin/spec'), ['bypass', 'Set up spec on master', '--format', 'json'], personEnv()));
  expect(opened.status, opened.stderr).toBe(0);
  const { id } = JSON.parse(opened.stdout) as { id: string };
  g(repo, 'commit', '-qm', 'Set up spec on master');
  expect(g(repo, 'rev-list', '--count', 'master')).toBe('1');
  expect(JSON.parse(g(repo, 'show', `master:${CONFIG}`))).toMatchObject({ baseBranch: 'master' });
  expect(g(repo, 'log', '-1', '--format=%(trailers:key=Spec-Bypass)', 'master')).toBe(`Spec-Bypass: ${id}`);

  const setup = g(repo, 'rev-parse', 'master');
  const path = 'src/after-setup.ts';
  write(repo, path, 'export const afterSetup = true;\n');
  g(repo, 'add', '--', path);
  const refused = git(repo, ['commit', '-qm', 'Change governed code without authorization']);
  expect(refused.code, refused.stderr).not.toBe(0);
  expect(refused.stderr).toContain(`governed paths are staged (${path})`);
  expect(g(repo, 'rev-parse', 'master')).toBe(setup);
});
