// What a merge stage works on (PIP-060): the clash, the stage's own changes and the steps its review reads. All of it is worked
// out from Git each time; the ticket's file only shows it.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { stageSubject } from '../core/advance';
import type { KeptMerge } from '../core/brief';
import type { Ticket } from '../core/model';
import { openMerge } from '../core/pipeline';
import type { HistoryEntry } from '../core/schemas';
import { eventPath } from '../core/ticket-events';
import { catFiles, changedPaths, git, gitWithInput, mergeBase, projectRelative, resolveCommit } from './git';
import { quoteRecovery, unmergedPaths } from './git-operation';
import { addedPaths, findStash, mergeStashName, stageExcludes, trackedPaths } from './stash';
import { snapshotTree } from './test-run-store';
import { keptMergeTip, loadSetupPaths } from './ticket-state';

const list = (stdout: string): string[] => stdout.split('\0').filter(Boolean);

const topOf = (root: string): string => git(root, ['rev-parse', '--show-toplevel']).stdout.replace(/\n$/, '');

interface AutomaticMerge {
  readonly tree: string;
  /** The paths that clash, from the repository's top. */
  readonly conflicts: readonly string[];
}

/** Git's own merge of two commits, conflict markers included; null when Git cannot rebuild it (before 2.38). */
export function automaticMerge(root: string, ours: string, theirs: string): AutomaticMerge | null {
  const { code, stdout } = git(topOf(root), ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]);
  const [tree, ...conflicts] = list(stdout);
  return (code === 0 || code === 1) && tree !== undefined ? { tree, conflicts } : null;
}

/** The other side of the merge in progress, or null when there is none. */
export const mergingTip = (root: string): string | null => resolveCommit(root, 'MERGE_HEAD');

/**
 * The merges a merge stage works on, each as the ticket's side and the base's: the one in progress, and those already committed.
 */
export function stageMerges(root: string, ticket: Ticket, base: string): [string, string][] {
  const theirs = mergingTip(root);
  const committed = (resolutionSteps(root, ticket, base) ?? []).flatMap((step): [string, string][] =>
    step.conflicts.length === 0 ? [] : [[`${step.tip}^1`, `${step.tip}^2`]]);
  return theirs === null ? committed : [...committed, ['HEAD', theirs]];
}

export const holdsCommit = (root: string, commit: string): boolean => git(root, ['merge-base', '--is-ancestor', commit, 'HEAD']).code === 0;

/** PIP-060/R2: the paths where `tree` differs from `from`, the automatic merge, or HEAD once the merge is committed, and those that clash now. */
export function mergeStageWork(root: string, id: string): { changed: string[]; conflicts: string[]; from: string; tree: string } | { error: string } {
  const tree = snapshotTree(root)?.checkedTree;
  if (tree === undefined) return { error: "git could not read the merge stage's changes" };
  const setup = new Set(loadSetupPaths(root, id));
  const own = (paths: readonly string[]) => paths.filter((p) => !setup.has(p));
  const theirs = mergingTip(root);
  if (theirs === null) return { changed: own(changedPaths(root)), conflicts: [], from: 'HEAD', tree };
  const merge = automaticMerge(root, 'HEAD', theirs);
  const diff = merge && git(topOf(root), ['diff-tree', '-r', '-z', '--name-only', '--no-renames', merge.tree, tree]);
  if (merge === null || diff?.code !== 0) return { error: "git could not compare the merge stage's changes with its automatic merge" };
  return { changed: own([...new Set([...list(diff.stdout), ...merge.conflicts])].sort()), conflicts: [...merge.conflicts], from: merge.tree, tree };
}

const MARKER = /^(?:<<<<<<<|>>>>>>>) /;

