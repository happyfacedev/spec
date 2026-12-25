// `spec plan`: which tickets can run at the same time. Dependencies and direct
// conflicts in spec units or clashing code or test paths determine the waves.
import { type Dependencies, dependencyBlockers, gateTicket, introductionWaits } from './gate';
import { classifyId, compareIds, compareStrings, parseContractRef, refsMatch } from './ids';
import { computeImpact } from './impact';
import { allocationScope } from './spec-additions';
import type { Feature, Spec, Ticket, TicketSet } from './model';
import { changesFiles, compareStarts, hasFinished, missingStartEvidence, nextStage } from './pipeline';
import { clashingPath, type MergeOrder, screenClashes, type TicketReason, type TrialMerge, unavailableEdits } from './merge-order';
import type { Role } from './schemas';
import { isContractRef, owningFeature } from './scope';
import type { UnitIndex } from './units';

interface Footprint {
  readonly ticket: Ticket;
  readonly features: ReadonlySet<string>;
  readonly units: ReadonlySet<string>;
  readonly edits: ReadonlySet<string>;
  readonly added: ReadonlySet<string> | undefined;
  readonly screens: RecordedScope['screens'];
  readonly paths: () => PathEvidence;
  /** The paths that conflict in a trial merge with the other ticket's branch (PIP-027/R4). */
  readonly conflictsWith: (other: Ticket) => ReturnType<TrialMerge>;
}

export type PathEvidence = ReadonlySet<string> | { error: string } | null;

export interface RecordedScope {
  readonly units: readonly string[];
  readonly added: ReadonlySet<string>;
  readonly memberOnlyContracts?: ReadonlySet<string>;
  /** The repository-relative files of each edited screen, before and after the edit. */
  readonly screens?: ReadonlyMap<string, readonly string[]>;
}

/** Shared units whose declaration alone establishes direct proposal work. */
const SHARED = new Set(['contract', 'field', 'invariant', 'decision']);

const featureIds = (units: Iterable<string>): string[] =>
  [...units].map(owningFeature).filter((id) => id !== null);

/** The spec and index parameters are retained for existing callers. */
export function footprint(_spec: Spec, _index: UnitIndex, ticket: Ticket, recorded?: RecordedScope | null): Footprint {
  return directFootprint(ticket, recorded);
}

const noPaths: ReadonlySet<string> = new Set();

export function directFootprint(
  ticket: Ticket, recorded?: RecordedScope | null, paths: Footprint['paths'] = () => noPaths,
  conflictsWith: Footprint['conflictsWith'] = () => null,
): Footprint {
  const { type, history, touches, violates, changed } = ticket.data;
  const proposal = type === 'proposal';
  const recordedStage = proposal && history.some((h) => h.role === 'spec-writer' && h.result === 'done');
  const scope = recordedStage ? recorded : null;
  const declared = [...touches, ...violates];
  const edits = new Set(scope?.units);

  // Only an unreadable recorded diff may use changed, and then only as whole-unit scope.
  if (recordedStage && !scope) {
    for (const id of [...declared, ...changed]) {
      const feature = owningFeature(id);
      if (feature !== null) edits.add(feature);
      if (isContractRef(id)) edits.add(parseContractRef(id).entity);
      if (classifyId(id) === 'screen') edits.add(id);
    }
  }

  const units = new Set(edits);
  // A readable recorded diff is the whole scope; declared work counts only without one (PIP-031/R1).
  if (!scope) for (const id of declared) units.add(proposal && isContractRef(id) ? parseContractRef(id).entity : id);
  return { ticket, features: new Set(featureIds(units)), units, edits, added: scope?.added, screens: scope?.screens, paths, conflictsWith };
}

/** The contract refs a feature reads or writes. */
const readsOrWrites = (f: Feature): string[] => [...f.links.reads, ...f.links.writes].map((r) => r.id);

/** R10: a contract or member is widely used when at least 10 active features, and more than a tenth of them, read or write it. It decides grouping only (R11). */
const WIDELY_USED_MIN = 10;
const WIDELY_USED_SHARE = 10;

function widelyUsed(spec: Spec, ref: string): boolean {
  let active = 0;
  let users = 0;
  for (const f of spec.features) {
    if (f.status !== 'active') continue;
    active++;
    if (readsOrWrites(f).some((r) => refsMatch(ref, r))) users++;
  }
  return users >= WIDELY_USED_MIN && users * WIDELY_USED_SHARE > active;
}

const same = (a: string, b: string): boolean => (isContractRef(a) && isContractRef(b) ? refsMatch(a, b) : a === b);

