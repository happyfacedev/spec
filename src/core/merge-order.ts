import { type Dependencies, type GateBlocker, dependencyBlockers } from './gate';
import { classifyId, compareIds, compareStrings, parseContractRef, refsMatch } from './ids';
import type { Ticket } from './model';
import { compareStarts, missingStartEvidence } from './pipeline';
import type { RecordedScope } from './plan';
import { isContractRef, owningFeature } from './scope';
import { allocationScope } from './spec-additions';

export interface TicketReason {
  readonly id: string;
  readonly reason: string;
}

export interface BranchEdits {
  readonly spec?: () => RecordedScope | null;
  readonly paths: ReadonlySet<string>;
}

export type MergeOrder = { error: string } | {
  readonly dependencies: readonly GateBlocker[];
  readonly after: readonly { id: string; edit: string }[];
  readonly notes: readonly { earlier: string; reason: string }[];
};

/** Reads the repository-relative paths that conflict when two branch tips merge; null when no trial merge could be read. */
export type TrialMerge = () => ReadonlySet<string> | null;

/** PIP-027/R4: the path both branches changed in ways that clash. Without a readable trial merge, any shared path does. */
export function clashingPath(a: ReadonlySet<string>, b: ReadonlySet<string>, trialMerge: TrialMerge): string | undefined {
  const [shared] = [...a].filter((path) => b.has(path)).sort(compareStrings);
  if (shared === undefined) return undefined;
  const conflicts = trialMerge();
  // A rename can move the conflict to a path only one branch changed.
  return conflicts === null ? shared : [...conflicts].filter((path) => a.has(path) || b.has(path)).sort(compareStrings)[0];
}

/** PIP-027/R4: whether both branches' edits to a screen clash in its file. Unknown files mean an unreadable diff, which always clashes. */
export function screenClashes(id: string, a: RecordedScope['screens'], b: RecordedScope['screens'], trialMerge: TrialMerge): boolean {
  const mine = a?.get(id);
  const theirs = b?.get(id);
  if (mine === undefined || theirs === undefined) return true;
  const conflicts = trialMerge();
  return conflicts === null || [...mine, ...theirs].some((file) => conflicts.has(file));
}

function sharedUnit(a: RecordedScope, b: RecordedScope, trialMerge: TrialMerge): string | undefined {
  const independent = (id: string) => a.added.has(id) && b.added.has(id) && allocationScope(id) !== null;
  const units = new Set<string>();
  for (const left of a.units) {
    const feature = owningFeature(left);
    if (feature !== null && independent(feature)) continue;
    for (const right of b.units) {
      if (left === right) {
        if (independent(left)) continue;
        if (classifyId(left) !== 'screen' || screenClashes(left, a.screens, b.screens, trialMerge)) units.add(left);
      } else if (isContractRef(left) && isContractRef(right) && refsMatch(left, right)) {
        units.add(parseContractRef(left).field === null ? right : left);
      } else if (feature !== null && feature === owningFeature(right)) {
        if (classifyId(left) === 'feature') units.add(right);
        if (classifyId(right) === 'feature') units.add(left);
      }
    }
  }
  return [...units].sort(compareIds)[0];
}

export const unavailableEdits = (id: string) => ({ error: `${id}: committed branch edits are unavailable` });

function sharedEdit(
  ticket: Ticket, mine: BranchEdits, other: Ticket, theirs: BranchEdits, trialMerge: TrialMerge,
): string | undefined | { error: string } {
  if (mine.spec !== undefined && theirs.spec !== undefined) {
    const a = mine.spec();
    if (a === null) return unavailableEdits(ticket.id);
    if (a.units.length > 0) {
      const b = theirs.spec();
      if (b === null) return unavailableEdits(other.id);
      const shared = sharedUnit(a, b, trialMerge);
      if (shared !== undefined) return shared;
    }
  }
  return clashingPath(mine.paths, theirs.paths, trialMerge);
}

export const mergeHoldText = ({ id, edit }: { id: string; edit: string }) => `merge ${id} first: both change ${edit}`;

/** PIP-027/R1: only an earlier done ticket that could merge now holds a done ticket's merge. */
export function mergeOrder(
  tickets: readonly Ticket[], deps: Dependencies, startOf: (ticket: Ticket) => number | null,
  editsFor: (ticket: Ticket) => BranchEdits | null, conflictsFor: (a: Ticket, b: Ticket) => ReturnType<TrialMerge>,
): (ticket: Ticket) => MergeOrder {
  const contenders = tickets.filter((t) => t.data.status === 'done' && deps.unmerged.has(t.id))
    .map((ticket) => ({ ticket, started: startOf(ticket) }))
    .sort((a, b) => compareStarts(a.started ?? -Infinity, a.ticket.id, b.started ?? -Infinity, b.ticket.id));
  const cache = new Map<string, MergeOrder>();

  const decision = (ticket: Ticket): MergeOrder => {
    const saved = cache.get(ticket.id);
    if (saved !== undefined) return saved;
    const order = assess(ticket);
    cache.set(ticket.id, order);
    return order;
  };

  function assess(ticket: Ticket): MergeOrder {
    const dependencies = dependencyBlockers(ticket, deps);
    const after: { id: string; edit: string }[] = [];
    const notes: { earlier: string; reason: string }[] = [];
    if (!deps.unmerged.has(ticket.id) || dependencies.length > 0) return { dependencies, after, notes };
    const myStart = startOf(ticket);
    for (const { ticket: other, started } of contenders) {
      if (other.id === ticket.id) continue;
      if (started !== null && myStart !== null && compareStarts(started, other.id, myStart, ticket.id) >= 0) continue;
      const mine = editsFor(ticket);
      if (mine === null) return unavailableEdits(ticket.id);
      const theirs = editsFor(other);
      if (theirs === null) return unavailableEdits(other.id);
      const edit = sharedEdit(ticket, mine, other, theirs, () => conflictsFor(ticket, other));
      if (typeof edit === 'object') return edit;
      if (edit === undefined) continue;
      if (started === null || myStart === null) return { error: missingStartEvidence(started === null ? other.id : ticket.id) };
      const theirOrder = decision(other);
      if ('error' in theirOrder) return theirOrder;
      // The plan already lists an unknown or absorbed dependency under Needs a person.
      if (theirOrder.dependencies.some((b) => b.kind !== 'dependency')) continue;
      const waits = [...theirOrder.dependencies, ...theirOrder.after].map(({ id }) => id).sort(compareIds);
      if (waits.length === 0) after.push({ id: other.id, edit });
      else if (!waits.includes(ticket.id)) {
        notes.push({ earlier: other.id, reason: `${other.id} waits on ${waits[0]}; ${ticket.id} may merge first` });
      }
    }
    // A ticket held by another predecessor may not merge first (TKT-011/R9).
    return { dependencies, after, notes: after.length === 0 ? notes : [] };
  }
  return decision;
}
