import { eventPath } from '../core/ticket-events';
// gate, queue, plan and ticket start/answer: the commands that decide whether work may begin.
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { firstLane, withBlocker } from '../core/advance';
import { type Dependencies, type GateBlocker, type GateResult, dependencies, gateTicket, renderGate } from '../core/gate';
import { PATTERNS, closestId, levenshtein } from '../core/ids';
import { GRAPH_PATH } from '../core/index-md';
import { PIPELINES, backRefusal, changesFiles, isMergeStage, laneOf, nextStage, pipelineOf, uncoveredForDocs } from '../core/pipeline';
import { admissionError, admissionOverlap, buildPlan, directFootprint, renderPlan, stageOverlaps } from '../core/plan';
import { buildQueue, renderQueue } from '../core/queue';
import { isUnitFile } from '../core/unit-merge';
import { parseSpec } from '../core/parse/spec';
import { parseTicket } from '../core/parse/tickets';
import { type CloseReason, type CloseResult, type KeptStash, checkClose, closeCleanup, closedTicketText, renderClose } from '../core/ticket-close';
import { combineProblems, planCombine, renderCombine } from '../core/ticket-combine';
import { nextTicketId, prepareNewTicket } from '../core/ticket-new';
import type { TicketReason } from '../core/merge-order';
import type { Ticket } from '../core/model';
import { type BriefMeasure, type HistoryEntry, ROLES, type Role } from '../core/schemas';
import { type TicketPatch, patchTicketText } from '../core/ticket-edit';
import { buildIndex } from '../core/units';
import { closeResolution } from '../io/close-resolution';
import { realPath, relativeInside, replaceFileSync, toPosix } from '../io/fs';
import { branchExists, commonDir, currentBranch, filesAt, git, gitWithInput, isRepo, projectRelative, resolveCommit } from '../io/git';
import { readOperationState, unmergedPaths } from '../io/git-operation';
import { automaticMerge, holdsCommit, mergingTip, setMergeAside } from '../io/merge-stage';
import { CLOSE_COMMAND as CLOSE_LOCK_COMMAND, lockPath, startLockPath, tryLock, waitForLock } from '../io/lock';
import { blockedStashName, closeStashName, restoreCloseStash, restoreStash, restoreStashAdvice, stageChanges, stashForClose, stashStage } from '../io/stash';
import { branchMoved, rebasingWorktree, ticketAt, ticketBranch, ticketGitState, withTicketTrailer, worktreeBranches } from '../io/ticket-git';
import { beginReportRefusals, clearReportRefusals, clearSavedReport } from '../io/report-store';
import { clearStageStart, ensureStageRoutingMarker, loadStageStartRecord, rememberStageWait, saveStageStart, type StageStartRecord, writeStageStartRecord } from '../io/ticket-state';
import { type Workspace, loadWorkspace, reloadWorkspace } from '../io/workspace';
import { type Args, CLOSE_COMMAND, USAGE } from './args';
import { committedSpec, specFolder } from './committed-spec';
import { incomingDeletions, isGenerated, isProjectGenerated, mergeClash, mergedWorkspace, projectGlobs, rebuildAfterStash, rebuildGenerated, rebuildProjectGenerated, specGenerated } from './generated';
import { gateReason, syncConflict, type NextReason, type SyncConflict } from './next-reason';
import type { DelegateEntry } from './next';
import { branchEditsFor, citedIntroductions, memberOnlyFor, mergeGitState, mergeOrderFor, recordedScope, startOf } from './overlap';
import { type Out, json, ok, usageError } from './output';
import { commitWithToken, ticketBaseCheckout } from './enforcement';
import { additionResolution, branchRenumber, prepareRenumber, stageRenumber, type RenumberIssue, type RenumberPlan } from './sync-renumber';
import { releaseReservations } from './reservations';
import { resolveTicketPolicy, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';
import { unitSync } from './unit-sync';

const fail = (message: string): Out => ({ stdout: '', stderr: `${message}\n`, code: 1 });

export function unknownTicket(ws: Workspace, id: string): Out {
  const near = closestId(id, ws.tickets.tickets.map((t) => t.id));
  return usageError(`Unknown ${id}.${near ? ` Did you mean ${near}?` : ''}`, USAGE);
}

/** Other tickets' status and whether their work is merged into the base branch. */
export const depsOf = (ws: Workspace, state = ws.ticketGit): Dependencies => ({
  ...dependencies([...ws.tickets.tickets, ...ws.archivedDependencies()], state.branches, state.mergedIntoBase),
  introductions: citedIntroductions(ws, state),
});

/** The gate for one ticket ID, or null when the store has no such ticket file. */
export function gateFor(ws: Workspace, id: string, spec: Workspace['spec'] = ws.spec, ticket = ws.tickets.tickets.find((t) => t.id === id) ?? null, deferScope = false): { gate: GateResult; file: string } | null {
  const file = ticket?.file ?? `${ws.ticketsRel}/${id}.md`;
  const fileFindings = ws.tickets.findings.filter((f) => f.file === file || f.file === eventPath(file));
  if (!ticket && fileFindings.length === 0) return null;
  const tree = ws.store.dirRel === null || deferScope ? undefined : ws.ticketGit.worktrees.get(id);
  const ticketFile = tree === undefined ? undefined : resolve(realPath(tree), ws.ticketGit.prefix, file);
  return { gate: gateTicket(spec, buildIndex(spec), id, ticket, fileFindings, depsOf(ws), memberOnlyFor(ws), { deferScope, ticketFile }), file };
}

export function cmdGate(ws: Workspace, args: Args): Out {
  const id = args.positionals[0];
  if (!id || args.positionals.length > 1) return usageError('usage: spec gate <TICKET>', USAGE);
  if (!PATTERNS.ticket.test(id)) return unknownTicket(ws, id);
  const r = gateFor(ws, id);
  if (!r) return unknownTicket(ws, id);
  const code = r.gate.ready ? 0 : 1;
  return args.format === 'json' ? json(r.gate, code) : ok(renderGate(r.gate, r.file), code);
}

export function cmdQueue(ws: Workspace, args: Args): Out {
  if (args.positionals.length > 0) return usageError('usage: spec queue', USAGE);
  const q = buildQueue(ws.spec, buildIndex(ws.spec), ws.tickets, depsOf(ws), memberOnlyFor(ws),
    (ticket) => loadStageStartRecord(ws.projectRoot, ticket.id)?.routingBase);
  return args.format === 'json' ? json(q) : ok(renderQueue(q));
}

export function planFor(ws: Workspace, only: readonly string[] | null = null) {
  const policy = resolveTicketPolicy(ws, null);
  const state = mergeGitState(ws, policy);
  const deps = depsOf(ws, state);
  const index = buildIndex(ws.spec);
  const evidence = branchEditsFor(ws, state, policy);
  let mergeOrder: ReturnType<typeof mergeOrderFor> | undefined;
  return buildPlan(ws.spec, index, ws.tickets, deps, only,
    (t) => startOf(ws.projectRoot, t), (t) => recordedScope(ws, t), {
      baseError: evidence.baseError,
      pathsFor: evidence.pathsFor,
      conflictsFor: evidence.conflictsFor,
      routingBase: (ticket) => loadStageStartRecord(ws.projectRoot, ticket.id)?.routingBase,
      overlapsFor: (ticket, role) => {
        const resolved = resolveTicketPolicy(ws, ticket);
        if (resolved.base === policy.base && resolved.baseBranch === policy.baseBranch
          && ('error' in resolved ? 'error' in policy && resolved.error === policy.error : 'config' in policy && resolved.syncRef === policy.syncRef)) {
          return liveStageOverlaps(ws, ticket, role, resolved, state, evidence);
        }
        return liveStageOverlaps(ws, ticket, role, resolved);
      },
      mergeOrder: (t) => (mergeOrder ??= mergeOrderFor(ws, state, evidence))(t),
      gateIndex: (t, scope) => {
        const added = new Set([...(scope?.added ?? [])].filter((id) => !index.byId.has(id)));
        if (![...t.data.touches, ...t.data.violates].some((id) => added.has(id))) return index;
        const tip = resolveCommit(ws.projectRoot, `refs/heads/${ticketBranch(t.id)}`);
        const branch = tip === null ? null : committedSpec(ws.projectRoot, specFolder(ws), tip);
        if (branch === null) return index;
        // The selected spec supplies the gate. A recorded stage can also establish units
        // this ticket already added on its branch, even before those units land.
        return {
          ...index,
          byId: new Map([...index.byId, ...[...branch.index.byId].filter(([id]) => added.has(id))]),
          definitions: [...index.definitions, ...branch.index.definitions.filter((unit) => added.has(unit.id))],
          links: [...index.links, ...branch.index.links.filter((link) => added.has(link.from))],
          questions: [...index.questions, ...branch.index.questions.filter((q) => added.has(q.owner))],
        };
      },
    });
}

/** spec plan [<TICKET>...]: which tickets can run in parallel now, and what waits for what. */
export function cmdPlan(ws: Workspace, args: Args): Out {
  for (const id of args.positionals) if (!PATTERNS.ticket.test(id)) return unknownTicket(ws, id);
  const p = planFor(ws, args.positionals.length > 0 ? args.positionals : null);
  return args.format === 'json' ? json(p) : ok(renderPlan(p));
}

const TICKET_USAGE = `usage: spec ticket new < ticket.json | spec ticket start <TICKET> <role> | spec ticket advance <TICKET> [--report-file <path>|--report -] | spec ticket answer <TICKET> <Q> <answer> | spec ticket combine <INTO> <FROM>... | ${CLOSE_COMMAND}`;
const CLOSE_USAGE = `usage: ${CLOSE_COMMAND}`;
const TICKET_COMMANDS = ['advance', 'answer', 'archive', 'close', 'combine', 'new', 'start'];

export function unknownTicketCommand([sub, ...rest]: readonly string[]): Out | null {
  if (sub === undefined || TICKET_COMMANDS.includes(sub)) return null;
  let suggestion = 'spec show';
  if (sub !== 'show') {
    // The list is alphabetical, so keeping the first minimum also breaks ties.
    let distance = Infinity;
    for (const command of TICKET_COMMANDS) {
      const score = levenshtein(sub, command);
      if (score >= distance) continue;
      distance = score;
      suggestion = `spec ticket ${command}`;
    }
  }
  const invocation = [suggestion, ...rest].join(' ');
  return { stdout: '', stderr: `unknown ticket command ${JSON.stringify(sub)}; did you mean ${JSON.stringify(invocation)}?\n\n${TICKET_USAGE}\n`, code: 2 };
}

export async function cmdTicket(ws: Workspace, args: Args, stdin = '', cwd = ws.projectRoot, now: () => string = () => new Date().toISOString(), startTimeout?: string): Promise<Out> {
  const [sub, id] = args.positionals;
  if (sub === 'answer') return ticketAnswer(ws, args, now);
  if (sub === 'new') return ticketNew(ws, args, stdin, cwd);
  if (sub === 'combine') return ticketCombine(ws, args);
  const role = args.positionals[2];
  if (sub !== 'start' || !id || !role || args.positionals.length > 3) return usageError(TICKET_USAGE, USAGE);
  if (!PATTERNS.ticket.test(id)) return unknownTicket(ws, id);
  if (!(ROLES as readonly string[]).includes(role)) return usageError(`Unknown role ${role}. Roles: ${ROLES.join(', ')}`, USAGE);
  return ticketStart(ws, id, role as Role, args, now, startLockTimeout(startTimeout));
}

/** The selected spec supplies the gate until the ticket has a branch of its own. */
export function committedGateSpec(ws: Workspace, id: string): Workspace['spec'] {
  if (!PATTERNS.ticket.test(id)) return ws.spec;
  const branch = ticketBranch(id);
  if (!ws.ticketGit.branches.has(id) && !branchExists(ws.projectRoot, branch)) {
    if (ws.unreadable.length > 0) throw new Error(`cannot read spec at ${ws.specRoot}: ${ws.unreadable[0]?.path ?? ''}`);
    return ws.spec;
  }
  return readBranchSpec(ws, branch);
}

function readBranchSpec(ws: Workspace, branch: string): Workspace['spec'] {
  const folder = specFolder(ws);
  const files = filesAt(ws.projectRoot, `refs/heads/${branch}`, folder);
  if (!files?.length) throw new Error(`cannot read spec ${folder || '.'} on ${branch}`);
  return parseSpec(files);
}

interface PreflightOptions {
  /** Keep deferred checks after checkout even when this invocation has since created the worktree. */
  readonly deferScope?: boolean;
  readonly selectedSpec?: boolean;
}

/** An existing branch gets a full gate only once it is checked out and holds the base tip. */
export function stagePreflight(ws: Workspace, id: string, ticket: Ticket, options: PreflightOptions = {}, policy?: Pick<TicketPolicy, 'baseBranch' | 'base'>) {
  const root = ws.projectRoot;
  const branch = ticketBranch(id);
  const exists = ws.ticketGit.branches.has(id) || branchExists(root, branch);
  const spec = options.selectedSpec ? ws.spec : committedGateSpec(ws, id);
  let deferScope = exists && options.deferScope === true;
  if (exists && !deferScope) {
    const checkedOut = ws.ticketGit.worktrees.has(id) || currentBranch(root) === branch;
    const resolved = policy ?? resolveTicketPolicy(ws, ticket);
    deferScope = !checkedOut || ('error' in resolved
      ? false : !holdsBase(root, `refs/heads/${branch}`, resolved.baseBranch, resolved.base));
  }
  return { gate: gateFor(ws, id, spec, ticket, deferScope)?.gate, spec, deferScope };
}

function holdsBase(root: string, ref: string, base: string, baseTip: string): boolean {
  const ancestry = git(root, ['merge-base', '--is-ancestor', baseTip, ref]);
  if (ancestry.code === 0) return true;
  if (ancestry.code === 1) return false;
  throw new Error(`git could not check whether ${ref} holds ${base}: ${ancestry.stderr.trim()}`);
}

type StartRefusal = {
  readonly ok: false;
  readonly error: string;
  readonly reason?: NextReason;
  readonly gate?: readonly GateBlocker[];
  readonly runningTicket?: Ticket;
  readonly ticketLockBusy?: true;
  readonly sync?: SyncConflict;
  readonly undoWarning?: string;
  readonly restoreCheckout?: true;
  readonly unchecked?: true;
  /** A finished ticket that no longer clashes with the base: it can merge (PIP-060/R1). */
  readonly noClash?: true;
};

/** `synced`: the start merged the base first (PIP-002/R6). `notes`: overlaps it did not wait for (PIP-002/R9). `warning`: a successful start's stderr (WSP-009/R6). */
export type StartResult = { ok: true; branch: string; created: boolean; base: string; synced: boolean; notes: readonly TicketReason[]; warning?: string; entry?: DelegateEntry } | StartRefusal;

interface PreparedStage {
  readonly entry: DelegateEntry;
  readonly brief: BriefMeasure | undefined;
}

interface StartOptions extends PreflightOptions {
  /** `role` is the implementer when the base clashes, whatever stage was asked for. */
  readonly prepare: (workspace: Workspace, branch: string, policy: TicketPolicy, role: Role) => PreparedStage | { error: string; reason?: NextReason };
  /** The ticket has no stage left, so only a clash with the base starts one (PIP-060/R1). */
  readonly finished?: boolean;
}

/** A restarted merge stage: the base tip it started on, and whether that merge is still there (PIP-060/R8). */
interface ResumedMerge {
  readonly tip: string;
  readonly kept: boolean;
}

const no = (error: string, details: Omit<StartRefusal, 'ok' | 'error'> = {}): StartRefusal => ({ ok: false, error, ...details });
const question = (error: string, paths?: readonly string[]): StartRefusal =>
  no(error, { reason: { kind: 'question', ...(paths === undefined ? {} : { paths }) } });
function gated(id: string, blockers: GateResult['blockers'], restart = false): StartRefusal {
  const details = blockers.filter((b) => b.kind === 'scope_gap' ||
    (b.kind === 'dependency' && b.text.startsWith(`waits for ${b.id} to land `))).map((b) => b.text);
  const message = `${id} is not ready; spec gate ${id} lists the blockers. Nothing ${restart ? 'restarts' : 'starts'} while a blocker is open.`;
  return no([message, ...details].join('\n'), { gate: blockers, reason: gateReason(blockers) });
}
const running = (id: string, error: string, ticket?: Ticket): StartRefusal =>
  no(error, { reason: { kind: 'running', tickets: [id] }, ...(ticket === undefined ? {} : { runningTicket: ticket }) });

const START_LOCK_WAIT_MS = 60_000;

export function startLockTimeout(value: string | undefined): number {
  const ms = value !== undefined && /^\d+$/.test(value) ? Number(value) : 0;
  return ms > 0 && ms < START_LOCK_WAIT_MS ? ms : START_LOCK_WAIT_MS;
}

export const busyTicketStart = (id: string, path: string, pid: number | null): string =>
  `another start of ${id} (pid ${pid ?? '?'}) holds ${path}; try again once it ends`;

const ticketLockRefusal = (id: string, path: string, pid: number | null): StartRefusal =>
  ({ ...running(id, busyTicketStart(id, path, pid)), ticketLockBusy: true });

function stageOrder(ticket: Ticket, role: Role, recorded?: string): StartRefusal | null {
  const { id, data: d } = ticket;
  if (d.status === 'done') return no(`${id} is done`);
  const next = nextStage(d.type, d.history, d.questions, d.lane, recorded);
  if ('stage' in next && next.stage === 'tester' && uncoveredForDocs(d)?.length && role !== next.stage) {
    return no(`the next stage of ${id} is ${next.stage}, not ${role}`);
  }
  // A role the lane skips can still be next, e.g. after the reviewer's unmarked changes (PIP-021/R1).
  const lane = laneOf(d.type, d.lane, d.history);
  const pipeline = pipelineOf(d.type, d.lane, d.history, recorded);
  if (!pipeline.includes(role) && !(lane !== 'full' && 'stage' in next && next.stage === role)) {
    return no(`${role} is not a stage of a ${d.type}${lane === 'full' ? '' : ` in the ${lane} lane`}: ${pipeline.join(' → ')}`);
  }
  if ('done' in next) return no(`${id} has finished its pipeline`);
  if ('blocked' in next) return question(`${id} is blocked: ${next.blocked}`);
  if (next.stage !== role) return no(`the next stage of ${id} is ${next.stage}, not ${role}`);
  return null;
}

const noStageLeft = ({ data: d }: Ticket, recorded?: string): boolean =>
  d.status === 'done' || 'done' in nextStage(d.type, d.history, d.questions, d.lane, recorded);

/** Gate, stage order, and the start checks; one start per ticket at a time (PIP-002/R7). */
export async function startTicket(ws: Workspace, id: string, role: Role, now: () => string, timeout: number, options?: StartOptions): Promise<StartResult> {
  const before = ws.tickets.tickets.find((t) => t.id === id)?.data;
  if (before === undefined && gateFor(ws, id, ws.spec, null) === null) return no(`unknown ticket ${id}`);
  const root = ws.projectRoot;
  const path = startLockPath(root, id);
  if (path === null) return no(`${root} is not a git repository`);
  const lock = tryLock(path);
  if (!lock.ok) return ticketLockRefusal(id, path, lock.holder);
  try {
    const current = await reloadWorkspace(ws);
    const live = current.tickets.tickets.find((t) => t.id === id);
    if (!live) {
      const invalid = gateFor(current, id, current.spec, null);
      return invalid === null ? no(`unknown ticket ${id}`) : gated(id, invalid.gate.blockers);
    }
    // A close that committed after the initial read (TKT-012/R13).
    if (options === undefined && live.data.status === 'absorbed') {
      const why = live.data.resolved_by === undefined ? `it is absorbed into ${live.data.absorbed_into ?? 'another ticket'}` : `it was resolved by ${live.data.resolved_by}`;
      return no(`${id} is not ready; spec gate ${id} lists the blockers: ${why}. Nothing starts while a blocker is open.`);
    }
    if (live.data.status === 'in_progress' && live.data.stage !== null
      && (options !== undefined || before?.status !== 'in_progress' || before.stage !== live.data.stage || before.history.length !== live.data.history.length)) {
      return running(id, `${id} already has its ${live.data.stage} stage running; it started after this command read the ticket`, live);
    }
    if (options === undefined && live.data.status === 'in_progress' && live.data.stage === role && currentBranch(root) === ticketBranch(id)) {
      const policy = resolveTicketPolicy(current, live);
      if ('error' in policy) return no(policy.error);
      const entries = live.data.history.length;
      if (policy.start === null && entries === 0) {
        saveStageStart(root, id, role, now(), undefined, entries, policy.baseBranch);
      } else if (policy.start?.routingBase !== undefined) {
        ensureStageRoutingMarker(root, id, entries);
      }
      return { ok: true, branch: ticketBranch(id), created: false, base: policy.baseBranch, synced: false, notes: [] };
    }
    const policy = resolveTicketPolicy(current, live, options === undefined ? 'direct' : 'start');
    if ('error' in policy && policy.provisional === undefined) return no(policy.error, policy.directTicketSwitch ? { unchecked: true } : {});
    // An advance may have recorded a stage after the initial read.
    const { gate, deferScope } = stagePreflight(current, id, live, options, 'error' in policy ? policy.provisional : policy);
    if (!gate?.ready) return gated(id, gate?.blockers ?? []);
    const recorded = 'config' in policy ? policy.start?.routingBase : undefined;
    if (options?.finished) {
      if (!noStageLeft(live, recorded)) return no(`${id} changed after this command read it; run it again`);
    } else {
      const refusal = stageOrder(live, role, recorded);
      if (refusal) return refusal;
    }
    return await startLocked(current, live, role, now, timeout, deferScope, policy, options);
  } catch (error) {
    return no(error instanceof Error ? error.message : String(error));
  } finally {
    lock.release();
  }
}

/**
 * A ticket whose merge stage ended because the clash went away, with no stage left: saves it done on its branch (PIP-060/R7).
 * `project` is the project in the worktree that has the branch checked out, or null when none has. Null when saved.
 */
export async function saveFinished(ws: Workspace, id: string, project: string | null): Promise<string | null> {
  const path = startLockPath(ws.projectRoot, id);
  const lock = path === null ? null : tryLock(path);
  if (path !== null && lock?.ok === false) return busyTicketStart(id, path, lock.holder);
  try {
    const current = await reloadWorkspace(ws);
    const live = current.tickets.tickets.find((t) => t.id === id);
    if (live === undefined || live.data.status !== 'open' || !noStageLeft(live)) return `${id} changed after this command read it; run it again`;
    const note = `${id}: done, with no clash left to resolve`;
    const updated = await current.store.update(id, { status: 'done', stage: null }, note);
    if (!updated.ok) return updated.error;
    if (project === null || !ws.ticketsInRepo) return null; // The store committed it on the branch, or keeps it in a tracker.
    const files = [live.file, eventPath(live.file)].filter((file) => existsSync(join(project, file)));
    const add = git(project, ['add', '--', ...files]);
    const commit = add.code !== 0 ? add : git(project, ['commit', '-q', '-m', withTicketTrailer(note, id), '--', ...files]);
    return commit.code === 0 ? null : `git could not commit ${id}: ${commit.stderr.trim() || commit.stdout.trim()}`;
  } finally {
    if (lock?.ok) lock.release();
  }
}

/** Explicitly restarts the in-progress stage after the session confirms its delegate stopped. */
export async function restartTicketStage(ws: Workspace, id: string, role: Role, now: () => string, timeout: number, options: StartOptions): Promise<StartResult> {
  const root = ws.projectRoot;
  const path = startLockPath(root, id);
  if (path === null) return no(`${root} is not a git repository`);
  const lock = tryLock(path);
  if (!lock.ok) return ticketLockRefusal(id, path, lock.holder);
  try {
    const current = await reloadWorkspace(ws);
    const live = current.tickets.tickets.find((t) => t.id === id);
    if (live?.data.status !== 'in_progress' || live.data.stage !== role || !PIPELINES[live.data.type].includes(role)) {
      return no(`${id} no longer has its ${role} stage running; refresh and try again`);
    }
    const policy = resolveTicketPolicy(current, live, 'start');
    if ('error' in policy) return no(policy.error);
    const { gate, spec, deferScope } = stagePreflight(current, id, live, options, policy);
    if (!gate?.ready) return gated(id, gate?.blockers ?? [], true);
    const { data } = live;
    const next = nextStage(data.type, data.history, data.questions, data.lane, policy.start?.routingBase);
    if ('blocked' in next) return question(`${id} is blocked: ${next.blocked}`);
    const resumed = isMergeStage(data, role) ? resumedMerge(root, id, policy) : undefined;
    if (resumed?.kept !== true) {
      const stopped = manualSync(current, id, policy.baseBranch);
      if (stopped) return stopped;
      const name = blockedStashName(id, role, data);
      const stashed = stashStage(root, current.ticketsRel, id, name, projectGlobs(current));
      if ('error' in stashed) return no(stashed.error);
    }
    const clean = await reloadWorkspace(current);
    const started = await startLocked(clean, live, role, now, timeout, deferScope, policy, options, spec, resumed);
    if (started.ok) clearSavedReport(root, id);
    return started;
  } finally {
    lock.release();
  }
}

function resumedMerge(root: string, id: string, policy: TicketPolicy): ResumedMerge {
  const { operation, paths } = readOperationState(root, ticketBranch(id));
  const theirs = mergingTip(root);
  const tip = policy.start?.mergeTip ?? theirs ?? policy.base;
  return { tip, kept: operation === 'merge' ? theirs === tip : operation === null && paths.length === 0 && holdsCommit(root, tip) };
}

/** The entry a merge stage starts with (PIP-060/R1). */
function mergeEntry(ticket: Ticket, conflicts: readonly string[], base: string, at: string, routingBase?: string): HistoryEntry {
  const lane = firstLane(ticket);
  return {
    at, role: 'implementer', result: 'reopened', summary: `merging ${base} conflicts in ${conflicts.join(', ')}`, conflicts: [...conflicts],
    verdict: null, assumed: [], ...(lane === undefined ? {} : { lane }),
    ...(ticket.data.history.length > 0 || routingBase === undefined ? {} : { routingBase }),
  };
}

function liveStageOverlaps(ws: Workspace, ticket: Ticket, role: Role, policy: TicketPolicy | TicketPolicyFailure, state = mergeGitState(ws, policy), evidence = branchEditsFor(ws, state, policy)) {
  const overlaps = stageOverlaps(
    [...ws.tickets.tickets, ...(ws.tickets.unreadableTiming ?? [])], (t) => startOf(ws.projectRoot, t),
    (t) => directFootprint(t, recordedScope(ws, t, t.id === ticket.id && 'config' in policy ? policy : undefined), () => evidence.pathsFor(t),
      (other) => evidence.conflictsFor(t, other)),
    dependencies([...ws.tickets.tickets, ...ws.archivedDependencies()], state.branches, state.mergedIntoBase),
    evidence.baseError,
  );
  return overlaps(ticket, role);
}

export function stageOverlap(ws: Workspace, ticket: Ticket, role: Role, policy?: TicketPolicy, state?: ReturnType<typeof mergeGitState>): StartRefusal | { ok: true; notes: readonly TicketReason[] } {
  if (!changesFiles(role)) return { ok: true, notes: [] };
  const overlaps = liveStageOverlaps(ws, ticket, role, policy ?? resolveTicketPolicy(ws, ticket), state);
  const error = admissionError(overlaps);
  if (error !== undefined) return no(error);
  const hold = admissionOverlap(overlaps);
  if (hold === undefined) return { ok: true, notes: overlaps.notes };
  const [other, { reason }] = hold;
  return no(reason, { reason: { kind: 'overlap', tickets: [other] } });
}

/** Detect an in-progress Git operation before any stage changes are set aside. */
export function manualSync(ws: Workspace, id: string, base: string): StartRefusal | null {
  const { worktree, operation, paths } = readOperationState(ws.projectRoot, ticketBranch(id));
  if (operation === null && paths.length === 0) return null;
  if (operation !== null && operation !== 'merge') {
    return no(`finish the stopped ${operation} in ${worktree} before starting ${id}`, { sync: { operation, worktree, paths } });
  }
  const merging = operation === 'merge';
  const prefix = toPosix(relative(worktree, realPath(ws.projectRoot)));
  const generated = merging
    ? paths.filter((p) => prefix === '' ? isGenerated(ws, p) : p.startsWith(prefix + '/') && isGenerated(ws, p.slice(prefix.length + 1)))
    : [];
  const incoming = incomingDeletions(worktree, generated);
  if ('error' in incoming) return no(incoming.error);
  const sync = syncConflict(ws, worktree, base, paths, generated, incoming.deleted, merging);
  return no(`finish the manual sync in ${worktree} before starting ${id}`, { sync });
}

async function startLocked(ws: Workspace, ticket: Ticket, role: Role, now: () => string, timeout: number, deferScope: boolean, policy: TicketPolicy | TicketPolicyFailure, options?: StartOptions, restartSpec?: Workspace['spec'], resumed?: ResumedMerge): Promise<StartResult> {
  const restart = restartSpec !== undefined;
  const { id, data: d } = ticket;
  const root = ws.projectRoot;
  const branch = ticketBranch(id);
  // A ticket's stages run in the tree that has its branch checked out.
  const elsewhere = ws.ticketGit.worktrees.get(id);
  if (elsewhere !== undefined && realPath(elsewhere) !== realPath(git(root, ['rev-parse', '--show-toplevel']).stdout.slice(0, -1))) {
    return no(`${branch} is checked out in ${elsewhere}; run the stages of ${id} there`);
  }
  // One working tree runs one ticket at a time: a second would switch branches under the first.
  const here = mergeGitState(ws).current;
  const busy = here !== null && here !== id
    ? [...ws.tickets.tickets, ...(ws.tickets.unreadableTiming ?? [])].find((t) => t.id === here && t.data.status === 'in_progress')
    : undefined;
  if (busy) return question(`${busy.id} has its ${busy.data.stage ?? 'current'} stage running in this tree; wait for it to finish and run spec ticket advance ${busy.id} first, or give ${id} its own worktree (spec worktree add ${id})`);
  const syncBase = 'error' in policy ? policy.provisional : policy;
  if (!syncBase) return no('error' in policy ? policy.error : 'stage sync base is unavailable');
  const { baseBranch: base, base: baseTip, syncRef } = syncBase;
  if (options !== undefined && !restart) {
    const stopped = manualSync(ws, id, base);
    if (stopped) return stopped;
  }
  const previousBranch = currentBranch(root);
  const switching = previousBranch !== branch;
  const switchBack = (refusal: StartRefusal): StartRefusal => {
    if (options !== undefined || !switching || previousBranch === null || currentBranch(root) !== branch) return refusal;
    const checkout = git(root, ['checkout', '-q', previousBranch]);
    return checkout.code === 0 ? refusal : { ...refusal, error: `${refusal.error}\nCould not switch back; checkout stayed on ${branch}.` };
  };
  // Ticket files and worktree setup output may be dirty; other paths belong to the stage.
  const checkDirty = () => {
    const dirty = stageChanges(root, ws.ticketsRel, id, options !== undefined);
    return dirty.length === 0 ? null : question(switching ? `cannot switch to ${branch}: uncommitted changes in ${dirty.join(', ')}` : `cannot start the ${role} stage of ${id}: uncommitted changes in ${dirty.join(', ')}; commit or remove them first`, dirty);
  };
  if (options !== undefined && resumed?.kept !== true) {
    const dirty = checkDirty();
    if (dirty) return dirty;
  }

  const overlap = 'error' in policy ? null : stageOverlap(ws, ticket, role, policy);
  if (overlap?.ok === false) return overlap;

  if (options === undefined) {
    const dirty = checkDirty();
    if (dirty) return dirty;
  }
  let created = false;
  if (switching) {
    created = !branchExists(root, branch);
    // A staged change that would prevent a sync also prevents switching to the ticket.
    if (!created && !holdsBase(root, branch, base, baseTip)) {
      const staged = stagedSyncRefusal(root, id, branch, base);
      if (staged !== null) return staged;
    }
    const sw = created ? git(root, ['checkout', '-q', '-b', branch, baseTip]) : git(root, ['checkout', '-q', branch]);
    if (sw.code !== 0) return no(`git could not switch to ${branch}: ${sw.stderr.trim()}`);
  }
  // Every stage runs on the current base: its roles, agents, bundle and config (PIP-002/R6).
  const provisional = 'error' in policy;
  const sync = resumed?.kept ? { ok: true as const, synced: false as const }
    : await syncWithBase(ws, id, branch, base, options === undefined && !provisional ? { role, data: d } : 'next', {
      baseTip: resumed?.tip ?? baseTip, baseRef: resumed?.tip ?? syncRef, provisional,
      clash: options !== undefined && !provisional && (!restart || resumed !== undefined),
    }, provisional ? undefined : policy.config);
  if (!sync.ok) return provisional ? switchBack(no(`${policy.error}\n${sync.error}`, { unchecked: true })) : sync;
  const refuseAfterSync = (refusal: StartRefusal) => {
    const undone = sync.synced ? sync.undo(refusal) : refusal;
    return refusal.restoreCheckout ? switchBack(undone) : undone;
  };
  if (provisional) return refuseAfterSync(no(policy.error, { unchecked: true, restoreCheckout: true }));
  const clash = sync.synced ? sync.clash : undefined;
  if (options?.finished && clash === undefined) return refuseAfterSync(no(`${id} has no stage left`, { noClash: true }));
  if (clash !== undefined && !changesFiles(role)) {
    const held = stageOverlap(ws, ticket, 'implementer', policy);
    if (!held.ok) return refuseAfterSync(held);
  }
  // A clash starts a merge stage in place of the stage that was next (PIP-060/R1).
  const stage = clash === undefined ? role : 'implementer';
  const merge = clash !== undefined || isMergeStage(d, role)
    ? { tip: resumed?.tip ?? baseTip, resumed: resumed !== undefined, conflicts: resumed === undefined ? clash : undefined } : undefined;
  const already = !restart && d.status === 'in_progress' && d.stage === role;
  const deferred = deferScope || sync.synced;
  let fresh = ws;
  let task: PreparedStage | undefined;
  try {
    // Reload the live ticket after checkout and sync. The committed spec supplies the units.
    if (switching || deferred || options !== undefined) fresh = await reloadWorkspace(ws);
    const live = fresh.tickets.tickets.find((t) => t.id === id);
    const committed = deferred ? readBranchSpec(fresh, branch) : restartSpec;
    // A merge stage leaves the merged spec's gate to the next ordinary start: that spec does not exist yet.
    if (deferred && merge === undefined) {
      const gate = gateFor(fresh, id, committed, live ?? null)?.gate;
      if (!gate?.ready) return refuseAfterSync(gate === undefined
        ? no(`cannot read ${id} after checking out ${branch}`)
        : gated(id, gate.blockers, restart));
      if (live !== undefined && !restart) {
        const order = stageOrder(live, role, 'config' in policy ? policy.start?.routingBase : undefined);
        if (order !== null) return refuseAfterSync(order);
      }
    }
    if (options !== undefined) {
      const text = live === undefined ? null : patchTicketText(live.text, { status: 'in_progress', stage });
      const parsed = live === undefined || text === null ? null : parseTicket(live.file, text, live.events).ticket;
      if (parsed === null) return refuseAfterSync(no(`cannot prepare the ${stage} task for ${id}: its ticket cannot be read`));
      const pending = merge?.conflicts === undefined ? parsed
        : { ...parsed, data: { ...parsed.data, history: [...parsed.data.history, mergeEntry(parsed, merge.conflicts, base, now())] } };
      const spec = committed ?? fresh.spec;
      const prepared = options.prepare({ ...fresh, spec, tickets: { ...fresh.tickets, tickets: fresh.tickets.tickets.map((t) => t.id === id ? pending : t) } }, branch, policy, stage);
      if ('error' in prepared) return refuseAfterSync(no(prepared.error, prepared.reason === undefined ? {} : { reason: prepared.reason }));
      task = prepared;
    }
    if (committed !== undefined) fresh = { ...fresh, spec: committed };
  } catch (error) {
    return refuseAfterSync(no(error instanceof Error ? error.message : String(error)));
  }
  let warning: string | null = null;
  let notes: readonly TicketReason[] = [];
  if (!already) {
    const admission = await markRunning(fresh, id, branch, policy, stage, now, timeout, task, merge);
    if (!admission.ok) return refuseAfterSync(admission);
    // A merge stage only reads its stash, and leaves every other stage's alone (PIP-060/R1, R3).
    const restored = merge !== undefined ? { ok: true as const, warning: null }
      : await restoreAdmittedStage({ ...fresh, config: policy.config }, admission.ticket, role, branch, admission.previous, admission.previousStart, admission.newRouting);
    if (!restored.ok) return restored;
    warning = restored.warning;
    notes = admission.notes;
  }
  return { ok: true, branch, created, base, synced: sync.synced, notes, ...(warning === null ? {} : { warning }), ...(task === undefined ? {} : { entry: task.entry }) };
}

type StageMark = Pick<Ticket['data'], 'status' | 'stage'>;

/** A failed restore withdraws admission without undoing a successful sync (PIP-002/R5). */
async function restoreAdmittedStage(ws: Workspace, { id, data }: Ticket, role: Role, branch: string, previous: StageMark, previousStart: StageStartRecord | null, newRouting: boolean): Promise<{ ok: true; warning: string | null } | StartRefusal> {
  const root = ws.projectRoot;
  const stash = blockedStashName(id, role, data);
  const restored = restoreStash(root, stash, {}, projectGlobs(ws));
  if (restored.ok) return { ok: true, warning: restored.restored ? rebuildAfterStash(ws, root, id) : null };

  const withdraw = async (patch: TicketPatch, note: string): Promise<StartRefusal | null> => {
    const updated = await ws.store.update(id, patch, `${id} ${role}: ${note}`);
    if (!updated.ok) return no(updated.error);
    if (previousStart === null || newRouting) clearStageStart(root, id, newRouting);
    if (previousStart !== null) writeStageStartRecord(root, id, previousStart);
    clearReportRefusals(root, id, role);
    return null;
  };
  if ('error' in restored) {
    const withdrawal = await withdraw(previous, 'stash restore refused');
    if (withdrawal !== null) {
      return restored.kind === 'stash_list'
        ? { ...withdrawal, error: `${restored.error}\n${withdrawal.error}` }
        : withdrawal;
    }
    return no(restored.error);
  }

  const paths = restored.files;
  const added = restored.added.length > 0 ? ` It also holds new files that only git stash show --include-untracked lists: ${restored.added.join(', ')}.` : '';
  const text = `git stash "${stash}" does not apply to ${branch}: it conflicts in ${paths.join(', ')}.${added} A person must apply it by hand (git stash list names it), then answer to resume.`;
  const questions = withBlocker(data.questions, text, role);
  const refusal = await withdraw({ status: 'blocked', stage: null, questions }, 'stash does not apply');
  if (refusal) return refusal;
  const blocker = questions.at(-1);
  const diagnostic = `${text} ${id} is blocked; the stash is kept and the tree is as it was.`;
  return blocker === undefined ? question(diagnostic, paths) : no(diagnostic, {
    gate: [{ kind: 'question', id: `${id}#${blocker.id}`, text }],
    reason: { kind: 'question', questions: [`${id}#${blocker.id}`], paths },
  });
}

/** What admission needs of a merge stage: `conflicts` only when this start began the merge, `resumed` for a restart. */
interface MergeStart {
  readonly tip: string;
  readonly resumed: boolean;
  readonly conflicts: readonly string[] | undefined;
}

/** The caller already holds the ticket's start lock. */
async function markRunning(ws: Workspace, id: string, branch: string, policy: TicketPolicy, role: Role, now: () => string, timeout: number, task: PreparedStage | undefined, merge: MergeStart | undefined): Promise<{ ok: true; ticket: Ticket; notes: readonly TicketReason[]; previous: StageMark; previousStart: StageStartRecord | null; newRouting: boolean } | StartRefusal> {
  const root = ws.projectRoot;
  const path = lockPath(realPath(root), 'start.lock');
  if (path === null) return no(`${root} is not a git repository`);
  const lock = await waitForLock(path, timeout);
  if (!lock.ok) return { ...running(id, `another stage start (pid ${lock.holder ?? '?'}) holds ${path}; try again once it ends`), restoreCheckout: true };
  let marked = false;
  try {
    // Re-read the live tickets under the repository lock, not the snapshot used during preparation.
    const ticketGit = ticketGitState(root, ws.ticketsInRepo ? ws.ticketsRel : null, policy);
    const tickets = await ws.store.list(ticketGit);
    if (currentBranch(root) !== branch) return no(`${branch} is no longer checked out in this tree; try again`);
    const live = tickets.tickets.find((t) => t.id === id);
    if (!live) return no(`cannot read ${id} before marking its stage running`);
    const { baseBranch: base, base: baseTip } = policy;
    const current = merge?.resumed === true // A restart keeps the base it started on (PIP-060/R8).
      || (merge?.conflicts === undefined
        ? holdsBase(root, branch, base, baseTip) && git(root, ['merge-base', '--is-ancestor', policy.syncRef, branch]).code === 0
        : mergingTip(root) === baseTip && resolveCommit(root, policy.syncRef) === baseTip);
    if (!current) {
      return no(`${base} moved before admission; run it again`, { restoreCheckout: true });
    }
    const overlap = stageOverlap({ ...ws, tickets, ticketGit }, live, role, policy, ticketGit);
    if (!overlap.ok) return overlap;
    const review = role === 'reviewer' || role === 'spec-review';
    const ticketTip = review ? resolveCommit(root, `refs/heads/${branch}`) : null;
    if (review && ticketTip === null) return no(`cannot resolve the tip of ${branch} before marking its stage running`);
    const recorded = live.data.history.length;
    const entries = recorded + (merge?.conflicts === undefined ? 0 : 1);
    try {
      beginReportRefusals(root, id, role, entries);
    } catch (error) {
      return no(`cannot establish the ${role} refusal budget for ${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const previousStart = policy.start;
    // The running mark may have been published before a failed first start-record write.
    const newRouting = previousStart?.routingBase === undefined && recorded === 0 && (live.data.status !== 'in_progress' || previousStart === null);
    const route = newRouting ? base : previousStart?.routingBase;
    const started = now();
    const updated = await ws.store.update(id, {
      status: 'in_progress', stage: role,
      ...(merge?.conflicts === undefined ? {} : { history: [...live.data.history, mergeEntry(live, merge.conflicts, base, started, route)] }),
    }, `${id} ${role}: started`);
    if (!updated.ok) return no(updated.error);
    marked = true;
    saveStageStart(root, id, role, started, task?.entry.model, entries, route, task?.brief, ticketTip ?? undefined, merge?.tip);
    if (live.data.status !== 'in_progress') rememberStageWait(root, id, started); // A restart ends no wait (PIP-064/R1).
    return { ...updated, notes: overlap.notes, previous: { status: live.data.status, stage: live.data.stage }, previousStart, newRouting };
  } catch (error) {
    // Admission has already published the running ticket. A start record error cannot undo its sync.
    if (marked) throw error;
    return no(error instanceof Error ? error.message : String(error));
  } finally {
    lock.release();
  }
}

type Synced = { ok: true; synced: false } | {
  ok: true; synced: true; tip: string; rebuilt: boolean;
  /** The clashing paths when the merge was left in progress for a merge stage (PIP-060/R1). */
  clash?: readonly string[];
  undo: (refusal: StartRefusal) => StartRefusal; releaseReplacements: () => void;
};
type SyncMode = 'next' | 'merge' | { role: Role; data: Ticket['data'] };

async function pauseBeforeRenumber(): Promise<void> {
  const marker = process.env.SPEC_TEST_SYNC_PAUSE;
  if (!marker) return;
  try {
    writeFileSync(marker, '', { flag: 'wx' });
  } catch {
    return;
  }
  const until = performance.now() + 30_000;
  while (performance.now() < until && existsSync(marker)) await delay(25);
}

function stagedSyncRefusal(root: string, id: string, branch: string, base: string): StartRefusal | null {
  const staged = git(root, ['diff', '--cached', '--name-only', '--no-renames', '-z']);
  if (staged.code !== 0) return no(`git could not read staged changes for ${id}: ${staged.stderr.trim()}`);
  const paths = staged.stdout.split('\0').filter(Boolean);
  return paths.length === 0 ? null
    : question(`cannot sync ${branch} with ${base}: staged changes in ${paths.join(', ')}; commit or unstage them first`, paths);
}

/** Sync the base tip, refusing a clash for direct starts and returning the merge in progress or recovery data to next. */
export async function syncWithBase(ws: Workspace, id: string, branch: string, base: string, mode: SyncMode,
  pinned?: { baseTip: string; before?: string; baseRef?: string; provisional?: boolean; clash?: boolean },
  policy?: Workspace['config'],
): Promise<Synced | StartRefusal> {
  const root = ws.projectRoot;
  if (pinned === undefined && !branchExists(root, base)) return { ok: true, synced: false };
  const baseRef = pinned?.baseRef ?? `refs/heads/${base}`;
  const baseTip = pinned?.baseTip ?? resolveCommit(root, baseRef);
  if (baseTip === null) return no(`cannot read the tip of ${base} before syncing ${branch}`);
  const ancestry = git(root, ['merge-base', '--is-ancestor', baseTip, 'HEAD']);
  if (ancestry.code === 0) return { ok: true, synced: false };
  if (ancestry.code !== 1) return no(`git could not check whether ${branch} holds ${base}: ${ancestry.stderr.trim()}`);
  const top = git(root, ['rev-parse', '--show-toplevel']);
  if (top.code !== 0) return no(`cannot find the checkout for ${id}: ${top.stderr.trim()}`);
  const worktree = realPath(top.stdout.slice(0, -1));
  const prefix = toPosix(relative(worktree, realPath(root)));
  const staged = stagedSyncRefusal(worktree, id, branch, base);
  if (staged !== null) return staged;
  const before = resolveCommit(root, 'HEAD');
  if (before === null) return no(`cannot read the tip of ${branch} before syncing with ${base}`);
  if (pinned?.before !== undefined && pinned.before !== before) return no(branchMoved(branch));
  const checkedOut = currentBranch(root);
  const renumberRefusal = async (issue: RenumberIssue): Promise<StartRefusal> => {
    if (mode === 'next') return no(issue.error, { sync: { worktree, paths: issue.paths, renumber: true } });
    if (mode === 'merge') return no(issue.error);
    const updated = await ws.store.update(id, { status: 'blocked', stage: null, questions: withBlocker(mode.data.questions, issue.error, mode.role) },
      `${id} ${mode.role}: sync with ${base} conflicts`);
    return updated.ok ? no(`${issue.error}. ${id} is blocked; ${branch} is as it was.`) : no(updated.error);
  };
  const plan = prepareRenumber(ws, id, before, baseTip, true);
  if (plan && 'error' in plan) return renumberRefusal(plan);
  const progress = { committed: false };
  const releaseReplacements = () => { releaseReservations(ws, branch, plan?.claimed ?? []); };
  const undo = (tip: string, refusal: StartRefusal, restore = before): StartRefusal => {
    if (currentBranch(root) === checkedOut && resolveCommit(root, 'HEAD') === tip && git(root, ['reset', '--keep', restore]).code === 0) {
      releaseReplacements();
      return refusal;
    }
    const undoWarning = `Could not undo the sync of ${branch}; its work was kept.`;
    return { ...refusal, error: `${refusal.error} ${undoWarning}`, undoWarning };
  };
  try {
    return await applySync(ws, id, branch, base, mode, plan, {
      before, baseTip, baseRef, checkedOut, worktree, prefix, provisional: pinned?.provisional === true, clash: pinned?.clash === true,
      renumberRefusal, undo, releaseReplacements, recordCommit: () => { progress.committed = true; },
    }, policy);
  } finally {
    if (!progress.committed) releaseReplacements();
  }
}

interface SyncAttempt {
  readonly before: string;
  readonly baseTip: string;
  readonly baseRef: string;
  readonly checkedOut: string | null;
  readonly worktree: string;
  readonly prefix: string;
  readonly provisional: boolean;
  /** A clash leaves the merge in progress for a merge stage (PIP-060/R1). */
  readonly clash: boolean;
  readonly renumberRefusal: (issue: RenumberIssue) => Promise<StartRefusal>;
  readonly undo: (tip: string, refusal: StartRefusal, restore?: string) => StartRefusal;
  readonly releaseReplacements: () => void;
  readonly recordCommit: () => void;
}

async function applySync(ws: Workspace, id: string, branch: string, base: string, mode: SyncMode,
  plan: RenumberPlan | null, attempt: SyncAttempt, policy?: Workspace['config'],
): Promise<Synced | StartRefusal> {
  const root = ws.projectRoot;
  const { before, baseTip, checkedOut, worktree, prefix, provisional, undo } = attempt;
  const inProject = (path: string): string => prefix === '' ? path : path.slice(prefix.length + 1);
  if (currentBranch(root) !== checkedOut || resolveCommit(root, 'HEAD') !== before) return no(branchMoved(branch));
  const m = git(root, ['merge', '--no-ff', '--no-commit', '-q', baseTip]);
  let conflicted: string[] = [];
  let unitLines: readonly string[] = [];
  let eff = policy === undefined ? ws : { ...ws, config: policy };
  const abort = (): StartRefusal | null => {
    const result = git(root, ['merge', '--abort']);
    return result.code === 0 ? null : no(`git could not abort the sync of ${branch} with ${base}: ${result.stderr.trim()}`);
  };
  if (m.code !== 0) {
    const unmerged = unmergedPaths(worktree);
    if (unmerged.code !== 0) {
      abort();
      return no(`git could not read sync conflicts for ${id}: ${unmerged.stderr.trim()}`);
    }
    conflicted = unmerged.stdout.split('\0').filter(Boolean);
    if (conflicted.length === 0) {
      // Git may have refused before starting a merge (e.g. an uncommitted ticket file).
      abort();
      return no(`git could not sync ${branch} with ${base}: ${(m.stderr.trim() || m.stdout.trim()).split('\n').slice(0, 3).join(' ')}`);
    }
    if (policy === undefined && !provisional) eff = await mergedWorkspace(ws, root);
    const inScope = (path: string) => prefix === '' || path.startsWith(prefix + '/');
    const generated = conflicted.filter((p) => inScope(p) && isGenerated(eff, inProject(p)));
    const resolutions = new Map<string, () => boolean>();
    if (plan) {
      for (const path of conflicted) {
        if (!inScope(path) || generated.includes(path)) continue;
        const apply = additionResolution(root, inProject(path), plan);
        if (apply) resolutions.set(path, apply);
      }
    }
    const other = conflicted.filter((p) => !generated.includes(p) && !resolutions.has(p));
    // Edits to different units of a spec file are no clash (PIP-035/R8).
    const byUnit = plan === null && other.every(inScope) ? unitSync(eff, before, baseTip, other.map(inProject)) : null;
    if (byUnit !== null) {
      for (const [path, text] of byUnit.files) writeFileSync(join(root, path), text);
      const add = git(root, ['--literal-pathspecs', 'add', '--', ...byUnit.files.keys()]);
      if (add.code !== 0) return abort() ?? no(`git could not stage the files merged by unit for ${id}: ${add.stderr.trim()}`);
      unitLines = byUnit.lines;
    } else if (other.length > 0) {
      const file = `${ws.ticketsRel}/${id}.md`;
      // spec itself reads these files, so an agent cannot be started on them (PIP-060/R9).
      const own = [file, eventPath(file), toPosix(join(specFolder(ws), 'config.json'))].map((p) => prefix === '' ? p : `${prefix}/${p}`);
      const staged = attempt.clash && !other.some((p) => own.includes(p)) && automaticMerge(root, before, baseTip) !== null;
      // A merge by unit is judged on the renumbered branch, so the renumbering goes first there too (PIP-035/R8).
      const units = plan !== null && plan.issues.size === 0 && other.every((p) => inScope(p) && isUnitFile(toPosix(relative(specFolder(ws), inProject(p)))));
      if (plan && (staged || units)) {
        const failure = abort();
        if (failure) return failure;
        const renumbered = await commitRenumber(ws, eff, id, branch, base, mode, branchRenumber(plan), [], before, attempt);
        if ('ok' in renumbered) return renumbered;
        const result = await applySync(ws, id, branch, base, mode, null, { ...attempt, before: renumbered.tip }, policy);
        return result.ok ? result : undo(renumbered.tip, result);
      }
      if (staged) {
        const taken = await rebuildGenerated(eff, root, generated.map(inProject), undefined, true);
        if (!taken.ok) return abort() ?? no(`syncing ${branch} with ${base}: ${taken.error}`);
        return {
          ok: true, synced: true, tip: before, rebuilt: false, clash: projectRelative(root, other),
          undo: (refusal) => abort() ?? undo(before, refusal), releaseReplacements: attempt.releaseReplacements,
        };
      }
      const incoming = mode === 'next' ? incomingDeletions(worktree, generated) : null;
      const failure = abort();
      if (failure) return failure;
      if (mode === 'merge') return no(mergeClash(branch, other, id));
      const message = `syncing ${branch} with ${base} conflicts in ${other.join(', ')}`;
      if (incoming === null) return no(`${message}; run spec next ${id}. ${branch} is as it was.`);
      if ('error' in incoming) return no(incoming.error);
      return no(`${message}; a person must merge`, { sync: syncConflict(eff, worktree, base, conflicted, generated, incoming.deleted, null) });
    }
    for (const [path, apply] of resolutions) {
      if (!apply()) return abort() ?? no(`could not resolve the spec additions in ${path}`);
    }
    conflicted = generated;
  }
  const gen = await rebuildGenerated(eff, root, conflicted.map(inProject), undefined, plan !== null || provisional);
  if (!gen.ok) return abort() ?? no(`syncing ${branch} with ${base}: ${gen.error}`);
  const outputs = git(root, ['--literal-pathspecs', 'ls-files', '-z', '-c', '-o', '--exclude-standard', '--', ...specGenerated(ws)]);
  if (outputs.code !== 0) return abort() ?? no(`git could not list generated outputs for the sync of ${branch} with ${base}: ${outputs.stderr.trim()}`);
  const files = outputs.stdout.split('\0').filter(Boolean);
  if (files.length > 0) {
    const add = git(root, ['--literal-pathspecs', 'add', '-A', '--', ...files]);
    if (add.code !== 0) return abort() ?? no(`git could not stage generated outputs for the sync of ${branch} with ${base}: ${add.stderr.trim()}`);
  }
  const message = [`${id}: sync with ${base}`, ...(unitLines.length === 0 ? [] : ['', ...unitLines])].join('\n');
  const c = git(root, ['commit', '-q', '-m', withTicketTrailer(message, id)]);
  if (c.code !== 0) return abort() ?? no(`git could not commit the sync of ${branch} with ${base}: ${c.stderr.trim() || c.stdout.trim()}`);
  const tip = resolveCommit(root, 'HEAD');
  if (tip === null) return no(`cannot read the tip of ${branch} after syncing with ${base}`);
  const renumbered = plan ? await commitRenumber(ws, eff, id, branch, base, mode, plan, conflicted.map(inProject), tip, attempt) : { tip };
  if ('ok' in renumbered) return renumbered;
  return {
    ok: true, synced: true, tip: renumbered.tip, rebuilt: conflicted.length > 0,
    undo: (refusal) => undo(renumbered.tip, refusal), releaseReplacements: attempt.releaseReplacements,
  };
}

/** Commits the renumbering on `tip`: the finished sync, or the ticket's own branch before a merge stage (PIP-035/R3, PIP-060/R9). */
async function commitRenumber(ws: Workspace, eff: Workspace, id: string, branch: string, base: string, mode: SyncMode,
  plan: RenumberPlan, conflicted: readonly string[], tip: string, attempt: SyncAttempt,
): Promise<{ tip: string } | StartRefusal> {
  const root = ws.projectRoot;
  const { before, baseTip, baseRef, checkedOut, provisional, renumberRefusal, undo } = attempt;
  const unsafe = async (issue: RenumberIssue): Promise<StartRefusal> => {
    const stopped = undo(tip, no(issue.error));
    return stopped.undoWarning === undefined ? renumberRefusal(issue) : stopped;
  };
  if (mode !== 'merge') await pauseBeforeRenumber();
  const moved = () => resolveCommit(root, baseRef) !== baseTip;
  const retry = () => no(`${base} moved during sync; run it again`);
  if (mode !== 'merge' && moved()) return undo(tip, retry());
  if (currentBranch(root) !== checkedOut || resolveCommit(root, 'HEAD') !== tip) return no(branchMoved(branch));
  const graphPath = toPosix(join(specFolder(ws), GRAPH_PATH));
  const stagedRewrite = stageRenumber(ws, tip, plan, tip === before ? undefined : conflicted.includes(graphPath));
  if ('error' in stagedRewrite) return unsafe(stagedRewrite);
  let generatedPatch = '';
  const unstage = (patch: string) => patch === '' || gitWithInput(root, ['apply', '--index', '--reverse', '--whitespace=nowarn'], patch).code === 0;
  const abandon = (refusal: StartRefusal) => {
    if (unstage(generatedPatch) && unstage(stagedRewrite.patch)) return undo(tip, refusal);
    return no(`${refusal.error} Could not undo the sync of ${branch}; its work was kept.`);
  };
  if (mode !== 'merge' && moved()) return abandon(retry());
  const changedIndex = () => no(`the staged files changed while renumbering ${branch}`);
  const writeTree = () => {
    const tree = git(root, ['write-tree']);
    return tree.code === 0 ? tree.stdout.trim() : null;
  };
  if (writeTree() !== stagedRewrite.tree) return abandon(changedIndex());
  let expectedTree = stagedRewrite.tree;
  const rebuilt = provisional ? { ok: true as const, ran: false } : await rebuildProjectGenerated(eff, root, conflicted);
  if (!rebuilt.ok) return abandon(no(rebuilt.error));
  if (rebuilt.ran) {
    const delta = git(root, ['diff', '--name-only', '--relative', '--no-renames', '-z', '--cached', expectedTree]);
    if (delta.code !== 0) return abandon(changedIndex());
    const changed = delta.stdout.split('\0').filter(Boolean);
    const generated = changed.filter((path) => isProjectGenerated(eff, path));
    if (generated.length > 0) {
      const diff = git(root, ['--literal-pathspecs', 'diff', '--binary', '--full-index', '--no-color', '--no-renames', '--no-ext-diff', '--no-textconv',
        '--src-prefix=a/', '--dst-prefix=b/', '--cached', expectedTree, '--', ...generated]);
      if (diff.code !== 0) return abandon(changedIndex());
      generatedPatch = diff.stdout;
    }
    const result = writeTree();
    if (result === null || generated.length !== changed.length || changed.some((path) => plan.files.has(path)
      || [...plan.files.values()].some((edit) => edit.rename === path) || specGenerated(ws).some((pattern) => path === pattern || path.startsWith(pattern)))) {
      return abandon(changedIndex());
    }
    expectedTree = result;
  }
  if (mode !== 'merge' && moved()) return abandon(retry());
  if (currentBranch(root) !== checkedOut || resolveCommit(root, 'HEAD') !== tip) return no(branchMoved(branch));
  const trailers = [...plan.mapping].map(([old, next]) => `Renumbered: ${old} -> ${next}`).join('\n');
  const message = `${id}: renumber IDs colliding with ${base}\n\n${trailers}\nSpec-Ticket: ${id}`;
  const commit = git(root, ['commit', '-q', '-m', message]);
  if (commit.code !== 0) return abandon(no(`git could not commit the renumbering of ${branch}: ${commit.stderr.trim() || commit.stdout.trim()}`));
  attempt.recordCommit();
  const last = resolveCommit(root, 'HEAD');
  if (last === null) return no(`cannot read the tip of ${branch} after renumbering`);
  const parent = resolveCommit(root, `${last}^1`);
  const resultTree = git(root, ['rev-parse', `${last}^{tree}`]);
  const recorded = git(root, ['show', '-s', '--format=%B', last]);
  const trailersFound = recorded.stdout.split('\n').filter((line) => /^(Spec-Ticket|Renumbered):/.test(line));
  const verified = resultTree.code === 0 && resultTree.stdout.trim() === expectedTree && recorded.code === 0
    && recorded.stdout.startsWith(`${id}: renumber IDs colliding with ${base}\n`)
    && trailersFound.join('\n') === `${trailers}\nSpec-Ticket: ${id}`;
  if (parent !== tip) {
    // Drop our commit without dropping the intervening parent or a commit we did not make.
    const refusal = no(branchMoved(branch));
    return verified && parent !== null ? undo(last, refusal, parent) : refusal;
  }
  if (!verified) {
    return undo(last, no(`could not verify the renumber commit on ${branch}`));
  }
  return mode !== 'merge' && moved() ? undo(last, retry()) : { tip: last };
}

async function ticketStart(ws: Workspace, id: string, role: Role, args: Args, now: () => string, timeout: number): Promise<Out> {
  if (!ws.tickets.tickets.some((t) => t.id === id) && !gateFor(ws, id)) return unknownTicket(ws, id);
  const s = await startTicket(ws, id, role, now, timeout);
  if (!s.ok) return s.unchecked ? { ...fail(s.error), code: 3 } : fail(s.error);
  const out = args.format === 'json' ? json({ ticket: id, branch: s.branch, created: s.created, stage: role, status: 'in_progress' }) : ok(`${id}: stage ${role} on ${s.branch}${s.created ? ` (created from ${s.base})` : ''}\n`);
  return s.warning === undefined ? out : { ...out, stderr: `${s.warning}\n` };
}

/** Commits these files together, and nothing else. On a refusal the staged state is undone and the reason returned; the caller puts the files back. */
function commitFiles(ws: Workspace, files: readonly string[], message: string, purpose: { readonly kind: 'ticket' | 'combine' | 'close'; readonly ticket: string }, parent?: string): string | null {
  const add = git(ws.projectRoot, ['add', '--', ...files]);
  // A new ticket and a combine commit under a spec-owned marker bound to their files, so the enforcement hooks let them through (X140).
  const commit = add.code !== 0 ? add
    : commitWithToken(ws, purpose, ['commit', '-q', '-m', `${message}\n\nSpec-${purpose.kind === 'close' ? 'Close' : 'Ticket'}: ${purpose.ticket}`, '--', ...files], parent);
  if (commit.code === 0) return null;
  git(ws.projectRoot, ['reset', '-q', '--', ...files]);
  const detail = (commit.stderr.trim() || commit.stdout.trim()).split('\n').slice(0, 3).join(' ');
  return `git could not commit ${files.join(', ')}: ${detail.replace(/; nothing was saved$/, '')}; nothing was saved`;
}

/**
 * spec ticket combine <INTO> <FROM>...: INTO takes over the work of each FROM, which is marked
 * absorbed and keeps its file. Files in this repository are committed together on the base branch.
 */
async function ticketCombine(ws: Workspace, args: Args): Promise<Out> {
  const [, intoId, ...fromIds] = args.positionals;
  if (!intoId || fromIds.length === 0) return usageError('usage: spec ticket combine <INTO> <FROM>...', USAGE);
  const find = (id: string): Ticket | null => (PATTERNS.ticket.test(id) ? (ws.tickets.tickets.find((t) => t.id === id) ?? null) : null);
  for (const id of [intoId, ...fromIds]) if (find(id) === null) return unknownTicket(ws, id);
  const into = find(intoId) as Ticket;
  const named = [...new Set(fromIds)].map((id) => find(id) as Ticket);
  const problems = combineProblems(into, named, { tickets: ws.tickets.tickets, worktrees: ws.ticketGit.worktrees });
  if (problems.length > 0) return { stdout: '', stderr: `${problems.join('\n')}\n`, code: 1 };

  const repo = ws.ticketsInRepo && isRepo(ws.projectRoot);
  if (repo) {
    const base = ticketBaseCheckout(ws, 'combine');
    if ('error' in base) return fail(base.error);
  }
  const plan = planCombine(into, named.filter((t) => t.id !== into.id));

  // Where each ticket's live copy is: a file in this tree is committed here; one on a branch or in
  // another worktree is saved there.
  const local = plan.patches.map((p) => p.id).filter((id) => repo && !ws.ticketGit.live.has(id));
  const before = new Map(local.map((id) => [id, readFileSync(resolve(ws.projectRoot, `${ws.ticketsRel}/${id}.md`), 'utf8')]));
  const putBack = (): void => {
    for (const [id, text] of before) writeFileSync(resolve(ws.projectRoot, `${ws.ticketsRel}/${id}.md`), text, 'utf8');
  };
  const saved = new Map<string, Ticket>();
  for (const { id, patch } of plan.patches) {
    const r = await ws.store.update(id, patch, `${plan.patches[0]?.id ?? id}: combine ${plan.absorbed.map((a) => a.id).join(', ')}`);
    if (!r.ok) {
      putBack();
      return fail(r.error);
    }
    saved.set(id, r.ticket);
  }
  if (local.length > 0) {
    const refused = commitFiles(ws, local.map((id) => `${ws.ticketsRel}/${id}.md`), `${into.id}: combine ${plan.absorbed.map((a) => a.id).join(', ')}`, { kind: 'combine', ticket: into.id });
    if (refused !== null) {
      putBack();
      return fail(refused);
    }
  }
  const tickets = ws.tickets.tickets.map((t) => saved.get(t.id) ?? t);
  const merged = saved.get(into.id) as Ticket;
  const gate = gateTicket(ws.spec, buildIndex(ws.spec), into.id, merged, [], dependencies([...tickets, ...ws.archivedDependencies()], ws.ticketGit.branches, ws.ticketGit.mergedIntoBase));
  if (args.format === 'json') return json({ ticket: into.id, absorbed: plan.absorbed, gate });
  return ok(`${renderCombine(into.id, plan.absorbed)}\n\n${renderGate(gate, merged.file)}`);
}

/** The blocked stages' stashes of a ticket, in the order `git stash list` has them (TKT-012/R12). */
function keptStashes(root: string, id: string): KeptStash[] {
  const list = git(root, ['stash', 'list', '--format=%H %gs']);
  if (list.code !== 0) return [];
  const named = new RegExp(`(?:^|: )(${id} [a-z-]+: blocked|${closeStashName(id)})$`);
  const kept: KeptStash[] = [];
  list.stdout.split('\n').filter((l) => l !== '').forEach((line, at) => {
    const space = line.indexOf(' ');
    const name = named.exec(line.slice(space + 1))?.[1];
    if (name === undefined) return;
    kept.push({ name, ref: `stash@{${String(at)}}`, commit: git(root, ['rev-parse', '--short', line.slice(0, space)]).stdout.trim() });
  });
  return kept;
}

/** Read a ticket from a fixed base parent, never from an uncommitted copy. */
function baseTicket(root: string, parent: string, path: string, id: string): Ticket | null {
  const ticket = ticketAt(root, parent, path);
  return ticket?.id === id ? ticket : null;
}

export async function cmdTicketClose(specRoot: string, root: string, config: Workspace['config'], args: Args, cwd: string): Promise<Out> {
  const [, id, ...extra] = args.positionals;
  const { supersededBy: by, resolvedBy } = args;
  if (!id || (by === null) === (resolvedBy === null) || extra.length > 0) return usageError(CLOSE_USAGE, USAGE);
  const store = config?.tickets;
  const tickets = args.tickets ? resolve(cwd, args.tickets) : resolve(root, store?.adapter === 'files' ? store.dir : 'tickets');
  const ticketsRel = toPosix(relative(root, tickets));
  const repo = git(root, ['rev-parse', '--show-toplevel']);
  const unfit = !args.tickets && store?.adapter === 'command' ? 'this project keeps them in a tracker'
    : ticketsRel.startsWith('..') || (repo.code === 0 && relativeInside(tickets, repo.stdout.trimEnd()) === null) ? `${ticketsRel} is outside it`
      : repo.code !== 0 ? `${root} is in no git repository` : null;
  if (unfit !== null) return fail(`spec ticket close needs tickets as files in this git repository; ${unfit}`);
  if (!PATTERNS.ticket.test(id)) return usageError(`Unknown ${id}.`, USAGE);
  if (by !== null && !PATTERNS.ticket.test(by)) return usageError(`Unknown ${by}.`, USAGE);

  const path = startLockPath(root, id);
  const mergePath = lockPath(root, 'merge.lock');
  if (path === null || mergePath === null) return fail(`${root} is not a git repository`);
  const start = tryLock(path, { details: CLOSE_LOCK_COMMAND });
  if (!start.ok) return fail(`${id} is already busy; run the close again when the start lock is released`);
  try {
    const base = ticketBaseCheckout({ projectRoot: root, config }, 'close');
    if ('error' in base) return fail(base.error);
    const merge = tryLock(mergePath);
    if (!merge.ok) return fail('a merge is running; run the close again when it ends');
    try {
      return closeLocked(await loadWorkspace(specRoot, tickets, cwd, root), args.format, id, by, resolvedBy);
    } finally {
      merge.release();
    }
  } finally {
    start.release();
  }
}

function closeLocked(ws: Workspace, format: Args['format'], id: string, by: string | null, resolvedBy: string | null): Out {
  const { projectRoot: root, ticketsRel } = ws;
  const checkout = ticketBaseCheckout(ws, 'close');
  if ('error' in checkout) return fail(checkout.error);
  const { branch: base, tip: parent } = checkout;
  const ticket = ws.tickets.tickets.find((t) => t.id === id);
  if (!ticket) return unknownTicket(ws, id);
  if (parent === null) return fail(`${id} has no valid file on ${base}`);
  const file = `${ticketsRel}/${id}.md`;
  const abs = resolve(root, file);
  const before = baseTicket(root, parent, file, id);
  const supersedingFile = by === null ? undefined : ws.allTickets().tickets.find((t) => t.id === by)?.file;
  const superseding = by === null ? null : baseTicket(root, parent, supersedingFile ?? `${ticketsRel}/${by}.md`, by);
  if (by !== null && superseding === null) return unknownTicket(ws, by);
  const liveSuperseding = ws.tickets.tickets.find((t) => t.id === by && t.data.status === 'absorbed');
  const status = git(root, ['--literal-pathspecs', 'status', '--porcelain', '-z', '--untracked-files=all', '--', file, eventPath(file)]);
  if (status.code !== 0) return fail(`git could not check ${file}: ${status.stderr.trim()}`);
  const { problems, hadAbsorbedTickets } = checkClose(ticket, liveSuperseding ?? superseding, {
    base, baseCopy: before, uncommitted: status.stdout !== '', tickets: ws.allTickets().tickets,
  });
  const resolution = resolvedBy === null ? null : closeResolution(root, ws.specRoot, parent, resolvedBy);
  if (resolvedBy !== null && resolution === null) problems.push(`${resolvedBy} is not a committed decision or a uniquely identified commit on ${base}`);
  if (problems.length > 0) return fail(problems.join('\n'));
  if (before === null || !lstatSync(abs, { throwIfNoEntry: false })?.isFile()) return fail(`${file} is not a regular ticket file on ${base}`);
  const reason: CloseReason | null = by !== null ? { key: 'absorbed_into', value: by }
    : resolution !== null ? { key: 'resolved_by', value: resolution } : null;
  if (reason === null) return fail(`no verified close reason for ${id}`);
  const text = closedTicketText(before, reason);
  if (text === null || parseTicket(file, text).ticket === null) return fail(`closing ${id} would break its schema; nothing was saved`);

  const branch = ticketBranch(id);
  const role = ticket.data.stage;
  let tree: string | null;
  try {
    tree = worktreeBranches(root, true).get(branch) ?? (role === null ? null : rebasingWorktree(root, branch) ?? null);
  } catch (error) {
    return fail(`cannot verify the worktree for ${id}: ${String(error)}`);
  }
  let stash: string | null = null;
  let merging = false;
  const undoStash = (): string | null => stash === null || (tree !== null && currentBranch(tree) === branch && restoreCloseStash(tree, stash))
    ? null : restoreStashAdvice(stash);
  if (role !== null && tree !== null) {
    const top = git(tree, ['rev-parse', '--show-toplevel']);
    const shared = commonDir(tree);
    if (top.code !== 0 || realPath(top.stdout.slice(0, -1)) !== realPath(tree)
      || shared === null || realPath(shared) !== realPath(commonDir(root) ?? root)) {
      return fail(`cannot verify ${tree} as the worktree for ${branch}`);
    }
    const prefix = ws.ticketGit.prefix;
    const projectPrefix = prefix === '' ? '' : `${prefix.replace(/\/+$/, '')}/`;
    const generated = (path: string): boolean => path.startsWith(projectPrefix) && isGenerated(ws, path.slice(projectPrefix.length));
    if (isMergeStage(ticket.data, role)) {
      merging = mergingTip(tree) !== null;
      const failure = setMergeAside(join(tree, prefix), ticketsRel, ticket, (path) => isGenerated(ws, path));
      if (failure !== null) return fail(failure);
    }
    const saved = stashForClose(tree, toPosix(join(prefix, ticketsRel)), id, generated);
    stash = saved.stash;
    if (saved.error !== undefined) {
      const recovery = undoStash();
      return fail(recovery === null ? saved.error : `${saved.error}; ${recovery}`);
    }
  }

  let wrote = false;
  let refused: string | null;
  try {
    // Revalidate the checked parent and the clean checkout after the stash, just before the commit.
    const clean = git(root, ['--literal-pathspecs', 'status', '--porcelain', '-z', '--untracked-files=all', '--', file, eventPath(file)]);
    const entry = lstatSync(abs, { throwIfNoEntry: false });
    const checkout = ticketBaseCheckout(ws, 'close');
    if ('error' in checkout) refused = checkout.error;
    else if (resolveCommit(root, 'HEAD') !== parent) refused = branchMoved(base);
    else if (clean.code !== 0 || clean.stdout !== '' || !entry?.isFile()) {
      refused = `${base} or ${file} changed during the close; run the close again; nothing was saved`;
    } else {
      replaceFileSync(abs, text, entry.mode & 0o777);
      wrote = true;
      refused = by !== null
        ? commitFiles(ws, [file], `${by}: close ${id} as superseded`, { kind: 'combine', ticket: by }, parent)
        : commitFiles(ws, [file], `${id}: close as resolved by ${reason.value}`, { kind: 'close', ticket: id }, parent);
    }
  } catch (error) {
    refused = `could not close ${id}: ${String(error)}; nothing was saved`;
  }
  if (refused !== null) {
    let baseRestore: string | null = null;
    try {
      if (wrote) {
        const entry = lstatSync(abs, { throwIfNoEntry: false });
        if (entry?.isFile() && readFileSync(abs, 'utf8') === text) replaceFileSync(abs, before.text, entry.mode & 0o777);
        else baseRestore = `${file} changed during rollback and was left untouched`;
      }
    } catch (error) {
      baseRestore = `could not restore ${file}: ${String(error)}`;
    }
    const recovery = undoStash();
    const kept = merging ? `the merge of ${base} is no longer in progress; run spec next ${id} --restart to start it again` : 'the worktree is as it was';
    return fail([refused, baseRestore, recovery ?? (baseRestore === null ? kept : null)].filter(Boolean).join('; '));
  }

  const hasBranch = branchExists(root, branch);
  const warning = role === null ? undefined : `a subagent may still be running ${role} ${tree === null ? `on ${branch} (no worktree)` : `in ${tree}`}`;
  const stem = {
    ticket: id,
    ...(by !== null ? { absorbedInto: by } : { resolvedBy: reason.value }),
    worktree: tree,
    branch: hasBranch ? branch : null,
    tip: hasBranch ? git(root, ['rev-parse', '--short', `refs/heads/${branch}`]).stdout.trim() : null,
    unmerged: hasBranch ? Number(git(root, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${branch}`]).stdout.trim()) || 0 : 0,
    stashes: keptStashes(root, id),
    ...(warning === undefined ? {} : { warning }),
  };
  const result: CloseResult = { ...stem, ...(hadAbsorbedTickets ? { hadAbsorbedTickets: true } : {}), cleanup: closeCleanup(stem) };
  return format === 'json' ? json(result) : { ...ok(renderClose(result, base, ticket.data.history.length)), stderr: warning === undefined ? '' : `${warning}\n` };
}

