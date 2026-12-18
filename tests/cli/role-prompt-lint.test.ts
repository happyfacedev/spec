import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { expandRole } from '../../src/core/roles';
import { CLI_SOURCE_PATHS, REPO, tempDir } from '../helpers';
import { put } from './stage-selection-fixture';

it('PIP-029/S13 Repository lint catches a stale spec-writer prompt', () => {
  const repo = tempDir('spec-role-lint-');
  for (const path of ['package.json', 'eslint.config.js', 'tsconfig.json', 'roles', 'scripts', ...CLI_SOURCE_PATHS, 'spec']) {
    cpSync(join(REPO, path), join(repo, path), { recursive: true });
  }
  symlinkSync(join(REPO, 'node_modules'), join(repo, 'node_modules'), 'dir');
  const installed = 'spec/roles/spec-writer.md';
  const other = 'spec/roles/tester.md';
  const local = 'spec/roles/spec-writer.local.md';
  const read = (file: string) => readFileSync(join(repo, file), 'utf8');
  const write = (file: string, text: string) => {
    put(repo, file, text);
    expect(read(file)).toBe(text);
  };
  const shared = read('roles/_shared.md');
  const expected = expandRole(read('roles/spec-writer.md'), shared);
  if (expected === null) throw new Error('The shipped spec-writer prompt does not expand');
  const runLint = () => spawnSync('npm', ['run', 'lint'], { cwd: repo, encoding: 'utf8', timeout: 60_000 });

  write(installed, expected + '\nUse the obsolete spec-writer instructions.\n');
  const stale = runLint();
  expect.soft(stale.status, stale.stderr).toBe(1);
  expect.soft(stale.stdout + stale.stderr).toContain(installed);

  write(installed, expected);
  write(local, 'Check proposal titles against the project glossary.\n');
  const tester = expandRole(read('roles/tester.md'), shared);
  if (tester === null) throw new Error('The shipped tester prompt does not expand');
  write(other, tester + '\nCheck the project-specific test conventions.\n');
  const current = runLint();
  expect(current.status, current.stdout + current.stderr).toBe(0);
}, 150_000);
