import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { type MemberOnlyFor, dependencies } from '../core/gate';
import { isSpecPath, matchesAny } from '../core/glob';
import { type BranchEdits, type TrialMerge, mergeOrder } from '../core/merge-order';
import type { Spec, Ticket } from '../core/model';
import type { PathEvidence, RecordedScope } from '../core/plan';
import { memberOnlyContracts, specDelta } from '../core/delta';
import type { Config } from '../core/schemas';
import type { UnitIndex } from '../core/units';
import { PATTERNS, classifyId, idsInText } from '../core/ids';
import { toPosix } from '../io/fs';
import { commonDir, git, gitContext, projectRelative, resolveCommit } from '../io/git';
import { occupiedIds } from '../core/spec-additions';
import { committedSpec, commonAncestors, specFolder } from './committed-spec';
import { ticketAt, ticketGitState } from '../io/ticket-git';
import { loadStageStart } from '../io/ticket-state';
import type { Workspace } from '../io/workspace';
import { isGenerated } from './generated';
import { resolveTicketPolicy, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';
import { mergesByUnit } from './unit-sync';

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
export function mergeGitState(ws: Workspace, resolved = resolveTicketPolicy(ws, null)) {
  return ticketGitState(ws.projectRoot, null, 'error' in resolved ? null : resolved);
}

interface ParsedScope {
  readonly spec: Spec;
  readonly index: UnitIndex;
}

interface ScopeCache {
  readonly specs: Map<string, ParsedScope | null>;
  readonly scopes: Map<string, RecordedScope | null>;
  readonly trialMerges: Map<string, ReturnType<TrialMerge>>;
}

const scopeCache = new AsyncLocalStorage<ScopeCache>();

export function withRecordedScopeCache<T>(command: () => T): T {
  return scopeCache.run({ specs: new Map(), scopes: new Map(), trialMerges: new Map() }, command);
}

/** The recorded proposal edit scope, derived only from its committed branch diff. */
export function recordedScope(ws: Workspace, ticket: Ticket, pinned?: TicketPolicy): RecordedScope | null {
  if (ticket.data.type !== 'proposal' || !ticket.data.history.some((h) => h.role === 'spec-writer')) return null;
  const base = pinned ?? resolveTicketPolicy(ws, ticket, 'comparison');
  if ('error' in base) return null;
  const tip = resolveCommit(ws.projectRoot, `refs/heads/ticket/${ticket.id}`);
  return tip === null ? null : committedScope({ ...ws, projectRoot: base.project }, base.base, tip);
}

function committedScope(ws: Workspace, base: string, tip: string, ancestors?: readonly string[]): RecordedScope | null {
  const root = specFolder(ws);
  const cache = scopeCache.getStore();
  const location = specLocation(ws, root);
  const key = JSON.stringify([location, tip, base]);
  const saved = cache?.scopes.get(key);
  if (saved !== undefined) return saved;
  const specPrefix = gitPrefix(ws) + (root === '.' ? '' : root + '/');
  const scope = readRecordedScope(ws.projectRoot, root, specPrefix, tip, location, cache, ancestors ?? commonAncestors(ws.projectRoot, base, tip));
  cache?.scopes.set(key, scope);
  return scope;
}

const gitPrefix = (ws: Workspace): string =>
  ws.ticketGit.repoTop === null ? git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.slice(0, -1) : ws.ticketGit.prefix;

function specLocation(ws: Workspace, folder: string): string {
  return JSON.stringify([commonDir(ws.projectRoot) ?? ws.projectRoot, gitPrefix(ws), folder]);
}

function scopeSpec(project: string, folder: string, commit: string, location: string, cache = scopeCache.getStore()): ParsedScope | null {
  const key = JSON.stringify([location, commit]);
  const saved = cache?.specs.get(key);
  if (saved !== undefined) return saved;
  const parsed = committedSpec(project, folder, commit);
  cache?.specs.set(key, parsed);
  return parsed;
}

export const memberOnlyFor = (ws: Workspace): MemberOnlyFor => (ticket) => recordedScope(ws, ticket)?.memberOnlyContracts;

/** TKT-008/R7: resolve citations against the configured base and committed stage evidence. */
export function citedIntroductions(ws: Workspace, state: ReturnType<typeof mergeGitState>) {
  const candidates = ws.tickets.tickets.filter((t) => t.data.type === 'proposal' && t.data.status !== 'absorbed'
    && state.branches.has(t.id) && !state.mergedIntoBase.has(t.id)
    && t.data.history.some((h) => h.role === 'spec-writer' && h.result === 'done'));
  const root = ws.projectRoot;
  const folder = specFolder(ws);
  let location: string | undefined;
  let base: ReturnType<typeof resolveTicketPolicy> | undefined;
  let baseSpec: ParsedScope | null | undefined;
  const evidence = new Map<string, { tip: string; index: UnitIndex } | null>();
  const stages = new Map<string, ReadonlySet<string>>();

  return (ticket: Ticket): ReadonlyMap<string, string> => {
    const introductions = new Map<string, string>();
    const others = candidates.filter((t) => t.id !== ticket.id);
    if (others.length === 0) return introductions;
    const cited = new Set([...ticket.data.touches, ...idsInText(ticket.body).filter((id) => !PATTERNS.ticket.test(id))]);
    if (cited.size === 0) return introductions;
    base ??= resolveTicketPolicy(ws, null);
    if ('error' in base) return introductions;
    const baseTip = base.base;
    const key = location ??= specLocation(ws, folder);
    if (baseSpec === undefined) baseSpec = scopeSpec(root, folder, baseTip, key);
    if (baseSpec === null) return introductions;
    for (const unit of cited) {
      if (baseSpec.index.byId.has(unit)) continue;
      const matches = others.filter((other) => {
        if (!evidence.has(other.id)) {
          const tip = resolveCommit(root, `refs/heads/ticket/${other.id}`);
          const parsed = tip === null ? null : scopeSpec(root, folder, tip, key);
          evidence.set(other.id, tip !== null && parsed !== null ? { tip, index: parsed.index } : null);
        }
        const branch = evidence.get(other.id);
        if (!branch?.index.byId.has(unit)) return false;
        if (!stages.has(other.id)) stages.set(other.id, stageAdditions(ws, other, baseTip, branch.tip));
        return stages.get(other.id)?.has(unit) === true;
      });
      if (matches.length === 1 && matches[0]) introductions.set(unit, matches[0].id);
    }
    return introductions;
  };
}

function stageAdditions(ws: Workspace, ticket: Ticket, base: string, tip: string): ReadonlySet<string> {
  const additions = new Set<string>();
  const prefix = `${ticket.id} spec-writer: `;
  const log = git(ws.projectRoot, ['log', '--first-parent', '--no-merges', `--grep=^${prefix}`, '-z',
    '--format=%H%x00%P%x00%s%x00%(trailers:key=Spec-Ticket,valueonly,separator=%x2c)', `${base}..${tip}`]);
  if (log.code !== 0) return additions;
  const fields = log.stdout.split('\0');
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [commit, parent, subject, trailer] = fields.slice(i, i + 4);
    if (!commit || !parent || !subject?.startsWith(prefix) || trailer !== ticket.id) continue;
    if (ws.ticketsInRepo) {
      const stage = ticketAt(ws.projectRoot, commit, ticket.file)?.data.history.at(-1);
      if (stage?.role !== 'spec-writer' || stage.result !== 'done') continue;
    }
    for (const unit of committedScope(ws, parent, commit, [parent])?.added ?? []) additions.add(unit);
  }
  return additions;
}

