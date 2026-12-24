// Files spec builds from others and never merges as text: the spec's index.md and _generated/,
// the pinned CLI, plus project-configured generated outputs. Merging and syncing take one side of a
// generated conflict, rebuild the spec index when needed, and run the project's own rebuild command
// for its `generated` files (WSP-009).
import { gitEnvironment } from '../io/git-environment';
import { spawnSync } from 'node:child_process';
import { copyFileSync, lstatSync, statSync, utimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { isSpecPath, matchesAny, matchesGlob } from '../core/glob';
import { type StageContext, stagePaths } from '../core/report';
import { realPath, toPosix } from '../io/fs';
import { changedPaths, git, gitWithInput } from '../io/git';
import { unmergedPaths } from '../io/git-operation';
import { waitForLockSync } from '../io/lock';
import { putBackAsHead } from '../io/stash';
import { treeKey } from '../io/test-run-store';
import { type Workspace, loadWorkspace } from '../io/workspace';
import { writeGenerated } from './commands';

/** The spec's own generated files, relative to the project root. */
export const specGenerated = (ws: Workspace): string[] => {
  const specRel = toPosix(relative(realPath(ws.projectRoot), realPath(ws.specRoot)));
  const prefix = specRel === '' ? '' : specRel + '/';
  return [prefix + '_generated/', prefix + 'index.md'];
};

/** Every generated path: a file, or a folder ending in `/`. */
export const generatedPaths = (ws: Workspace): string[] => [
  ...specGenerated(ws),
  '.spec/bin/',
  `.claude/skills/${ws.spec.skillName ?? 'spec'}/scripts/`,
  ...(ws.config?.generated?.globs ?? []),
  ...(ws.config?.generatedGlobs ?? []),
];

/** Whether `generated.globs` names the path, so a conflict in it can run the command; not `generatedGlobs` (WSP-009/R4). */
export const isProjectGenerated = (ws: Workspace, path: string): boolean => ws.config?.generated !== undefined && matchesAny(path, ws.config.generated.globs);

/** Whether any key names the path as generated: `generated.globs` or a legacy `generatedGlobs` (FMT-002/R12). */
export const isGenerated = (ws: Workspace, path: string): boolean => {
  const builtIns = [...specGenerated(ws), '.spec/bin/', `.claude/skills/${ws.spec.skillName ?? 'spec'}/scripts/`];
  return builtIns.some((g) => path === g || path.startsWith(g))
    || (ws.config?.generatedGlobs ?? []).some((glob) => matchesGlob(path, glob))
    || isProjectGenerated(ws, path);
};

/**
 * The workspace as the merge in progress leaves it: the project's `generated` setting is the merged
 * config's, so the incoming side's change to it counts. A config the merge left unreadable (a
 * conflict in it) gives no result, and the pre-merge workspace stands (WSP-009/R1).
 */
export async function mergedWorkspace(ws: Workspace, root: string): Promise<Workspace> {
  const merged = await loadWorkspace(ws.specRoot, null, root);
  return merged.config === null ? ws : { ...ws, config: merged.config };
}

/** The files the project's globs name that git lists with the given `ls-files` options. */
function projectFiles(ws: Workspace, root: string, options: string[]): string[] {
  const globs = ws.config?.generated?.globs;
  if (globs === undefined) return [];
  const out = git(root, ['ls-files', '-z', ...options, '--exclude-standard']).stdout.split('\0');
  return [...new Set(out.filter((p) => p !== '' && matchesAny(p, globs)))];
}

/** Every file under the project's globs, tracked or not, with its content. */
function snapshot(ws: Workspace, root: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const p of projectFiles(ws, root, ['-c', '-o'])) {
    try {
      files.set(p, readFileSync(join(root, p)));
    } catch {
      // Listed but gone: nothing to put back.
    }
  }
  return files;
}

