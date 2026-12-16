import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { removeFolder } from './tmp';
import { clearTestGitEnv, testGitEnv } from './git-environment';
import { FIXTURE, LINT_BASE, REPO, prepareFixtureTemplate } from './fixture-template';

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function firstGitOnPath(pathValue: string): string | null {
  for (const directory of pathValue.split(delimiter)) {
    const candidate = resolve(directory || process.cwd(), 'git');
    if (executable(candidate)) return candidate;
  }
  return null;
}

function useXcodeGit(): void {
  if (process.platform !== 'darwin') return;
  const path = process.env.PATH ?? '';
  const git = firstGitOnPath(path);
  if (git === null) return;
  try {
    if (realpathSync(git) !== '/usr/bin/git') return;
  } catch {
    return;
  }
  const result = spawnSync('/usr/bin/xcrun', ['-f', 'git'], { env: testGitEnv(), encoding: 'utf8' });
  if (result.error || result.status !== 0) return;
  const realGit = result.stdout.trim();
  if (!isAbsolute(realGit) || !executable(realGit)) return;
  const directory = dirname(realGit);
  process.env['SPEC_TEST_REAL_GIT_DIR'] = directory;
  if (path.split(delimiter)[0] !== directory) process.env.PATH = `${directory}${delimiter}${path}`;
}

/**
 * Run-scoped temp folders and prepared Git fixtures, shared by all workers. The manifest tracks
 * folders tests explicitly create elsewhere. Teardown handles leftovers from file collection and
 * files whose tests were all filtered out.
 */
export default function setup(): () => void {
  clearTestGitEnv();
  useXcodeGit();
  const home = mkdtempSync(join(tmpdir(), 'spec-run-'));
  const manifest = join(home, 'folders');
  const chatTemplate = join(home, 'chat-fixture');
  prepareFixtureTemplate(FIXTURE, chatTemplate, true);
  const fixtures = [LINT_BASE, join(REPO, 'fixtures/dart-mini')];
  const templates = fixtures.map((fixture, index) => {
    const template = join(home, `fixture-${index}`);
    prepareFixtureTemplate(fixture, template, true);
    return [fixture, template];
  });
  process.env['SPEC_TMP_HOME'] = home;
  process.env['SPEC_TMP_MANIFEST'] = manifest;
  process.env['SPEC_FIXTURE_TEMPLATE'] = chatTemplate;
  process.env['SPEC_FIXTURE_TEMPLATES'] = JSON.stringify(Object.fromEntries([[FIXTURE, chatTemplate], ...templates]));
  const previousCache = process.env.NODE_COMPILE_CACHE;
  const previousDisable = process.env.NODE_DISABLE_COMPILE_CACHE;
  // Each copied CLI has a unique path. Keep its cache entries in the home this run cleans up.
  const cache = join(home, 'node-compile-cache');
  process.env.NODE_COMPILE_CACHE = cache;
  delete process.env.NODE_DISABLE_COMPILE_CACHE;
  return () => {
    delete process.env['SPEC_TMP_HOME'];
    delete process.env['SPEC_TMP_MANIFEST'];
    delete process.env['SPEC_FIXTURE_TEMPLATE'];
    delete process.env['SPEC_FIXTURE_TEMPLATES'];
    if (previousCache === undefined) delete process.env.NODE_COMPILE_CACHE;
    else process.env.NODE_COMPILE_CACHE = previousCache;
    if (previousDisable !== undefined) process.env.NODE_DISABLE_COMPILE_CACHE = previousDisable;
    if (process.env['SPEC_KEEP_TMP'] === '1') return;
    if (existsSync(manifest)) {
      for (const dir of new Set(readFileSync(manifest, 'utf8').split('\n'))) if (dir) removeFolder(dir);
    }
    // Move the cache out of the way so late worker flushes can't race recursive removal.
    if (existsSync(cache)) renameSync(cache, `${cache}.cleanup`);
    rmSync(home, { recursive: true, force: true });
  };
}
