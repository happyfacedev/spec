// Merge a done ticket only after its off-branch candidate passes the full gate.
import { join, relative, resolve } from 'node:path';
import { PATTERNS } from '../core/ids';
import { mergeHoldText } from '../core/merge-order';
import { parseConfig } from '../core/parse/tickets';
import { laneOf, pipelineOf } from '../core/pipeline';
import { TICKET_EVENTS_FORMAT, type Config, type HistoryEntry } from '../core/schemas';
import { archiveTickets } from './ticket-storage';
import { flakyNotices, singleLineDiagnostic, testRunPassed, testStartLoadLine, type TestRun } from '../core/test-report';
import { realPath, replaceFileSync, toPosix } from '../io/fs';
import { collectFullReport } from '../io/full-test-reports';
import { changedPaths, checkedOutLocalBranch, currentBranch, ignoresCase, projectRelative, resolveLocalBase } from '../io/git';
import { lockPath, startLockPath, tryLock, waitForLock } from '../io/lock';
import { branchMoved, rebasingWorktree, ticketBranch, ticketGitState, worktreeBranches } from '../io/ticket-git';
import { clearSetupMarkers } from '../io/ticket-state';
import { failedEntryDiagnostics, resolveTestGate, runTestGate } from '../io/test-gate';
import { hasParentTestTurn, testRunLocation, withInterruptCleanup, type PlainShell } from '../io/test-run-turn';
import { hasLoadThreshold, waitForTestLoad } from '../io/test-load';
import { localConfigDiagnostic } from '../io/local-config';
import { effectiveTestPolicy, readLocalTestConfig, type LocalTestSettings } from '../io/test-policy';
import { keepBaseCoverage } from '../io/test-run-store';
import { type Workspace, loadWorkspace, reloadWorkspace } from '../io/workspace';
import { type Args, parseArgs, USAGE } from './args';
import { cmdLint } from './commands';
import { activeLandingBypass, agentHarness, cmdVerifyHistory, commitWithToken } from './enforcement';
import { landingGeneratedProblem } from './generated';
import { holdLandingTickets, landingPreflight, stageLanding } from './land';
import { GIT_LOCALE, cleanAbandonedCandidates, createCandidate, gitDetail, gitTip, inside, mergeGit, prepareCandidate, restoreCandidate, shellIssue, type Candidate, type PreparedCandidate } from './merge-candidate';
import { acquireMergeLock, mergeLine, mergeProgress, mergeStatus, type MergeProgress } from './merge-progress';
import { addedPaths, branchIssue, dirtyMessage, indexLockIssue, pathsInCheckout, publishCandidate, publishError, type RefusalText } from './merge-publish';
import { type Out, json, ok, usageError } from './output';
import { SETUP_LOCK_WAIT_MS, busyMessage } from './worktree';
import { specFolder } from './committed-spec';
import { inProgressOperation } from '../io/git-operation';
import type { Ticket } from '../core/model';
import { prepareRenumber } from './sync-renumber';
import { mergeGitState, mergeOrderFor } from './overlap';
import { syncWithBase } from './tickets';
import { authoredConflicts, mergesByUnit } from './unit-sync';
import { projectBaseBranch } from './ticket-comparison';
import { ticketMachinery } from './ticket-machinery';

export type MergeResult = { ok: true; ticket: string; commit: string; rebuilt: boolean; worktreeBusy?: string; worktreeKept?: string; afterMergeError?: string } | { ok: false; ticket: string; error: string; next?: 'implementer' | 'spec-writer' };

type Write = (text: string) => void;

function refusal(ticket: string, error: string): Extract<MergeResult, { ok: false }> {
  return { ok: false, ticket, error };
}

/**
 * Removes a merged ticket's worktree and `.failed` marker, under the ticket's lock. Called with the
 * merge lock held (WSP-006/R8, WSP-007/R1). `removed` is the tree's path when it was removed; `busy`
 * is the lock holder's message when the lock stayed held.
 */
async function removeMergedWorktree(root: string, id: string, base: string, onRemoved: (path: string) => void): Promise<{ removed?: string; busy?: string; kept?: string }> {
  const lockFile = lockPath(root, `worktree-${id}.lock`);
  const ticketLock = lockFile === null ? null : await waitForLock(lockFile, SETUP_LOCK_WAIT_MS);
  if (ticketLock !== null && !ticketLock.ok) return { busy: busyMessage(id, ticketLock.holder) };
  try {
    // Read under the lock: an add that held it may have made or changed the tree.
    const tree = ticketGitState(root, null, base).worktrees.get(id);
    if (tree === undefined) {
      // A removal that died after git took the tree away leaves its marker; the .txt record stays.
      clearSetupMarkers(root, id);
      return {};
    }
    const resolved = realPath(tree);
    const removal = mergeGit(root, ['worktree', 'remove', tree]);
    if (removal.code === 0) {
      clearSetupMarkers(root, id);
      onRemoved(resolved);
      return { removed: tree };
    }
    // Git kept the tree (and so its setup state): say why (WSP-006/R8).
    const dirty = changedPaths(tree);
    if (dirty.length > 0) return { kept: `${tree} has uncommitted changes: ${dirty.slice(0, 5).join(', ')}` };
    return { kept: `git could not remove ${tree}: ${(removal.stderr.trim() || removal.stdout.trim()).split('\n')[0] ?? ''}` };
  } finally {
    if (ticketLock?.ok) ticketLock.release();
  }
}

function testFailure(branch: string, run: TestRun, diagnostic?: ReturnType<typeof resolveTestGate>) {
  const flaky = ' (flaky: failed, then passed on the rerun)';
  const named = run.endedEarly ? [] : [...run.tests.filter((t) => t.status === 'failed'), ...(run.newFailures ?? [])].filter((t) => t.name.trim());
  const files = run.endedEarly ? [] : failedEntryDiagnostics(run);
  const failures = [...named.map((test) => test.name), ...files].map(singleLineDiagnostic);
  const shown = failures.slice(0, 3).map((failure, i) => failure + (named[i] && diagnostic?.cleared.has(named[i]) ? flaky : ''));
  const detail = run.endedEarly ? singleLineDiagnostic(`the merge test run ended early: ${run.error}`)
    : shown.length > 0 ? shown.join('; ')
      : singleLineDiagnostic(run.error ?? `exit ${run.exitCode}`) + (diagnostic && testRunPassed(run.rerun ?? null) ? flaky : '');
  return { error: `after merging ${branch} tests fail (${detail}); ${branch} stays unmerged`, failures };
}

type TestOutput = { stdout: string; stderr: string };