const independent = (a: Footprint, b: Footprint, id: string): boolean =>
  allocationScope(id) !== null && a.added?.has(id) === true && b.added?.has(id) === true;

function specConflict(a: Footprint, b: Footprint, trialMerge: TrialMerge): string | null {
  if (a.ticket.data.type !== 'proposal' && b.ticket.data.type !== 'proposal') return null;

  // A whole feature edit also covers work on any of its numbered units.
  for (const feature of a.features) {
    if (b.features.has(feature) && (a.edits.has(feature) || b.edits.has(feature)) && !independent(a, b, feature)) {
      return `both change ${feature}`;
    }
  }

  for (const left of a.units) {
    if (classifyId(left) === 'feature') continue;
    const feature = owningFeature(left);
    if (feature !== null && independent(a, b, feature)) continue;
    for (const right of b.units) {
      if (!same(left, right) || (left === right && independent(a, b, left))) continue;
      const edited = a.edits.has(left) || b.edits.has(right);
      if (classifyId(left) === 'screen'
        && !(a.edits.has(left) && b.edits.has(right) && screenClashes(left, a.screens, b.screens, trialMerge))) continue;
      if (!edited && !SHARED.has(classifyId(left) ?? '')) continue;
      const unit = classifyId(right) === 'field' ? right : left;
      // When both branches edit the contract itself, their member edits do not narrow the conflict.
      if (classifyId(unit) === 'field') {
        const entity = parseContractRef(unit).entity;
        if (a.edits.has(entity) && b.edits.has(entity) && !independent(a, b, entity)) return `both change ${entity}`;
      }
      return `both ${edited ? 'change' : 'name'} ${unit}`;
    }
  }
  return null;
}

function dependencyConflict(a: Footprint, b: Footprint): string | null {
  const ad = a.ticket.data;
  const bd = b.ticket.data;
  if (ad.depends_on.includes(b.ticket.id)) return `${a.ticket.id} depends on ${b.ticket.id}`;
  if (bd.depends_on.includes(a.ticket.id)) return `${b.ticket.id} depends on ${a.ticket.id}`;
  return null;
}

type KnownOverlap = { reason: string; unit: boolean };
type PathFailure = { unavailable: string; error?: string };
type Overlap = KnownOverlap | PathFailure;

const readablePaths = (evidence: PathEvidence): evidence is ReadonlySet<string> => evidence !== null && !('error' in evidence);

function compareOverlap(a: Footprint, b: Footprint): Overlap | null {
  const trialMerge = () => a.conflictsWith(b.ticket);
  const spec = specConflict(a, b, trialMerge);
  if (spec !== null) return { reason: spec, unit: true };
  const mine = a.paths();
  if (readablePaths(mine) && mine.size === 0) return null;
  const theirs = b.paths();
  if (readablePaths(theirs) && theirs.size === 0) return null;
  if (mine !== null && 'error' in mine) return { unavailable: a.ticket.id, error: mine.error };
  if (theirs !== null && 'error' in theirs) return { unavailable: b.ticket.id, error: theirs.error };
  if (mine === null) return { unavailable: a.ticket.id };
  if (theirs === null) return { unavailable: b.ticket.id };
  const path = clashingPath(mine, theirs, trialMerge);
  return path === undefined ? null : { reason: `both change ${path}`, unit: false };
}

/** A known conflict; unavailable path evidence establishes none. */
export function conflict(a: Footprint, b: Footprint): string | null {
  const dependency = dependencyConflict(a, b);
  if (dependency !== null) return dependency;
  const overlap = compareOverlap(a, b);
  return overlap !== null && 'reason' in overlap ? overlap.reason : null;
}

type StartOf = (ticket: Ticket) => number | null;
type StageOverlap = KnownOverlap & { kind: 'writer' | 'review' | 'done' };
interface StageOverlaps {
  readonly waits: ReadonlyMap<string, StageOverlap>;
  readonly error?: string;
  readonly unavailable?: PathFailure;
}

function firstUnavailable(candidate: string, next: PathFailure, previous?: PathFailure): PathFailure {
  if (previous === undefined) return next;
  if (previous.error !== next.error) return next.error === undefined ? previous : next;
  if (next.unavailable === candidate) return next;
  return previous.unavailable === candidate || compareIds(previous.unavailable, next.unavailable) <= 0 ? previous : next;
}

const pathError = (failure: PathFailure): string => failure.error ?? unavailableEdits(failure.unavailable).error;

