// `spec plan`: which tickets can run at the same time. Two tickets must not run in parallel when
// one depends on the other: explicitly (`depends_on`), or through the spec, when a proposal's blast
// radius reaches what the other works on, or both change the same unit. Touching the same
// feature, and so the same files, is fine: merging resolves that.
import { type Dependencies, dependencyBlockers, gateTicket } from './gate';
import { classifyId, compareIds, compareStrings, idsInText, parseContractRef, refsMatch } from './ids';
import { computeImpact } from './impact';
import { allocationScope } from './spec-additions';
import type { Feature, Spec, Ticket, TicketSet } from './model';
import { changesFiles, compareStarts, missingStartEvidence, nextStage } from './pipeline';
import type { MergeOrder, TicketReason } from './merge-order';
import type { Role } from './schemas';
import { isContractRef, owningFeature, ticketScope } from './scope';
import type { UnitIndex } from './units';

interface Footprint {
  readonly ticket: Ticket;
  /** Features the ticket works on. */
  readonly features: ReadonlySet<string>;
  /** Units other than features it names in touches, violates or changed. */
  readonly units: readonly string[];
  /** Proposals only: everything their change reaches beyond themselves, with how. */
  readonly radius: ReadonlyMap<string, string>;
  /** Numbered units edited in each feature when a proposal's committed diff is readable. */
  readonly numbered: ReadonlyMap<string, ReadonlySet<string>> | null;
  readonly added: ReadonlySet<string> | undefined;
  readonly radiusNumbered: ReadonlyMap<string, ReadonlySet<string> | null>;
  readonly edits: ReadonlySet<string>;
  readonly featureEdits: ReadonlySet<string>;
  readonly unitTexts: ReadonlyMap<string, string> | null;
  /** Existing contracts or members that also reach new uses in another branch's numbered edits. */
  readonly editedRefs: readonly string[];
}

export interface RecordedScope {
  readonly units: readonly string[];
  readonly added: ReadonlySet<string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly numbered: ReadonlyMap<string, ReadonlySet<string>>;
  readonly memberOnlyContracts?: ReadonlySet<string>;
}

/** Units that other features see: a change to one reaches whatever uses it. */
const SHARED = new Set(['contract', 'field', 'invariant', 'decision', 'screen']);

