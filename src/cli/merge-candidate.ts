import { existsSync, lstatSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Config } from '../core/schemas';
import type { Ticket } from '../core/model';
import { readCommitFooter } from '../core/commit-trailers';
import { realPath, toPosix } from '../io/fs';
import { git, type GitResult } from '../io/git';
import type { ShellResult } from '../io/test-command';
import type { PlainShell } from '../io/test-run-turn';
import { isAlive } from '../io/ticket-state';
import { loadWorkspace, type Workspace } from '../io/workspace';
import { commitWithToken } from './enforcement';
import { conflictedPaths, isGenerated, mergeClash, rebuildGenerated, specGenerated } from './generated';
import { mergeLine } from './merge-progress';
import { copyLocalPinnedCli, repoOf, worktreeDir } from './worktree';

export const GIT_LOCALE = { LC_ALL: 'C' };
export const mergeGit = (root: string, args: readonly string[]): GitResult => git(root, args, GIT_LOCALE);
export const gitDetail = (result: GitResult): string => result.stderr.trim().split('\n').at(-1)?.trim() || `git exit ${result.code}`;
export const gitTip = (root: string, ref: string): string | null => {
  const result = mergeGit(root, ['rev-parse', '--verify', '--quiet', ref]);
  return result.code === 0 ? result.stdout.trim() : null;
};

const REF_PREFIX = 'refs/spec/merge/';
const TREE_PREFIX = '.spec-merge-';
const COMMAND_TIMEOUT = 10 * 60_000;

export function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function shellIssue(result: ShellResult, includeFirst = false): string | null {
  if (result.status === 0 && result.error === null && !result.timedOut) return null;
  const lines = `${result.stdout}\n${result.stderr}`.split('\n').map((line) => line.trim()).filter(Boolean);
  const shown = includeFirst && lines.length > 3 ? [lines[0], ...lines.slice(-3)] : lines.slice(-3);
  return shown.map((line) => mergeLine(line ?? '')).join(' | ')
    || result.error || (result.timedOut ? 'command timed out' : result.signal ?? `exit ${result.status ?? '?'}`);
}

function registeredTrees(root: string) {
  const out = mergeGit(root, ['worktree', 'list', '--porcelain', '-z']);
  if (out.code !== 0) return null;
  return out.stdout.split('\0\0').filter(Boolean).map((entry) => {
    const fields = entry.split('\0');
    return {
      path: fields.find((field) => field.startsWith('worktree '))?.slice(9) ?? '',
      head: fields.find((field) => field.startsWith('HEAD '))?.slice(5),
      detached: fields.includes('detached'),
    };
  });
}

/** Only a linked, detached merge checkout and its corresponding reserved ref belong to this sweep. */
export function cleanAbandonedCandidates(root: string): void {
  const trees = registeredTrees(root);
  if (!trees) return;
  const refs = mergeGit(root, ['for-each-ref', '--format=%(refname) %(objectname)', REF_PREFIX]);
  if (refs.code !== 0) return;
  for (const line of refs.stdout.split('\n')) {
    const parsed = /^refs\/spec\/merge\/((?:TASK|BUG|PROP)-\d+)\/([1-9]\d*) ([a-f0-9]+)$/.exec(line);
    if (!parsed) continue;
    const [, id, pid, tip] = parsed;
    const owner = Number(pid);
    if (!tip || !Number.isSafeInteger(owner) || owner > 0x7fffffff || isAlive(owner)) continue;
    const ref = `${REF_PREFIX}${id}/${pid}`;
    const matches = trees.filter((tree) => basename(tree.path) === `${TREE_PREFIX}${id}-${pid}`);
    if (matches.length > 0) {
      const tree = matches[0];
      if (matches.length !== 1 || !tree?.detached || tree === trees[0] || !tree.head) continue;
      // A process can die between committing the merge and updating the temporary ref.
      if (tree.head !== tip && gitTip(root, `${tree.head}^1`) !== tip) continue;
      const { spawnSync } = process.getBuiltinModule('node:child_process');
      const checked = spawnSync('lsof', ['+D', tree.path], { encoding: 'utf8', timeout: 10_000 });
      if (checked.error || (checked.status !== 0 && checked.status !== 1) || checked.stdout.trim() || checked.stderr.trim()) continue;
      if (mergeGit(root, ['worktree', 'remove', '--force', tree.path]).code !== 0) continue;
    }
    mergeGit(root, ['update-ref', '-d', ref, tip]);
  }
}