/** Live overlaps shared by start and plan admission. */
export function stageOverlaps(
  tickets: readonly Ticket[], startOf: StartOf, print: (ticket: Ticket) => Footprint, deps: Dependencies,
  baseError?: string,
) {
  const contenders = tickets.filter((t) => t.data.status === 'in_progress' || (
    t.data.status === 'done' && t.data.history.length > 0 && deps.unmerged.has(t.id) && dependencyBlockers(t, deps).length === 0
  ));
  const starts = new Map<Ticket, number | null>();
  const started = (ticket: Ticket) => {
    const saved = starts.get(ticket);
    if (saved !== undefined) return saved;
    const time = startOf(ticket);
    starts.set(ticket, time);
    return time;
  };
  return (ticket: Ticket, role: Role): StageOverlaps => {
    const waits = new Map<string, StageOverlap>();
    if (!changesFiles(role)) return { waits };
    if (baseError !== undefined) return { waits, error: baseError };
    let mine: Footprint | undefined;
    let error: string | undefined;
    let unavailable: PathFailure | undefined;
    for (const other of contenders) {
      const done = other.data.status === 'done';
      // A finished ticket's merge stage never waits for a done ticket, whose merge waits for it (PIP-060/R1).
      if (other.id === ticket.id || (done && (ticket.data.history.length === 0 || hasFinished(ticket.data)))) continue;
      const myStart = started(ticket);
      const theirStart = started(other);
      const order = myStart === null || theirStart === null ? null : compareStarts(theirStart, other.id, myStart, ticket.id);
      const kind = done ? 'done' : changesFiles(other.data.stage) ? 'writer' : 'review';
      if (order !== null && ((kind === 'done' && order <= 0) || (kind === 'review' && order >= 0))) continue;
      mine ??= print(ticket);
      const otherPrint = print(other);
      const dependency = dependencyConflict(mine, otherPrint);
      const overlap = dependency === null ? compareOverlap(mine, otherPrint) : { reason: dependency, unit: false };
      if (overlap === null) continue;
      if ('unavailable' in overlap) {
        unavailable = firstUnavailable(ticket.id, overlap, unavailable);
        continue;
      }
      if (order === null) {
        error ??= missingStartEvidence(theirStart === null ? other.id : ticket.id);
        continue;
      }
      const reason = kind === 'done' ? mergeDependencyReason(other.id) : overlap.reason;
      waits.set(other.id, { ...overlap, kind, reason });
    }
    return { waits, ...(error === undefined ? {} : { error }), ...(unavailable === undefined ? {} : { unavailable }) };
  };
}

export function admissionError({ waits, error, unavailable }: StageOverlaps): string | undefined {
  if (error !== undefined) return error;
  if (unavailable !== undefined && ![...waits.values()].some((wait) => wait.unit)) return pathError(unavailable);
  return undefined;
}

export function admissionOverlap({ waits, unavailable }: StageOverlaps) {
  const unit = unavailable === undefined ? undefined : [...waits].find(([, wait]) => wait.unit);
  return unit ?? waits.entries().next().value;
}

const mergeDependencyReason = (id: string) => `${id} is done; merge ticket/${id} first`;

export interface PlanEntry {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  /** Running: the stage in progress. Otherwise the next stage. */
  readonly stage: Role | null;
  /** 1 is now; null is a wait with no start wave yet. */
  readonly wave: number | null;
  /** The tickets it waits for, each with the reason. */
  readonly after: readonly TicketReason[];
}

export interface Plan {
  readonly spec: string;
  readonly running: readonly PlanEntry[];
  /** Free to start now, all at once. */
  readonly now: readonly PlanEntry[];
  /** Waiting for a ticket in an earlier wave, or for a dependency to be merged. */
  readonly later: readonly PlanEntry[];
  /** Waiting for a person: a gate blocker or a ticket blocked on one. */
  readonly blocked: readonly TicketReason[];
  /** Advice that changes no wave (R11): open, unstarted tickets of one type that could be combined. */
  readonly together: readonly PlanGroup[];
  readonly mergeNotes?: readonly TicketReason[];
}

export interface PlanGroup {
  /** In ID order. */
  readonly ids: readonly string[];
  readonly type: string;
  readonly module: string;
  readonly contract: string;
  /** Distinct scenarios their impact gives to re-verify. */
  readonly reach: number;
  readonly command: string;
}