/** PIP-060/R4: what is left to resolve before the merge can be committed. `tip` is the base tip the stage started on. */
export function unfinishedMerge(root: string, base: string, tip: string, changed: readonly string[]): string[] {
  const theirs = mergingTip(root);
  if (theirs === null ? !holdsCommit(root, tip) : theirs !== tip) {
    return [`the merge of ${base} this stage started on is not in progress and the branch does not hold it; run spec next with --restart to start it again`];
  }
  const top = topOf(root);
  const unmerged = unmergedPaths(top);
  if (unmerged.code !== 0) return [`git could not read the unmerged paths: ${unmerged.stderr.trim()}`];
  const open = list(unmerged.stdout);
  const sides = ['HEAD', ...(theirs === null ? [] : [theirs])];
  const lines = (content: Uint8Array | null | undefined) => content ? Buffer.from(content).toString('utf8').split(/\r?\n/) : [];
  const marked = changed.filter((path) => {
    if (open.includes(path) || !existsSync(join(top, path))) return false;
    let found: string[];
    try {
      found = lines(readFileSync(join(top, path))).filter((line) => MARKER.test(line));
    } catch {
      return false; // A folder or an unreadable entry holds no text a merge marked.
    }
    if (found.length === 0) return false;
    const known = new Set(catFiles(top, sides.map((side) => `${side}:${path}`)).flatMap(lines));
    return found.some((line) => !known.has(line));
  });
  return [
    ...(open.length === 0 ? [] : [`still unmerged: ${open.join(', ')}; resolve each file and stage it with git add`]),
    ...(marked.length === 0 ? [] : [`conflict markers are left in ${marked.join(', ')}; resolve them and stage the files`]),
  ];
}

/**
 * PIP-060/R7: ends the merge in progress and leaves the stage's work as ordinary uncommitted changes: each file that clashed or
 * that the stage changed, whole, and nothing else the base brought. Null when done, or when no merge is in progress.
 */
export function setMergeAside(root: string, ticketsRel: string, ticket: Ticket, generated: (path: string) => boolean): string | null {
  if (mergingTip(root) === null) return null;
  const work = mergeStageWork(root, ticket.id);
  if ('error' in work) return work.error;
  const top = topOf(root);
  const local = projectRelative(root, work.changed);
  const keep = work.changed.filter((_, i) => !generated(local[i] ?? '') && !(local[i] ?? '').startsWith(`${ticketsRel}/`));
  // Git aborts a merge only when no file it changed also has unstaged edits. The live ticket stays as the CLI wrote it.
  const steps = [
    ['add', '-A', '--', ':/', ...stageExcludes(root, ticketsRel, ticket.id)],
    ...(ticket.file.startsWith(`${ticketsRel}/`) ? [['reset', '-q', '--', ticket.file, eventPath(ticket.file)]] : []),
    ['merge', '--abort'],
  ];
  for (const step of steps) {
    const { code, stderr } = git(root, step);
    if (code !== 0) return `git could not set the merge aside: ${stderr.trim()}`;
  }
  const kept = new Set(list(git(top, ['ls-tree', '-r', '-z', '--name-only', work.tree]).stdout));
  for (const path of keep) if (!kept.has(path)) rmSync(join(top, path), { force: true });
  const present = keep.filter((path) => kept.has(path));
  if (present.length === 0) return null;
  const restored = gitWithInput(top, ['--literal-pathspecs', 'restore', `--source=${work.tree}`, '--worktree', '--pathspec-from-file=-', '--pathspec-file-nul'], present.join('\0') + '\0');
  return restored.code === 0 ? null : `git could not keep the merge stage's files, which are in tree ${work.tree}: ${restored.stderr.trim()}`;
}

/**
 * PIP-060/R3: the files of the stash an earlier blocked merge stage left, each with a command that puts it back as that stage left
 * it. The command only shows the kept version when a side has changed the file since, or when Git cannot tell. Null without a stash.
 */