function saveMergeTestOutput(root: string, id: string, output: readonly TestOutput[]): string {
  try {
    // The merge lock is already held in this directory.
    const file = lockPath(root, `merge-tests-${id}.txt`);
    if (file === null) return '';
    const contents = output.map(({ stdout, stderr }, index) =>
      `=== Run ${index + 1} stdout ===\n${stdout}\n=== Run ${index + 1} stderr ===\n${stderr}`).join('\n');
    replaceFileSync(file, contents, 0o600);
    return `; test output: ${file}`;
  } catch {
    return '';
  }
}

/** One argument of the command; a ticket can be named twice, so its place tells the results apart. */
interface MergeRequest {
  readonly id: string;
  readonly at: number;
}

/** A ticket to merge, and the undecided arguments after it that may share its gate (WSP-013/R1). */
interface MergeRun {
  readonly head: MergeRequest;
  readonly later: readonly MergeRequest[];
  readonly byAgent: boolean;
  readonly onRemoved: (path: string) => void;
  /** Refusals of the tickets passed over. They stand when the batch is formed again on a moved base. */
  readonly passed: Map<number, MergeResult>;
  /** The tickets a refusal covers: the first alone until its batch is formed. */
  batch: readonly MergeRequest[];
}

interface MergeOutcome {
  readonly decided: readonly (readonly [at: number, result: MergeResult])[];
  /** A batch whose gate failed decides nothing about its tickets (WSP-013/R4). */
  readonly failed?: { readonly step: string; readonly batch: readonly MergeRequest[] };
}

const refuseBatch = (run: MergeRun, text: RefusalText): MergeOutcome =>
  ({ decided: run.batch.map(({ id, at }) => [at, refusal(id, text(`spec merge ${id}`))]) });

async function mergeTickets(
  ws: Workspace, run: MergeRun, env: NodeJS.ProcessEnv, write: Write, notices: string[],
  localConfig: () => ReturnType<typeof readLocalTestConfig>,
): Promise<MergeOutcome | { configError: string }> {
  const { id } = run.head;
  const outcome = await runMerge<MergeOutcome>(ws, id, env, write, notices, localConfig, {
    eligible: (current, base) => 'ticket' in mergePreflight(current, id, base, run.byAgent),
    attempt: (current, life) => mergeAttempt(current, run, life),
    refuse: (text) => refuseBatch(run, text),
    again: `spec merge ${id}`,
  });
  return 'configError' in outcome ? outcome : { ...outcome, decided: [...run.passed, ...outcome.decided] };
}

interface MergeOperation<Result> {
  eligible: (ws: Workspace, base: MergeBase) => boolean;
  attempt: (ws: Workspace, life: AttemptLifecycle) => Promise<Result | 'moved' | 'needsPolicy'>;
  refuse: (text: RefusalText) => Result;
  again: string;
  ticketView?: 'checkout';
  hold?: (track: (release: () => void) => void) => string | null;
}

async function runMerge<Result>(
  ws: Workspace, id: string, env: NodeJS.ProcessEnv, write: Write, notices: string[],
  localConfig: () => ReturnType<typeof readLocalTestConfig>, operation: MergeOperation<Result>,
): Promise<Result | { configError: string }> {
  const root = ws.projectRoot;
  const path = lockPath(root, 'merge.lock');
  if (path === null) return operation.refuse(() => `${root} is not a git repository`);
  for (;;) {
    const current = await reloadWorkspace(ws, 'skip', operation.ticketView);
    const loadConfig = mergeBaseConfig(current);
    let policy: MergeTestPolicy | undefined;
    if (!('error' in loadConfig) && operation.eligible(current, loadConfig)) {
      const local = localConfig();
      const configError = localConfigDiagnostic(local.findings);
      if (configError !== '') return { configError };
      const { testLoad } = effectiveTestPolicy(loadConfig.config, local);
      const loadWaitSeconds = !hasLoadThreshold(testLoad) || testLoad.maxWaitSeconds === 0 || hasParentTestTurn(root, env)
        ? 0 : await withInterruptCleanup(() => {}, (_shell, _interrupted, signal) => waitForTestLoad(testLoad, env, write, signal));
      policy = { local, testLoad, loadWaitSeconds };
    }
    const result = await mergeLocked(ws, id, path, env, write, notices, policy, operation);
    if (result !== 'needsPolicy') return result;
    // A ticket became eligible while waiting for the lock. Resolve its policy before requesting it again.
  }
}

interface MergeTestPolicy {
  local: LocalTestSettings;
  testLoad: Config['testLoad'];
  loadWaitSeconds: number;
}

async function mergeLocked<Result>(
  ws: Workspace, id: string, path: string, env: NodeJS.ProcessEnv, write: Write,
  notices: string[], policy: MergeTestPolicy | undefined, operation: MergeOperation<Result>,
): Promise<Result | 'needsPolicy'> {
  const root = ws.projectRoot;
  const lock = await acquireMergeLock(path, id, env.SPEC_MERGE_LOCK_TIMEOUT_MS, write, operation.again);
  if (typeof lock === 'string') return operation.refuse(() => lock);
  const progress = mergeProgress(lock, id, write);
  let removeCandidate = () => {};
  const releases: (() => void)[] = [];
  const finish = () => {
    try {
      removeCandidate();
    } finally {
      for (const release of releases.splice(0).reverse()) release();
      lock.release();
    }
  };
  return withInterruptCleanup(finish, async (shell, interrupted) => {
    try {
      progress.step('preparing');
      cleanAbandonedCandidates(root);
      const unable = operation.hold?.((release) => { releases.push(release); });
      if (unable) return operation.refuse(() => unable);
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await reloadWorkspace(ws, 'skip', operation.ticketView);
        const flakes: string[] = [];
        const result = await operation.attempt(current, {
          progress, shell, interrupted, write, onInterrupt: finish, flakes,
          policy,
          track(candidate) {
            removeCandidate = () => {
              progress.step('cleanup');
              candidate.remove();
              removeCandidate = () => {};
            };
          },
          cleanup: () => { removeCandidate(); },
        });
        if (result !== 'moved') {
          notices.push(flakyNotices(flakes));
          return result;
        }
        // A moved base is possible only after the first gate ran.
        if (policy !== undefined) policy = { ...policy, loadWaitSeconds: 0 };
        progress.step('preparing');
      }
      const base = (await reloadWorkspace(ws, 'skip', operation.ticketView)).config?.baseBranch ?? 'main';
      return operation.refuse((again) => `${base} moved while testing; run ${again} again`);
    } finally {
      finish();
    }
  });
}

interface AttemptLifecycle {
  progress: MergeProgress;
  flakes: string[];
  policy: MergeTestPolicy | undefined;
  shell: PlainShell;
  interrupted: () => Promise<boolean>;
  write: Write;
  onInterrupt: () => void;
  track: (candidate: Candidate) => void;
  cleanup: () => void;
}

interface MergeBase {
  base: string;
  baseRef: string;
  before: string;
  config: Config;
}

