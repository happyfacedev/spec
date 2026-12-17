import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { REPO, tempDir } from '../helpers';
import { testGitEnv } from '../git-environment';

let laterCache: { version: string; bin: string; tester: string } | undefined;
/**
 * A CLI of a later version whose tester prompt differs from this one's, built from a copy of this checkout
 * the way a release is: bump the version, change the prompt, then generate the assets and the shipped-prompt
 * manifest with the checkout's own scripts and bundle it (INS-005/S20).
 */
export const laterCli = (): { version: string; bin: string; tester: string } => {
  if (laterCache) return laterCache;
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { version: string };
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  const version = `${major ?? 0}.${minor ?? 0}.${(patch ?? 0) + 1}`;
  const copy = tempDir('spec-ins005-later-');
  const sources = [
    'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'tsconfig.json', 'src', 'scripts', 'roles', 'templates', 'docs', 'plugin',
    'models/completeness/protocol-controls.json',
  ];
  for (const path of sources) cpSync(join(REPO, path), join(copy, path), { recursive: true });
  symlinkSync(join(REPO, 'node_modules'), join(copy, 'node_modules'), 'dir');
  writeFileSync(join(copy, 'package.json'), `${JSON.stringify({ ...pkg, version }, null, 2)}\n`);
  const tester = join(copy, 'roles/tester.md');
  writeFileSync(tester, `${readFileSync(tester, 'utf8').trimEnd()}\n\nA later version adds this paragraph.\n`);
  const tsx = join(REPO, 'node_modules/tsx/dist/cli.mjs');
  const out = join(copy, 'out');
  for (const args of [[tsx, 'scripts/gen-assets.ts'], [tsx, 'scripts/gen-role-manifest.ts'], [tsx, 'scripts/build.ts', '--out', out]]) {
    const step = spawnSync(process.execPath, args, { env: testGitEnv(), cwd: copy, encoding: 'utf8' });
    expect(step.status, `${args.join(' ')}: ${step.stdout}${step.stderr}`).toBe(0);
  }
  const bin = join(out, 'plugin/scripts');
  const installed = tempDir('spec-ins005-later-init-');
  const init = spawnSync(join(bin, 'spec'), ['init', '.', '--name', 'chat'], { env: testGitEnv(), cwd: installed, encoding: 'utf8' });
  expect(init.status, init.stdout + init.stderr).toBe(0);
  laterCache = { version, bin, tester: readFileSync(join(installed, 'spec/roles/tester.md'), 'utf8') };
  return laterCache;
};
