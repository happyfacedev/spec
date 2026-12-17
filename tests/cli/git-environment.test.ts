import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/run';
import { REPO, gitFixture, tempDir } from '../helpers';
import { testGitEnv } from '../git-environment';

const cli = join(REPO, 'plugin/scripts/spec');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, {
  cwd, env: testGitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
});

function sandbox(): string {
  // The real temp path (macOS /var → /private/var), so Git's own path checks agree; never a machine-specific folder.
  const parent = join(realpathSync(tmpdir()), 'spec-git-env');
  mkdirSync(parent, { recursive: true });
  return tempDir('regression-', parent);
}

function initRepo(path: string, name: string): string {
  mkdirSync(path);
  git(path, 'init', '-q', '-b', 'main');
  git(path, 'config', '--local', 'user.name', name);
  git(path, 'config', '--local', 'user.email', `${name}@example.com`);
  writeFileSync(join(path, 'README.md'), `${name}\n`);
  git(path, 'add', '--', 'README.md');
  git(path, 'commit', '-qm', 'initial');
  return git(path, 'rev-parse', 'HEAD').trim();
}

function enclosingCheckout() {
  const dir = sandbox();
  const outer = join(dir, 'outer');
  initRepo(outer, 'outer');
  const worktree = join(dir, 'linked');
  git(outer, 'worktree', 'add', '-q', '-b', 'linked', worktree);
  const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir').trim();
  const snapshot = () => ({
    config: git(outer, 'config', '--local', '--list'),
    refs: git(outer, 'show-ref', '--head'),
    linkedRefs: git(worktree, 'show-ref', '--head'),
  });
  const before = snapshot();
  return { dir, outer, worktree, gitDir, before, snapshot };
}