interface PlanEvidence {
  readonly baseError?: string | undefined;
  readonly pathsFor: (ticket: Ticket) => PathEvidence;
  readonly conflictsFor?: (a: Ticket, b: Ticket) => ReturnType<TrialMerge>;
  readonly mergeOrder: (ticket: Ticket) => MergeOrder;
  readonly gateIndex: (ticket: Ticket, scope: RecordedScope | null) => UnitIndex;
  readonly routingBase?: (ticket: Ticket) => string | undefined;
  readonly overlapsFor?: (ticket: Ticket, role: Role) => StageOverlaps;
}

/** R11: a group re-verifies at most this many scenarios. */
const TOGETHER_MAX_REACH = 60;

interface Candidate {
  readonly ticket: Ticket;
  readonly modules: ReadonlySet<string>;
  /** The contracts (whole entities) its features read or write, widely used ones left out (R10). */
  readonly contracts: ReadonlySet<string>;
  readonly scenarios: ReadonlySet<string>;
}

/** R11: groups of tickets that could be combined, by first ID. `tickets` are open, unstarted, in Start now or Later. */
function groupTogether(spec: Spec, index: UnitIndex, tickets: readonly Ticket[], prints: ReadonlyMap<string, Footprint>): PlanGroup[] {
  const wide = new Map<string, boolean>();
  const isWide = (c: string): boolean => {
    let w = wide.get(c);
    if (w === undefined) wide.set(c, (w = widelyUsed(spec, c)));
    return w;
  };
  const infos: Candidate[] = [...tickets].sort((a, b) => compareIds(a.id, b.id)).map((ticket) => {
    const modules = new Set<string>();
    const contracts = new Set<string>();
    for (const f of spec.features) {
      if (!prints.get(ticket.id)?.features.has(f.id)) continue;
      modules.add(f.module);
      for (const r of readsOrWrites(f)) {
        const entity = parseContractRef(r).entity;
        if (!isWide(entity)) contracts.add(entity);
      }
    }
    // What `spec impact` gives the ticket to re-verify: the scenarios of its outer ring. A ticket
    // whose ring holds none re-verifies the features it works on.
    const impact = computeImpact(spec, index, ticket.id, ticket);
    const scenarios = new Set(impact.reverify.flatMap((it) => it.scenarios));
    if (scenarios.size === 0) for (const f of spec.features) if (impact.changed.includes(f.id)) for (const s of f.scenarios) scenarios.add(s.id);
    return { ticket, modules, contracts, scenarios };
  });
  const groups: { members: Candidate[]; module: string; contract: string; scenarios: Set<string> }[] = [];
  const grouped = new Set<string>();
  const first = (xs: Iterable<string>, order: (a: string, b: string) => number): string | undefined => [...xs].sort(order)[0];
  for (const me of infos) {
    const type = me.ticket.data.type;
    const union = (s: ReadonlySet<string>) => new Set([...s, ...me.scenarios]);
    const joined = groups.find((g) => g.members[0]?.ticket.data.type === type && me.modules.has(g.module) && me.contracts.has(g.contract) && union(g.scenarios).size <= TOGETHER_MAX_REACH);
    if (joined) {
      joined.members.push(me);
      joined.scenarios = union(joined.scenarios);
      grouped.add(me.ticket.id);
      continue;
    }
    for (const other of infos) {
      if (other === me) break;
      if (other.ticket.data.type !== type || grouped.has(other.ticket.id)) continue;
      const module = first([...me.modules].filter((m) => other.modules.has(m)), compareStrings);
      const contract = first([...me.contracts].filter((c) => other.contracts.has(c)), compareIds);
      const scenarios = union(other.scenarios);
      if (module === undefined || contract === undefined || scenarios.size > TOGETHER_MAX_REACH) continue;
      groups.push({ members: [other, me], module, contract, scenarios });
      grouped.add(other.ticket.id).add(me.ticket.id);
      break;
    }
  }
  return groups
    .map((g) => {
      const ids = g.members.map((m) => m.ticket.id);
      return { ids, type: g.members[0]?.ticket.data.type ?? '', module: g.module, contract: g.contract, reach: g.scenarios.size, command: `spec ticket combine ${ids.join(' ')}` };
    })
    .sort((a, b) => compareIds(a.ids[0] ?? '', b.ids[0] ?? ''));
}

/**
 * `only`: the tickets to plan, in the order asked (default: all tickets, by ID).
 * Running tickets are always shown; done tickets appear when held by merge order or missing evidence.
 */