export function keptMerge(root: string, id: string, base: string): KeptMerge | null {
  const name = mergeStashName(id);
  const stash = findStash(root, name);
  if (stash === null) return null;
  const top = topOf(root);
  const before = `${stash}^1`;
  const was = keptMergeTip(root, id, stash);
  const now = mergingTip(root) ?? mergeBase(root, base, 'HEAD');
  const between = (from: string, to: string) => git(top, ['diff', '--name-only', '--no-renames', '-z', from, to]);
  const sides = was === null || now === null ? [] : [between(before, 'HEAD'), between(was, now)];
  const since = sides.length > 0 && sides.every(({ code }) => code === 0) ? sides.flatMap(({ stdout }) => list(stdout)) : null;
  const added = addedPaths(root, stash);
  const tracked = trackedPaths(root, stash).filter((path) => !added.includes(path));
  const held = new Set(list(git(top, ['ls-tree', '-r', '-z', '--name-only', stash]).stdout));
  const [own, untracked] = [stash, resolveCommit(root, `${stash}^3`) ?? stash];
  const run = `git -C ${quoteRecovery(top)}`;
  // A file that became a folder, or the other way round, counts as changed too.
  const meets = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  const files = [...tracked, ...added].sort().map((path) => {
    const changed = since === null ? null : since.some((other) => meets(other, path));
    const source = added.includes(path) ? untracked : own;
    const removed = source === own && !held.has(path);
    const literal = `-- ${quoteRecovery(path)}`;
    const command = changed === false
      ? removed ? `rm -f -- ${quoteRecovery(join(top, path))}` : `${run} --literal-pathspecs restore --source=${source} --worktree ${literal}`
      : removed ? `${run} --literal-pathspecs diff --no-renames --no-ext-diff --no-textconv --no-color ${resolveCommit(root, before) ?? before} ${stash} ${literal}`
        : `${run} cat-file blob ${quoteRecovery(`${source}:${path}`)}`;
    return { path, removed, changed, command };
  });
  return { name, files };
}

/** One committed step of a resolution: `tip` against `from`, the automatic merge or the commit before it. */
export interface ResolutionStep {
  readonly from: string;
  readonly tip: string;
  readonly conflicts: readonly string[];
}

interface StageCommit {
  readonly tip: string;
  /** The commit before it. */
  readonly from: string;
  /** The two sides when the commit before it is a merge the branch committed. */
  readonly merged: readonly string[];
}

/**
 * The commit of each recorded stage that `base` does not hold, found from the last one back by its subject (PIP-008/R1), or by its
 * role when the subject was edited. A stage that ended with an invalid report left none. Null when Git cannot list them.
 */
export function stageCommits(root: string, { id, data }: Ticket, base: string): ReadonlyMap<HistoryEntry, StageCommit> | null {
  const log = git(root, ['log', '--first-parent', '-z', '--format=%H%x1f%P%x1f%s', 'HEAD', '--not', base]);
  if (log.code !== 0) return null;
  const commits = list(log.stdout).map((line) => {
    const [tip = '', parents = '', subject = ''] = line.split('\x1f');
    return { tip, parents: parents.split(' ').filter(Boolean), subject };
  });
  const found = new Map<HistoryEntry, StageCommit>();
  let next = 0;
  for (const h of data.history.toReversed()) {
    if (h.result === 'reopened' || h.summary === 'invalid report') continue;
    const where = (matches: (subject: string) => boolean) => commits.findIndex(({ subject }, i) => i >= next && matches(subject));
    const exact = where((subject) => subject === stageSubject(id, h));
    const at = exact === -1 ? where((subject) => subject.startsWith(`${id} ${h.role}: `)) : exact;
    const commit = commits[at];
    const from = commit?.parents[0];
    if (commit === undefined || from === undefined) continue;
    next = at + 1;
    const before = commits[next]?.parents ?? [];
    found.set(h, { tip: commit.tip, from, merged: before.length === 2 ? before : [] });
  }
  return found;
}

/** PIP-060/R3: the committed steps of every merge stage since the clash began, oldest first; null when Git cannot give them. */
export function resolutionSteps(root: string, ticket: Ticket, base: string): ResolutionStep[] | null {
  const recorded = openMerge(ticket.data.history).filter((h) => h.role === 'implementer' && h.result === 'done');
  if (recorded.length === 0) return [];
  const commits = stageCommits(root, ticket, base);
  const steps: ResolutionStep[] = [];
  for (const h of recorded) {
    const stage = commits?.get(h);
    if (stage === undefined) return null;
    // The merge itself is committed just before the stage that resolved it.
    const [ours, theirs] = stage.merged;
    if (ours !== undefined && theirs !== undefined) {
      const merge = automaticMerge(root, ours, theirs);
      if (merge === null) return null;
      steps.push({ from: merge.tree, tip: stage.from, conflicts: merge.conflicts });
    }
    steps.push({ from: stage.from, tip: stage.tip, conflicts: [] });
  }
  return steps;
}
