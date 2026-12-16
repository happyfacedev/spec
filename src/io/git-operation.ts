import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
