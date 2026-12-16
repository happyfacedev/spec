import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { type MemberOnlyFor, dependencies } from '../core/gate';
import type { Spec, Ticket, Unit } from '../core/model';
import { type RecordedScope, mergeOrder } from '../core/plan';
import { memberOnlyContracts, specDelta } from '../core/delta';
import { type UnitIndex, buildIndex } from '../core/units';
import { classifyId } from '../core/ids';
import { commonDir, git, resolveCommit } from '../io/git';
import { occupiedIds } from '../core/spec-additions';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { ticketGitState } from '../io/ticket-git';
import { loadStageStart } from '../io/ticket-state';
import type { Workspace } from '../io/workspace';

const timestamp = z.iso.datetime({ offset: true, local: true });
const millis = (value: string | null): number =>
  value !== null && timestamp.safeParse(value).success ? Date.parse(value) : NaN;

/** Order by the first stage's start, not its completion (PIP-002/R2). */
export function startOf(root: string, ticket: Ticket): number | null {
  const { history, status, stage } = ticket.data;
  const first = history[0];
  if (first === undefined && status !== 'in_progress') {
    // An unstarted ticket follows every started ticket; a done ticket must have started.
    return status === 'done' ? null : Number.POSITIVE_INFINITY;
  }
  const time = first === undefined
    ? millis(stage === null ? null : loadStageStart(root, ticket.id, stage))
    : millis(first.at) - (first.duration_s ?? 0) * 1000;
  return Number.isSafeInteger(time) ? time : null;
}

/** External file stores do not load live ticket copies from Git, but merge order still uses its branches. */
export function mergeGitState(ws: Workspace) {
  return ws.ticketGit.repoTop === null
    ? ticketGitState(ws.projectRoot, null, ws.config?.baseBranch ?? 'main')
    : ws.ticketGit;
}

interface ParsedScope {
  readonly spec: Spec;
  readonly index: UnitIndex;
}

interface ScopeCache {
  readonly bases: Map<string, ParsedScope | null>;
  readonly scopes: Map<string, RecordedScope | null>;
}

const scopeCache = new AsyncLocalStorage<ScopeCache>();

export function withRecordedScopeCache<T>(command: () => T): T {
  return scopeCache.run({ bases: new Map(), scopes: new Map() }, command);
}

/** The recorded proposal edit scope, derived only from its committed branch diff. */
export function recordedScope(ws: Workspace, ticket: Ticket): RecordedScope | null {
  if (ticket.data.type !== 'proposal' || !ticket.data.history.some((h) => h.role === 'spec-writer')) return null;
  // Resolve mutable refs again for the admission recheck, and compare the exact commits resolved.
  const base = resolveCommit(ws.projectRoot, ws.config?.baseBranch ?? 'main');
  const tip = resolveCommit(ws.projectRoot, `refs/heads/ticket/${ticket.id}`);
  if (base === null || tip === null) return null;
  const root = specFolder(ws);
  const cache = scopeCache.getStore();
  const prefix = ws.ticketGit.repoTop === null ? git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.slice(0, -1) : ws.ticketGit.prefix;
  const location = JSON.stringify([commonDir(ws.projectRoot) ?? ws.projectRoot, prefix, root]);
  const key = JSON.stringify([location, ticket.id, tip, base]);
  const saved = cache?.scopes.get(key);
  if (saved !== undefined) return saved;
  const scope = readRecordedScope(ws.projectRoot, root, base, tip, location, cache);
  cache?.scopes.set(key, scope);
  return scope;
}

export const memberOnlyFor = (ws: Workspace): MemberOnlyFor => (ticket) => recordedScope(ws, ticket)?.memberOnlyContracts;

function readRecordedScope(project: string, root: string, base: string, tip: string, location: string, cache: ScopeCache | undefined): RecordedScope | null {
  const ancestors = commonAncestors(project, base, tip);
  const versions = ancestors.map((ancestor) => {
    const key = JSON.stringify([location, ancestor]);
    const saved = cache?.bases.get(key);
    if (saved !== undefined) return saved;
    const parsed = committedSpec(project, root, ancestor);
    cache?.bases.set(key, parsed);
    return parsed;
  });
  const [ancestor] = ancestors;
  const [priorSpec] = versions;
  // Equivalent ancestor specs give the same edit scope. Different ones cannot prove a narrow diff.
  if (!ancestor || !priorSpec || versions.some((version) => version?.spec.version !== priorSpec.spec.version)) return null;
  const nextSpec = tip === ancestor ? priorSpec : committedSpec(project, root, tip);
  if (nextSpec === null) return null;
  const { spec: before, index: beforeIndex } = priorSpec;
  const { spec: after, index: afterIndex } = nextSpec;
  const delta = specDelta(ancestor, beforeIndex, afterIndex);
  const memberOnly = memberOnlyContracts(delta, beforeIndex, afterIndex);
  const units = [...delta.added, ...delta.changed, ...delta.removed].filter((id) => classifyId(id) !== 'feature' && !memberOnly.has(id));
  const changedFeatures = new Set<string>();
  for (const current of after.features) {
    const prior = beforeIndex.byId.get(current.id);
    if (prior?.type !== 'feature' || prior.unnumberedText !== current.unnumberedText) changedFeatures.add(current.id);
  }
  for (const [id, prior] of beforeIndex.byId) if (prior.type === 'feature' && !afterIndex.byId.has(id)) changedFeatures.add(id);
  const numbered = new Map<string, Set<string>>();
  for (const moduleId of units.filter((id) => classifyId(id) === 'module')) {
    for (const feature of [...before.features, ...after.features]) {
      if (feature.module !== moduleId) continue;
      changedFeatures.add(feature.id);
    }
  }
  for (const id of changedFeatures) {
    units.push(id);
    numbered.set(id, new Set([id]));
  }
  for (const id of units) {
    const kind = classifyId(id);
    if (kind === 'scenario' || kind === 'rule') {
      const feature = id.split('/')[0] ?? '';
      if (!numbered.has(feature)) numbered.set(feature, new Set());
      numbered.get(feature)?.add(id);
    } else if (kind === 'feature') {
      numbered.set(id, new Set([id]));
    }
  }
  const numberedText = (unit: Unit | undefined) => unit?.type === 'scenario'
    ? unit.steps.map((s) => `${s.text}\n${s.attachment}`).join('\n')
    : unit?.text ?? '';
  const texts = new Map<string, string>();
  for (const ids of numbered.values()) {
    for (const id of ids) {
      texts.set(id, [numberedText(beforeIndex.byId.get(id)), numberedText(afterIndex.byId.get(id))].join('\n'));
    }
  }
  const taken = occupiedIds(beforeIndex);
  return { units, added: new Set(delta.added.filter((id) => !taken.has(id))), texts, numbered, memberOnlyContracts: memberOnly };
}

export function mergeOrderFor(ws: Workspace, ticket: Ticket, state = mergeGitState(ws)) {
  const deps = dependencies([...ws.tickets.tickets, ...ws.archivedDependencies()], state.branches, state.mergedIntoBase);
  return mergeOrder(ws.spec, buildIndex(ws.spec), ws.tickets, deps, ticket, (t) => startOf(ws.projectRoot, t), (t) => recordedScope(ws, t));
}