/**
 * spec ticket new: a ticket from JSON on stdin ({ type, title, touches, violates, depends_on,
 * questions, lane, body }), with the next free ID. In a repository the ticket file is committed on its
 * own, so worktrees made from this branch see it. Prints the ID and what the gate says.
 */
async function ticketNew(ws: Workspace, args: Args, stdin: string, cwd: string): Promise<Out> {
  // A file path, or stdin. Claude Code refuses heredocs that hold JSON ("brace with quote
  // character"), so agents write the JSON to a file with their file tool and pass its path.
  const path = args.positionals[1];
  let text = stdin;
  if (path !== undefined) {
    const abs = resolve(cwd, path);
    if (!existsSync(abs)) return fail(`${path} does not exist`);
    text = readFileSync(abs, 'utf8');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    const where = path === undefined ? 'on stdin' : `from ${path}`;
    return usageError(`spec ticket new reads the ticket as JSON ${where}: { "type", "title", "touches", "violates", "depends_on", "questions", "lane", "body" }`, USAGE);
  }
  const r = prepareNewTicket(raw, (type) => nextTicketId(type, ws.store.taken(ws.tickets, ws.ticketGit)), ws.ticketsRel, specFolder(ws));
  if ('error' in r) return fail(r.error);
  const { id, input } = r;
  if (args.dryRun) {
    const gate = gateTicket(ws.spec, buildIndex(ws.spec), id, r.ticket, [], depsOf(ws));
    const { lane } = input;
    if (args.format === 'json') return json({ ticket: id, file: null, dryRun: true, ...(lane === undefined ? {} : { lane }), gate });
    return ok(`${id} would be created (dry run; nothing saved)\n${lane === undefined ? '' : `lane: ${lane}\n`}\n${renderGate(gate, null)}`);
  }
  const repo = ws.ticketsInRepo && isRepo(ws.projectRoot);
  if (repo) {
    const base = ticketBaseCheckout(ws, 'new');
    if ('error' in base) return fail(base.error);
  }
  const saved = await ws.store.create(id, r.text);
  if (!saved.ok) return fail(saved.error);
  if (saved.file && repo) {
    const refused = commitFiles(ws, [saved.file], `${id}: new ${input.type}, ${input.title}`, { kind: 'ticket', ticket: id });
    if (refused !== null) {
      rmSync(resolve(ws.projectRoot, saved.file), { force: true });
      return fail(refused);
    }
  }
  const gate = gateTicket(ws.spec, buildIndex(ws.spec), id, r.ticket, [], depsOf(ws));
  if (args.format === 'json') return json({ ticket: id, file: saved.file, gate });
  return ok(`${id} created${saved.file ? ` (${saved.file})` : ''}\n\n${renderGate(gate, saved.file)}`);
}

