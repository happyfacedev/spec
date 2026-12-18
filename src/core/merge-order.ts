import { type Dependencies, type GateBlocker, dependencyBlockers } from './gate';
import { classifyId, compareIds, compareStrings, parseContractRef, refsMatch } from './ids';
import type { Ticket } from './model';
import { compareStarts, missingStartEvidence, pipelineOf } from './pipeline';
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

export interface Admission {
  readonly waits: readonly string[];
  readonly reason?: string;
  readonly error?: string;
}

export type MergeOrder = { error: string } | {
  readonly dependencies: readonly GateBlocker[];
  readonly after: readonly { id: string; edit: string }[];
  readonly notes: readonly { earlier: string; reason: string }[];
};

function sharedUnit(a: RecordedScope, b: RecordedScope): string | undefined {
  const independent = (id: string) => a.added.has(id) && b.added.has(id) && allocationScope(id) !== null;
  const units = new Set<string>();
  for (const left of a.units) {
    const feature = owningFeature(left);
    if (feature !== null && independent(feature)) continue;
    for (const right of b.units) {
      if (left === right) {
        if (!independent(left)) units.add(left);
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

export function firstSharedPath(a: ReadonlySet<string>, b: ReadonlySet<string>): string | undefined {
  return [...a].filter((path) => b.has(path)).sort(compareStrings)[0];
}

function sharedEdit(ticket: Ticket, mine: BranchEdits, other: Ticket, theirs: BranchEdits): string | undefined | { error: string } {
  if (mine.spec !== undefined && theirs.spec !== undefined) {
    const a = mine.spec();
    if (a === null) return unavailableEdits(ticket.id);
    if (a.units.length > 0) {
      const b = theirs.spec();
      if (b === null) return unavailableEdits(other.id);
      const shared = sharedUnit(a, b);
      if (shared !== undefined) return shared;
    }
  }
  return firstSharedPath(mine.paths, theirs.paths);
}

/** Repeated tickets terminate the explanation, leaving the underlying waits intact. */
function waitRoute(earlier: string, done: string, waits: (id: string) => readonly string[]): readonly string[] {
  const routes = [...new Set(waits(earlier))].sort(compareIds).map((id) => [earlier, id]);
  const direct = routes[0] ?? [];
  let repeat: string[] | undefined;
  for (const route of routes) {
    const last = route.at(-1);
    if (last === undefined) continue;
    if (last === done) return route;
    if (route.slice(0, -1).includes(last)) {
      repeat ??= route;
      continue;
    }
    for (const next of [...new Set(waits(last))].sort(compareIds)) routes.push([...route, next]);
  }
  return repeat ?? direct;
}

export const mergeHoldText = ({ id, edit }: { id: string; edit: string }) => `merge ${id} first: both change ${edit}`;

/** PIP-027/R1: merge order uses committed edits and the earlier ticket's current ability to progress. */
export function mergeOrder(
  tickets: readonly Ticket[], deps: Dependencies, startOf: (ticket: Ticket) => number | null,
  editsFor: (ticket: Ticket) => BranchEdits | null, overlaps: (a: Ticket, b: Ticket) => boolean,
  admissionFor: (ticket: Ticket) => Admission,
): (ticket: Ticket, includeNotes?: boolean) => MergeOrder {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const contenders = tickets.filter((t) => t.data.status === 'in_progress' || (t.data.status !== 'absorbed' && deps.unmerged.has(t.id)))
    .map((ticket) => ({ ticket, started: startOf(ticket) }))
    .filter(({ started }) => started !== Number.POSITIVE_INFINITY)
    .sort((a, b) => compareStarts(a.started ?? -Infinity, a.ticket.id, b.started ?? -Infinity, b.ticket.id));
  const cache = new Map<string, MergeOrder>();
  const admissions = new Map<string, Admission>();

  const decision = (ticket: Ticket, includeNotes = false): MergeOrder => {
    const key = `${ticket.id}:${String(includeNotes)}`;
    const saved = cache.get(key);
    if (saved !== undefined) return saved;
    const order = assess(ticket, includeNotes);
    cache.set(key, order);
    return order;
  };

  const liveAdmission = (ticket: Ticket): Admission => {
    const saved = admissions.get(ticket.id);
    if (saved !== undefined) return saved;
    const admission = admissionFor(ticket);
    admissions.set(ticket.id, admission);
    return admission;
  };

  function waitsOf(ticket: Ticket): Admission {
    if (ticket.data.status === 'in_progress' || ticket.data.status === 'absorbed') return { waits: [] };
    if (ticket.data.status !== 'done') return liveAdmission(ticket);
    const order = decision(ticket);
    if ('error' in order) return { waits: [], error: order.error };
    const invalid = order.dependencies.find((b) => b.kind !== 'dependency');
    return {
      waits: [...order.dependencies.filter((b) => b.kind === 'dependency').map(({ id }) => id), ...order.after.map(({ id }) => id)],
      ...(invalid === undefined ? {} : { reason: invalid.text }),
    };
  }

  function assess(ticket: Ticket, includeNotes: boolean): MergeOrder {
    const dependencies = dependencyBlockers(ticket, deps);
    const after: { id: string; edit: string }[] = [];
    const notes: { earlier: string; reason: string }[] = [];
    if (!deps.unmerged.has(ticket.id) || dependencies.length > 0) return { dependencies, after, notes };
    const myStart = startOf(ticket);
    for (const { ticket: other, started } of contenders) {
      if (other.id === ticket.id) continue;
      if (started !== null && myStart !== null && compareStarts(started, other.id, myStart, ticket.id) >= 0) continue;
      const admissionOverlap = () => overlaps(other, ticket);
      // A conflicting first stage must have timing even before it has committed any work.
      const { status, type, lane, history, stage } = other.data;
      if ((started === null || myStart === null) && status === 'in_progress'
        && (history.length === 0 || stage === pipelineOf(type, lane, history)[0]) && admissionOverlap()) {
        return { error: missingStartEvidence(started === null ? other.id : ticket.id) };
      }
      if (!deps.unmerged.has(other.id)) continue;
      const mine = editsFor(ticket);
      if (mine === null) return unavailableEdits(ticket.id);
      const theirs = editsFor(other);
      if (theirs === null) return unavailableEdits(other.id);
      const edit = sharedEdit(ticket, mine, other, theirs);
      if (typeof edit === 'object') return edit;
      if (edit === undefined && (!includeNotes || !admissionOverlap())) continue;
      if (started === null || myStart === null) {
        if (edit !== undefined) return { error: missingStartEvidence(started === null ? other.id : ticket.id) };
        continue;
      }
      const wait = waitsOf(other);
      if (edit !== undefined) {
        if (wait.error !== undefined) return { error: wait.error };
        if (wait.reason === undefined && wait.waits.length === 0) {
          after.push({ id: other.id, edit });
          continue;
        }
      }
      if (!includeNotes) continue;
      const route = waitRoute(other.id, ticket.id, (id) => {
        if (id === other.id) return wait.waits;
        const found = byId.get(id);
        return found === undefined ? [] : waitsOf(found).waits;
      });
      const reason = route.length > 1 ? `${route[0]} waits on ${route.slice(1).join(', which waits on ')}`
        : wait.reason !== undefined ? `${other.id} is blocked: ${wait.reason}`
        : `${other.id} and ${ticket.id} have no shared edits`;
      notes.push({ earlier: other.id, reason: `${reason}; ${ticket.id} may merge first` });
    }
    return { dependencies, after, notes };
  }
  return decision;
}
