import { lstatSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { matchesGlob } from '../core/glob';
import { realPath, toPosix } from '../io/fs';
import { dirtyPaths } from '../io/git';
import type { Workspace } from '../io/workspace';
import { projectGlobs } from './generated';
import { GIT_LOCALE, gitDetail, gitTip, inside, mergeGit } from './merge-candidate';

/** `p` and every folder above it, as git writes them. */
function withFolders(p: string): string[] {
  const parts = p.split('/');
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/**
 * The untracked files that sit where a file the branch adds goes, or in a folder that file would
 * replace, or at a path the branch needs as a folder (WSP-007/R4). Paths compare through `fold`.
 */
function collidingWithAdded(untracked: readonly string[], added: readonly string[], fold: (p: string) => string): string[] {
  if (added.length === 0) return [];
  const files = new Set(added.map(fold));
  const folders = new Set(added.flatMap((p) => withFolders(fold(p)).slice(0, -1)));
  return untracked.filter((u) => {
    const parts = withFolders(fold(u));
    return folders.has(parts[parts.length - 1] ?? '') || parts.some((x) => files.has(x));
  });
}

/**
 * The untracked files at a generated path the merge or afterMerge rebuilds, or in a folder at such
 * a path (WSP-007/R4): the spec root's index.md, the pinned `.spec/bin/` CLI, and every path the
 * project's `generated` globs (or an old `generatedGlobs`) match.
 */
function collidingWithGenerated(ws: Workspace, prefix: string, untracked: readonly string[], fold: (p: string) => string): string[] {
  const specRel = toPosix(relative(ws.projectRoot, ws.specRoot));
  const index = fold(prefix + (specRel === '' ? 'index.md' : `${specRel}/index.md`));
  const bin = fold(prefix + '.spec/bin');
  const globs = projectGlobs(ws).map(fold);
  const scope = fold(prefix);
  const hit = (p: string) => p === index || p === bin || (p.startsWith(scope) && globs.some((g) => matchesGlob(p.slice(scope.length), g)));
  return untracked.filter((u) => withFolders(fold(u)).some(hit));
}

/** Git's C-locale list of blocking files when its fast-forward sees a racing edit. */
function overwrittenByMerge(out: { stdout: string; stderr: string }): string[] {
  const lines = `${out.stderr}\n${out.stdout}`.split('\n');
  const at = lines.findIndex((l) => /^(?:error: )?(?:The following untracked working tree files|Your local changes to the following files) would be overwritten by merge:/.test(l));
  if (at < 0) return [];
  const names: string[] = [];
  for (const l of lines.slice(at + 1)) {
    if (!l.startsWith('\t')) break;
    names.push(l.slice(1));
  }
  return names;
}

/** `<base> has uncommitted changes: <the first five of paths, sorted>` (workspace.BaseBranchDirty). */
const dirtyMessage = (base: string, paths: readonly string[]): string => `${base} has uncommitted changes: ${[...new Set(paths)].sort().slice(0, 5).join(', ')}`;

export const publishError = (detail: string) => `could not publish the merge: ${detail}`;

export function indexLockIssue(root: string): string | null {
  const index = mergeGit(root, ['rev-parse', '--path-format=absolute', '--git-path', 'index.lock']);
  if (index.code !== 0) return publishError(gitDetail(index));
  const path = resolve(root, index.stdout.trimEnd());
  return lstatSync(path, { throwIfNoEntry: false })
    ? publishError(`Git index is locked at ${path}; remove it once no Git process runs`) : null;
}

function checkoutHead(root: string): { ref: string | null; label: string } {
  const result = mergeGit(root, ['symbolic-ref', '--quiet', 'HEAD']);
  if (result.code !== 0) return { ref: null, label: result.code === 1 ? 'detached HEAD' : 'unknown' };
  const ref = result.stdout.trim();
  return { ref, label: ref.replace(/^refs\/heads\//, '') };
}

/** A refusal's text, given the command to run again: a batch names each ticket's own (WSP-013/R3). */
export type RefusalText = (again: string) => string;

/** What the base checkout has checked out in place of `base`, or null when it is on `base`. */
function otherBranch(root: string, base: string): string | null {
  const head = checkoutHead(root);
  if (head.ref === `refs/heads/${base}`) return null;
  return head.label === 'detached HEAD' ? 'no branch' : head.label;
}

export function branchIssue(root: string, base: string): string | null {
  const branch = otherBranch(root, base);
  return branch === null ? null : `merging happens on ${base}; this tree has ${branch} checked out`;
}

function switchedCheckout(root: string, base: string): RefusalText | null {
  const branch = otherBranch(root, base);
  return branch === null ? null
    : (again) => `the base checkout has ${branch} checked out, not ${base}; check out ${base} and run ${again} again`;
}

export function pathsInCheckout(root: string, scratch?: string) {
  const prefix = mergeGit(root, ['rev-parse', '--show-prefix']).stdout.trimEnd();
  const top = realPath(mergeGit(root, ['rev-parse', '--show-toplevel']).stdout.trimEnd());
  const ignoreCase = mergeGit(root, ['config', '--type=bool', 'core.ignoreCase']).stdout.trim() === 'true';
  const fold = (path: string) => ignoreCase ? path.toLowerCase() : path;
  const tree = scratch === undefined ? null : realPath(scratch);
  const ownScratch = tree !== null && inside(fold(tree), fold(top)) ? fold(toPosix(relative(top, tree))) : null;
  const read = () => {
    const { tracked, untracked } = dirtyPaths(root, true, { ...GIT_LOCALE, GIT_OPTIONAL_LOCKS: '0' });
    return { tracked, untracked: ownScratch === null ? untracked : untracked.filter((file) => !inside(fold(file), ownScratch)) };
  };
  return {
    top,
    read,
    generated: (ws: Workspace, untracked: readonly string[]) => collidingWithGenerated(ws, prefix, untracked, fold),
    added: (untracked: readonly string[], added: readonly string[]) => collidingWithAdded(untracked, added, fold),
  };
}

export function addedPaths(root: string, range: string): string[] {
  const out = mergeGit(root, ['diff', '-z', '--name-only', '--diff-filter=A', '--no-renames', range, '--']);
  if (out.code !== 0) throw new Error(gitDetail(out));
  return out.stdout.split('\0').filter(Boolean);
}

const quote = (arg: string): string => `'${arg.replaceAll("'", "'\\''")}'`;

export function publishCandidate(
  ws: Workspace, candidate: Workspace, scratch: string, base: string, before: string, commit: string,
  write: (text: string) => void, recheckBypass?: () => string | null,
): { kind: 'published' | 'moved' } | { error: RefusalText } {
  const root = ws.projectRoot;
  const baseRef = `refs/heads/${base}`;
  const refuse = (error: string) => ({ error: () => error });
  const branch = switchedCheckout(root, base);
  if (branch !== null) return { error: branch };
  const checkout = pathsInCheckout(root, scratch);
  const added = addedPaths(root, `${before}..${commit}`);
  const blockers = () => {
    const { tracked, untracked } = checkout.read();
    return [...tracked, ...checkout.added(untracked, added), ...checkout.generated(ws, untracked), ...checkout.generated(candidate, untracked)];
  };
  const dirty = blockers();
  const recheck = switchedCheckout(root, base);
  if (recheck !== null) return { error: recheck };
  if (gitTip(root, baseRef) !== before) return { kind: 'moved' };
  if (dirty.length > 0) return refuse(dirtyMessage(base, dirty));
  const bypass = recheckBypass?.();
  if (bypass) return refuse(bypass);
  // Git has no atomic checkout-branch assertion for merge. Verify both HEAD and the base ref after the call.
  const out = mergeGit(root, ['merge', '--ff-only', commit]);
  if (out.code !== 0) {
    if (gitTip(root, baseRef) !== before) return { kind: 'moved' };
    let found = overwrittenByMerge(out);
    try {
      found = [...found, ...blockers()];
    } catch {
      // If Git cannot inspect the checkout, keep its refusal rather than guessing at paths.
    }
    return refuse(found.length > 0 ? dirtyMessage(base, found) : publishError(gitDetail(out)));
  }
  const found = checkoutHead(root);
  const head = gitTip(root, 'HEAD');
  const baseTip = gitTip(root, baseRef);
  if (found.ref === baseRef && head === commit && baseTip === commit) return { kind: 'published' };
  const command = `git -C ${quote(root)}`;
  if (baseTip === commit) {
    write(`${command} checkout ${quote(base)}\n${command} reset --keep ${quote(before)}\n`);
  } else {
    write(`${command} log --oneline ${quote(`${before}..${baseTip ?? '<found tip>'}`)}\n`);
  }
  return refuse(`could not verify publication: found ${found.label} at ${head ?? 'unknown'}, expected ${base} at ${commit}; found base tip ${baseTip ?? 'unknown'}`);
}

export { dirtyMessage };
