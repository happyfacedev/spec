// INS-002: init validates the name and target before writing files.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { USAGE } from '../../src/cli/args';
import { run } from '../../src/cli/run';
import { tempDir } from '../helpers';

const init = (cwd: string, ...args: string[]) => run({
  argv: ['init', ...args], cwd, env: {}, scriptPath: undefined,
});
const usage = 'usage: spec init <repo> --name <project>';
function emptyTarget() {
  const cwd = tempDir('spec-init-refusal-');
  const repo = join(cwd, 'repo');
  mkdirSync(repo);
  return { cwd, repo };
}

it('INS-002/S1 A name with capitals is refused', async () => {
  const { cwd, repo } = emptyTarget();
  const out = await init(cwd, 'repo', '--name', 'Shop');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^--name is a lowercase slug, such as chat; not Shop/);
  expect(readdirSync(repo)).toEqual([]);
});

it('INS-002/S2 A name that does not start with a letter is refused', async () => {
  const { cwd } = emptyTarget();
  const out = await init(cwd, 'repo', '--name', '1shop');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^--name is a lowercase slug, such as chat; not 1shop/);
});

it('INS-002/S4 A repository that does not exist is refused', async () => {
  const cwd = tempDir('spec-init-missing-');
  const path = join(cwd, 'nowhere');
  const out = await init(cwd, 'nowhere', '--name', 'shop');
  expect(out.code).toBe(2);
  expect(out.stderr.split('\n')[0]).toBe(`${path} is not a directory`);
  expect(existsSync(path)).toBe(false);
});

it('INS-002/S5 A file is not a repository', async () => {
  const cwd = tempDir('spec-init-file-');
  const path = join(cwd, 'notes.txt');
  writeFileSync(path, 'notes\n');
  const out = await init(cwd, 'notes.txt', '--name', 'shop');
  expect(out.code).toBe(2);
  expect(out.stderr.split('\n')[0]).toBe(`${path} is not a directory`);
});

it('INS-002/S6 The name is required', async () => {
  const { cwd } = emptyTarget();
  const out = await init(cwd, 'repo');
  expect(out.code).toBe(2);
  expect(out.stderr).toBe(`${usage}\n\n${USAGE}`);
});

it('INS-002/S7 The repository is required', async () => {
  const cwd = tempDir('spec-init-no-target-');
  const out = await init(cwd, '--name', 'shop');
  expect(out.code).toBe(2);
  expect(out.stderr.split('\n')[0]).toBe(usage);
});