export interface Candidate {
  readonly path: string;
  readonly root: string;
  readonly specRoot: string;
  readonly record: (commit: string) => GitResult;
  readonly remove: () => void;
}

interface LandingCommit {
  readonly tickets: readonly { id: string; tip: string; fork: string }[];
  readonly bypass: string;
  readonly stage: () => string | null;
}

function landingConflict(path: string, merge: GitResult, conflicts: readonly string[], landing: LandingCommit): string {
  // The octopus strategy can roll back its index before returning a refusal. Recover the
  // paths it reported from the branch diffs in that case, using the same fixed tips.
  const diagnostic = `${merge.stdout}\n${merge.stderr}`.split('\n').filter((line) => /conflict|^Added |^ERROR:/i.test(line));
  const changed = landing.tickets.map(({ id, fork, tip }) => ({
    id,
    paths: mergeGit(path, ['diff', '--name-only', '--no-renames', '-z', fork, tip, '--']).stdout.split('\0').filter(Boolean),
  }));
  const paths = conflicts.length > 0 ? conflicts
    : [...new Set(changed.flatMap((entry) => entry.paths))].filter((file) => diagnostic.some((line) =>
      line.endsWith(` in ${file}`) || line.startsWith(`Added ${file} in both`) || line.startsWith(`ERROR: ${file}:`)
      || line.endsWith(`conflict in ${file}`)));
  const colliding = changed.filter((entry) => entry.paths.some((file) =>
    paths.some((conflict) => file === conflict || file.startsWith(conflict + '/') || conflict.startsWith(file + '/'))));
  const ids = (colliding.length > 0 ? colliding : changed).map(({ id }) => id).join(', ');
  return paths.length > 0
    ? `merge conflict for ${ids} in ${paths.map(mergeLine).join(', ')}`
    : `could not merge ${ids}: ${mergeLine(gitDetail(merge))}`;
}

function commitLanding(candidate: Candidate, landing: LandingCommit): GitResult {
  const staged = landing.stage();
  if (staged !== null) return { code: 1, stderr: staged, stdout: '' };
  const expected = mergeGit(candidate.path, ['write-tree']);
  if (expected.code !== 0) return expected;
  const ids = landing.tickets.map(({ id }) => id).join(', ');
  const committed = mergeGit(candidate.path, ['commit', '-q', '-m', `Land ${ids}\n\nSpec-Bypass: ${landing.bypass}`]);
  if (committed.code !== 0) return committed;
  if (gitTip(candidate.path, 'HEAD^{tree}') !== expected.stdout.trim()) {
    return { code: 1, stderr: 'the commit hook changed the staged landing tree', stdout: '' };
  }
  return committed;
}