export function footprint(spec: Spec, index: UnitIndex, ticket: Ticket, recorded?: RecordedScope | null): Footprint {
  // R9: until a proposal's spec-writer stage is recorded, its footprint is what it touches and
  // violates, with no widening through the contracts its features read or write; `changed` joins
  // once that stage is recorded.
  const unspecced = ticket.data.type === 'proposal' && !ticket.data.history.some((h) => h.role === 'spec-writer');
  const scope = ticketScope(unspecced ? { ...ticket.data, changed: [] } : ticket.data);
  const features = new Set(scope.features);
  const radius = new Map<string, string>();
  const declaredNumbers = new Map<string, Set<string>>();
  if (ticket.data.type !== 'proposal') {
    for (const id of [...ticket.data.touches, ...ticket.data.violates]) {
      const kind = classifyId(id);
      if (kind === 'scenario' || kind === 'rule') {
        const feature = id.split('/')[0] ?? '';
        if (!declaredNumbers.has(feature)) declaredNumbers.set(feature, new Set());
        declaredNumbers.get(feature)?.add(id);
      }
    }
  }
  const numbered = recorded ? new Map<string, ReadonlySet<string>>([
    ...ticket.data.changed.filter((id) => classifyId(id) === 'feature' && ![...ticket.data.touches, ...ticket.data.violates]
      .some((declared) => owningFeature(declared) === id)).map((id) => [id, new Set<string>()] as const),
    ...recorded.numbered,
  ]) : ticket.data.type === 'proposal' ? null : declaredNumbers;
  if (recorded && numbered) {
    for (const id of recorded.numbered.keys()) features.add(id);
    for (const id of features) {
      const declared = [...ticket.data.touches, ...ticket.data.violates].filter((unit) => owningFeature(unit) === id && unit !== id);
      if (declared.length > 0) numbered.set(id, new Set([...(numbered.get(id) ?? []), ...declared]));
    }
  }
  const radiusNumbered = new Map<string, Set<string> | null>();
  const editedRefs: string[] = [];
  const units = recorded
    ? [...new Set([
      ...recorded.units,
      ...ticket.data.touches.filter(isContractRef).map((ref) => {
        const entity = parseContractRef(ref).entity;
        return recorded.units.some((u) => isContractRef(u) && parseContractRef(u).entity === entity) ? null : entity;
      }).filter((u): u is string => u !== null),
      ...ticket.data.violates.filter(isContractRef).map((ref) => {
        const entity = parseContractRef(ref).entity;
        return recorded.units.some((u) => isContractRef(u) && parseContractRef(u).entity === entity) ? null : entity;
      }).filter((u): u is string => u !== null),
      ...ticket.data.touches.filter((u) => !isContractRef(u) && classifyId(u) !== 'feature'),
      ...ticket.data.violates.filter((u) => !isContractRef(u) && classifyId(u) !== 'feature'),
    ])]
    : [...scope.units];
  const featureEdits = new Set(recorded === null && ticket.data.type === 'proposal' && !unspecced
    ? features : (recorded?.units ?? []).filter((u) => classifyId(u) === 'feature'));
  for (const id of featureEdits) features.add(id);
  // Without a readable proposal diff, member scope from either declarations or changed is whole-contract.
  const workUnits = recorded && ticket.data.type === 'proposal'
    ? units
    : [...new Set(units.map((u) => classifyId(u) === 'field' ? parseContractRef(u).entity : u))];
  // Bugs and tasks do not change what the spec says, so they reach nothing another ticket reads.
  // A proposal reaches other features only through the shared units it changes: features connect
  // through contracts, so a change inside a feature stops at its contracts (impact.ts, D7). Its
  // reach includes its own features that produce what it changes: another ticket working on one
  // of them builds on the shape that is changing.
  if (ticket.data.type === 'proposal') {
    for (const u of workUnits) {
      const kind = classifyId(u);
      if (!SHARED.has(kind ?? '')) continue;
      const addition = recorded?.added.has(u) === true;
      if (addition && (kind === 'invariant' || kind === 'decision')) continue;
      const addedMember = kind === 'field' && addition;
      const contract = kind === 'field' || kind === 'contract';
      if (contract && !addedMember && (recorded ? recorded.units.includes(u) : !unspecced)) editedRefs.push(u);
      const impactRef = addedMember ? parseContractRef(u).entity : u;
      const impact = computeImpact(spec, index, impactRef, null);
      const wholeUsers = addedMember ? new Set(index.links.filter((link) => link.to === impactRef)
        .map((link) => owningFeature(link.from) ?? link.from)) : null;
      for (const item of [...impact.mustChange, ...impact.reverify]) {
        if (wholeUsers && !wholeUsers.has(item.id)) continue;
        const target = index.byId.get(item.id);
        const feature = target?.type === 'feature' ? target : undefined;
        if (!radius.has(item.id)) radius.set(item.id, `${item.via[0] ?? ''} ← ${u}`);
        if (!feature) continue;
        const prior = radiusNumbered.get(item.id);
        if (!contract) {
          radiusNumbered.set(item.id, null);
          continue;
        }
        if (prior === null) continue;
        const reached = prior ?? new Set<string>();
        const citesRef = (id: string) => addedMember ? id === impactRef : same(u, id);
        const mentions = (text: string) => idsInText(text).some(citesRef);
        const matchingScenarios = feature.scenarios.filter((scenario) => scenario.cites.some((cite) => citesRef(cite.id))
          || scenario.steps.some((step) => mentions(step.text)));
        for (const scenario of matchingScenarios.length > 0 ? matchingScenarios : feature.scenarios) {
          reached.add(scenario.id);
          for (const cite of scenario.cites) if (classifyId(cite.id) === 'rule') reached.add(cite.id);
        }
        for (const rule of feature.rules) {
          if (rule.cites.some((cite) => citesRef(cite.id)) || mentions(rule.text)) reached.add(rule.id);
        }
        radiusNumbered.set(item.id, reached);
      }
    }
  }
  return { ticket, features, units: workUnits.filter((u) => classifyId(u) !== 'feature'), radius, numbered, added: recorded?.added, radiusNumbered, edits: new Set(recorded?.units ?? (!unspecced && ticket.data.type === 'proposal' ? workUnits.filter(isContractRef) : [])), featureEdits, unitTexts: recorded?.texts ?? null, editedRefs };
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

function matchWork(a: Footprint, b: Footprint, u: string, v: string): boolean {
  return same(u, v) && (u !== v || !independent(a, b, u))
    && (SHARED.has(classifyId(u) ?? '') || a.edits.has(u) || b.edits.has(v));
}

function proposalConflict(a: Footprint, b: Footprint): string | null {
  if (a.ticket.data.type !== 'proposal' || b.ticket.data.type !== 'proposal') return null;
  const direct = a.units.flatMap((u) => b.units.filter((v) => matchWork(a, b, u, v)).map((v) => ({ u, v })))
    .sort((x, y) => Number(parseContractRef(x.u).field === null) - Number(parseContractRef(y.u).field === null))[0];
  if (direct) {
    const ref = parseContractRef(direct.u).field !== null ? direct.u : direct.v;
    if (!a.edits.has(direct.u) && !b.edits.has(direct.v)) return `both name ${ref}`;
    return `both change ${ref}`;
  }
  for (const feature of a.features) {
    if (!b.features.has(feature) || independent(a, b, feature)) continue;
    if (a.featureEdits.has(feature) || b.featureEdits.has(feature)) return `both change ${feature}`;
    const ae = a.numbered?.get(feature);
    const be = b.numbered?.get(feature);
    if (!ae || !be) continue;
    const edited = [...ae].find((id) => be.has(id) && !independent(a, b, id) && (a.edits.has(id) || b.edits.has(id)));
    if (edited !== undefined) return `both change ${edited}`;
  }
  return null;
}

/** Why `a` and `b` must not run at the same time, or null when they may. */
export function conflict(a: Footprint, b: Footprint, includeDependencies = true): string | null {
  const ad = a.ticket.data;
  const bd = b.ticket.data;
  if (includeDependencies && ad.depends_on.includes(b.ticket.id)) return `${a.ticket.id} depends on ${b.ticket.id}`;
  if (includeDependencies && bd.depends_on.includes(a.ticket.id)) return `${b.ticket.id} depends on ${a.ticket.id}`;
  const proposal = proposalConflict(a, b);
  if (proposal !== null) return proposal;
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (x.ticket.data.type !== 'proposal') continue;
    const reaches = (unit: string, via: string) => `${y.ticket.id} works on ${unit}, which ${x.ticket.id} reaches (${via})`;
    for (const f of y.features) {
      if (x.featureEdits.has(f) && !independent(x, y, f)) return reaches(f, `${f} was edited as a whole feature`);
      const via = x.radius.get(f);
      const reached = x.radiusNumbered.get(f);
      const otherEdits = y.numbered?.get(f);
      if (via !== undefined && (!reached?.size || otherEdits === undefined || [...otherEdits].some((id) => reached.has(id)))) {
        return reaches(f, via);
      }
      // A branch can introduce the feature's first use of an edited member.
      for (const id of otherEdits ?? []) {
        const kind = classifyId(id);
        if ((kind !== 'scenario' && kind !== 'rule') || x.editedRefs.length === 0) continue;
        const cites = idsInText(y.unitTexts?.get(id) ?? '');
        const ref = x.editedRefs.find((ref) => cites.some((cite) => same(ref, cite)));
        if (ref !== undefined) return reaches(f, `${id} reads ${ref}`);
      }
    }
    for (const u of y.units) {
      for (const [r, via] of x.radius) if (same(r, u) && (r !== u || !independent(x, y, u))) return reaches(u, via);
      const direct = x.units.find((v) => matchWork(x, y, v, u));
      if (direct !== undefined) {
        const ref = parseContractRef(direct).field !== null ? direct : parseContractRef(u).field !== null ? u : direct;
        return x.edits.has(direct) || y.edits.has(u) ? `both change ${ref}` : `both name ${ref}`;
      }
    }
  }
  return null;
}

