// A blocked stage's work, set aside by the CLI and given back to the next run of that stage. The
// tickets folder and what a worktree's setup made are never stashed: the ticket file's live state
// belongs to the CLI, and setup output belongs to no stage.
//
// The stash list is one per repository, shared by every worktree, and its entries are addressed
// by position. Every change the CLI makes to it runs under one repository-wide lock, and an entry
// is dropped only once its position is checked to still hold it (ADR-002).
import { closeSync, copyFileSync, existsSync, lstatSync, mkdtempSync, openSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { matchesAny } from '../core/glob';
import type { Ticket } from '../core/model';
import { isBuildStage, isMergeStage } from '../core/pipeline';
import type { Role } from '../core/schemas';
import { changedPaths, currentBranch, git, projectRelative } from './git';
import { stashOperationRefusal } from './git-operation';
import { lockPath, waitForLockSync } from './lock';
import { ticketBranch } from './ticket-git';
import { loadSetupPaths } from './ticket-state';

/** How long a stash change waits for another one in this repository. */
const STASH_LOCK_WAIT_MS = 60_000;

/** The project's pinned CLI is left out of a stash like a generated file (WSP-009/R5, R6). */
const PINNED_CLI_GLOB = '.spec/bin/**';

/** The stash name of a stage that blocked; a build stage's has its own, so no other stage restores it (PIP-021/R11), and a merge stage's too (PIP-060/R7). */
export const blockedStashName = (id: string, role: Role, data: Pick<Ticket['data'], 'type' | 'lane' | 'history'>): string =>
  isMergeStage(data, role) ? mergeStashName(id) : `${id} ${isBuildStage(data, role) ? 'build' : role}: blocked`;

export const mergeStashName = (id: string): string => `${id} merge: blocked`;

const inside = (path: string, dir: string) => dir !== '' && (path === dir || path.startsWith(`${dir}/`));

/**
 * Uncommitted paths that belong to a stage: everything but the tickets folder and the ticket's setup paths.
 * The paths stay as git names them, from the repository's top, since callers pass them to `:(top,literal)`;
 * `ticketsRel` is the project's, so a project below the repository's top compares each path by its project-relative form.
 */
export function stageChanges(root: string, ticketsRel: string, id: string, strict = false, env?: Readonly<Record<string, string>>): string[] {
  const setup = new Set(loadSetupPaths(root, id));
  const paths = changedPaths(root, strict, env).filter((p) => !setup.has(p));
  const relative = projectRelative(root, paths);
  return paths.filter((_, i) => !inside(relative[i] ?? '', ticketsRel));
}

/** Pathspecs that leave out the tickets folder and the ticket's setup paths. */
export const stageExcludes = (root: string, ticketsRel: string, id: string): string[] => [`:(exclude)${ticketsRel}`, ...loadSetupPaths(root, id).map((p) => `:(top,exclude)${p}`)];

/** Runs `fn` holding the repository's stash lock (`<git common dir>/spec/stash.lock`). */
export function withStashLock<T>(root: string, fn: () => T): T | { error: string } {
  const path = lockPath(root, 'stash.lock');
  if (path === null) return { error: `${root} is not a git repository` };
  const lock = waitForLockSync(path, STASH_LOCK_WAIT_MS);
  if (!lock.ok) return { error: `another spec command (pid ${String(lock.holder ?? '?')}) holds ${path}; try again once it ends` };
  try {
    return fn();
  } finally {
    lock.release();
  }
}

/** Puts these paths back as HEAD has them: restored from HEAD, or removed when HEAD lacks them. */
export function putBackAsHead(root: string, paths: readonly string[]): void {
  if (paths.length === 0) return;
  const top = git(root, ['rev-parse', '--show-toplevel']).stdout.trim();
  git(top, ['reset', '-q', '--', ...paths.map((p) => `:(top,literal)${p}`)]);
  for (const p of paths) {
    if (git(top, ['cat-file', '-e', `HEAD:${p}`]).code === 0) git(top, ['checkout', '-q', 'HEAD', '--', `:(top,literal)${p}`]);
    else if (existsSync(join(top, p))) rmSync(join(top, p), { force: true });
  }
}

/**
 * Stashes the stage's uncommitted changes, untracked files included, as `name`, except the files
 * `generatedGlobs` match: those are put back as HEAD has them (WSP-009/R5). Not stashed when there
 * was nothing else to stash; an error when git refused.
 */
export function stashStage(root: string, ticketsRel: string, id: string, name: string, projectGlobs: readonly string[] = []): { stashed: boolean } | { error: string } {
  const branch = ticketBranch(id);
  const generatedGlobs = [...projectGlobs, PINNED_CLI_GLOB];
  const changes = stageChanges(root, ticketsRel, id, false, { GIT_OPTIONAL_LOCKS: '0' });
  const generated = changes.filter((p) => matchesAny(p, generatedGlobs));
  const keep = changes.filter((p) => !matchesAny(p, generatedGlobs));
  if (keep.length === 0) {
    const refusal = stashOperationRefusal(root, branch);
    if (refusal !== null) return { error: refusal };
    putBackAsHead(root, generated);
    return { stashed: false };
  }
  const stashed = withStashLock(root, () => {
    const refusal = stashOperationRefusal(root, branch);
    if (refusal !== null) return { error: refusal };
    // A staged generated change would still reach the stash's index commit whatever the pathspec says.
    if (generated.length > 0) git(root, ['reset', '-q', '--', ...generated.map((p) => `:(top,literal)${p}`)]);
    const r = git(root, ['stash', 'push', '-u', '-q', '-m', name, '--', ...keep.map((p) => `:(top,literal)${p}`)]);
    if (r.code !== 0) return { error: `git could not stash the stage's changes: ${r.stderr.trim() || r.stdout.trim()}` };
    return { stashed: true };
  });
  if (!('error' in stashed)) putBackAsHead(root, generated);
  return stashed;
}

export const closeStashName = (id: string): string => `spec: ${id} closed`;
export const restoreStashAdvice = (object: string): string => `restore the work in close stash ${object} before advancing`;

type CloseStash = { stash: string | null; error?: string };

const literal = (p: string): string => `:(top,literal)${p}`;

function closeStashResult(result: ReturnType<typeof git>, stash: string | null = null): CloseStash {
  if (result.code === 0 && stash !== null) return { stash };
  return { stash, error: `git could not stash the stage's changes: ${result.stderr.trim() || result.stdout.trim() || 'no close stash was created'}` };
}

/** The index in a pathspec-limited stash would still contain the excluded staged edits. */
function pushCloseStash(root: string, name: string, keep: string[], staged: string[], prior: string | null): CloseStash {
  const wanted = new Set(keep);
  const excluded = staged.filter((p) => !wanted.has(p));
  const args = ['stash', 'push', '-u', '-q', '-m', name, '--', ...keep.map(literal)];
  const push = (env?: { GIT_INDEX_FILE: string }): CloseStash => {
    const pushed = git(root, args, env);
    const found = findStash(root, name);
    return closeStashResult(pushed, found !== prior ? found : null);
  };
  if (excluded.length === 0) return push();

  const actual = git(root, ['rev-parse', '--git-path', 'index']);
  if (actual.code !== 0) return closeStashResult(actual);
  const index = resolve(root, actual.stdout.trimEnd());
  const lock = `${index}.lock`;
  closeSync(openSync(lock, 'wx'));
  let published = false;
  try {
    const dir = mkdtempSync(join(dirname(index), 'spec-close-'));
    try {
      const filtered = { GIT_INDEX_FILE: join(dir, 'stash-index') };
      const kept = { GIT_INDEX_FILE: join(dir, 'kept-index') };
      copyFileSync(index, filtered.GIT_INDEX_FILE);
      copyFileSync(index, kept.GIT_INDEX_FILE);
      const reset = (paths: string[], env: typeof kept) =>
        paths.length === 0 ? { code: 0, stdout: '', stderr: '' } : git(root, ['reset', '-q', 'HEAD', '--', ...paths.map(literal)], env);
      const forStash = reset(excluded, filtered);
      if (forStash.code !== 0) return closeStashResult(forStash);
      const afterStash = reset(staged.filter((p) => wanted.has(p)), kept);
      if (afterStash.code !== 0) return closeStashResult(afterStash);

      copyFileSync(kept.GIT_INDEX_FILE, lock);
      const saved = push(filtered);
      if (saved.error === undefined) {
        renameSync(lock, index);
        published = true;
      }
      return saved;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    if (!published) rmSync(lock, { force: true });
  }
}

/** Preserve a running stage's work without changing any excluded path, even if it is staged. */
export function stashForClose(root: string, ticketsRel: string, id: string, generated: (path: string) => boolean): CloseStash {
  let prior: string | null = null;
  let tried = false;
  const name = closeStashName(id);
  const run = withStashLock(root, (): CloseStash => {
    try {
      const branch = ticketBranch(id);
      const refusal = stashOperationRefusal(root, branch);
      if (refusal !== null) return { stash: null, error: refusal };
      if (currentBranch(root) !== branch) return { stash: null, error: `cannot verify ${root} as the worktree for ${branch}` };
      const keep = stageChanges(root, ticketsRel, id, true).filter((p) => !generated(p));
      if (keep.length === 0) return { stash: null };
      const list = git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z']);
      if (list.code !== 0) return { stash: null, error: `git could not read the stash index: ${list.stderr.trim()}` };
      prior = findStash(root, name, true);
      tried = true;
      return pushCloseStash(root, name, keep, list.stdout.split('\0').filter(Boolean), prior);
    } catch (error) {
      const found = tried ? findStash(root, name) : null;
      return { stash: found !== prior ? found : null, error: `git could not stash the stage's changes: ${error instanceof Error ? error.message : String(error)}` };
    }
  });
  return 'stash' in run ? run : { stash: null, error: run.error };
}

/** A close stash can hold work from a failed rollback, not work that advance may discard. */
export const pendingCloseStash = (root: string, id: string): string | null => findStash(root, closeStashName(id));

export const restoreCloseAdvice = (stash: string): string => `restore the work in close stash ${stash} before advancing`;

/** Pop the exact stash with its index. Do not start an apply that could touch a later edit. */
export function restoreCloseStash(root: string, stash: string): boolean {
  return withStashLock(root, () => {
    try {
      const paths = (args: string[]): string[] => {
        const result = git(root, args);
        if (result.code !== 0) throw new Error(result.stderr);
        return result.stdout.split('\0').filter(Boolean);
      };
      if (git(root, ['rev-parse', 'HEAD']).stdout.trim() !== git(root, ['rev-parse', `${stash}^1`]).stdout.trim()) return false;
      const tracked = ['diff', '--name-only', '--no-renames', '-z', `${stash}^1`];
      const touched = [...paths([...tracked, stash]), ...paths([...tracked, `${stash}^2`])];
      const added = git(root, ['rev-parse', '--verify', '--quiet', `${stash}^3`]).code !== 0 ? []
        : paths(['ls-tree', '-r', '-z', '--name-only', `${stash}^3`]);
      const changes = changedPaths(root, true);
      const overlaps = (a: string, b: string): boolean => a === b || inside(a, b) || inside(b, a);
      if ([...touched, ...added].some((p) => changes.some((q) => overlaps(p, q)))) return false;
      // Ignored files aren't in git status. In particular, don't let an apply try to add over one.
      if (added.some((p) => lstatSync(join(root, p), { throwIfNoEntry: false }) !== undefined)) return false;
      if (git(root, ['stash', 'apply', '--index', '-q', stash]).code !== 0) return false;
      return dropEntry(root, stash, {});
    } catch {
      return false;
    }
  }) === true;
}

export type RestoreResult = { ok: true; restored: boolean } | { ok: false; stash: string; files: string[]; added: string[] } | { ok: false; error: string; kind?: 'stash_list' };

/** The newest stash entry named `name`, as its commit. */
export function findStash(root: string, name: string, strict = false): string | null {
  const list = git(root, ['stash', 'list', '--format=%H %gs']);
  if (list.code !== 0) {
    if (strict) throw new Error(`git could not read stashes: ${list.stderr.trim()}`);
    return null;
  }
  for (const line of list.stdout.split('\n')) {
    const space = line.indexOf(' ');
    if (space < 0) continue;
    const subject = line.slice(space + 1);
    if (subject === name || subject.endsWith(`: ${name}`)) return line.slice(0, space);
  }
  return null;
}

/** A NUL-delimited path list: git quotes a path with a quote, tab or newline otherwise. */
const lines = (s: string) => s.split('\0').filter((p) => p !== '');

/** The paths a stash entry changes in tracked files. */
const trackedPaths = (root: string, sha: string): string[] => lines(git(root, ['diff', '--name-only', '--no-renames', '-z', `${sha}^1`, sha]).stdout);

/** The new files a stash entry holds, which only `git stash show --include-untracked` lists. */
const addedPaths = (root: string, sha: string): string[] =>
  git(root, ['rev-parse', '--verify', '--quiet', `${sha}^3`]).code === 0 ? lines(git(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', `${sha}^3`]).stdout) : [];

/** Whether a stash entry named `name` exists. */
export const hasStash = (root: string, name: string): boolean => findStash(root, name) !== null;

/** Every path a stash entry holds: its tracked changes and its untracked files. */
const stashPaths = (root: string, sha: string): string[] => [...new Set([...trackedPaths(root, sha), ...addedPaths(root, sha)])].sort();

/**
 * A stash commit like `sha` that leaves out the files `globs` match, as a stash made before
 * WSP-009/R5 may hold them: those paths stay as the stash's base has them, so applying it never
 * conflicts in them. `sha` itself when it holds none.
 */
function withoutGenerated(root: string, sha: string, globs: readonly string[]): string {
  const tracked = trackedPaths(root, sha).filter((p) => matchesAny(p, globs));
  const added = addedPaths(root, sha);
  const addedGenerated = added.filter((p) => matchesAny(p, globs));
  if (tracked.length === 0 && addedGenerated.length === 0) return sha;
  const dir = mkdtempSync(join(tmpdir(), 'spec-stash-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index'), GIT_AUTHOR_NAME: 'spec', GIT_AUTHOR_EMAIL: 'spec@localhost', GIT_COMMITTER_NAME: 'spec', GIT_COMMITTER_EMAIL: 'spec@localhost' };
  try {
    const treeWithout = (from: string, paths: readonly string[], base: string | null): string | null => {
      if (git(root, ['read-tree', from], env).code !== 0) return null;
      for (const p of paths) {
        const at = base === null ? '' : git(root, ['ls-tree', '--full-tree', base, '--', p], env).stdout.trim();
        const m = /^(\d+) blob ([0-9a-f]+)\t/.exec(at);
        if (m?.[1] && m[2]) git(root, ['update-index', '--add', '--cacheinfo', `${m[1]},${m[2]},${p}`], env);
        else git(root, ['update-index', '--force-remove', '--', p], env);
      }
      const t = git(root, ['write-tree'], env);
      return t.code === 0 ? t.stdout.trim() : null;
    };
    const tree = treeWithout(sha, tracked, `${sha}^1`);
    if (tree === null) return sha;
    const parents = [`${sha}^1`, `${sha}^2`];
    if (added.length > 0) {
      if (addedGenerated.length === 0) parents.push(`${sha}^3`);
      else if (addedGenerated.length < added.length) {
        rmSync(env.GIT_INDEX_FILE, { force: true });
        const kept = treeWithout(`${sha}^3`, addedGenerated, null);
        const c = kept === null ? null : git(root, ['commit-tree', kept, '-m', 'untracked files'], env);
        if (c === null || c.code !== 0) return sha;
        parents.push(c.stdout.trim());
      }
    }
    const made = git(root, ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p]), '-m', 'stash without generated files'], env);
    return made.code === 0 ? made.stdout.trim() : sha;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** For tests: runs between finding an entry's position and dropping it. */
export interface StashSeams {
  readonly beforeDrop?: () => void;
}

/**
 * Drops the stash entry `sha`. Positions shift when an entry is pushed, by spec or anything else,
 * so the position is checked to hold `sha` right before the drop, and found again when it does not.
 */
function dropEntry(root: string, sha: string, seams: StashSeams): boolean {
  for (let attempt = 0; attempt < 5; attempt++) {
    const at = git(root, ['stash', 'list', '--format=%H']).stdout.split('\n').indexOf(sha);
    if (at < 0) return true;
    if (attempt === 0) seams.beforeDrop?.();
    const ref = `stash@{${String(at)}}`;
    if (git(root, ['rev-parse', '--verify', '--quiet', ref]).stdout.trim() !== sha) continue;
    return git(root, ['stash', 'drop', '-q', ref]).code === 0;
  }
  return false;
}

/**
 * Applies the stash named `name` and drops it; a file in it that `generatedGlobs` match, from a stash
 * made before WSP-009/R5, is left as the branch has it. When it does not apply, every path it
 * touched is put back as HEAD has it, the stash is kept whole, and the conflicting files and the new
 * files it holds are returned.
 */
export function restoreStash(root: string, name: string, seams: StashSeams = {}, projectGlobs: readonly string[] = []): RestoreResult {
  const generatedGlobs = [...projectGlobs, PINNED_CLI_GLOB];
  const r = withStashLock(root, (): RestoreResult => {
    let sha: string | null;
    try {
      sha = findStash(root, name, true);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error), kind: 'stash_list' };
    }
    if (sha === null) return { ok: true, restored: false };
    const applied = git(root, ['stash', 'apply', '-q', withoutGenerated(root, sha, generatedGlobs)]);
    if (applied.code !== 0) {
      const touched = stashPaths(root, sha);
      const unmerged = git(root, ['diff', '--name-only', '--no-renames', '--diff-filter=U', '-z']).stdout.split('\0').filter((p) => p !== '');
      // The tree was clean outside the tickets folder before the apply, so whatever is at these paths now came from it.
      putBackAsHead(root, touched);
      return { ok: false, stash: name, files: unmerged.length > 0 ? unmerged : touched, added: addedPaths(root, sha).sort() };
    }
    dropEntry(root, sha, seams);
    return { ok: true, restored: true };
  });
  return 'error' in r ? { ok: false, error: r.error, ...('kind' in r ? { kind: r.kind } : {}) } : r;
}