export function createCandidate(ws: Workspace, id: string, before: string, write: (text: string) => void): Candidate | { error: string } {
  const root = ws.projectRoot;
  const repo = repoOf(ws);
  if (repo === null) return { error: `${root} is not a git repository` };
  const path = worktreeDir(ws, repo, `${TREE_PREFIX}${id}-${process.pid}`);
  const ref = `${REF_PREFIX}${id}/${process.pid}`;
  if (lstatSync(path, { throwIfNoEntry: false }) || registeredTrees(root)?.some((tree) => tree.path === path)) {
    return { error: `could not publish the merge: temporary worktree already exists at ${path}` };
  }
  const created = mergeGit(root, ['update-ref', ref, before, '0'.repeat(before.length)]);
  if (created.code !== 0) return { error: `could not publish the merge: ${gitDetail(created)}` };

  let refTip: string | null = before;
  let ownsTree = false;
  const remove = () => {
    if (refTip === null) return;
    if (ownsTree) {
      const removed = mergeGit(root, ['worktree', 'remove', '--force', path]);
      if (removed.code !== 0) {
        write(`${id}: could not remove temporary worktree ${path}: ${mergeLine(gitDetail(removed))}\n`);
        return;
      }
      ownsTree = false;
    }
    const deleted = mergeGit(root, ['update-ref', '-d', ref, refTip]);
    if (deleted.code === 0) refTip = null;
    else write(`${id}: could not remove temporary ref ${ref}: ${mergeLine(gitDetail(deleted))}\n`);
  };
  const added = mergeGit(root, ['worktree', 'add', '-q', '--detach', path, before]);
  ownsTree = added.code === 0 || (registeredTrees(root)?.some((tree) => tree.path === path && tree.detached && tree.head === before) ?? false);
  if (added.code !== 0) {
    remove();
    return { error: `could not publish the merge: ${gitDetail(added)}` };
  }
  const project = resolve(path, repo.prefix);
  const specRoot = resolve(project, relative(root, ws.specRoot));
  if (!inside(specRoot, path) || !inside(realPath(specRoot), realPath(path))) {
    remove();
    return { error: 'could not prepare the merge: the candidate spec root is outside its worktree' };
  }
  return {
    path, root: project, specRoot, remove,
    record(commit) {
      const result = mergeGit(root, ['update-ref', ref, commit, refTip ?? before]);
      if (result.code === 0) refTip = commit;
      return result;
    },
  };
}

/** A gate can leave untracked build output for the next step, but not a different tracked tree. */
export function restoreCandidate(candidate: Candidate, commit: string): string | null {
  if (gitTip(candidate.path, 'HEAD') !== commit || mergeGit(candidate.path, ['symbolic-ref', '-q', 'HEAD']).code !== 1) {
    return 'the temporary checkout no longer has the merge candidate checked out';
  }
  const result = mergeGit(candidate.path, ['restore', `--source=${commit}`, '--staged', '--worktree', '--', ':/']);
  return result.code === 0 ? null : `could not restore the merge candidate: ${gitDetail(result)}`;
}

export interface PreparedCandidate {
  readonly commit: string;
  readonly workspace: Workspace;
  readonly rebuilt: boolean;
}