/** Puts the files under the globs back as `before` had them: rewritten, recreated or removed. */
function restore(ws: Workspace, root: string, before: Map<string, Buffer>): void {
  for (const p of projectFiles(ws, root, ['-c', '-o'])) if (!before.has(p)) rmSync(join(root, p), { force: true });
  for (const [p, content] of before) {
    const file = join(root, p);
    const now = ((): Buffer | null => {
      try {
        return readFileSync(file);
      } catch {
        return null;
      }
    })();
    if (now === null || !now.equals(content)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
  }
}

/** Runs the project's rebuild command in `root`: null when it exits 0, else the last three lines of its output. */
function runGeneratedCommand(command: string, root: string, index?: string): string | null {
  const env = gitEnvironment('target');
  if (index !== undefined) env.GIT_INDEX_FILE = index;
  const r = spawnSync('/bin/sh', ['-c', command], { cwd: root, env, encoding: 'utf8', timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  if (!r.error && r.status === 0) return null;
  const lines = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => l.trim() !== '');
  return lines.slice(-3).join(' | ') || r.error?.message || `exit ${String(r.status)}`;
}

function copyGeneratedIndex(source: string, index: string): void {
  if (!lstatSync(source, { throwIfNoEntry: false })) return;
  copyFileSync(source, index);
  const stat = statSync(source);
  utimesSync(index, Math.floor(stat.atimeMs / 1000), Math.floor(stat.mtimeMs / 1000)); // whole seconds: never later than the source (racy-clean safe)
}

function compareGeneratedTrees(top: string, before: string, after: string, command: string): { changed: string[] } | { error: string } {
  const diff = git(top, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--ignore-submodules=none', before, after]);
  if (diff.code !== 0) return { error: `could not compare generated files after running ${command}: ${diff.stderr.trim()}` };
  return { changed: diff.stdout.split('\0').filter(Boolean) };
}

/** PIP-005/R8: verify the generator without adding its changes to the report's stage. */
export function stageGeneratedProblem(ws: Workspace, ctx: StageContext): string | null {
  const command = ws.config?.generated?.command;
  const spec = (path: string) => isSpecPath(path, ctx.specPrefix, ctx.specGlobs);
  const codeChanged = stagePaths(ctx).some((path) => matchesAny(path, ctx.codeGlobs)
    && !matchesAny(path, ctx.testGlobs) && !spec(path) && !isGenerated(ws, path));
  if (command === undefined || !codeChanged) return null;

  // Two preflights in one checkout must never compare another command's restored output.
  const gitDir = git(ws.projectRoot, ['rev-parse', '--absolute-git-dir']);
  if (gitDir.code !== 0) return `could not check generated files; run ${command}`;
  const lock = waitForLockSync(join(gitDir.stdout.replace(/\n$/, ''), 'spec', 'generated-stage.lock'), 10 * 60 * 1000);
  if (!lock.ok) return `could not check generated files: another rebuild is running; run ${command}`;
  try {
    return verifyStageGenerated(ws, ctx, command, spec);
  } catch (error) {
    return `could not check generated files: ${String(error)}; run ${command}`;
  } finally {
    lock.release();
  }
}

function verifyStageGenerated(ws: Workspace, ctx: StageContext, command: string, spec: (path: string) => boolean): string | null {
  const before = treeKey(ws.projectRoot);
  const root = git(ws.projectRoot, ['rev-parse', '--show-toplevel']);
  const realIndex = git(ws.projectRoot, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  if (before === null || root.code !== 0 || realIndex.code !== 0) return `could not check generated files; run ${command}`;

  const top = root.stdout.replace(/\n$/, '');
  const prefix = toPosix(relative(realPath(top), realPath(ws.projectRoot)));
  const projectPath = (path: string) => prefix === '' ? path : path.startsWith(prefix + '/') ? path.slice(prefix.length + 1) : null;
  const output = (path: string) => {
    const local = projectPath(path);
    return local !== null && isGenerated(ws, local);
  };
  const temp = mkdtempSync(join(tmpdir(), 'spec-generated-index-'));
  const index = join(temp, 'index');
  const env = { GIT_INDEX_FILE: index };
  try {
    copyGeneratedIndex(realIndex.stdout.replace(/\n$/, ''), index);
    const failure = runGeneratedCommand(command, ws.projectRoot, index);
    const after = treeKey(ws.projectRoot);
    if (after === null) return `could not compare generated files after running ${command}`;
    const diff = compareGeneratedTrees(top, before, after, command);
    if ('error' in diff) return diff.error;
    const { changed } = diff;
    const generated = changed.filter(output);
    if (generated.length > 0) {
      const read = git(top, ['read-tree', after], env);
      const restored = read.code !== 0 ? read : gitWithInput(top,
        ['--literal-pathspecs', 'restore', `--source=${before}`, '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], generated.join('\0') + '\0', env);
      if (restored.code !== 0) return `could not restore generated files after running ${command}: ${restored.stderr.trim()}`;
    }
    const outside = changed.filter((path) => {
      const local = projectPath(path);
      return local === null || !output(path) || spec(local) || matchesAny(local, ctx.protectedGlobs);
    });
    if (outside.length > 0) return `generated command ${command} changes paths outside the stage's generated outputs: ${outside.join(', ')}`;
    if (failure !== null) return `generated command failed: ${failure}; run ${command}`;
    return generated.length === 0 ? null : `generated files are stale: ${generated.join(', ')}; run ${command}`;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** WSP-012/R5: compare the isolated rebuild with the committed candidate, using base settings. */
export async function landingGeneratedProblem(
  root: string, commit: string, command: string, globs: readonly string[],
  run: (command: string, root: string, env: NodeJS.ProcessEnv) => Promise<string | null>,
): Promise<string | null> {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const shown = git(root, ['rev-parse', '--show-prefix']);
  const realIndex = git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  if (top.code !== 0 || shown.code !== 0 || realIndex.code !== 0) return `could not check generated files; run ${command}`;
  const repo = top.stdout.replace(/\n$/, '');
  const prefix = shown.stdout.replace(/\n$/, '');
  const temp = mkdtempSync(join(tmpdir(), 'spec-generated-index-'));
  try {
    const index = join(temp, 'index');
    copyGeneratedIndex(realIndex.stdout.replace(/\n$/, ''), index);
    const failure = await run(command, root, { ...gitEnvironment('target'), GIT_INDEX_FILE: index });
    if (failure !== null) return `generated command failed: ${failure}; run ${command}`;
    try {
      const after = rebuiltGeneratedTree(root, repo, prefix, commit, globs, join(temp, 'comparison'));
      const diff = compareGeneratedTrees(repo, `${commit}^{tree}`, after, command);
      if ('error' in diff) return diff.error;
      const changed = diff.changed.filter((path) => path.startsWith(prefix) && matchesAny(path.slice(prefix.length), globs));
      return changed.length === 0 ? null : `generated files are stale: ${changed.join(', ')}; run ${command}`;
    } catch (error) {
      return `could not compare generated files after running ${command}: ${String(error)}`;
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** Snapshot rebuilt files into a Git tree without clean filters, stat caches or ignore rules. */
function rebuiltGeneratedTree(
  root: string, repo: string, prefix: string, commit: string, globs: readonly string[], index: string,
): string {
  const env = { GIT_INDEX_FILE: index };
  const output = (result: ReturnType<typeof git>): string => {
    if (result.code !== 0) throw new Error(result.stderr.trim() || `git exit ${result.code}`);
    return result.stdout;
  };
  output(git(repo, ['read-tree', commit], env));
  const zero = '0'.repeat(commit.length);
  const removed = output(git(root, ['ls-files', '-z', '--cached'], env)).split('\0')
    .filter((path) => path !== '' && matchesAny(path, globs)).map((path) => `0 ${zero}\t${prefix}${path}\0`);
  // Visit only directories that can contain a match. A globstar can cross directory boundaries.
  const folders = globs.flatMap((glob) => {
    const star = glob.indexOf('**');
    const parts = (star === -1 ? glob : glob.slice(0, star + 2)).split('/');
    const ancestors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
    return star === -1 ? ancestors : [...ancestors, parts.join('/')];
  });
  const added: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (matchesAny(path, folders)) walk(path);
        continue;
      }
      if (!matchesAny(path, globs)) continue;
      const file = join(root, path);
      const symlink = entry.isSymbolicLink();
      if (!symlink && !entry.isFile()) throw new Error(`unsupported generated file type at ${path}`);
      const mode = symlink ? '120000' : (lstatSync(file).mode & 0o100) !== 0 ? '100755' : '100644';
      const bytes = symlink ? readlinkSync(file, { encoding: 'buffer' }) : readFileSync(file);
      const blob = output(gitWithInput(repo, ['hash-object', '-w', '--no-filters', '--stdin'], bytes)).trim();
      added.push(`${mode} ${blob}\t${prefix}${path}\0`);
    }
  };
  walk('');
  if (removed.length + added.length > 0) output(gitWithInput(repo, ['update-index', '-z', '--index-info'], [...removed, ...added].join(''), env));
  return output(git(repo, ['write-tree'], env)).trim();
}

/** Every glob that names the project's own generated files: `generated.globs` and an old `generatedGlobs` (WSP-009/R5). */
export const projectGlobs = (ws: Workspace): string[] => [...(ws.config?.generated?.globs ?? []), ...(ws.config?.generatedGlobs ?? [])];

/**
 * After a blocked stage's stash is applied (WSP-009/R6): runs the project's command once, when one
 * is set. A command that fails leaves the generated files as the branch has them and returns what
 * to say on stderr; the restored work stays.
 */
export function rebuildAfterStash(ws: Workspace, root: string, id: string): string | null {
  const command = ws.config?.generated?.command;
  if (command === undefined) return null;
  const failure = runGeneratedCommand(command, root);
  if (failure === null) return null;
  const globs = projectGlobs(ws);
  putBackAsHead(root, changedPaths(root).filter((p) => matchesAny(p, globs)));
  return `${id}: the generated files do not rebuild after the stash: ${failure}; they are as ticket/${id} has them`;
}

/** What a refused merge says of a clash the next stage resolves (WSP-006/R2). */
export const mergeClash = (branch: string, paths: readonly string[], id: string): string => `merging ${branch} conflicts in ${paths.join(', ')}; run spec next ${id}`;

export const conflictedPaths = (root: string): string[] => unmergedPaths(root).stdout.split('\0').filter(Boolean);

/** On a conflicted path a missing index stage 3 means the incoming side deleted it. */
export function incomingDeletions(root: string, paths: readonly string[]): { deleted: string[] } | { error: string } {
  if (paths.length === 0) return { deleted: [] };
  const listed = git(root, ['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', ...paths]);
  if (listed.code !== 0) return { error: `git could not read the incoming generated files: ${listed.stderr.trim()}` };
  const incoming = new Set(listed.stdout.split('\0').flatMap((item) => /^\d+ [0-9a-f]+ 3\t([\s\S]*)$/.exec(item)?.[1] ?? []));
  return { deleted: paths.filter((path) => !incoming.has(path)) };
}

/** Run the project's rebuild only for a conflict it governs (WSP-009/R2). */
export async function rebuildProjectGenerated(
  ws: Workspace, root: string, conflicted: readonly string[],
  run: (command: string, root: string) => string | null | Promise<string | null> = runGeneratedCommand,
): Promise<{ ok: true; ran: boolean } | { ok: false; error: string }> {
  const command = ws.config?.generated?.command;
  if (command === undefined || !conflicted.some((p) => isProjectGenerated(ws, p))) return { ok: true, ran: false };
  const before = snapshot(ws, root);
  const failure = await run(command, root);
  if (failure !== null) {
    restore(ws, root, before);
    return { ok: false, error: `the generated files do not rebuild: ${failure}` };
  }
  const changed = [...new Set([...projectFiles(ws, root, ['-m', '-d', '-o']),
    ...conflicted.filter((path) => isProjectGenerated(ws, path) && lstatSync(join(root, path), { throwIfNoEntry: false }) !== undefined)])];
  if (changed.length > 0) {
    const staged = git(root, ['--literal-pathspecs', 'add', '-f', '-A', '--', ...changed]);
    if (staged.code !== 0) {
      restore(ws, root, before);
      return { ok: false, error: `git could not stage the regenerated files: ${staged.stderr.trim()}` };
    }
  }
  return { ok: true, ran: true };
}

/** Finishes a merge whose only conflicts are generated files; nothing is committed. */
export async function rebuildGenerated(
  ws: Workspace, root: string, conflicted: readonly string[],
  run: (command: string, root: string) => string | null | Promise<string | null> = runGeneratedCommand, deferSpecBuild = false,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const incoming = incomingDeletions(root, conflicted);
  if ('error' in incoming) return { ok: false, error: incoming.error };
  if (conflicted.length > 0) {
    const present = conflicted.filter((p) => !incoming.deleted.includes(p));
    if (present.length > 0) {
      const result = git(root, ['--literal-pathspecs', 'checkout', '--theirs', '--', ...present]);
      if (result.code !== 0) return { ok: false, error: `git could not take the incoming generated files: ${result.stderr.trim()}` };
    }
    if (incoming.deleted.length > 0) {
      const result = git(root, ['--literal-pathspecs', 'rm', '--', ...incoming.deleted]);
      if (result.code !== 0) return { ok: false, error: `git could not remove the deleted generated files: ${result.stderr.trim()}` };
    }
    if (!deferSpecBuild) {
      const fresh = await loadWorkspace(ws.specRoot, null, root, root, undefined, 'skip');
      const built = await writeGenerated(fresh);
      if (!built.ok) return { ok: false, error: `the merged spec does not build: ${built.errors.join('; ')}` };
    }
  }
  if (!deferSpecBuild) {
    const rebuilt = await rebuildProjectGenerated(ws, root, conflicted, run);
    if (!rebuilt.ok) return rebuilt;
  }
  const resolved = conflicted.filter((p) => !incoming.deleted.includes(p) || lstatSync(join(root, p), { throwIfNoEntry: false }) !== undefined);
  if (resolved.length > 0) {
    // These were tracked on at least one side, even when the merged ignore rules match them.
    const result = git(root, ['--literal-pathspecs', 'add', '-f', '-A', '--', ...resolved]);
    if (result.code !== 0) return { ok: false, error: `git could not stage the generated resolutions: ${result.stderr.trim()}` };
  }
  return { ok: true };
}
