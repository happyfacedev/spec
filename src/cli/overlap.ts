import { AsyncLocalStorage } from 'node:async_hooks';
import { relative, resolve } from 'node:path';
import { z } from 'zod';
import { type MemberOnlyFor, dependencies } from '../core/gate';
import { isSpecPath, matchesAny } from '../core/glob';
import { type BranchEdits, type Admission, mergeOrder } from '../core/merge-order';
import type { Spec, Ticket } from '../core/model';
import { type RecordedScope, conflict, directFootprint } from '../core/plan';
import { memberOnlyContracts, specDelta } from '../core/delta';
import { parseConfig } from '../core/parse/tickets';
import type { UnitIndex } from '../core/units';
import { classifyId } from '../core/ids';
import { toPosix } from '../io/fs';
import { commonDir, git, gitContext, resolveCommit, catFiles } from '../io/git';
import { occupiedIds } from '../core/spec-additions';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { ticketGitState } from '../io/ticket-git';
import { loadStageStart } from '../io/ticket-state';
import type { Workspace } from '../io/workspace';
import { isGenerated } from './generated';
import { stageBaseBranch } from './ticket-comparison';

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
const baseCommit = (ws: Workspace, base = ws.config?.baseBranch ?? 'main') => {
  return (base.startsWith('refs/') ? null : resolveCommit(ws.projectRoot, `refs/heads/${base}`)) ?? resolveCommit(ws.projectRoot, base);
};

export function withRecordedScopeCache<T>(command: () => T): T {
  return scopeCache.run({ bases: new Map(), scopes: new Map() }, command);
}

/** The recorded proposal edit scope, derived only from its committed branch diff. */
export function recordedScope(ws: Workspace, ticket: Ticket): RecordedScope | null {
  if (ticket.data.type !== 'proposal' || !ticket.data.history.some((h) => h.role === 'spec-writer')) return null;
  // Resolve mutable refs again for the admission recheck, and compare the exact commits resolved.
  const base = baseCommit(ws, stageBaseBranch(ws, ticket));
  const tip = resolveCommit(ws.projectRoot, `refs/heads/ticket/${ticket.id}`);
  if (base === null || tip === null) return null;
  return committedScope(ws, base, tip);
}

function committedScope(ws: Workspace, base: string, tip: string, ancestors?: readonly string[]): RecordedScope | null {
  const root = specFolder(ws);
  const cache = scopeCache.getStore();
  const prefix = ws.ticketGit.repoTop === null ? git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.slice(0, -1) : ws.ticketGit.prefix;
  const location = JSON.stringify([commonDir(ws.projectRoot) ?? ws.projectRoot, prefix, root]);
  const key = JSON.stringify([location, tip, base]);
  const saved = cache?.scopes.get(key);
  if (saved !== undefined) return saved;
  const scope = readRecordedScope(ws.projectRoot, root, tip, location, cache, ancestors ?? commonAncestors(ws.projectRoot, base, tip));
  cache?.scopes.set(key, scope);
  return scope;
}

export const memberOnlyFor = (ws: Workspace): MemberOnlyFor => (ticket) => recordedScope(ws, ticket)?.memberOnlyContracts;

function readRecordedScope(project: string, root: string, tip: string, location: string, cache: ScopeCache | undefined, ancestors: readonly string[]): RecordedScope | null {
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
  const units = [...delta.added, ...delta.changed, ...delta.removed, ...delta.reworded, ...delta.unretired]
    .filter((id) => classifyId(id) !== 'feature' && !memberOnly.has(id));
  const changedFeatures = new Set<string>();
  for (const current of after.features) {
    const prior = beforeIndex.byId.get(current.id);
    if (prior?.type !== 'feature' || prior.unnumberedText !== current.unnumberedText) changedFeatures.add(current.id);
  }
  for (const [id, prior] of beforeIndex.byId) if (prior.type === 'feature' && !afterIndex.byId.has(id)) changedFeatures.add(id);
  for (const moduleId of units.filter((id) => classifyId(id) === 'module')) {
    for (const feature of [...before.features, ...after.features]) {
      if (feature.module !== moduleId) continue;
      changedFeatures.add(feature.id);
    }
  }
  units.push(...changedFeatures);
  const taken = occupiedIds(beforeIndex);
  return { units, added: new Set(delta.added.filter((id) => !taken.has(id))), memberOnlyContracts: memberOnly };
}

function basePathPolicy(ws: Workspace, base: string, folder: string, prefix: string) {
  const configPath = folder === '.' ? 'config.json' : folder + '/config.json';
  const blob = catFiles(ws.projectRoot, [`${base}:./${configPath}`])[0];
  const config = blob == null ? null : parseConfig('config.json', new TextDecoder().decode(blob)).config;
  const baseSpec = committedSpec(ws.projectRoot, folder, base);
  const spec = baseSpec?.spec ?? ws.spec;
  const baseWorkspace = { ...ws, spec, config };
  const projectPath = (path: string) => toPosix(relative(ws.projectRoot, resolve(ws.projectRoot, path)));
  const configuredTickets = config?.tickets.adapter === 'files' ? projectPath(config.tickets.dir) : null;
  const localTickets = ws.config?.tickets.adapter === 'files' ? projectPath(ws.config.tickets.dir) : null;
  const explicitTickets = ws.ticketsInRepo && ws.ticketsRel !== localTickets ? ws.ticketsRel : null;
  return (path: string) => {
    if (!path.startsWith(prefix)) return false;
    const local = path.slice(prefix.length);
    const isTicket = (dir: string) => dir === '' || local === dir || local.startsWith(dir + '/');
    return folder !== '.' && !isSpecPath(local, folder, config?.specGlobs)
      && !(configuredTickets !== null && isTicket(configuredTickets)) && !(explicitTickets !== null && isTicket(explicitTickets))
      && !isGenerated(baseWorkspace, local) && (matchesAny(local, config?.codeGlobs ?? []) || matchesAny(local, config?.testGlobs ?? []));
  };
}

