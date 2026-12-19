import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { realPath } from './fs';
import { git } from './git';

export type StoppedOperation = 'rebase' | 'am' | 'cherry-pick' | 'revert';

export function worktreeGitDir(worktree: string): string {
  const result = git(worktree, ['rev-parse', '--absolute-git-dir']);
  if (result.code !== 0) throw new Error(`git could not locate the Git directory for ${worktree}: ${result.stderr.trim()}`);
  const dir = result.stdout.slice(0, -1);
  if (!lstatSync(dir).isDirectory()) throw new Error(`not a Git directory: ${dir}`);
  return dir;
}

function hasState(path: string, directory = false): boolean {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info === undefined) return false;
  if (directory ? !info.isDirectory() : !info.isFile()) throw new Error(`unexpected Git state at ${path}`);
  return true;
}

type RebaseState = { operation: 'am' } | { operation: 'rebase'; head: string };

/** Both backends detach HEAD. The apply backend also supplies the state for git am. */
export function readRebaseState(gitDir: string): RebaseState | null {
  const apply = join(gitDir, 'rebase-apply');
  const merge = join(gitDir, 'rebase-merge');
  const dir = hasState(apply, true) ? apply : hasState(merge, true) ? merge : null;
  if (dir === null) return null;
  if (dir === apply && hasState(join(dir, 'applying'))) return { operation: 'am' };
  const path = join(dir, 'head-name');
  const head = readFileSync(path, 'utf8').trimEnd();
  if (head !== 'detached HEAD' && !/^refs\/heads\/.+$/.test(head)) throw new Error(`invalid Git rebase head in ${path}`);
  return { operation: 'rebase', head };
}

export function inProgressOperation(worktree: string, branch: string): StoppedOperation | 'merge' | null {
  const dir = worktreeGitDir(worktree);
  const rebase = readRebaseState(dir);
  if (rebase?.operation === 'rebase' && rebase.head !== `refs/heads/${branch}`) {
    throw new Error(`rebase in ${worktree} names ${rebase.head}, not ${branch}`);
  }
  if (rebase !== null) return rebase.operation;
  if (hasState(join(dir, 'MERGE_HEAD'))) return 'merge';
  if (hasState(join(dir, 'CHERRY_PICK_HEAD'))) return 'cherry-pick';
  if (hasState(join(dir, 'REVERT_HEAD'))) return 'revert';
  return null;
}

/** Paths Git still has unmerged, even when no operation marker remains. */
export const unmergedPaths = (root: string) => git(root, ['diff', '--name-only', '--no-renames', '--diff-filter=U', '-z'], { GIT_OPTIONAL_LOCKS: '0' });

/** CLI-009/R1: resolve the checkout and verify both its operation markers and its index. */
export function readOperationState(root: string, branch: string) {
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) throw new Error(`cannot find the checkout for ${branch}: ${top.stderr.trim()}`);
  const worktree = realPath(top.stdout.slice(0, -1));
  const operation = inProgressOperation(worktree, branch);
  const unmerged = unmergedPaths(worktree);
  if (unmerged.code !== 0) throw new Error(`cannot read unmerged paths in ${worktree}: ${unmerged.stderr.trim()}`);
  return { worktree, operation, paths: unmerged.stdout.split('\0').filter(Boolean) };
}

/** CLI-009/R4: a path or ref is always one shell word, including an embedded apostrophe. */
export const quoteRecovery = (word: string): string => "'" + word.replace(/'/g, "'\\''") + "'";

export function operationRecovery(worktree: string, operation: StoppedOperation | 'merge'): [string, string] {
  const run = `git -C ${quoteRecovery(worktree)} ${operation}`;
  return [`${run} --continue`, `${run} --abort`];
}

export function stashOperationRefusal(root: string, branch: string): string | null {
  try {
    const { worktree, operation, paths } = readOperationState(root, branch);
    if (operation === null) {
      return paths.length === 0 ? null : `cannot set aside work in ${worktree} with unmerged paths: ${paths.join(', ')}`;
    }
    const [resume, abort] = operationRecovery(worktree, operation);
    return [
      `cannot set aside work during a stopped ${operation} in ${worktree}`,
      'Resolve and stage any remaining conflicts, then continue:',
      resume,
      'Or abort the operation:',
      abort,
      'Retry the original command after the operation ends',
    ].join('\n');
  } catch (error) {
    return `cannot verify the Git operation state for ${branch} in ${root}: ${error instanceof Error ? error.message : String(error)}`;
  }
}
