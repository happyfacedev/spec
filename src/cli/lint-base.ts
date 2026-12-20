// L035 for `spec lint --base <ref>` and `--ci`: the working tree's spec against the spec at the base's
// tip and at the merge base of HEAD and the base, each read from git and parsed in memory.
import { relative } from 'node:path';
import type { Finding } from '../core/findings';
import { compareIds } from '../core/ids';
import { baseFindings, nextFreeIds, screenCollisions } from '../core/lint/base';
import { parseSpec } from '../core/parse/spec';
import { type UnitIndex, buildIndex } from '../core/units';
import { toPosix } from '../io/fs';
import { branchExists, currentBranch, filesAt, isRepo, mergeBase, resolveCommit } from '../io/git';
import type { Workspace } from '../io/workspace';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { resolveTicketPolicy } from './ticket-comparison';

function allocationRefs(ws: Workspace, ownBranch: string | null, base = ws.config?.baseBranch ?? 'main', pinned?: string) {
  const cwd = ws.projectRoot;
  if (!isRepo(cwd) || (pinned === undefined && !branchExists(cwd, base))) return null;
  const tip = pinned ?? resolveCommit(cwd, base);
  if (tip === null) return null;
  const dir = toPosix(relative(cwd, ws.specRoot));
  const indexAt = (commit: string | null): UnitIndex => buildIndex(parseSpec((commit === null ? null : filesAt(cwd, commit, dir)) ?? []));
  const others = ws.tickets.tickets
    .filter((t) => `ticket/${t.id}` !== ownBranch && ws.ticketGit.branches.has(t.id) && !ws.ticketGit.mergedIntoBase.has(t.id) && t.data.history.some((h) => h.role === 'spec-writer'))
    .sort((a, b) => compareIds(a.id, b.id))
    .flatMap((t) => {
      const branch = `ticket/${t.id}`;
      const commit = resolveCommit(cwd, branch);
      return commit === null ? [] : [{ branch, commit, id: t.id }];
    });
  return { tip, indexAt, others };
}

/** Allocation inputs for manually splitting a feature. */
export function featureAllocationIndexes(ws: Workspace): UnitIndex[] {
  const refs = allocationRefs(ws, currentBranch(ws.projectRoot));
  return refs ? [refs.indexAt(refs.tip), ...refs.others.map((other) => refs.indexAt(other.commit))] : [];
}

/** PIP-007/R10–R11: only screen allocations can refuse an otherwise valid spec-writer report. */
export function takenNumberProblems(ws: Workspace, ticket: string, base: string): string[] {
  const cwd = ws.projectRoot;
  const refs = allocationRefs(ws, `ticket/${ticket}`, undefined, base);
  if (!refs) return [];
  const { tip, indexAt, others } = refs;
  const folder = specFolder(ws);
  const forksOf = (commit: string) => {
    const forks = commonAncestors(cwd, tip, commit).map((fork) => committedSpec(cwd, folder, fork)?.index);
    return forks.length > 0 && forks.every((fork) => fork !== undefined) ? forks : null;
  };
  const mine = buildIndex(ws.spec);
  const mineAtFork = forksOf('HEAD');
  if (mineAtFork === null) return [];
  const screens = new Map<string, string>();
  const compared: UnitIndex[] = [indexAt(tip), mine];
  for (const { id, commit } of others) {
    const theirs = committedSpec(cwd, folder, commit)?.index;
    if (!theirs) continue;
    compared.push(theirs);
    const theirFork = forksOf(commit);
    if (!theirFork) continue;
    for (const screen of screenCollisions(mineAtFork, mine, theirFork, theirs)) {
      if (!screens.has(screen)) screens.set(screen, id);
    }
  }
  const next = nextFreeIds([...screens.keys()], compared);
  return [...screens.keys()].sort(compareIds).map((id) =>
    `${id} is also new on ticket/${screens.get(id)}, whose spec stage is recorded; take ${next.get(id)}, or wait for ${screens.get(id)} to merge`);
}

export type BaseComparison = { readonly findings: readonly Finding[] } | { readonly refused: string };

/**
 * The default CI comparison uses committed routing and policy. A repository with no
 * committed routing source can still run the other CI checks.
 */
export function compareWithBase(ws: Workspace, base: string | null): BaseComparison {
  let cwd = ws.projectRoot;
  let tip: string | null;
  let ref: string;
  if (base === null) {
    if (!isRepo(ws.specRoot)) return { findings: [] };
    const policy = resolveTicketPolicy(ws, undefined, 'comparison');
    if ('error' in policy) return policy.missingSource || policy.detachedSource ? { findings: [] } : { refused: policy.error + '\n' };
    ({ base: tip, baseBranch: ref, project: cwd } = policy);
  } else {
    ref = base;
    tip = resolveCommit(cwd, base);
  }
  if (tip === null) return { refused: `--base ${ref} is not a commit in this repository\n` };
  const dir = toPosix(relative(cwd, ws.specRoot));
  const indexAt = (commit: string | null): UnitIndex => {
    const files = commit === null ? null : filesAt(cwd, commit, dir);
    return buildIndex(parseSpec(files ?? []));
  };
  // Without a merge base the two sides share nothing: compared as if the merge base held no units.
  const fork = mergeBase(cwd, tip, 'HEAD');
  return { findings: baseFindings(ref, indexAt(fork), indexAt(tip), buildIndex(ws.spec)) };
}
