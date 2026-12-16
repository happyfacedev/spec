import { git, gitProcessEnvironment } from './git';
import { runContext, type RunContext, type StageRunContext } from './test-run-store';

export interface StageSelection {
  readonly command: string;
  readonly base: string;
  /** NUL-delimited Git paths encoded without losing non-UTF-8 bytes. */
  readonly paths: string;
  readonly mode: 'selected' | 'full';
  /** Project's repo-relative directory, including its trailing slash when nonempty. */
  readonly prefix: string;
}

export function selectionContext(
  root: string, baseBranch: string, stageCommand: string, context: Omit<RunContext, 'tree' | 'excludedTickets'>, ticketsDir?: string,
): StageRunContext | { error: string } {
  const ref = 'refs/heads/ticket/' + context.ticket;
  const bases = git(root, ['merge-base', '--all', '--', ref, baseBranch]);
  const base = bases.stdout.trim();
  if (bases.code !== 0 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) {
    return { error: 'stageTestCommand needs exactly one merge base of ' + ref + ' and ' + baseBranch };
  }
  const snapshot = runContext(root, context, ticketsDir);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const project = git(root, ['rev-parse', '--show-prefix']);
  if (snapshot === null || top.code !== 0 || project.code !== 0) return { error: 'stageTestCommand could not determine changed paths' };
  // Diff the temporary index's tree: this includes untracked files individually, and sees the net
  // change rather than combining lists of staged and unstaged changes that can cancel each other.
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  const cwd = top.stdout.replace(/\n$/, '');
  const paths = spawnSync('git', ['diff-tree', '-r', '--name-only', '-z', '--no-renames', '--no-commit-id', base, snapshot.checkedTree], {
    cwd, env: gitProcessEnvironment(cwd), maxBuffer: 64 * 1024 * 1024,
  });
  if (paths.status !== 0) return { error: 'stageTestCommand could not determine changed paths' };
  const prefix = project.stdout.replace(/\n$/, '');
  const prefixBytes = Buffer.from(prefix);
  const selected = paths.stdout.length !== 0 && splitPaths(paths.stdout).every((p) => p.length > prefixBytes.length && p.subarray(0, prefixBytes.length).equals(prefixBytes));
  return { ...snapshot, selection: { command: stageCommand, base, paths: paths.stdout.toString('base64'), prefix, mode: selected ? 'selected' : 'full' } };
}

function splitPaths(bytes: Buffer): Buffer[] {
  const paths: Buffer[] = [];
  for (let start = 0, end = bytes.indexOf(0); end >= 0; start = end + 1, end = bytes.indexOf(0, start)) {
    paths.push(bytes.subarray(start, end));
  }
  return paths;
}

export function selectionPaths(selection: StageSelection): Buffer[] {
  const prefixLength = Buffer.byteLength(selection.prefix);
  return splitPaths(Buffer.from(selection.paths, 'base64')).map((p) => {
    const path = p.subarray(prefixLength);
    return path[0] === 45 ? Buffer.concat([Buffer.from('./'), path]) : path;
  });
}