function readRecordedScope(
  project: string, root: string, specPrefix: string, tip: string, location: string, cache: ScopeCache | undefined, ancestors: readonly string[],
): RecordedScope | null {
  const versions = ancestors.map((ancestor) => scopeSpec(project, root, ancestor, location, cache));
  const [ancestor] = ancestors;
  const [priorSpec] = versions;
  // Equivalent ancestor specs give the same edit scope. Different ones cannot prove a narrow diff.
  if (!ancestor || !priorSpec || versions.some((version) => version?.spec.version !== priorSpec.spec.version)) return null;
  const nextSpec = tip === ancestor ? priorSpec : scopeSpec(project, root, tip, location, cache);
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
  const screens = new Map(units.filter((id) => classifyId(id) === 'screen').map((id) =>
    [id, [beforeIndex, afterIndex].flatMap(({ byId }) => byId.get(id)?.file ?? []).map((file) => specPrefix + file)]));
  const taken = occupiedIds(beforeIndex);
  return { units, added: new Set(delta.added.filter((id) => !taken.has(id))), memberOnlyContracts: memberOnly, screens };
}

/** PIP-027/R4: the paths that conflict when two branch tips merge, or null when Git gives no readable answer. */
function trialMerge(top: string, base: string, a: string, b: string): ReturnType<TrialMerge> {
  const objects = commonDir(top);
  if (objects === null) return null;
  let scratch: string | undefined;
  try {
    // merge-tree writes its result tree; keep those objects out of the repository.
    scratch = mkdtempSync(join(tmpdir(), 'spec-trial-merge-'));
    const { code, stdout } = git(top, [`--attr-source=${base}`, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', a, b], {
      GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(join(objects, 'objects')),
    });
    if (code === 0) return new Set();
    const paths = stdout.split('\0').slice(1).filter(Boolean);
    return code === 1 && paths.length > 0 ? new Set(paths) : null;
  } catch {
    return null;
  } finally {
    if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Whether merging the base into a finished ticket's branch clashes outside generated files, a merge by unit aside; null when Git
 * cannot say (PIP-060/R1).
 */
export function clashesWithBase(ws: Workspace, ticket: Ticket): boolean | null {
  const policy = resolveTicketPolicy(ws, ticket);
  const tip = resolveCommit(ws.projectRoot, `refs/heads/ticket/${ticket.id}`);
  const top = git(ws.projectRoot, ['rev-parse', '--show-toplevel']);
  if ('error' in policy || tip === null || top.code !== 0) return false;
  const paths = trialMerge(top.stdout.replace(/\n$/, ''), policy.base, tip, policy.base);
  const based = { ...ws, config: policy.config };
  return paths && projectRelative(ws.projectRoot, [...paths]).some((path) => !isGenerated(based, path))
    && !mergesByUnit(based, tip, policy.base);
}

function basePathPolicy(ws: Workspace, base: string, folder: string, prefix: string, config: Config) {
  const baseSpec = scopeSpec(ws.projectRoot, folder, base, specLocation(ws, folder));
  const spec = baseSpec?.spec ?? ws.spec;
  const baseWorkspace = { ...ws, spec, config };
  const projectPath = (path: string) => toPosix(relative(ws.projectRoot, resolve(ws.projectRoot, path)));
  const configuredTickets = config.tickets.adapter === 'files' ? projectPath(config.tickets.dir) : null;
  const localTickets = ws.config?.tickets.adapter === 'files' ? projectPath(ws.config.tickets.dir) : null;
  const explicitTickets = ws.ticketsInRepo && ws.ticketsRel !== localTickets ? ws.ticketsRel : null;
  return (path: string) => {
    if (!path.startsWith(prefix)) return false;
    const local = path.slice(prefix.length);
    const isTicket = (dir: string) => dir === '' || local === dir || local.startsWith(dir + '/');
    return folder !== '.' && !isSpecPath(local, folder, config.specGlobs)
      && !(configuredTickets !== null && isTicket(configuredTickets)) && !(explicitTickets !== null && isTicket(explicitTickets))
      && !isGenerated(baseWorkspace, local) && (matchesAny(local, config.codeGlobs) || matchesAny(local, config.testGlobs));
  };
}

/** Committed branch edits classified using the base revision's path configuration. */
export function branchEditsFor(ws: Workspace, state: ReturnType<typeof mergeGitState>, resolved: TicketPolicy | TicketPolicyFailure = resolveTicketPolicy(ws, null)) {
  const folder = specFolder(ws);
  const noGit = state.repoTop === null && gitContext(ws.projectRoot) === 'none';
  let eligible: ReturnType<typeof basePathPolicy> | undefined;
  type Evidence = BranchEdits | 'absent' | { error: string } | null;
  const edits = new Map<string, Evidence>();
  const tips = new Map<string, string | null>();
  const tipOf = ({ id }: Ticket): string | null => {
    let tip = tips.get(id);
    if (tip === undefined) tips.set(id, (tip = resolveCommit(ws.projectRoot, `refs/heads/ticket/${id}`)));
    return tip;
  };
  const trialMerges = scopeCache.getStore()?.trialMerges ?? new Map<string, ReturnType<TrialMerge>>();
  const readEdits = (ticket: Ticket): Evidence => {
    if ('error' in resolved) return null;
    const { base, config } = resolved;
    const tip = tipOf(ticket);
    if (tip === null) {
      const ref = `refs/heads/ticket/${ticket.id}`;
      // Unlike rev-parse, show-ref --exists distinguishes an absent ref from a read failure.
      const { code } = git(ws.projectRoot, ['show-ref', '--exists', ref]);
      if (code === 2) return 'absent';
      if (code === 129) return { error: 'Git 2.43 or later is required to check branch refs' };
      return null;
    }
    const top = state.repoTop;
    if (top === null) return null;
    const ancestors = commonAncestors(ws.projectRoot, base, tip);
    const specPrefix = state.prefix + (folder === '.' ? '' : folder + '/');
    const isEligible = eligible ??= basePathPolicy(ws, base, folder, state.prefix, config);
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
    baseError: 'error' in resolved && !noGit ? resolved.error : undefined,
    pathsFor: (ticket: Ticket): PathEvidence => {
      // Even a branch created at the base tip can still declare work or run a stage.
      if (noGit || state.mergedIntoBase.has(ticket.id)) return emptyPaths;
      const evidence = read(ticket);
      if (evidence === null || evidence === 'absent') return evidence === 'absent' ? emptyPaths : null;
      return 'error' in evidence ? evidence : evidence.paths;
    },
    editsFor: (ticket: Ticket) => {
      const evidence = read(ticket);
      return evidence !== null && evidence !== 'absent' && !('error' in evidence) ? evidence : null;
    },
    /** Tried at most once per pair of tips in a command, in either order. */
    conflictsFor: (a: Ticket, b: Ticket): ReturnType<TrialMerge> => {
      const [first, second] = [tipOf(a), tipOf(b)].sort();
      if ('error' in resolved || state.repoTop === null || !first || !second) return null;
      const key = `${first} ${second}`;
      let conflicts = trialMerges.get(key);
      if (conflicts === undefined) trialMerges.set(key, (conflicts = trialMerge(state.repoTop, resolved.base, first, second)));
      return conflicts;
    },
  };
}

export function mergeOrderFor(ws: Workspace, state = mergeGitState(ws), evidence = branchEditsFor(ws, state)) {
  const deps = dependencies([...ws.tickets.tickets, ...ws.archivedDependencies()], state.branches, state.mergedIntoBase);
  const tickets = [...ws.tickets.tickets, ...(ws.tickets.unreadableTiming ?? [])];
  return mergeOrder(tickets, deps, (t) => startOf(ws.projectRoot, t), evidence.editsFor, evidence.conflictsFor);
}