type StartOf = (ticket: Ticket) => number | null;
export type StageOverlap = { kind: 'writer' | 'review' | 'done' | 'evidence'; reason: string };

/** Live overlaps shared by start and plan admission. */
export function stageOverlaps(
  tickets: readonly Ticket[], startOf: StartOf, print: (ticket: Ticket) => Footprint, deps: Dependencies,
) {
  const contenders = tickets.filter((t) => t.data.status === 'in_progress' || (
    t.data.status === 'done' && t.data.history.length > 0 && deps.unmerged.has(t.id) && dependencyBlockers(t, deps).length === 0
  ));
  return (ticket: Ticket, role: Role): ReadonlyMap<string, StageOverlap> => {
    const waits = new Map<string, StageOverlap>();
    if (!changesFiles(role)) return waits;
    let mine: Footprint | undefined;
    for (const other of contenders) {
      const done = other.data.status === 'done';
      if (other.id === ticket.id || (done && ticket.data.history.length === 0)) continue;
      mine ??= print(ticket);
      const reason = conflict(mine, print(other));
      if (reason === null) continue;
      const myStart = startOf(ticket);
      const theirStart = startOf(other);
      if (myStart === null || theirStart === null) {
        waits.set(other.id, { kind: 'evidence', reason: missingStartEvidence(theirStart === null ? other.id : ticket.id) });
        continue;
      }
      const order = compareStarts(theirStart, other.id, myStart, ticket.id);
      if (done) {
        if (order > 0) waits.set(other.id, { kind: 'done', reason: mergeDependencyReason(other.id) });
      } else if (changesFiles(other.data.stage)) waits.set(other.id, { kind: 'writer', reason });
      else if (order < 0) waits.set(other.id, { kind: 'review', reason });
    }
    return waits;
  };
}