export function buildPlan(
  spec: Spec, index: UnitIndex, set: TicketSet, deps: Dependencies,
  only: readonly string[] | null = null, startOf: StartOf = () => null,
  scopeFor?: (ticket: Ticket) => RecordedScope | null, evidence?: PlanEvidence,
): Plan {
  const byId = new Map(set.tickets.map((t) => [t.id, t]));
  const blocked: { id: string; reason: string }[] = [];
  const asked = only ?? set.tickets.map((t) => t.id);
  const mergeWaits = new Map<string, readonly TicketReason[]>();
  const mergeNotes: TicketReason[] = [];
  const requested = new Set(asked);
  const mergeTickets = [...set.tickets, ...(set.unreadableTiming ?? [])];
  const recordedScopes = new Map<Ticket, RecordedScope | null>();
  const recorded = (t: Ticket) => {
    const existing = recordedScopes.get(t);
    if (existing !== undefined) return existing;
    const scope = scopeFor?.(t) ?? null;
    recordedScopes.set(t, scope);
    return scope;
  };
  const footprints = new Map<Ticket, Footprint>();
  const print = (t: Ticket): Footprint => {
    const existing = footprints.get(t);
    if (existing) return existing;
    const made = directFootprint(t, recorded(t), evidence === undefined ? undefined : () => evidence.pathsFor(t),
      (other) => evidence?.conflictsFor?.(t, other) ?? null);
    footprints.set(t, made);
    return made;
  };
  const stageDependencies = new Map<Ticket, ReadonlyMap<string, string | undefined>>();
  const dependsOn = (t: Ticket) => {
    const saved = stageDependencies.get(t);
    if (saved !== undefined) return saved;
    const waits = new Map<string, string | undefined>(t.data.depends_on.map((id) => [id, undefined]));
    for (const [id, reason] of introductionWaits(deps.introductions?.(t))) waits.set(id, reason);
    stageDependencies.set(t, waits);
    return waits;
  };
  const gateFor = (t: Ticket) => {
    const newScope = [...t.data.touches, ...t.data.violates].some((id) => !index.byId.has(id));
    const gateIndex = newScope ? evidence?.gateIndex(t, recorded(t)) ?? index : index;
    return gateTicket(spec, gateIndex, t.id, t, set.findings.filter((f) => f.file === t.file), deps, (other) => recorded(other)?.memberOnlyContracts);
  };
  for (const id of asked) if (!byId.has(id)) blocked.push({ id, reason: `${id} is not a ticket` });
  for (const t of set.tickets) {
    if (t.data.status !== 'done' || !deps.unmerged.has(t.id)) continue;
    const order = evidence?.mergeOrder(t);
    if (!order) continue;
    if ('error' in order) {
      if (requested.has(t.id)) blocked.push({ id: t.id, reason: order.error });
      continue;
    }
    for (const note of order.notes) {
      if (requested.has(t.id) || requested.has(note.earlier)) mergeNotes.push({ id: t.id, reason: note.reason });
    }
    if (!requested.has(t.id)) continue;
    const invalid = order.dependencies.find((b) => b.kind !== 'dependency');
    if (invalid) {
      blocked.push({ id: t.id, reason: invalid.text });
      continue;
    }
    const waits = [
      ...order.dependencies.map((b) => ({ id: b.id, reason: b.text })),
      ...order.after.map(({ id, edit }) => ({ id, reason: `merge after ${id}: both change ${edit}` })),
    ];
    if (waits.length > 0) mergeWaits.set(t.id, waits);
  }

  const running = mergeTickets.filter((t) => t.data.status === 'in_progress');
  const overlaps = stageOverlaps(mergeTickets, startOf, print, deps, evidence?.baseError);
  const nextFor = (ticket: Ticket) => {
    const { type, history, questions, lane } = ticket.data;
    return nextStage(type, history, questions, lane, evidence?.routingBase?.(ticket));
  };
  const liveOverlaps = new Map<string, StageOverlaps>();
  const candidates: Ticket[] = [];
  const stageOf = new Map<string, Role | null>();
  for (const id of asked) {
    const t = byId.get(id);
    if (!t || t.data.status === 'done' || t.data.status === 'absorbed' || t.data.status === 'in_progress') continue;
    const gate = gateFor(t);
    const human = gate.blockers.find((b) => b.kind !== 'dependency');
    const next = nextFor(t);
    if (human) blocked.push({ id, reason: `${human.kind} ${human.id}: ${human.text}` });
    else if ('blocked' in next) blocked.push({ id, reason: next.blocked });
    else if ('stage' in next) {
      const live = evidence?.overlapsFor?.(t, next.stage) ?? overlaps(t, next.stage);
      if (live.error !== undefined && (gate.ready || evidence?.baseError !== undefined)) blocked.push({ id, reason: live.error });
      else {
        liveOverlaps.set(id, live);
        candidates.push(t);
        stageOf.set(id, next.stage);
      }
    }
  }

  // In flight (R8): a branch holding a recorded stage not merged into the base branch, whatever the
  // status. One that is not a candidate (blocked, or not asked for) still holds its place in wave 1.
  const inFlight = (t: Ticket): boolean => t.data.status !== 'done' && t.data.status !== 'absorbed' && t.data.status !== 'in_progress' && t.data.history.length > 0 && deps.unmerged.has(t.id);
  const held = set.tickets.filter((t) => inFlight(t) && !candidates.includes(t));
  const heldIds = new Set(held.map((t) => t.id));
  const idleOutsidePlan = new Set(held.filter((t) => !requested.has(t.id)
    && !gateFor(t).blockers.some((b) => b.kind !== 'dependency')
    && !('blocked' in nextFor(t))).map((t) => t.id));

  // Order: running first, then dependencies before their dependents, then tickets in
  // flight, then as asked.
  const order: Ticket[] = [...running];
  const heldMerges = set.tickets.filter((t) => mergeWaits.has(t.id));
  const pending = [...held, ...candidates.filter(inFlight), ...heldMerges, ...candidates.filter((t) => !inFlight(t))];
  while (pending.length > 0) {
    const waitsFor = (t: Ticket) => [...dependsOn(t).keys(), ...(mergeWaits.get(t.id) ?? []).map(({ id }) => id),
      ...[...(liveOverlaps.get(t.id)?.waits ?? [])].filter(([, wait]) => wait.kind === 'done').map(([id]) => id)];
    const i = pending.findIndex((t) => waitsFor(t).every((d) => !pending.some((p) => p.id === d)));
    // A dependency cycle: lint reports it; the plan keeps the asked order.
    const [t] = pending.splice(i < 0 ? 0 : i, 1);
    if (t) order.push(t);
  }

  // First fit, in priority order: each ticket takes the earliest wave in which nothing it conflicts
  // with runs, and comes after every ticket it depends on. Independent work starts at
  // once; when two tickets conflict, the one asked first (or with the lower ID) goes first.
  const waitFor = (t: Ticket, other: Ticket): Overlap | null => {
    const dependencies = dependsOn(t);
    if (dependencies.has(other.id) && !deps.landed.has(other.id)) {
      return { reason: dependencies.get(other.id) ?? `${t.id} depends on ${other.id}`, unit: false };
    }
    if (other.data.status === 'done' || !changesFiles(stageOf.get(t.id) ?? t.data.stage)) return null;
    if (other.data.status === 'in_progress') {
      return liveOverlaps.get(t.id)?.waits.get(other.id) ?? null;
    }
    if (t.data.history.length > 0 && idleOutsidePlan.has(other.id)) return null;
    return dependsOn(other).has(t.id) ? null : compareOverlap(print(t), print(other));
  };
  const wave = new Map<string, number | null>();
  const hidden = new Map<string, number>();
  const planned = new Set(order.map((ticket) => ticket.id));
  const outside = new Map<string, { id: string; reason: string }[]>();
  const blockedIds = new Set(blocked.map((b) => b.id));
  /** Tickets that wait for a person through a dependency (R7). */
  const viaDependency = new Set<string>();
  for (const t of order) {
    if (t.data.status === 'in_progress' || heldIds.has(t.id)) {
      wave.set(t.id, 1);
      continue;
    }
    const predecessors = mergeWaits.get(t.id);
    if (predecessors) {
      // A held merge occupies a later wave but is never a stage candidate.
      const listed = predecessors.map(({ id }) => wave.get(id) ?? hidden.get(id) ?? 1).filter(Number.isFinite);
      wave.set(t.id, Math.max(2, ...listed.map((w) => w + 1)));
      outside.set(t.id, [...predecessors]);
      continue;
    }
    let min = 1;
    const ext: { id: string; reason: string }[] = [];
    const indefinite: { id: string; reason: string }[] = [];
    for (const [dep, citationWait] of dependsOn(t)) {
      if (deps.landed.has(dep)) continue;
      const placed = wave.get(dep);
      const st = byId.get(dep)?.data.status;
      if (blockedIds.has(dep) || (placed === undefined && st === 'blocked')) {
        // An in-flight ticket can hold a wave for overlaps even though its dependencies still wait.
        blocked.push({ id: t.id, reason: `waits for ${dep}, which needs a person` });
        viaDependency.add(t.id);
        min = Number.POSITIVE_INFINITY;
      } else if (placed === null) {
        indefinite.push({ id: dep, reason: citationWait ?? `${t.id} depends on ${dep}` });
        min = Math.max(min, (hidden.get(dep) ?? 1) + 1);
      } else if (placed !== undefined) {
        if (!Number.isFinite(placed)) {
          blocked.push({ id: t.id, reason: `waits for ${dep}, which waits for a person` });
          viaDependency.add(t.id);
        }
        min = Math.max(min, placed + 1);
      } else if (st !== undefined) {
        const reason = citationWait ?? (st === 'done' ? mergeDependencyReason(dep)
          : planned.has(dep) ? `${t.id} depends on ${dep}`
            : `${t.id} depends on ${dep}, which is not in this plan (${st.replace('_', ' ')})`);
        ext.push({ id: dep, reason });
        min = Math.max(min, 2);
      }
    }
    const live = liveOverlaps.get(t.id);
    for (const [id, wait] of live?.waits ?? []) {
      if (wait.kind !== 'done') continue;
      if (!dependsOn(t).get(id)) ext.push({ id, reason: wait.reason });
      min = Math.max(min, (wave.get(id) ?? hidden.get(id) ?? 1) + 1);
    }
    const mine: (KnownOverlap & { id: string })[] = [];
    const unavailablePeers: (PathFailure & { id: string })[] = [];
    for (const other of order) {
      if (other.id === t.id || !wave.has(other.id)) continue;
      if (blockedIds.has(other.id) && !inFlight(other)) continue;
      const why = waitFor(t, other);
      if (why === null) continue;
      if ('unavailable' in why) {
        unavailablePeers.push({ id: other.id, ...why });
        continue;
      }
      const wait = { id: other.id, reason: why.reason };
      mine.push({ ...wait, unit: why.unit });
      const liveWait = live?.waits.get(other.id);
      if (liveWait?.kind === 'review' || (wave.get(other.id) === null && inFlight(other))) indefinite.push(wait);
      if (liveWait?.kind === 'review' || liveWait?.kind === 'writer' || wave.get(other.id) === null) {
        min = Math.max(min, (wave.get(other.id) ?? hidden.get(other.id) ?? 1) + 1);
      }
    }
    // R8: a ticket with no recorded stage takes a wave later than a conflicting ticket in flight, even
    // when a running ticket or a dependency holds that one back from wave 1; a dependency of the one in
    // flight is exempt, and so are running tickets and tickets in flight, which keep the R5 order.
    if (t.data.history.length === 0) {
      for (const c of mine) {
        const other = byId.get(c.id);
        const placed = wave.get(c.id);
        if (!other || placed == null || !Number.isFinite(placed) || !inFlight(other) || dependsOn(other).has(t.id)) continue;
        min = Math.max(min, placed + 1);
      }
    }
    let w = min;
    while (Number.isFinite(w) && mine.some((c) => wave.get(c.id) === w)) w++;
    // R7: a conflict with a ticket ahead that waits for a person through a dependency holds it too.
    const stuck = mine.find((c) => viaDependency.has(c.id));
    if (stuck && Number.isFinite(w)) {
      blocked.push({ id: t.id, reason: `waits for ${stuck.id}, which waits for a person` });
      w = Number.POSITIVE_INFINITY;
    }
    if (Number.isFinite(w)) {
      const couldHoldWave = ({ id }: { id: string }) => {
        const placed = wave.get(id);
        const other = byId.get(id);
        return placed === null || (placed !== undefined && placed <= w) || viaDependency.has(id)
          || (t.data.history.length === 0 && other !== undefined && inFlight(other));
      };
      const unitWait = [...(live?.waits.values() ?? [])].some((wait) => wait.unit)
        || mine.some((wait) => wait.unit && couldHoldWave(wait));
      let unavailable = live?.unavailable;
      if (!unitWait) {
        for (const peer of unavailablePeers.filter(couldHoldWave)) {
          unavailable = firstUnavailable(t.id, peer, unavailable);
        }
        if (unavailable !== undefined) {
          blocked.push({ id: t.id, reason: pathError(unavailable) });
          blockedIds.add(t.id);
          wave.set(t.id, inFlight(t) ? 1 : Number.POSITIVE_INFINITY);
          continue;
        }
      }
    }
    const waits = new Set([...ext, ...mine, ...indefinite].map(({ id }) => id));
    const hide = Number.isFinite(w) && indefinite.length > 0 && waits.size === 1;
    if (hide) hidden.set(t.id, w);
    wave.set(t.id, hide ? null : w);
    outside.set(t.id, [...new Map([...ext, ...indefinite].map((item) => [item.id, item])).values()]);
  }
  // Each ticket waits for what it conflicts with in an earlier wave, whichever was placed first.
  const after = new Map<string, { id: string; reason: string }[]>();
  for (const t of order) {
    const ext = outside.get(t.id) ?? [];
    if (mergeWaits.has(t.id)) {
      after.set(t.id, ext);
      continue;
    }
    const w = wave.get(t.id) ?? Number.POSITIVE_INFINITY;
    const earlier = order.filter((o) => o.id !== t.id && (wave.get(o.id) ?? Number.POSITIVE_INFINITY) < w).flatMap((o) => {
      const why = waitFor(t, o);
      return why === null || 'unavailable' in why ? [] : [{ id: o.id, reason: why.reason }];
    });
    after.set(t.id, [...ext, ...earlier.filter((item) => !ext.some((e) => e.id === item.id))]);
  }

  const cycles = new Map<string, boolean>();
  const cyclic = (id: string): boolean => {
    const seen = cycles.get(id);
    if (seen !== undefined) return seen;
    cycles.set(id, true); // Revisiting a ticket on this route closes a cycle.
    const cycle = (after.get(id) ?? []).some((wait) => cyclic(wait.id));
    cycles.set(id, cycle);
    return cycle;
  };
  const entry = (t: Ticket): PlanEntry => ({
    id: t.id,
    type: t.data.type,
    title: t.data.title,
    stage: t.data.status === 'in_progress' ? t.data.stage : (stageOf.get(t.id) ?? null),
    wave: wave.get(t.id) === null || cyclic(t.id) ? null : (wave.get(t.id) ?? 1),
    after: after.get(t.id) ?? [],
  });
  const byWave = (a: PlanEntry, b: PlanEntry) =>
    (a.wave ?? Number.POSITIVE_INFINITY) - (b.wave ?? Number.POSITIVE_INFINITY) || compareIds(a.id, b.id);
  const waiting = candidates.filter((t) => !blockedIds.has(t.id) && wave.get(t.id) !== Number.POSITIVE_INFINITY);
  const unstarted = waiting.filter((t) => t.data.status === 'open' && t.data.history.length === 0);
  const together = groupTogether(spec, index, unstarted, new Map(unstarted.map((t) => [t.id, print(t)])));
  return {
    spec: spec.version,
    running: running.map(entry).sort(byWave),
    now: waiting.filter((t) => wave.get(t.id) === 1).map(entry).sort(byWave),
    later: [...waiting.filter((t) => wave.get(t.id) !== 1), ...heldMerges].map(entry).sort(byWave),
    blocked: [...new Map(blocked.reverse().map((b) => [b.id, b])).values()].sort((a, b) => compareIds(a.id, b.id)),
    together,
    ...(mergeNotes.length === 0 ? {} : { mergeNotes }),
  };
}

