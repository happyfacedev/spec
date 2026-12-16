import { execFileSync } from 'node:child_process';
import { constants, cpSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { testGitEnv } from './git-environment';

export const REPO = join(import.meta.dirname, '..');
export const FIXTURE = join(REPO, 'fixtures/chat-mini');
export const LINT_BASE = join(REPO, 'tests/core/lint-cases/_base');
export const FIXTURE_COPY = { recursive: true, mode: constants.COPYFILE_FICLONE };

export function installPinnedCli(repo: string): void {
  const bin = join(repo, '.spec/bin');
  mkdirSync(bin, { recursive: true });
  for (const file of ['spec', 'spec.cjs']) cpSync(join(REPO, 'plugin/scripts', file), join(bin, file));
}

/** Prepare a snapshot whose worktree, index, config and Git objects can be copied independently. */
export function prepareFixtureTemplate(fixture: string, template: string, pack = false): void {
  cpSync(fixture, template, {
    ...FIXTURE_COPY,
    filter: (src) => !/\/(node_modules|\.dart_tool)(\/|$)/.test(src) && !src.includes('/.claude/agents/'),
  });
  if (fixture === FIXTURE) {
    installPinnedCli(template);
    symlinkSync(join(REPO, 'node_modules'), join(template, 'node_modules'), 'dir');
  }
  for (const args of [
    ['init', '-q', '-b', 'main'],
    ['config', '--local', 'user.name', 'test'],
    ['config', '--local', 'user.email', 'test@example.com'],
    ['add', '-A'],
    ['commit', '-q', '-m', 'fixture'],
    // Pack the immutable starting objects once, so every fixture copies a handful of files.
    ...(pack ? [['repack', '-adq']] : []),
  ]) {
    execFileSync('git', args, { env: testGitEnv(), cwd: template, stdio: 'pipe' });
  }
}