/** Missing evidence overrides an overlap wait; otherwise admission names the first blocker. */
export function admissionOverlap(waits: ReadonlyMap<string, StageOverlap>) {
  return [...waits].find(([, wait]) => wait.kind === 'evidence') ?? waits.entries().next().value;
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
  readonly mergeOrder: (ticket: Ticket, includeNotes: boolean) => MergeOrder;
  readonly gateIndex: (ticket: Ticket, scope: RecordedScope | null) => UnitIndex;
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
    const made = footprint(spec, index, t, recorded(t));
    footprints.set(t, made);
    return made;
  };
  const gateFor = (t: Ticket) => {
    const newScope = [...t.data.touches, ...t.data.violates].some((id) => !index.byId.has(id));
    const gateIndex = newScope ? evidence?.gateIndex(t, recorded(t)) ?? index : index;
    return gateTicket(spec, gateIndex, t.id, t, set.findings.filter((f) => f.file === t.file), deps, (other) => recorded(other)?.memberOnlyContracts);
  };
  for (const id of asked) if (!byId.has(id)) blocked.push({ id, reason: `${id} is not a ticket` });
  for (const t of set.tickets) {
    if (t.data.status !== 'done' || !deps.unmerged.has(t.id)) continue;
    const order = evidence?.mergeOrder(t, true);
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
  const overlaps = stageOverlaps(mergeTickets, startOf, print, deps);
  const liveWaits = new Map<string, ReadonlyMap<string, StageOverlap>>();
  const candidates: Ticket[] = [];
  const stageOf = new Map<string, Role | null>();
  for (const id of asked) {
    const t = byId.get(id);
    if (!t || t.data.status === 'done' || t.data.status === 'absorbed' || t.data.status === 'in_progress') continue;
    const gate = gateFor(t);
    const human = gate.blockers.find((b) => b.kind !== 'dependency');
    const next = nextStage(t.data.type, t.data.history, t.data.questions, t.data.lane);
    if (human) blocked.push({ id, reason: `${human.kind} ${human.id}: ${human.text}` });
    else if ('blocked' in next) blocked.push({ id, reason: next.blocked });
    else if ('stage' in next) {
      const waits = overlaps(t, next.stage);
      const hold = admissionOverlap(waits)?.[1];
      if (gate.ready && hold?.kind === 'evidence') blocked.push({ id, reason: hold.reason });
      else {
        liveWaits.set(id, waits);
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
    && !('blocked' in nextStage(t.data.type, t.data.history, t.data.questions, t.data.lane))).map((t) => t.id));

  // Order: running first, then explicit dependencies before their dependents, then tickets in
  // flight, then as asked.
  const order: Ticket[] = [...running];
  const heldMerges = set.tickets.filter((t) => mergeWaits.has(t.id));
  const pending = [...held, ...candidates.filter(inFlight), ...heldMerges, ...candidates.filter((t) => !inFlight(t))];
  while (pending.length > 0) {
    const waitsFor = (t: Ticket) => [...t.data.depends_on, ...(mergeWaits.get(t.id) ?? []).map(({ id }) => id),
      ...[...(liveWaits.get(t.id) ?? [])].filter(([, wait]) => wait.kind === 'done').map(([id]) => id)];
    const i = pending.findIndex((t) => waitsFor(t).every((d) => !pending.some((p) => p.id === d)));
    // A dependency cycle: lint reports it; the plan keeps the asked order.
    const [t] = pending.splice(i < 0 ? 0 : i, 1);
    if (t) order.push(t);
  }

  // First fit, in priority order: each ticket takes the earliest wave in which nothing it conflicts
  // with runs, and comes after every ticket it explicitly depends on. Independent work starts at
  // once; when two tickets conflict, the one asked first (or with the lower ID) goes first.
  const waitFor = (t: Ticket, other: Ticket): string | null => {
    if (t.data.depends_on.includes(other.id) && !deps.landed.has(other.id)) return `${t.id} depends on ${other.id}`;
    if (other.data.status === 'done' || !changesFiles(stageOf.get(t.id) ?? t.data.stage)) return null;
    if (other.data.status === 'in_progress') {
      const wait = liveWaits.get(t.id)?.get(other.id);
      return wait?.kind === 'writer' || wait?.kind === 'review' ? wait.reason : null;
    }
    if (t.data.history.length > 0 && idleOutsidePlan.has(other.id)) return null;
    return other.data.depends_on.includes(t.id) ? null : conflict(print(t), print(other));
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
    for (const dep of t.data.depends_on) {
      if (deps.landed.has(dep)) continue;
      const placed = wave.get(dep);
      const st = byId.get(dep)?.data.status;
      if (blockedIds.has(dep) || (placed === undefined && st === 'blocked')) {
        // An in-flight ticket can hold a wave for overlaps even though its dependencies still wait.
        blocked.push({ id: t.id, reason: `waits for ${dep}, which needs a person` });
        viaDependency.add(t.id);
        min = Number.POSITIVE_INFINITY;
      } else if (placed === null) {
        indefinite.push({ id: dep, reason: `${t.id} depends on ${dep}` });
        min = Math.max(min, (hidden.get(dep) ?? 1) + 1);
      } else if (placed !== undefined) {
        if (!Number.isFinite(placed)) {
          blocked.push({ id: t.id, reason: `waits for ${dep}, which waits for a person` });
          viaDependency.add(t.id);
        }
        min = Math.max(min, placed + 1);
      } else if (st !== undefined) {
        const reason = st === 'done' ? mergeDependencyReason(dep)
          : planned.has(dep) ? `${t.id} depends on ${dep}`
            : `${t.id} depends on ${dep}, which is not in this plan (${st.replace('_', ' ')})`;
        ext.push({ id: dep, reason });
        min = Math.max(min, 2);
      }
    }
    for (const [id, wait] of liveWaits.get(t.id) ?? []) {
      if (wait.kind !== 'done') continue;
      ext.push({ id, reason: wait.reason });
      min = Math.max(min, (wave.get(id) ?? hidden.get(id) ?? 1) + 1);
    }
    const mine: { id: string; reason: string }[] = [];
    for (const other of order) {
      if (other.id === t.id || !wave.has(other.id)) continue;
      const why = waitFor(t, other);
      if (why !== null) {
        const wait = { id: other.id, reason: why };
        mine.push(wait);
        const live = liveWaits.get(t.id)?.get(other.id);
        if (live?.kind === 'review' || (wave.get(other.id) === null && inFlight(other))) indefinite.push(wait);
        if (live?.kind === 'review' || live?.kind === 'writer' || wave.get(other.id) === null) {
          min = Math.max(min, (wave.get(other.id) ?? hidden.get(other.id) ?? 1) + 1);
        }
      }
    }
    // R8: a ticket with no recorded stage takes a wave later than a conflicting ticket in flight, even
    // when a running ticket or a dependency holds that one back from wave 1; a dependency of the one in
    // flight is exempt, and so are running tickets and tickets in flight, which keep the R5 order.
    if (t.data.history.length === 0) {
      for (const c of mine) {
        const other = byId.get(c.id);
        const placed = wave.get(c.id);
        if (!other || placed == null || !Number.isFinite(placed) || !inFlight(other) || other.data.depends_on.includes(t.id)) continue;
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
      return why === null ? [] : [{ id: o.id, reason: why }];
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
  const waiting = candidates.filter((t) => wave.get(t.id) !== Number.POSITIVE_INFINITY);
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