export function renderPlan(p: Plan): string {
  const line = (e: PlanEntry, what: string) => `- ${e.id} ${e.type} · ${what} · ${e.title}`;
  const out = [`# Plan · ${p.spec}`, ''];
  out.push(`## Running (${p.running.length})`, ...(p.running.length === 0 ? ['None'] : p.running.map((e) => line(e, `stage ${e.stage ?? '?'}`))), '');
  out.push(`## Start now, in parallel (${p.now.length})`, ...(p.now.length === 0 ? ['None'] : p.now.map((e) => line(e, `next ${e.stage ?? '?'}`))), '');
  out.push(`## Later (${p.later.length})`);
  if (p.later.length === 0) out.push('None');
  for (const e of p.later) {
    const when = e.wave === null ? 'waiting' : `wave ${e.wave}`;
    out.push(line(e, e.stage === null ? when : `${when}, next ${e.stage}`));
    for (const a of e.after) out.push(`  after ${a.id}: ${a.reason}`);
  }
  if (p.mergeNotes !== undefined) out.push('', '## Merge order', ...p.mergeNotes.map(({ reason }) => `- ${reason}`));
  out.push('', `## Could run together (${p.together.length})`);
  if (p.together.length === 0) out.push('None');
  for (const g of p.together) out.push(`- ${g.ids.join(' + ')} · ${g.type} · module ${g.module}, contract ${g.contract} · re-verify ${g.reach} scenarios · ${g.command}`);
  out.push('', `## Needs a person (${p.blocked.length})`, ...(p.blocked.length === 0 ? ['None'] : p.blocked.map((b) => `- ${b.id}: ${b.reason}`)), '');
  return `${out.join('\n')}\n`;
}