/** Committed branch edits classified using the base revision's path configuration. */
export function branchEditsFor(ws: Workspace, state = mergeGitState(ws)) {
  const baseName = ws.config?.baseBranch ?? 'main';
  const base = configuredBaseCommit(ws);
  const folder = specFolder(ws);
  const noGit = state.repoTop === null && gitContext(ws.projectRoot) === 'none';
  let eligible: ReturnType<typeof basePathPolicy> | undefined;
  const edits = new Map<string, BranchEdits | 'absent' | null>();
  const readEdits = (ticket: Ticket): BranchEdits | 'absent' | null => {
    const ref = `refs/heads/ticket/${ticket.id}`;
    const tip = resolveCommit(ws.projectRoot, ref);
    if (base === null) return null;
    if (tip === null) {
      // Unlike rev-parse, show-ref --exists distinguishes an absent ref from a read failure.
      return git(ws.projectRoot, ['show-ref', '--exists', ref]).code === 2 ? 'absent' : null;
    }
    const top = state.repoTop;
    if (top === null) return null;
    const ancestors = commonAncestors(ws.projectRoot, base, tip);
    const specPrefix = state.prefix + (folder === '.' ? '' : folder + '/');
    const isEligible = eligible ??= basePathPolicy(ws, base, folder, state.prefix);
    const versions = ancestors.map((ancestor) => {
      const diff = git(top, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--no-commit-id', ancestor, tip]);
      if (diff.code !== 0) return null;
      const changed = diff.stdout.split('\0').filter(Boolean);
      return {
        editsSpec: changed.some((path) => path.startsWith(specPrefix)),
        paths: changed.filter(isEligible).join('\0'),
      };
    });
    const [first] = versions;
    if (first == null || versions.some((version) => version?.paths !== first.paths)) return null;
    // When only one branch changes the spec, no spec edit can intersect. In particular,
    // another branch can merge while a ticket is between its sync and renumber commits.
    let scope: RecordedScope | null | undefined;
    return {
      paths: new Set(first.paths.split('\0').filter(Boolean)),
      ...(versions.some((version) => version?.editsSpec)
        ? { spec: () => (scope === undefined ? (scope = committedScope(ws, base, tip, ancestors)) : scope) }
        : {}),
    };
  };
  const read = (ticket: Ticket) => {
    if (!edits.has(ticket.id)) edits.set(ticket.id, readEdits(ticket));
    return edits.get(ticket.id) ?? null;
  };
  const emptyPaths: ReadonlySet<string> = new Set();
  return {
    baseError: base === null && !noGit ? missingBaseMessage(baseName) : undefined,
    pathsFor: (ticket: Ticket) => {
      // Even a branch created at the base tip can still declare work or run a stage.
      if (noGit || state.mergedIntoBase.has(ticket.id)) return emptyPaths;
      const evidence = read(ticket);
      return evidence === 'absent' ? emptyPaths : evidence?.paths ?? null;
    },
    editsFor: (ticket: Ticket) => {
      const evidence = read(ticket);
      return evidence === 'absent' ? null : evidence;
    },
  };
}

function configuredBaseCommit(ws: Workspace) {
  const base = ws.config?.baseBranch ?? 'main';
  return resolveCommit(ws.projectRoot, base.startsWith('refs/') ? base : `refs/heads/${base}`);
}

const missingBaseMessage = (base: string) => `base ref ${base} does not exist`;

export function missingOverlapBase(ws: Workspace): string | undefined {
  return configuredBaseCommit(ws) === null ? missingBaseMessage(ws.config?.baseBranch ?? 'main') : undefined;
}

export function mergeOrderFor(ws: Workspace, admission: (ticket: Ticket) => Admission, state = mergeGitState(ws), evidence = branchEditsFor(ws, state)) {
  const deps = dependencies([...ws.tickets.tickets, ...ws.archivedDependencies()], state.branches, state.mergedIntoBase);
  const tickets = [...ws.tickets.tickets, ...(ws.tickets.unreadableTiming ?? [])];
  const prints = new Map<string, ReturnType<typeof directFootprint>>();
  const print = (ticket: Ticket) => {
    const saved = prints.get(ticket.id);
    if (saved !== undefined) return saved;
    const made = directFootprint(ticket, recordedScope(ws, ticket), () => evidence.pathsFor(ticket));
    prints.set(ticket.id, made);
    return made;
  };
  return mergeOrder(tickets, deps, (t) => startOf(ws.projectRoot, t), evidence.editsFor, (a, b) => conflict(print(a), print(b), false) !== null, admission);
}