describe('Git repository environment', () => {
  it('CLI-001/S25 Git hook subprocesses receive neither handover value', async () => {
    const { repo } = gitFixture('spec-git-hook-handover');
    const index = join(repo, '.git/spec-hook-index');
    const guarded = 'src/hook-index-only.ts';
    cpSync(join(repo, '.git/index'), index);
    writeFileSync(join(repo, guarded), 'export const staged = true;\n');
    execFileSync('git', ['add', '--', guarded], { cwd: repo, env: { ...testGitEnv(), GIT_INDEX_FILE: index } });
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('');

    const bin = tempDir('spec-git-hook-probe-');
    const log = join(bin, 'git-calls');
    const path = process.env.PATH ?? '/usr/bin:/bin';
    writeFileSync(join(bin, 'git'), [
      '#!/usr/bin/env node',
      "const { appendFileSync } = require('node:fs');",
      "const { spawnSync } = require('node:child_process');",
      'const args = process.argv.slice(2);',
      "const handover = ['SPEC_CLI_DELEGATED', 'SPEC_PLUGIN_VERSION'].filter((key) => Object.hasOwn(process.env, key));",
      `appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, handover }) + '\\n');`,
      `const child = spawnSync('git', args, { stdio: 'inherit', env: { ...process.env, PATH: ${JSON.stringify(path)} } });`,
      'process.exitCode = child.status ?? 1;',
      '',
    ].join('\n'), { mode: 0o755 });

    const invoke = async (hook: string, ...args: string[]) => {
      writeFileSync(log, '');
      const observedPath = `${bin}${delimiter}${path}`;
      vi.stubEnv('PATH', observedPath);
      try {
        const out = await run({
          argv: ['hook', 'git', hook, ...args],
          cwd: repo,
          scriptPath: join(repo, '.spec/bin/spec'),
          env: { ...testGitEnv(), GIT_INDEX_FILE: index, SPEC_CLI_DELEGATED: '1', SPEC_PLUGIN_VERSION: '2.0.0' },
        });
        const calls = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
          .map((line) => JSON.parse(line) as { args: string[]; handover: string[] });
        expect(calls.length, hook).toBeGreaterThan(0);
        expect.soft(calls.filter(({ handover }) => handover.length > 0), hook).toEqual([]);
        return out;
      } finally {
        vi.unstubAllEnvs();
      }
    };

    for (const hook of ['pre-commit', 'pre-merge-commit']) {
      const out = await invoke(hook);
      expect.soft(out.code, hook).toBe(1);
      expect.soft(out.stderr, hook).toContain(`governed paths are staged (${guarded})`);
    }

    // On the ticket branch the trailer is added only when a governed path is staged.
    git(repo, 'switch', '-qc', 'ticket/PROP-201');
    const message = join(repo, '.git/COMMIT_EDITMSG');
    writeFileSync(message, 'Update hook fixture\n');
    const out = await invoke('commit-msg', message);
    expect.soft(out.code, out.stderr).toBe(0);
    expect(readFileSync(message, 'utf8')).toContain('\nSpec-Ticket: PROP-201\n');
  });

  it('initializes the Vitest fixture without changing the enclosing worktree or repository', () => {
    const { dir, worktree, gitDir, before, snapshot } = enclosingCheckout();
    const setup = pathToFileURL(join(REPO, 'tests/global-setup.ts')).href;
    const script = `
      import assert from 'node:assert/strict';
      import { execFileSync } from 'node:child_process';
      import { join } from 'node:path';
      import setup from ${JSON.stringify(setup)};
      assert.ok(process.env.GIT_DIR);
      const teardown = setup();
      try {
        for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX']) {
          assert.equal(process.env[key], undefined, key);
        }
        const cwd = process.env.SPEC_FIXTURE_TEMPLATE;
        const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
        assert.equal(git('rev-parse', '--show-toplevel'), cwd);
        assert.equal(git('config', '--local', 'core.bare'), 'false');
        assert.equal(git('config', '--local', 'user.name'), 'test');
        assert.equal(git('log', '-1', '--format=%s'), 'fixture');
      } finally {
        teardown();
      }
    `;
    // Deliberately pass Git's context only to this subprocess, whose repository and temp files are disposable.
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(join(REPO, 'node_modules/tsx/dist/loader.mjs')).href, '--input-type=module', '-e', script], {
      cwd: worktree,
      env: { ...testGitEnv(), TMPDIR: dir, GIT_DIR: gitDir, GIT_WORK_TREE: worktree, GIT_INDEX_FILE: join(gitDir, 'index'), GIT_PREFIX: 'src/' },
      encoding: 'utf8',
    });

    expect(snapshot()).toEqual(before);
    expect(result.status, result.stderr).toBe(0);
  });

  it('INS-001/S30 Init uses the named checkout under Git-driven commands', () => {
    const { dir, outer, worktree, gitDir, before, snapshot } = enclosingCheckout();
    const target = join(dir, 'target');
    const head = initRepo(target, 'target');
    const externalHooks = join(dir, 'external-hooks');
    mkdirSync(externalHooks);
    const stripped = [
      'GIT_DIR', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CEILING_DIRECTORIES',
      'GIT_COMMON_DIR', 'GIT_CONFIG', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0',
      'GIT_CONFIG_KEY_17', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_VALUE_0',
      'GIT_CONFIG_VALUE_17', 'GIT_DISCOVERY_ACROSS_FILESYSTEM', 'GIT_GRAFT_FILE',
      'GIT_IMPLICIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_NAMESPACE',
      'GIT_NO_REPLACE_OBJECTS', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX',
      'GIT_QUARANTINE_PATH', 'GIT_REPLACE_REF_BASE', 'GIT_SHALLOW_FILE', 'GIT_WORK_TREE',
    ];
    const retained = { GIT_AUTHOR_NAME: 'inherited author', GIT_CONFIG_KEY_0_SUFFIX: 'near match', GIT_CONFIG_VALUE_X: 'non-numeric' };
    const bin = join(dir, 'bin');
    const observations = join(dir, 'git-env.jsonl');
    mkdirSync(bin);
    const originalPath = process.env.PATH ?? '';
    writeFileSync(join(bin, 'git'), [
      '#!/usr/bin/env node',
      "const { spawnSync } = process.getBuiltinModule('node:child_process');",
      "const { appendFileSync } = process.getBuiltinModule('node:fs');",
      `const keys = ${JSON.stringify([...stripped, ...Object.keys(retained)])};`,
      `appendFileSync(${JSON.stringify(observations)}, JSON.stringify(Object.fromEntries(keys.map(key => [key, process.env[key]]))) + '\\n');`,
      `process.exitCode = spawnSync('git', process.argv.slice(2), { stdio: 'inherit', env: { ...process.env, PATH: ${JSON.stringify(originalPath)} } }).status ?? 1;`,
      '',
    ].join('\n'), { mode: 0o755 });
    const result = spawnSync(cli, ['init', target, '--name', 'target'], {
      cwd: worktree,
      env: {
        ...testGitEnv(), ...Object.fromEntries(stripped.map((key) => [key, 'invoking checkout'])),
        ...retained, PATH: `${bin}${delimiter}${originalPath}`,
        GIT_DIR: gitDir, GIT_WORK_TREE: worktree, GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: externalHooks,
      },
      encoding: 'utf8',
    });

    const environments = readFileSync(observations, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown);
    for (const environment of environments) expect(environment).toEqual(retained);
    expect(snapshot()).toEqual(before);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(target, 'spec/config.json'), 'utf8'))).toMatchObject({ enforceSince: head });
    expect(existsSync(join(target, '.git/hooks/pre-commit'))).toBe(true);
    expect(existsSync(join(outer, '.git/hooks/pre-commit'))).toBe(false);
    expect(existsSync(join(externalHooks, 'pre-commit'))).toBe(false);
  });

  it('forwards a Git hook environment to a pinned CLI only for its own checkout', () => {
    const { dir, worktree, gitDir } = enclosingCheckout();
    const target = join(dir, 'target');
    initRepo(target, 'target');
    const gitIndex = join(gitDir, 'index');
    for (const root of [worktree, target]) {
      mkdirSync(join(root, 'spec'));
      mkdirSync(join(root, '.spec/bin'), { recursive: true });
      writeFileSync(join(root, '.spec/bin/spec.cjs'), '');
      writeFileSync(join(root, '.spec/bin/spec'), `
        process.stdout.write(JSON.stringify({
          gitDir: process.env.GIT_DIR,
          gitIndex: process.env.GIT_INDEX_FILE,
        }));
      `);

      const result = spawnSync(cli, ['hook', 'git', 'pre-commit', '--root', join(root, 'spec')], {
        cwd: worktree,
        env: { ...testGitEnv(), GIT_DIR: gitDir, GIT_INDEX_FILE: gitIndex },
        encoding: 'utf8',
      });
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(root === worktree ? { gitDir, gitIndex } : {});
    }
  });

  it('INS-015/S29 checks the temporary index of a path-limited commit', () => {
    const repo = join(sandbox(), 'repo');
    const head = initRepo(repo, 'hooks');
    const result = spawnSync(cli, ['init', '.', '--stack', 'node', '--name', 'hooks'], {
      cwd: repo, env: testGitEnv(), encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);

    mkdirSync(join(repo, 'src'));
    writeFileSync(join(repo, 'src/guarded.ts'), 'export const guarded = true;\n');
    git(repo, 'add', '--', 'src/guarded.ts');
    writeFileSync(join(repo, 'README.md'), 'A documentation-only change.\n');

    git(repo, 'commit', '-qm', 'docs only', '--', 'README.md');
    expect(git(repo, 'diff', '--name-only', head, 'HEAD').trim()).toBe('README.md');
    expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('src/guarded.ts');
    const refused = spawnSync('git', ['commit', '-qm', 'guarded'], { cwd: repo, env: testGitEnv(), encoding: 'utf8' });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('governed paths are staged (src/guarded.ts)');
  });
});