/**
 * spec ticket answer <TICKET> <Q> <answer>: answers one of the ticket's own questions, wherever
 * the ticket's live copy is. Questions on spec units are answered in the spec.
 */
async function ticketAnswer(ws: Workspace, args: Args, now: () => string): Promise<Out> {
  const [, id, q, ...words] = args.positionals;
  const answer = words.join(' ').trim();
  if (!id || !q || answer === '' || args.back === '') return usageError('usage: spec ticket answer <TICKET> <Q> <answer> [--back <role>]', USAGE);
  const back = args.back;
  if (back !== null && !(ROLES as readonly string[]).includes(back)) return usageError(`Unknown role ${back}. Roles: ${ROLES.join(', ')}`, USAGE);
  if (!PATTERNS.ticket.test(id)) return unknownTicket(ws, id);
  const ticket = ws.tickets.tickets.find((t) => t.id === id);
  if (!ticket) return unknownTicket(ws, id);
  if (back !== null && ticket.data.status === 'absorbed') return fail(`${id} is closed`);
  const qid = q.replace(`${id}#`, '');
  if (q.includes('#') && !q.startsWith(`${id}#`)) return fail(`${q} is a question on ${q.split('#')[0] ?? ''}, a spec unit: answer it in its spec file`);
  const question = ticket.data.questions.find((x) => x.id === qid);
  if (!question) return fail(`${id} has no question ${qid}; its questions: ${ticket.data.questions.map((x) => x.id).join(', ') || 'none'}`);
  const questions = ticket.data.questions.map((x) => (x.id === qid ? { ...x, answer } : x));
  // A blocked ticket goes back to open: the gate decides whether it is ready again.
  let patch: TicketPatch = ticket.data.status === 'blocked' ? { questions, status: 'open' } : { questions };
  if (back !== null) {
    const d = ticket.data;
    if (d.status === 'in_progress' && d.stage !== null) return fail(`${id} has its ${d.stage} stage running; finish it before going back`);
    const finished = [...new Set(d.history.filter((h) => h.result === 'done').map((h) => h.role))];
    if (!finished.includes(back as Role)) return fail(`${id} has no finished ${back} stage to go back to; stages it has finished: ${finished.join(', ') || 'none'}`);
    const untested = backRefusal(id, d.type, d.lane, d.history, back as Role);
    if (untested !== null) return fail(untested);
    const entry: HistoryEntry = { at: now(), role: back as Role, result: 'reopened', summary: `reopened by ${id}#${qid}`, verdict: null, assumed: [] };
    patch = { questions, status: 'open', history: [...d.history, entry] };
  }
  const r = await ws.store.update(id, patch, `${id}: answer ${qid}`);
  if (!r.ok) return fail(r.error);
  const gate = gateTicket(ws.spec, buildIndex(ws.spec), id, r.ticket, [], depsOf(ws));
  if (args.format === 'json') return json(back === null ? { ticket: id, question: qid, answer, ready: gate.ready } : { ticket: id, question: qid, answer, ready: gate.ready, next: back });
  return ok(`${id}#${qid} answered.${gate.ready ? ` ${id} is ready again.` : ` ${id} is still not ready; spec gate ${id} says why.`}\n${back === null ? '' : `next: ${back}\n`}`);
}