export async function prepareCandidate(
  ws: Workspace, candidate: Candidate,
  // `setUp`: an earlier ticket of the batch was prepared in this worktree, so setup ran there (WSP-013/R2).
  attempt: { config: Config; ticket: Ticket; branch: string; before: string; tip: string; setUp?: boolean },
  shell: PlainShell, checkGenerated: (merged: Workspace) => string | null,
  landing?: LandingCommit,
): Promise<{ error: string } | PreparedCandidate> {
  const { config, ticket, branch, before, tip, setUp = false } = attempt;
  const { path, root, specRoot } = candidate;
  if (config.worktreeSetup !== undefined && !setUp) {
    const output = await shell(root, config.worktreeSetup, { ...process.env, SPEC_MAIN_ROOT: ws.projectRoot, SPEC_TICKET: ticket.id });
    const issue = shellIssue(output, landing !== undefined) ?? restoreCandidate(candidate, before);
    if (issue !== null) return { error: `worktreeSetup failed in ${root}: ${issue}` };
  }

  const tips = landing?.tickets.map((entry) => entry.tip) ?? [tip];
  const merge = mergeGit(path, ['merge', '--no-ff', '--no-commit', '-q', ...tips]);
  if (!inside(realPath(specRoot), realPath(path)) || !inside(realPath(root), realPath(path))) {
    return { error: 'could not prepare the merge: the candidate project or spec root is outside its worktree' };
  }
  const ticketsDir = landing ? join(root, ws.ticketsRel) : null;
  const ticketView = landing ? 'checkout' : undefined;
  const workspace = await loadWorkspace(specRoot, ticketsDir, root, root, undefined, 'skip', ticketView);
  const effective = landing ? { ...workspace, config } : workspace.config === null ? { ...workspace, config: ws.config } : workspace;
  const conflicts = merge.code === 0 ? [] : conflictedPaths(path);
  const fromRoot = relative(path, root);
  const prefix = fromRoot === '' ? '' : toPosix(fromRoot) + '/';
  if (merge.code !== 0) {
    const other = conflicts.filter((file) => !file.startsWith(prefix) || !isGenerated(effective, file.slice(prefix.length)));
    if (conflicts.length === 0 || other.length > 0) {
      if (landing) return { error: landingConflict(path, merge, other, landing) };
      return { error: other.length === 0 ? `merging ${branch} conflicts in the tree; a person must merge it` : mergeClash(branch, other, ticket.id) };
    }
  }
  const blocked = checkGenerated(effective);
  if (blocked !== null) return { error: blocked };

  if (conflicts.length > 0) {
    const rebuilt = await rebuildGenerated(effective, root, conflicts.map((file) => file.slice(prefix.length)),
      async (command, cwd) => shellIssue(await shell(cwd, command, process.env, COMMAND_TIMEOUT)));
    if (!rebuilt.ok) return rebuilt;
    for (const file of specGenerated(effective)) {
      if (existsSync(join(root, file))) mergeGit(root, ['add', '-A', '--', file]);
    }
  }
  // Copy local hook tooling only after staging the candidate so it cannot ride in the commit.
  try {
    copyLocalPinnedCli(ws.projectRoot, root);
  } catch (error) {
    return { error: `could not prepare the merge: could not copy the pinned CLI (${mergeLine(String(error))})` };
  }
  const committed = landing ? commitLanding(candidate, landing)
    : commitWithToken({ ...effective, config }, { kind: 'merge', ticket: ticket.id },
      ['commit', '-q', '-m', `Merge ${branch}: ${ticket.data.title.replace(/\s+/g, ' ').trim()}\n\nSpec-Ticket: ${ticket.id}`]);
  if (committed.code !== 0) return { error: `git could not commit the merge: ${gitDetail(committed)}` };
  const [commit, first, ...side] = mergeGit(path, ['rev-list', '--parents', '-n', '1', 'HEAD']).stdout.trim().split(/\s+/);
  if (!commit || first !== before || side.length !== tips.length || side.some((parent, index) => parent !== tips[index])) {
    return { error: landing ? 'git could not commit the merge with the expected parents' : 'git could not commit the merge' };
  }
  const message = mergeGit(path, ['show', '-s', '--format=%B', commit]);
  const { entries, authorization } = readCommitFooter(message.stdout);
  const expectedTrailer = landing ? `Spec-Bypass: ${landing.bypass}` : `Spec-Ticket: ${ticket.id}`;
  const lineCount = entries.reduce((count, entry) => count + 1 + entry.continuations.length, 0);
  const valid = lineCount === 1 && authorization?.line === expectedTrailer;
  if (message.code !== 0 || !valid) return { error: landing ? 'git could not commit the merge with the expected trailer' : 'git could not commit the merge' };
  const restored = restoreCandidate(candidate, commit);
  if (restored !== null) return { error: restored };
  const recorded = candidate.record(commit);
  if (recorded.code !== 0) return { error: `could not publish the merge: ${gitDetail(recorded)}` };
  return { commit, workspace: await loadWorkspace(specRoot, ticketsDir, root, root, undefined, 'skip', ticketView), rebuilt: conflicts.length > 0 };
}