const specConfigPath = (ws: Workspace): string => toPosix(relative(ws.projectRoot, join(ws.specRoot, 'config.json')));

function mergeBaseConfig(ws: Workspace): MergeBase | { error: string } {
  const root = ws.projectRoot;
  const name = checkedOutLocalBranch(root)?.startsWith('ticket/') === true
    ? projectBaseBranch(ws) : ws.config?.baseBranch ?? 'main';
  if (!ws.config) return { error: 'config.json has no testCommand to run on the merged result' };
  const resolved = resolveLocalBase(root, name, { env: GIT_LOCALE });
  if ('error' in resolved) return resolved;
  const { branch: base, ref: baseRef, tip: before } = resolved;
  const preflight = branchIssue(root, base) ?? indexLockIssue(root);
  if (preflight !== null) return { error: preflight };
  if (!before) return { error: publishError(`could not read ${baseRef}`) };
  const configBlob = mergeGit(root, ['show', `${before}:./${specConfigPath(ws)}`]);
  const config = configBlob.code === 0 ? parseConfig('config.json', configBlob.stdout).config : null;
  if (!config) return { error: 'config.json has no testCommand to run on the merged result' };
  return { base, baseRef, before, config };
}

/** WSP-007/R7: only a person lands a ticket with machinery. An agent's merge also stops when the changes cannot be read (PIP-071/R2). */
function personNeeded(ws: Workspace, ticket: Ticket, { before, config }: MergeBase, from: string, to: string): string | null {
  const root = ws.projectRoot;
  const diff = mergeGit(root, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--ignore-submodules=none', from, to]);
  if (diff.code !== 0) return publishError(gitDetail(diff));
  const changed = projectRelative(root, diff.stdout.split('\0').filter(Boolean));
  const machinery = ticketMachinery(ws, ticket, { base: before, config, project: root, specPrefix: specFolder(ws) }, changed, to);
  if ('error' in machinery) return publishError(machinery.error);
  return machinery.length === 0 ? null : mergeLine(`${ticket.id} changes spec's machinery (${machinery.join(', ')}); `
    + `ask the person to run .spec/bin/spec merge ${ticket.id} from their own terminal`);
}

/** The unmet dependency or merge order that holds a ticket's merge, with `landed` counted as merged (WSP-007/R5). */
function orderIssue(ws: Workspace, ticket: Ticket, landed: readonly string[]): string | null {
  const state = mergeGitState(ws);
  const order = mergeOrderFor(ws, { ...state, mergedIntoBase: new Set([...state.mergedIntoBase, ...landed]) })(ticket);
  if ('error' in order) return order.error;
  const [dependency] = order.dependencies;
  if (dependency !== undefined) return dependency.text;
  const [earlier] = order.after;
  return earlier === undefined ? null : mergeHoldText(earlier);
}

/**
 * Read-only checks shared by the load decision and the authoritative merge under the lock. `waits` marks an error that landing
 * other tickets can clear. For a ticket after the first of a batch, `scratch` is the batch's temporary worktree and `landed` its
 * tickets so far.
 */
function mergePreflight(
  ws: Workspace, id: string, mergeBase: MergeBase, byAgent: boolean, scratch?: string, landed: readonly string[] = [],
) {
  const { base, before } = mergeBase;
  const root = ws.projectRoot;
  const checkout = pathsInCheckout(root, scratch);
  const branch = ticketBranch(id);
  const tip = gitTip(root, `refs/heads/${branch}`);
  const fork = tip === null ? null : mergeGit(root, ['merge-base', before, tip]);
  try {
    const { tracked, untracked } = checkout.read();
    const added = fork?.code === 0 ? addedPaths(root, `${fork.stdout.trim()}..${tip}`) : [];
    const blocking = [...tracked, ...checkout.added(untracked, added), ...checkout.generated(ws, untracked)];
    if (blocking.length > 0) return { error: dirtyMessage(base, blocking) } as const;
  } catch (error) {
    return { error: publishError(mergeLine(String(error))) } as const;
  }

  const ticket = ws.tickets.tickets.find((t) => t.id === id);
  if (!ticket) return { error: `unknown ticket ${id}` } as const;
  if (ticket.data.status !== 'done') return { error: `${id} is ${ticket.data.status.replace('_', ' ')}, not done` } as const;
  if (!tip || !fork) return { error: `${branch} does not exist` } as const;
  if (mergeGit(root, ['merge-base', '--is-ancestor', tip, before]).code === 0) return { merged: branch } as const;
  const order = orderIssue(ws, ticket, landed);
  if (order !== null) return { error: order, waits: true } as const;
  const renumber = prepareRenumber(ws, id, tip, before);
  if (renumber && 'error' in renumber) return { error: renumber.error, waits: true } as const;
  if (byAgent) {
    const refused = fork.code === 0 ? personNeeded(ws, ticket, mergeBase, fork.stdout.trim(), tip) : publishError(gitDetail(fork));
    if (refused !== null) return { error: refused } as const;
  }
  // PIP-035/R5: the ticket branch is synced first for colliding IDs, and for a clash that merges by unit.
  const sync = renumber !== null || mergesByUnit(ws, tip, before);
  return { checkout, branch, tip, ticket, sync };
}

function checkGenerated(ws: Workspace, base: string, candidate: Candidate) {
  return (merged: Workspace): string | null => {
    try {
      const paths = pathsInCheckout(ws.projectRoot, candidate.path);
      const { untracked } = paths.read();
      const generated = [...paths.generated(ws, untracked), ...paths.generated(merged, untracked)];
      return generated.length === 0 ? null : dirtyMessage(base, generated);
    } catch (error) {
      return publishError(mergeLine(String(error)));
    }
  };
}

interface GateFailure {
  readonly error: string;
  /** The gate step that failed or gave no result, as WSP-013/R4 names it; left out for an interrupt. */
  readonly step?: string;
  /** Set when the test command ran: its unresolved failures and its output. */
  readonly tests?: { readonly failures: string[]; readonly output: TestOutput[] };
}

const INTERRUPTED = { error: 'merge interrupted' };

async function mergeChecks(
  candidate: Candidate, commit: string, merged: Workspace, base: MergeBase, branch: string, life: AttemptLifecycle, report: boolean,
): Promise<GateFailure | null> {
  const { config, before } = base;
  if (await life.interrupted()) return INTERRUPTED;

  life.progress.step('lint');
  const lint = cmdLint(merged, parseArgs(['lint']), candidate.root);
  if (lint.code !== 0) {
    return { step: 'lint', error: report ? `lint failed: ${lint.stderr || lint.stdout}`.trimEnd()
      : `after merging ${branch} the spec has lint errors; ${branch} stays unmerged` };
  }
  if (report) life.write('lint passed\n');
  for (const check of config.checkCommands ?? []) {
    if (typeof check !== 'string' && check.stages === 'intent') continue;
    const command = typeof check === 'string' ? check : check.command;
    const env = typeof check === 'string' ? process.env : { ...process.env, SPEC_CHECK_BASE: before };
    life.progress.step('check', command);
    const step = `check: ${mergeLine(command)}`;
    const issue = shellIssue(await life.shell(candidate.root, command, env, 10 * 60_000), report);
    if (issue !== null) return { step, error: `check failed: ${mergeLine(command)} (${issue}); ${branch} stays unmerged` };
    if (report) life.write(`check passed (${mergeLine(command)})\n`);
    const restored = restoreCandidate(candidate, commit);
    if (restored !== null) return { step, error: publishError(restored) };
  }
  return null;
}

async function mergeGate(
  root: string, candidate: Candidate, commit: string, merged: Workspace, base: MergeBase, checkoutTop: string,
  branch: string, life: AttemptLifecycle, policy: MergeTestPolicy, report = false,
): Promise<GateFailure | { first: TestRun; retained: ReturnType<typeof collectFullReport> | undefined }> {
  const { config } = base;
  const { local, testLoad, loadWaitSeconds } = policy;
  const checkFailure = await mergeChecks(candidate, commit, merged, base, branch, life, report);
  if (checkFailure !== null) return checkFailure;

  const enabled = config.flakyRerun !== false;
  const retained = config.scenarioTestCommand === undefined ? undefined : collectFullReport(candidate.root);
  const retryPreparation: { error: string | null } = { error: null };
  const output: TestOutput[] = [];
  const { run: first } = await runTestGate(candidate.root, config.testCommand, {
    command: 'spec merge',
    testTimeoutSeconds: config.mergeTestTimeout ?? config.testTimeout,
    ...effectiveTestPolicy(config, local),
    ...(report ? { requireTurn: 'repository' as const, asyncRunner: true } : {}),
    testLoad,
    preLockLoadWaitSeconds: loadWaitSeconds,
    ticket: null,
    location: testRunLocation(checkoutTop, null),
    repositoryRoot: root,
    captureIdentity: true,
    ...retained?.options,
    ...(report ? {} : { onOutput: ({ stdout, stderr }: TestOutput) => { output.push({ stdout, stderr }); } }),
    stderr: life.write,
    beforeStart: () => { life.progress.step('tests'); },
    beforeRetry: () => {
      retryPreparation.error = restoreCandidate(candidate, commit);
      if (retryPreparation.error !== null) return false;
      life.progress.step('tests');
      return true;
    },
    onEnd: (signal) => { if (signal !== null) life.onInterrupt(); },
  }, enabled ? 'enabled' : 'diagnostic');
  const restored = retryPreparation.error ?? restoreCandidate(candidate, commit);
  if (restored !== null) return { step: 'tests', error: publishError(restored) };
  const result = resolveTestGate(first);
  const checked = enabled ? result.run : first;
  if (enabled) life.flakes.push(...[...result.cleared].map((test) => test.name));
  if (!testRunPassed(checked)) {
    if (await life.interrupted()) return INTERRUPTED;
    if (hasLoadThreshold(testLoad)) {
      const line = testStartLoadLine(checked);
      if (line !== '') life.write(line);
    }
    const { error, failures } = testFailure(branch, checked, enabled ? undefined : result);
    return { step: 'tests', error, tests: { failures, output } };
  }
  if (report) life.write('tests passed\n');
  return { first, retained };
}

function mergeTicketDirectory(ws: Workspace, config: Config): string | null {
  if (config.checkCache === 'strict' || config.tickets.adapter !== 'files') return null;
  const dir = resolve(ws.projectRoot, config.tickets.dir);
  if (dir !== ws.ticketsDir || inside(ws.specRoot, dir)) return null;
  const repo = mergeGit(ws.projectRoot, ['rev-parse', '--show-toplevel']);
  if (repo.code !== 0) return null;
  const top = repo.stdout.replace(/\n$/, '');
  if (dir === top || !inside(dir, top)) return null;
  const path = toPosix(relative(top, dir));
  // Git output is decoded as UTF-8. A replacement character cannot establish a literal match.
  return path.includes('\ufffd') ? null : path;
}

function changesOnlyInTickets(root: string, before: string, after: string, directory: string, regularFilesOnly: boolean): boolean {
  // Raw records contain both modes and a literal NUL-terminated path. Disable config-dependent filtering.
  const out = mergeGit(root, ['diff', '--raw', '-z', '--no-renames', '--no-relative', '--no-ext-diff', '--ignore-submodules=none', before, after, '--']);
  if (out.code !== 0) return false;
  const fields = out.stdout.split('\0');
  if (fields.pop() !== '' || fields.length % 2 !== 0) return false;
  for (let i = 0; i < fields.length; i += 2) {
    const modes = /^:(\d{6}) (\d{6}) [a-f0-9]+ [a-f0-9]+ [ADMT]$/.exec(fields[i] ?? '');
    if (modes === null || !fields[i + 1]?.startsWith(directory + '/')) return false;
    if (regularFilesOnly && modes.slice(1).some((mode) => !['000000', '100644', '100755'].includes(mode))) return false;
  }
  return true;
}

/** A ticket of this merge as its candidate takes it. */
interface MergingTicket {
  readonly request: MergeRequest;
  readonly branch: string;
  readonly ticket: Ticket;
  readonly tip: string;
  readonly rebuiltOnSync: boolean;
}

/** The first ticket and those that joined it, each with its own candidate on the one before (WSP-013/R2). */
type PreparedTickets = readonly [PreparedTicket, ...PreparedTicket[]];
type PreparedTicket = MergingTicket & { readonly made: PreparedCandidate };

interface MergeAttempt {
  readonly ws: Workspace;
  readonly mergeBase: MergeBase;
  readonly run: MergeRun;
  readonly life: AttemptLifecycle;
}

/** The last candidate holds every ticket's change: the gate runs on it and the base moves to it. */
const lastCandidate = (tickets: PreparedTickets): PreparedCandidate => (tickets.at(-1) ?? tickets[0]).made;

function openCandidate({ ws, run, life }: MergeAttempt, parent: string): Candidate | { error: string } {
  const candidate = createCandidate(ws, run.head.id, parent, life.write);
  if (!('error' in candidate)) life.track(candidate);
  return candidate;
}

/** Every candidate of this merge is prepared here, so none is gated or published before the check of its machinery. */
async function prepareTicket(
  { ws, mergeBase, run, life }: MergeAttempt, candidate: Candidate, merging: MergingTicket, parent: string, setUp: boolean,
): Promise<PreparedTicket | { error: string; final?: true }> {
  const { config, base } = mergeBase;
  const { ticket, branch, tip } = merging;
  const made = await prepareCandidate(ws, candidate, { config, ticket, branch, before: parent, tip, setUp }, life.shell, checkGenerated(ws, base, candidate));
  if ('error' in made) return made;
  const refused = run.byAgent ? personNeeded(ws, ticket, { ...mergeBase, before: parent }, parent, made.commit) : null;
  return refused === null ? { ...merging, made } : { error: refused, final: true };
}

/** One candidate per ticket in a new worktree: the first on `parent`, each later one on the candidate before it. */
async function prepareTickets(
  attempt: MergeAttempt, candidate: Candidate, [head, ...later]: readonly [MergingTicket, ...MergingTicket[]], parent: string,
): Promise<PreparedTickets | { error: string; final?: true }> {
  const first = await prepareTicket(attempt, candidate, head, parent, false);
  if ('error' in first) return first;
  const tickets: [PreparedTicket, ...PreparedTicket[]] = [first];
  for (const merging of later) {
    const next = await prepareTicket(attempt, candidate, merging, lastCandidate(tickets).commit, true);
    if ('error' in next) return next;
    tickets.push(next);
  }
  return tickets;
}

/** What a merge of an already merged branch says, after the cleanup an ended merge left undone (WSP-007/R1). */
async function alreadyMerged({ ws, mergeBase: { base }, run, life }: MergeAttempt, id: string, branch: string): Promise<string> {
  life.progress.step('cleanup');
  const left = await removeMergedWorktree(ws.projectRoot, id, base, run.onRemoved);
  const tail = left.removed !== undefined ? `; removed its worktree ${left.removed}` : left.busy !== undefined ? `; its worktree was not removed: ${left.busy}` : '';
  return `${branch} is already merged into ${base}${tail}`;
}

/** Whether the ticket's branch changes the committed spec config, or Git cannot say. Such a ticket merges alone (WSP-013/R1). */
function changesConfig(ws: Workspace, before: string, tip: string): boolean {
  return mergeGit(ws.projectRoot, ['--literal-pathspecs', 'diff', '--quiet', '--no-ext-diff', `${before}...${tip}`, '--', specConfigPath(ws)]).code !== 0;
}

/** The ticket when it can follow the batch's tickets with its branch as it is, or null when it ends the batch (WSP-013/R1). */
function joiningTicket(
  { ws, mergeBase, run }: MergeAttempt, candidate: Candidate, tickets: PreparedTickets, request: MergeRequest,
): MergingTicket | null {
  const landed = tickets.map(({ ticket }) => ticket.id);
  const next = mergePreflight(ws, request.id, mergeBase, run.byAgent, candidate.path, landed);
  if (next.ticket === undefined) return null;
  const { branch, ticket, tip } = next;
  const preceding = lastCandidate(tickets).commit;
  // Exit code 1 alone says that the preceding candidate does not hold the branch.
  if (mergeGit(ws.projectRoot, ['merge-base', '--is-ancestor', tip, preceding]).code !== 1) return null;
  if (changesConfig(ws, mergeBase.before, tip)) return null;
  // Colliding IDs and clashes that merge by unit need a sync, which would bring unlanded work to the branch.
  if (prepareRenumber(ws, ticket.id, tip, preceding) !== null || authoredConflicts(ws, preceding, tip)?.length !== 0) return null;
  return { request, branch, ticket, tip, rebuiltOnSync: false };
}

/** WSP-013/R1: the tickets after the first join in order. Those WSP-007 refuses are passed over; the first that cannot join ends the batch. */
async function fillBatch(
  attempt: MergeAttempt, candidate: Candidate, first: PreparedTicket,
): Promise<{ candidate: Candidate; tickets: PreparedTickets } | { error: string }> {
  const { ws, mergeBase, run, life } = attempt;
  const tickets: [PreparedTicket, ...PreparedTicket[]] = [first];
  if (run.later.length === 0 || mergeBase.config.afterMerge !== undefined || changesConfig(ws, mergeBase.before, first.tip)) {
    return { candidate, tickets };
  }
  for (const request of run.later) {
    if (run.passed.has(request.at)) continue;
    if (await life.interrupted()) break;
    const own = mergePreflight(ws, request.id, mergeBase, run.byAgent, candidate.path);
    const refused = own.merged !== undefined ? await alreadyMerged(attempt, request.id, own.merged) : own.waits ? undefined : own.error;
    life.progress.step('preparing');
    if (refused !== undefined) {
      run.passed.set(request.at, refusal(request.id, refused));
      continue;
    }
    const joining = joiningTicket(attempt, candidate, tickets, request);
    if (joining === null) break;
    const next = await prepareTicket(attempt, candidate, joining, lastCandidate(tickets).commit, true);
    if ('error' in next) {
      // The failed preparation can leave files of a ticket outside the batch, so the gate gets a new worktree.
      life.cleanup();
      life.progress.step('preparing');
      const replacement = openCandidate(attempt, mergeBase.before);
      if ('error' in replacement) return replacement;
      const again = await prepareTickets(attempt, replacement, tickets, mergeBase.before);
      return 'error' in again ? again : { candidate: replacement, tickets: again };
    }
    tickets.push(next);
  }
  return { candidate, tickets };
}

/** WSP-010/R2: returns the ticket to the pipeline with the failures of its own full merge run. */
async function reopenTicket(ws: Workspace, { ticket, branch, tip }: MergingTicket, error: string, failures: string[]): Promise<MergeResult> {
  const { id } = ticket;
  const no = (detail: string) => refusal(id, error + '; could not reopen: ' + detail);
  if (gitTip(ws.projectRoot, `refs/heads/${branch}`) !== tip) return no('the ticket branch changed during the merge');
  const { type, lane, history } = ticket.data;
  const next = laneOf(type, lane, history) === 'docs' ? 'spec-writer' : 'implementer';
  const widens = next === 'implementer' && !pipelineOf(type, lane, history).includes('implementer');
  const reopened: HistoryEntry = {
    at: new Date().toISOString(),
    role: next, result: 'reopened', summary: 'reopened after full merge tests failed',
    verdict: null, assumed: [], mergeFailures: failures,
    ...(widens ? { lane: 'full' } : {}),
  };
  try {
    const updated = await ws.store.update(id, {
      status: 'open', stage: null, history: [...ticket.data.history, reopened],
    }, id + ': reopen after full merge tests failed', { text: ticket.text, events: ticket.events, branch, tip });
    if (!updated.ok) return no(singleLineDiagnostic(updated.error));
  } catch (err) {
    return no(singleLineDiagnostic(err instanceof Error ? err.message : String(err)));
  }
  return { ...refusal(id, error), next };
}

async function mergeAttempt(ws: Workspace, run: MergeRun, life: AttemptLifecycle): Promise<MergeOutcome | 'moved' | 'needsPolicy'> {
  const { id } = run.head;
  run.batch = [run.head];
  const no = (error: string) => refuseBatch(run, () => error);
  const root = ws.projectRoot;
  const baseConfig = mergeBaseConfig(ws);
  if ('error' in baseConfig) return no(baseConfig.error);
  const { base, baseRef, before, config } = baseConfig;
  const attempt: MergeAttempt = { ws, mergeBase: baseConfig, run, life };
  const preflight = mergePreflight(ws, id, baseConfig, run.byAgent);
  if (preflight.error !== undefined) return no(preflight.error);
  if (preflight.merged !== undefined) return no(await alreadyMerged(attempt, id, preflight.merged));
  if (await life.interrupted()) return no('merge interrupted');
  if (life.policy === undefined) return 'needsPolicy';

  const { checkout, branch, sync } = preflight;
  let { ticket, tip } = preflight;
  const original = openCandidate(attempt, before);
  if ('error' in original) return no(original.error);
  let rebuiltOnSync = false;
  if (sync) {
    const synced = await syncMergeBranch(ws, original, ticket, branch, base, before, tip);
    if ('error' in synced) return no(synced.error);
    tip = synced.tip;
    ticket = synced.ticket;
    rebuiltOnSync = synced.rebuilt;
  }
  const first = await prepareTicket(attempt, original, { request: run.head, branch, ticket, tip, rebuiltOnSync }, before, false);
  if ('error' in first) return no(first.error);
  const filled = await fillBatch(attempt, original, first);
  if ('error' in filled) return no(filled.error);
  let { candidate, tickets } = filled;
  run.batch = tickets.map(({ request }) => request);
  const alone = tickets.length === 1;
  /** A failed step decides only a ticket that merges alone (WSP-013/R4). */
  const gateFailed = ({ error, step }: GateFailure): MergeOutcome =>
    alone || step === undefined ? no(error) : { decided: [], failed: { step, batch: run.batch } };

  const tested = lastCandidate(tickets);
  const gate = await mergeGate(root, candidate, tested.commit, tested.workspace, baseConfig, checkout.top, branch, life, life.policy);
  if ('error' in gate) {
    if (!alone || gate.tests === undefined) return gateFailed(gate);
    const { failures, output } = gate.tests;
    const error = gate.error + saveMergeTestOutput(root, id, output);
    life.cleanup();
    if (await life.interrupted() || failures.length === 0) return no(error);
    return { decided: [[run.head.at, await reopenTicket(ws, first, error, failures)]] };
  }

  let parent = before;
  try {
    for (;;) {
      if (await life.interrupted()) return no('merge interrupted');
      life.progress.step('publishing');
      const { commit, workspace: merged } = lastCandidate(tickets);
      const published = publishCandidate(ws, merged, candidate.path, base, parent, commit, life.write);
      if ('error' in published) return refuseBatch(run, published.error);
      if (published.kind === 'published') {
        if (merged.config) keepBaseCoverage(root, specFolder(ws), commit, merged.config, config, gate.first);
        gate.retained?.publish(commit);
        break;
      }

      const next = gitTip(root, baseRef);
      const directory = mergeTicketDirectory(ws, config);
      if (next === null || directory === null || mergeGit(root, ['merge-base', '--is-ancestor', before, next]).code !== 0
        || !changesOnlyInTickets(root, before, next, directory, true)) return 'moved';
      const lockIssue = indexLockIssue(root);
      if (lockIssue !== null) return no(lockIssue);
      life.cleanup();
      life.progress.step('preparing');
      // The base config is outside the excluded directory, so its bytes and test policy still match.
      const replacement = openCandidate(attempt, next);
      if ('error' in replacement) return 'moved';
      candidate = replacement;
      let updated;
      try {
        updated = await prepareTickets(attempt, candidate, tickets, next);
      } catch {
        return 'moved';
      }
      // A batch is formed again instead, so that machinery refuses only the ticket that has it.
      if ('error' in updated) return alone && updated.final ? no(updated.error) : 'moved';
      const last = lastCandidate(updated);
      if (!changesOnlyInTickets(root, tested.commit, last.commit, directory, false)) return 'moved';
      const checkFailure = await mergeChecks(candidate, last.commit, last.workspace, { ...baseConfig, before: next }, branch, life, false);
      if (checkFailure !== null) return gateFailed(checkFailure);
      tickets = updated;
      parent = next;
    }
  } catch (error) {
    return no(publishError(mergeLine(String(error))));
  } finally {
    life.cleanup();
  }

  const { workspace: merged } = lastCandidate(tickets);
  const cleaned: { landed: PreparedTicket; busy?: string; kept?: string }[] = [];
  for (const landed of tickets) cleaned.push({ landed, ...await removeMergedWorktree(root, landed.ticket.id, base, run.onRemoved) });
  let afterMergeError: string | undefined;
  const command = merged.config?.afterMerge;
  if (command !== undefined) {
    life.progress.step('afterMerge');
    const untrackedBefore = new Set(checkout.read().untracked);
    const issue = shellIssue(await life.shell(root, command, process.env, 10 * 60_000));
    if (issue !== null) afterMergeError = `afterMerge failed: ${issue}`;
    if (!(await life.interrupted())) {
      const { tracked, untracked } = checkout.read();
      const changes = [...tracked, ...untracked.filter((p) => !untrackedBefore.has(p))];
      if (changes.length > 0) {
        mergeGit(checkout.top, ['--literal-pathspecs', 'add', '-A', '--', ...changes]);
        const committed = commitWithToken(await loadWorkspace(ws.specRoot, null, root, undefined, undefined, 'skip'), { kind: 'afterMerge', ticket: id },
          ['commit', '-q', '-m', `${id}: after merge\n\nSpec-Ticket: ${id}`]);
        if (committed.code !== 0) {
          const detail = (committed.stderr.trim() || committed.stdout.trim()).split('\n').slice(0, 2).join(' ');
          afterMergeError = afterMergeError ?? `afterMerge commit failed: ${detail || 'git could not commit the changes'}`;
        }
      }
    }
  }
  const store = merged.config?.tickets;
  if (store?.adapter === 'files' && (store.archiveOnMerge ?? (merged.config?.formatVersion ?? 0) >= TICKET_EVENTS_FORMAT) && !await life.interrupted()) {
    // Reload git state after publication so the branch is now eligible for archival.
    const current = await reloadWorkspace(ws, 'skip');
    const archive = archiveTickets(current, new Date().toISOString(), null, true);
    if ('error' in archive) {
      const error = `archive failed: ${archive.error}`;
      afterMergeError = afterMergeError === undefined ? error : `${afterMergeError}; ${error}`;
    }
  }
  return { decided: cleaned.map(({ landed: { request, made, rebuiltOnSync }, busy, kept }, i) => [request.at, {
    ok: true, ticket: request.id, commit: mergeGit(root, ['rev-parse', '--short', alone ? baseRef : made.commit]).stdout.trim(),
    rebuilt: made.rebuilt || rebuiltOnSync,
    ...(busy === undefined ? {} : { worktreeBusy: busy }),
    ...(kept === undefined ? {} : { worktreeKept: kept }),
    // The archive runs once, after the whole batch, so its error is on the last ticket's line.
    ...(afterMergeError === undefined || i < cleaned.length - 1 ? {} : { afterMergeError }),
  }]) };
}

type LandingResult = { commit: string; dependents: string[] } | { error: string };

async function landAttempt(
  ws: Workspace, id: string, ids: readonly string[], life: AttemptLifecycle, approval: { id?: string },
): Promise<LandingResult | 'moved' | 'needsPolicy'> {
  const root = ws.projectRoot;
  let step = 'preflight';
  try {
    const baseConfig = mergeBaseConfig(ws);
    if ('error' in baseConfig) return { error: `preflight failed: ${baseConfig.error}` };
    const { base, before, config } = baseConfig;
    if (!config.testCommand.trim()) return { error: 'test gate unavailable: config.json has no testCommand' };
    const preflight = landingPreflight(ws, ids, base, before, approval.id);
    if ('error' in preflight) return preflight;
    if (await life.interrupted()) return { error: 'interrupted during preflight' };
    if (life.policy === undefined) return 'needsPolicy';
    const { bypass, checkout, tickets } = preflight;
    const first = tickets[0];
    if (!first) return { error: 'preflight failed: no tickets to land' };
    approval.id = bypass.id;

    step = 'candidate preparation';
    const candidate = createCandidate(ws, id, before, life.write);
    if ('error' in candidate) return { error: `${step} failed: ${candidate.error}` };
    life.track(candidate);
    const prepared = await prepareCandidate(ws, candidate, { ...first, before, config }, life.shell, checkGenerated(ws, base, candidate), {
      tickets, bypass: bypass.id, stage: () => stageLanding(candidate, before, tickets, bypass),
    });
    if ('error' in prepared) return { error: `${step} failed: ${prepared.error}` };
    const { commit, workspace: merged } = prepared;
    const generated = config.generated;
    if (generated?.command !== undefined) {
      const generatedStep = 'generated-files check';
      step = generatedStep;
      life.progress.step(generatedStep);
      const issue = await landingGeneratedProblem(candidate.root, commit, generated.command, generated.globs,
        async (command, cwd, env) => shellIssue(await life.shell(cwd, command, env, 10 * 60_000)));
      if (issue !== null) return { error: `${step} failed: ${mergeLine(issue)}` };
      const restored = restoreCandidate(candidate, commit);
      if (restored !== null) return { error: `${step} failed: ${restored}` };
      life.write(`${step} passed\n`);
    }
    step = 'gate';
    const gate = await mergeGate(root, candidate, commit, merged, baseConfig, checkout.top, ids.join(', '), life, life.policy, true);
    if ('error' in gate) return { error: gate.error };

    step = 'history verification';
    if (!config.enforce.history) return { error: 'history verification failed: disabled by the base policy' };
    const history = cmdVerifyHistory({ ...ws, config }, parseArgs(['verify-history', '--base', commit]));
    if (history.code !== 0) return { error: `history verification failed: ${(history.stderr || history.stdout).trimEnd()}` };
    life.write(history.stdout);
    const dependents = merged.allTickets().tickets
      .filter((ticket) => ticket.data.depends_on.some((dependency) => ids.includes(dependency)))
      .map((ticket) => ticket.id);
    if (await life.interrupted()) return { error: 'interrupted before publication' };

    step = 'publication';
    life.progress.step('publishing');
    const published = publishCandidate(ws, merged, candidate.path, base, before, commit, life.write, () => activeLandingBypass(root)?.id === bypass.id ? null
      : 'bypass recheck failed: the approval is no longer active; open an approved bypass with spec bypass');
    if ('error' in published) return { error: `publication failed: ${published.error(`spec land ${ids.join(' ')}`)}` };
    if (published.kind === 'moved') return 'moved';
    if (merged.config) keepBaseCoverage(root, specFolder(ws), commit, merged.config, config, gate.first);
    gate.retained?.publish(commit);
    return { commit, dependents };
  } catch (error) {
    return { error: `${step} failed: ${mergeLine(String(error))}` };
  } finally {
    life.cleanup();
  }
}

export async function cmdLand(
  specRoot: string, root: string, config: Config | null, args: Args, cwd: string, env: NodeJS.ProcessEnv, write?: Write,
): Promise<Out> {
  const ids = args.positionals;
  const id = ids[0];
  if (!id || ids.some((ticket) => !PATTERNS.ticket.test(ticket))) {
    return usageError('usage: spec land <TICKET> [<TICKET>...]', USAGE);
  }
  const duplicate = ids.find((ticket, index) => ids.indexOf(ticket) !== index);
  if (duplicate) return { code: 1, stdout: '', stderr: `spec land: ticket validation failed: duplicate ticket ${duplicate}\n` };
  const store = config?.tickets;
  const ticketsDir = args.tickets ? resolve(cwd, args.tickets) : resolve(root, store?.adapter === 'files' ? store.dir : 'tickets');
  const top = mergeGit(root, ['rev-parse', '--show-toplevel']);
  if ((!args.tickets && store?.adapter === 'command') || top.code !== 0 || !inside(ticketsDir, root)
    || !inside(realPath(ticketsDir), realPath(top.stdout.trimEnd()))) {
    return { code: 1, stdout: '', stderr: 'spec land: ticket validation failed: spec land needs tickets as files in this Git repository\n' };
  }
  let progress = '';
  const emit = write ?? ((line: string) => { progress += line; });
  const notices: string[] = [];
  const approval: { id?: string } = {};
  const again = `spec land ${ids.join(' ')}`;
  let result: LandingResult | { configError: string };
  try {
    const ws = await loadWorkspace(specRoot, ticketsDir, cwd, root, undefined, 'skip', 'checkout');
    result = await runMerge<LandingResult>(ws, id, env, emit, notices, () => readLocalTestConfig(ws), {
      eligible: (current, base) => base.config.testCommand.trim() !== '' && !('error' in landingPreflight(current, ids, base.base, base.before)),
      hold: (track) => holdLandingTickets(ws.projectRoot, ids, track),
      attempt: (current, life) => landAttempt(current, id, ids, life, approval),
      refuse: (text) => ({ error: text(again) }),
      again,
      ticketView: 'checkout',
    });
  } catch (error) {
    result = { error: `preparing the landing failed: ${mergeLine(String(error))}` };
  }
  const stderr = progress + notices.join('');
  if ('configError' in result) return { code: 1, stdout: '', stderr: `${stderr}test policy failed: ${result.configError}` };
  if ('error' in result) return { code: 1, stdout: '', stderr: `${stderr}spec land: ${result.error}\n` };
  const dependencyNotice = result.dependents.length === 0 ? undefined
    : `The coordinator updates dependencies for ${result.dependents.join(', ')}.`;
  const out = args.format === 'json' ? json({ ...result, tickets: ids, dependencyNotice })
    : ok(`Landed ${ids.join(', ')} in ${result.commit} and closed their tickets.\n${dependencyNotice ? `${dependencyNotice}\n` : ''}`);
  return { ...out, stderr };
}

async function syncMergeBranch(
  ws: Workspace, candidate: Candidate, ticket: Ticket, branch: string, base: string, baseTip: string, before: string,
): Promise<{ error: string } | { tip: string; ticket: Ticket; rebuilt: boolean }> {
  const root = ws.projectRoot;
  const ref = `refs/heads/${branch}`;
  const start = startLockPath(root, ticket.id);
  if (start === null) return { error: `could not lock ${branch} for sync` };
  const lock = tryLock(start);
  if (!lock.ok) return { error: `another start of ${ticket.id} (pid ${lock.holder ?? '?'}) holds ${start}; try again once it ends` };
  try {
    const checkout = worktreeBranches(root, true).get(branch);
    const project = checkout === undefined ? candidate.root : realPath(join(checkout, ws.ticketGit.prefix || mergeGit(root, ['rev-parse', '--show-prefix']).stdout.slice(0, -1)));
    if (checkout === undefined) {
      if (rebasingWorktree(root, branch) !== undefined) return { error: `finish the manual sync of ${branch} before merging` };
      const moved = mergeGit(candidate.path, ['checkout', '-q', '--detach', before]);
      if (moved.code !== 0) return { error: `could not prepare the sync of ${branch}: ${moved.stderr.trim()}` };
    } else if (currentBranch(project) !== branch || inProgressOperation(project, branch) !== null) {
      return { error: `finish the manual sync of ${branch} before merging` };
    }
    const spec = resolve(project, specFolder(ws));
    const local = await loadWorkspace(spec, ws.ticketsInRepo ? join(project, ws.ticketsRel) : null, project, project, undefined, 'skip');
    const synced = await syncWithBase(local, ticket.id, branch, base, 'merge', { baseTip, before });
    if (!synced.ok) return { error: synced.error };
    if (!synced.synced) return { error: branchMoved(branch) };
    if (checkout === undefined) {
      const restore = mergeGit(candidate.path, ['checkout', '-q', '--detach', baseTip]);
      if (restore.code !== 0) {
        synced.releaseReplacements();
        return { error: `could not restore the merge checkout: ${restore.stderr.trim()}` };
      }
      if (worktreeBranches(root, true).has(branch) || mergeGit(root, ['update-ref', ref, synced.tip, before]).code !== 0) {
        if (gitTip(root, ref) !== synced.tip) synced.releaseReplacements();
        return { error: branchMoved(branch) };
      }
    }
    const fresh = await ws.store.list();
    const recorded = fresh.tickets.find((item) => item.id === ticket.id);
    return recorded ? { tip: synced.tip, ticket: recorded, rebuilt: synced.rebuilt } : { error: `cannot read ${ticket.id} after syncing` };
  } finally {
    lock.release();
  }
}

export function cmdMergeStatus(projectRoot: string): Out {
  const root = realPath(projectRoot);
  const path = lockPath(root, 'merge.lock');
  return path === null ? ok(`${root} is not a git repository\n`, 1) : ok(`${mergeStatus(path)}\n`);
}

export async function cmdMerge(ws: Workspace, args: Args, callerCwd: string, env: NodeJS.ProcessEnv, write?: Write): Promise<Out> {
  const ids = args.positionals;
  const root = realPath(ws.projectRoot);
  if (ids.length === 0) return usageError('usage: spec merge <TICKET>...', USAGE);
  for (const id of ids) if (!PATTERNS.ticket.test(id)) return usageError(`Unknown ${id}.`, USAGE);
  const flaky: string[] = [];
  let notices = '';
  const emit = (text: string) => {
    if (write) write(text);
    else notices += text;
  };

  const caller = realPath(callerCwd);
  const fold = ignoresCase(root) ? (path: string) => path.toLowerCase() : (path: string) => path;
  const removed: string[] = [];
  const onRemoved = (path: string) => { removed.push(path); };
  const selected = { ...ws, projectRoot: root, specRoot: realPath(ws.specRoot), ticketsDir: realPath(ws.ticketsDir) };
  let local: ReturnType<typeof readLocalTestConfig> | undefined;
  const localConfig = () => local ??= readLocalTestConfig(selected);
  const byAgent = agentHarness(env) !== null;
  const requests: MergeRequest[] = ids.map((id, at) => ({ id, at }));
  const decided = new Map<number, MergeResult>();
  const alone = new Set<MergeRequest>();
  for (;;) {
    const [head, ...others] = requests.filter(({ at }) => !decided.has(at));
    if (head === undefined) break;
    const run: MergeRun = { head, later: alone.has(head) ? [] : others, byAgent, onRemoved, passed: new Map(), batch: [head] };
    const outcome = await mergeTickets(selected, run, { ...process.env, ...env }, emit, flaky, localConfig);
    if ('configError' in outcome) return { stdout: '', stderr: `${outcome.configError}\n${notices}`, code: 2 };
    for (const [at, result] of outcome.decided) decided.set(at, result);
    if (outcome.failed !== undefined) {
      const { step, batch } = outcome.failed;
      emit(`${batch.map(({ id }) => id).join(', ')}: batch not merged, ${step} failed; merging one at a time\n`);
      for (const request of batch) alone.add(request);
    }
  }
  const results = requests.flatMap(({ at }) => decided.get(at) ?? []);
  if (removed.some((path) => inside(fold(caller), fold(path)))) emit(`your working directory ${caller} was removed; cd ${root}\n`);
  const code = results.every((r) => r.ok && r.afterMergeError === undefined) ? 0 : 1;
  const out = args.format === 'json'
    ? json(results, code)
    : ok(`${results.map((r) => (r.ok ? `${r.ticket}: merged (${r.commit}${r.rebuilt ? ', generated files rebuilt' : ''})${r.worktreeBusy !== undefined ? `, but its worktree was not removed: ${r.worktreeBusy}` : ''}${r.worktreeKept !== undefined ? `, but its worktree was kept: ${r.worktreeKept}` : ''}${r.afterMergeError !== undefined ? `, but ${r.afterMergeError}` : ''}` : `${r.ticket}: not merged, ${r.error}${r.next ? `; next: ${r.next}` : ''}`)).join('\n')}\n`, code);
  return { ...out, stderr: `${notices}${out.stderr}${flaky.join('')}` };
}
