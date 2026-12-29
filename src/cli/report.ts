import { eventPath } from '../core/ticket-events';
// check-report and ticket advance: the end of a stage. Both read the role's final message from a --report-file, else stdin.
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { type Measured, planAdvance, planInvalid } from '../core/advance';
import { finishReport, MAX_BOUNCES } from '../core/finish-report';
import { isRecordedCost, isRecordedModel, type StageUsage, readUsage } from '../core/transcript';
import { deltaScenarios, retiredScenarios } from '../core/delta';
import { PATTERNS, classifyId, sortIds } from '../core/ids';
import { normalizeFindings } from '../core/findings';
import { lintSpec, lintTickets } from '../core/lint';
import type { Ticket } from '../core/model';
import { parseTicket } from '../core/parse/tickets';
import { patchTicketText } from '../core/ticket-edit';
import { DEFAULT_MAX_HANDOFFS, activeMergeFailures, fixableSpec, implementerRan, implementerStages, isBuildStage, isHandoff, isMergeStage, laneOf, ordinaryHistory, ordinaryStage, sinceReview, testerDocuments, unansweredReview, uncoveredForDocs, usesShortRoutes, writerDocuments } from '../core/pipeline';
import { type ProofTests, type ReportCheck, type StageContext, asksForChanges, checkReportEvidence, checkReportStructure, couldNotRun, documentationSourceProblem, hasStructuralProblem, refuseWith, extractReport, failedRunProblem, followsHandoff, givesUpBuild, handoffCandidate, handoffProblems, hasReportBlock, needsTests, noResults, proofProblems, renderReportCheck, testerClaims, treePasses, uncheckedDiagnostic, writerClaims } from '../core/report';
import { ROLES, type Config, type Report, type Role } from '../core/schemas';
import { type FullRunReason, type TestCase, type TestIdentity, type TestRun, coversScenario, displaySeconds, failedFileDiagnostic, failedWhole, flakyNotices, isFullRunReason, terminalLine, testRunPassed, testStartLoadLine, testTimingLine } from '../core/test-report';
import { failureExplainer, plainText } from '../io/failure-detail';
import { askedScenarios, scenarioBatchFiles } from '../io/scenario-batch';
import { runnerPaths, TEST_TIMEOUT_MS } from '../io/test-command';
import { activeScopeGaps, ticketScope } from '../core/scope';
import { buildIndex, isLive, statusOf } from '../core/units';
import { toPosix } from '../io/fs';
import { isSpecPath, matchesAny } from '../core/glob';
import { filesAddingStubs } from '../core/stubs';
import { addedLinesSince, changedPaths, currentBranch, git, gitContext, isRepo, mergeBase, projectRelative, resolveCommit, uncommittedHunks } from '../io/git';
import { stashOperationRefusal } from '../io/git-operation';
import { automaticMerge, mergeStageWork, mergingTip, resolutionSteps, setMergeAside, stageCommits, unfinishedMerge } from '../io/merge-stage';
import { proofTests } from '../io/proof-tests';
import { makeProofFolder, removeProofFolder, writeProofTree } from '../io/proof-tree';
import { bumpReportRefusal, clearReport, clearSavedReport, loadReport, loadReportRefusals, loadTranscriptPath, saveReport } from '../io/report-store';
import { forgetStageStartMeasures, forgetStageWaits, loadSetupPaths, loadStageStartRecord, rememberedBrief, rememberedModel, rememberedWaits, rememberKeptMerge, rememberRecordedRouting } from '../io/ticket-state';
import { runCheckCommands } from '../io/check-commands';
import { blockedStashName, closeStashName, findStash, restoreStashAdvice, stageExcludes, stashStage } from '../io/stash';
import { isGenerated, projectGlobs, rebuildProjectGenerated, specGenerated, stageGeneratedProblem } from './generated';
import { rebasingWorktree, ticketAt, ticketBranch, withTicketTrailer } from '../io/ticket-git';
import { fullRunNotice, runTestCommandWithTurn, testRunLocation, testRunTicket, withInterruptCleanup, type TestRunTurnOptions } from '../io/test-run-turn';
import { resolveTestGate, runTestGate } from '../io/test-gate';
import { collectFullReport } from '../io/full-test-reports';
import { hasLoadThreshold } from '../io/test-load';
import { localConfigDiagnostic } from '../io/local-config';
import { effectiveTestPolicy, readLocalTestConfig } from '../io/test-policy';
import { type KeptKind, type KeptRun, type ProofMode, type StageRunContext, dropTestRun, keepBaseCoverage, keepTestRun, needsFullRun, readTestRun, reusable, sameRunContext, snapshotTree, treeKey } from '../io/test-run-store';
import { proofFiles, selectionContext, selectionPaths, type StageSelection } from '../io/stage-selection';
import { ADVANCE_COMMAND, startLockPath, tryLock, waitForLock, withLockDetails } from '../io/lock';
import { loadWorkspace, reloadWorkspace, reloadWorkspaceSpec, type Workspace } from '../io/workspace';
import { type Args, USAGE } from './args';
import { writeGenerated } from './commands';
import { type Out, json, ok, usageError } from './output';
import { takenNumberProblems } from './lint-base';
import { citedPaths, onlyEditsCited, recordedSpecUnits, ticketDelta, ticketSpecEdits } from './spec-delta';
import { worktreeProjectPath } from './worktree';
import { committedSpec, specFolder } from './committed-spec';
import { givenPaths, writtenTexts } from './given-texts';
import { docsApproval, docsTestPattern, NO_BASE_COVERAGE, renamedTests } from './docs-coverage';
import { reportBinding, type ReportBindingRefusal } from './report-binding';
import { compareTicket, configAt, firstRoutingBase, requiresFinalReview, resolveTicketPolicy, type TicketComparison, type TicketPolicy, type TicketPolicyFailure } from './ticket-comparison';
import { namedMachinery } from './ticket-machinery';

const fail = (message: string): Out => ({ stdout: '', stderr: `${message}\n`, code: 1 });
const SPEC_SCOPE_UNAVAILABLE = 'could not read the spec diff against the ticket branch merge base';

/** Whole seconds between two ISO timestamps; 0 when either is missing or unreadable. */
function secondsBetween(from: string | null, to: string): number {
  const a = from === null ? Number.NaN : Date.parse(from);
  const b = Date.parse(to);
  return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.max(0, Math.round((b - a) / 1000));
}

/** The model and cost the harness reported in the transcript given with --transcript; nothing when it is missing or unreadable. */
function readTranscriptUsage(path: string | null): StageUsage {
  if (path === null) return {};
  try {
    return readUsage(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}

/** Options and notices for test evidence shared by check-report and advance (PIP-008/R12, PIP-066). */
export interface TestRunUse {
  mode: 'check' | 'advance';
  /** The time a fresh run is kept with. */
  at: string;
  /** Skip kept runs and collect new evidence. */
  fresh?: boolean;
  /** Whether a reused run is said on stderr. */
  saysReuse?: boolean;
  /** Called just before a fresh test run starts (PIP-004/R12). */
  beforeRun?: () => void;
  /** The built-in finish hook already has a deadline outside the test command. */
  skipLoadWait?: boolean;
  command: 'spec check-report' | 'spec ticket advance';
  stderr?: (text: string) => void;
  notices?: string;
  reusedTiming?: string;
  /** Advance only: a tests-lane tester's full-run shortcut decision. */
  testerWidens?: boolean;
  /** Advance only: the checks that prevent a blocked report from handing off its work. */
  handoffProblems?: string[];
  flakyTests?: string[];
  policy?: TicketPolicy;
  testPolicy?: TestPolicy;
  turnWait?: TestRunTurnOptions['turnWait'];
  fileReport?: { readonly binding: ReportBindingRefusal | null; refusal?: ReportBindingRefusal };
}

function keptTestRun(root: string, ticket: string, use?: TestRunUse, kind?: KeptKind): KeptRun | null {
  return use && !use.fresh ? readTestRun(root, ticket, kind) : null;
}

/** Puts a line on stderr at once, or with the notices that lead the result's stderr when there is no live one. */
function say(use: TestRunUse, text: string): void {
  if (use.stderr) use.stderr(text);
  else use.notices = `${use.notices ?? ''}${text}`;
}

function stageTurnOptions(use?: TestRunUse): Pick<TestRunTurnOptions, 'stderr' | 'turnWait'> {
  if (use?.turnWait) return { turnWait: use.turnWait, stderr: (text) => { say(use, text); } };
  return use?.stderr ? { stderr: use.stderr } : {};
}

function sayReuse(use: TestRunUse, kept: KeptRun, proof = false, full?: TestRun): void {
  if (use.saysReuse !== true) return;
  say(use, `tests: reused the ${proof ? 'proof' : 'test'} run made at ${kept.at} on this tree\n`);
  if (isFullRunReason(full?.fullRunReason)) {
    say(use, fullRunNotice({ tree: proof ? 'proof tree' : 'stage tree', reason: full.fullRunReason }));
  }
  use.reusedTiming = (use.reusedTiming ?? '') + [kept.run, kept.run.rerun, kept.full, kept.full?.rerun]
    .map((run) => run === undefined ? '' : testTimingLine(run)).join('');
}

type TestPolicy = ReturnType<typeof effectiveTestPolicy>;

function sayStageStartLoad(use: TestRunUse | undefined, policy: TestPolicy, run: TestRun | null): void {
  if (!use || !run || !hasLoadThreshold(policy.testLoad)) return;
  const line = testStartLoadLine(run);
  if (line !== '') say(use, line);
}

interface StageRun {
  readonly run: TestRun;
  readonly full?: TestRun;
  readonly timeoutRetryInputsChanged?: boolean;
  readonly timeoutRetried?: boolean;
  readonly context: StageRunContext | null;
  readonly at: string;
  readonly publishFullReport?: () => void;
  /** A refusing check command skipped the full run this stage-tree set needed (PIP-037/R1). */
  readonly fullSkipped?: true;
}

type StageRunResult = StageRun | { readonly selectionProblem: string } | { readonly skipped: true };

const runningTests = 'tests: running the test command\n';
const failedToRun = (error: string): TestRun => ({ exitCode: null, tests: [], error });

function cacheTicketsDir(ws: Workspace, config: Config): string | undefined {
  if (config.checkCache === 'strict' || config.tickets.adapter !== 'files') return undefined;
  const dir = resolve(ws.projectRoot, config.tickets.dir);
  if (dir !== ws.ticketsDir) return undefined;
  // A directory that also contains the spec is not solely ticket storage.
  const spec = relative(dir, ws.specRoot);
  return spec === '..' || spec.startsWith(`..${sep}`) || isAbsolute(spec) ? dir : undefined;
}

function stageRunContext(ws: Workspace, ticket: Ticket, role: Role, policy: TicketPolicy): StageRunContext | { error: string } | null {
  const { config, baseBranch, base, digest } = policy;
  const context = {
    specRoot: resolve(ws.specRoot), ticket: ticket.id, role, testCommand: config.testCommand, flakyRerun: config.flakyRerun ?? true, configRevision: digest,
  };
  const ticketsDir = cacheTicketsDir(ws, config);
  const fullRun = role === 'tester' || isBuildStage(ticket.data, role) || activeMergeFailures(ticket.data.history) !== undefined
    ? 'required' : ticket.data.type === 'task' ? 'if-empty' : undefined;
  return selectionContext(ws, ticket, config, baseBranch, base, {
    ...context,
    ...(fullRun === undefined ? {} : { fullRun }),
  }, ticketsDir);
}

/** Recheck selection on the live tree using the same committed policy. */
function selectionStillMatches(ws: Workspace, ticket: Ticket, role: Role, before: StageRunContext, policy: TicketPolicy): boolean {
  try {
    const after = stageRunContext(reloadWorkspaceSpec(ws), ticket, role, policy);
    if (after === null || 'error' in after || before.checkedTree !== after.checkedTree) return false;
    return sameRunContext(before, after);
  } catch {
    return false;
  }
}

/** The full run can serve two gates, but its required red evidence never becomes a retry target. */
function testerRetryPolicy(ticket: Ticket, report: Report, scenarios: readonly string[]) {
  const { type, lane, history, violates } = ticket.data;
  const testFirst = !implementerRan(type, history);
  const claims = testerClaims(ticket, report, scenarios);
  const documented = (test: TestCase) => [...claims.keys()].some((id) => coversScenario(test.name, id));
  const redScenarios = !testFirst ? [] : type === 'bug' ? violates : scenarios.filter((id) => !claims.has(id));
  const red = (test: TestCase) => redScenarios.some((id) => coversScenario(test.name, id));
  const shortcut = followsHandoff(history) || laneOf(type, lane, history) === 'tests';
  return { claims, documented, red, required: (test: TestCase) => !red(test) && (documented(test) || shortcut) };
}

/** Run the stage's required tests, or reuse the whole set on an exact match (PIP-026/R6). */
async function testsFor(
  ws: Workspace, ticket: Ticket, role: Role, testPolicy: TestPolicy, use?: TestRunUse, testerPolicy?: ReturnType<typeof testerRetryPolicy>,
  checks?: { problems: readonly string[]; selection: StageRunContext | null | undefined; refused?: boolean },
  policy?: TicketPolicy,
): Promise<StageRunResult> {
  // PIP-037/R1: a refusing check command skips every full run, so only a selected-only set can still serve.
  const skipFull = checks?.refused === true;
  const root = ws.projectRoot;
  const kept = keptTestRun(root, ticket.id, use);
  // Discard both entries before the first command so an interrupted run leaves no old evidence.
  if (use) dropTestRun(root, ticket.id);
  const at = use?.at ?? '';
  const config = ws.config;
  if (!config) return { run: failedToRun('config.json has no testCommand'), context: null, at };
  const context = checks === undefined && policy ? stageRunContext(ws, ticket, role, policy) : checks?.selection ?? null;
  if (context && 'error' in context) return { selectionProblem: context.error };
  if (kept && context && reusable(kept, context) && (!skipFull || (context.selection?.mode === 'selected' && kept.full === undefined))) {
    if (use) sayReuse(use, kept, false, context.selection?.mode === 'selected' ? kept.full : kept.run);
    return { ...kept, context };
  }

  if (use && checks) for (const problem of checks.problems) say(use, `checks: ${terminalLine(problem)}\n`);
  let announced = false;
  let timeoutRetried = false;
  let timeoutRetryInputsChanged = false;
  const retained = context?.retainFull ? collectFullReport(root) : undefined;
  const execute = async (selection?: StageSelection, reason?: FullRunReason, wouldRun?: readonly string[]) => {
    const scenario = selection?.scenario !== undefined;
    const retry = config.flakyRerun !== false && (role === 'implementer' || (testerPolicy !== undefined && (!selection || scenario)));
    const execution = await runTestGate(root, selection?.command ?? config.testCommand, {
      command: use?.command ?? 'spec check-report',
      testTimeoutSeconds: config.testTimeout,
      ...testPolicy,
      skipLoadWait: use?.skipLoadWait,
      ticket: testRunTicket(ws.ticketGit.current),
      location: testRunLocation(root, ws.ticketGit.current),
      ...(selection ? { selection: { base: selection.base, files: selectionPaths(selection), ...(scenario ? { scenario: true as const } : {}) } } : retained?.options),
      ...(scenario ? { captureIdentity: 'selection' as const } : {}),
      ...(reason === undefined ? {} : { fullRun: { tree: 'stage tree' as const, reason, wouldRun } }),
      ...stageTurnOptions(use),
      beforeTimeoutRetry: () => {
        timeoutRetried = true;
        if (context) timeoutRetryInputsChanged ||= policy && (context.selection || context.retainFull)
          ? !selectionStillMatches(ws, ticket, role, context, policy)
          : context.checkedTree !== treeKey(root);
      },
      beforeStart: () => {
        if (!use || announced) return;
        announced = true;
        if (use.beforeRun) use.beforeRun();
        else say(use, runningTests);
      },
    }, retry ? 'enabled' : 'disabled', testerPolicy?.required,
    (first) => !scenario || context === null || !needsFullRun(context, first));
    if (use && !use.stderr) use.notices = (use.notices ?? '') + execution.stderr;
    return execution.run;
  };
  const selection = context?.selection;
  if (skipFull && selection?.mode !== 'selected') return { skipped: true };
  const run = selection?.mode === 'selected' ? await execute(selection)
    : await execute(undefined, context?.fullRunReason ?? 'unavailable evidence', context?.wouldRun);
  const fallback = context !== null && needsFullRun(context, run);
  if (fallback && skipFull) return { run, context, at, timeoutRetried, timeoutRetryInputsChanged, fullSkipped: true };
  const full = fallback ? await execute(undefined, 'unavailable evidence') : undefined;
  return { run, context, at, timeoutRetried, timeoutRetryInputsChanged, publishFullReport: retained?.publish,
    ...(full === undefined ? {} : { full }) };
}

/** The proof tree's own name for a check that could not run (PIP-024/R5). */
const BEFORE_BUILD = 'on the code before the build: ';
const BEFORE_IMPLEMENTATION = 'on the code before the implementation: ';

const noProof = (reason: string): TestRun => ({ exitCode: null, tests: [], error: reason });

interface DocumentationProof {
  readonly base: string;
  readonly tree: string;
  readonly setupPaths: readonly string[];
  readonly source: ReturnType<typeof proofTests>;
}

function proofSetupPaths(root: string, ticket: string): string[] {
  const setup = loadSetupPaths(root, ticket);
  if (!setup.length) return [];
  const tracked = new Set(git(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', 'HEAD']).stdout.split('\0'));
  return setup.filter((path) => !tracked.has(path));
}

function documentationProof(ws: Workspace, ticket: Ticket, policy: TicketPolicy | null, tree: string | null, globs: readonly string[]): DocumentationProof | { error: string } {
  const base = policy && mergeBase(ws.projectRoot, policy.base, 'HEAD');
  if (base === null) return { error: `the spec at the merge base of HEAD and ${policy?.baseBranch ?? 'base'} cannot be read` };
  if (tree === null) return { error: "git could not write the stage's tree" };
  const setupPaths = proofSetupPaths(ws.projectRoot, ticket.id);
  const source = proofTests(ws.projectRoot, base, tree, globs, policy?.config.testFunctions,
    setupPaths.length ? projectRelative(ws.projectRoot, setupPaths) : []);
  return source.readableTrees() ? { base, tree, setupPaths, source } : { error: 'git could not read the stage and base test trees' };
}

function documentationProblems(proof: DocumentationProof, claims: Iterable<string>, changed: readonly string[]): string[] {
  return [...claims].sort().flatMap((id) => {
    const needsChange = changed.includes(id);
    const candidates = proof.source.candidates(id, needsChange);
    if (candidates === null) return [];
    const problem = documentationSourceProblem(id, needsChange, candidates);
    return problem === null ? [] : [problem];
  });
}

const documentationInputsChanged = 'stage or documentation proof inputs changed during the check; run it again';

/** The project root in the repository's primary worktree, which a ticket's worktree is set up from (WSP-001/R2). */
function mainProjectRoot(ws: Workspace): string {
  const listed = ws.ticketGit.primaryWorktree ?? /^worktree ([^\0]+)\0/.exec(git(ws.projectRoot, ['worktree', 'list', '--porcelain', '-z']).stdout)?.[1];
  if (listed === undefined) return ws.projectRoot;
  const main = join(listed, git(ws.projectRoot, ['rev-parse', '--show-prefix']).stdout.trim());
  return existsSync(main) ? resolve(main) : ws.projectRoot;
}

interface ProofRunOptions {
  readonly source: ReturnType<typeof proofTests>;
  readonly testGlobs: readonly string[];
  readonly selection?: StageSelection;
  readonly namePattern?: string;
  /** Whether a finished selected run leaves required evidence that only the full command could give. */
  readonly missed?: (selected: TestRun) => boolean;
  readonly reuse?: (mode: ProofMode) => TestRun | undefined;
  readonly setupPaths?: readonly string[];
  /** The paths Git could not merge into the base's code. */
  readonly conflicts?: readonly string[] | undefined;
}

/** PIP-024/R2, R4: the project's tests on the proof tree, a folder of its own that is removed however the run ends. */
async function proofRun(ws: Workspace, ticket: Ticket, tree: string, base: string, testPolicy: TestPolicy, use: TestRunUse, options: ProofRunOptions): Promise<TestRun> {
  const config = ws.config;
  if (!config) return noProof('config.json has no testCommand');
  let dir: string;
  try {
    dir = makeProofFolder();
  } catch (err) {
    return noProof(`the proof tree could not be made: ${err instanceof Error ? (err.message.split('\n')[0] ?? '') : String(err)}`);
  }
  const remove = () => { removeProofFolder(dir); };
  try {
    const set = await withInterruptCleanup(remove, async (shell): Promise<{ project: string } | { error: string }> => {
      const written = writeProofTree(dir, {
        projectRoot: ws.projectRoot,
        tree,
        base,
        testGlobs: options.testGlobs,
        specGlobs: config.specGlobs,
        specPrefix: toPosix(relative(ws.projectRoot, ws.specRoot)),
        ticketsPrefix: ws.ticketsRel,
        setupPaths: options.setupPaths ?? proofSetupPaths(ws.projectRoot, ticket.id),
        conflicts: options.conflicts,
      });
      if ('error' in written || !config.worktreeSetup) return written;
      const s = await shell(written.project, config.worktreeSetup, { ...process.env, SPEC_MAIN_ROOT: mainProjectRoot(ws), SPEC_TICKET: ticket.id });
      if (s.error === null && s.status === 0) return written;
      const output = `${s.stderr}${s.stdout}`.trim() || (s.error ?? `exit ${s.status ?? '?'}`);
      return { error: `worktreeSetup failed: ${output.split('\n').slice(-3).join(' | ')}` };
    });
    if ('error' in set) return noProof(set.error);
    const { selection, namePattern } = options;
    const files = selection ? selectionPaths(selection, set.project) : [];
    const scoped = selection && files.length ? selection : undefined;
    const reused = options.reuse?.(scoped ? 'selected' : 'full');
    if (reused) return reused;
    let announced = false;
    const invoke = async (selected?: StageSelection): Promise<TestRun> => {
      const execution = await runTestCommandWithTurn(set.project, selected?.command ?? config.testCommand, '', {
        command: use.command,
        testTimeoutSeconds: config.testTimeout,
        ...testPolicy,
        skipLoadWait: use.skipLoadWait,
        ticket: testRunTicket(ws.ticketGit.current),
        location: testRunLocation(ws.projectRoot, ws.ticketGit.current),
        repositoryRoot: ws.projectRoot,
        captureIdentity: 'proof',
        ...(namePattern === undefined ? {} : { namePattern }),
        ...(selected ? { selection: { base: selected.base, files, scenario: true } } : {}),
        ...(!selected && namePattern === undefined
          ? { fullRun: { tree: 'proof tree' as const, reason: 'unavailable evidence' as const } } : {}),
        ...stageTurnOptions(use),
        beforeStart: () => {
          if (!announced) say(use, 'tests: running the proof run on the code before the build\n');
          announced = true;
        },
        onEnd: (signal) => { if (signal !== null) remove(); },
      });
      if (!use.stderr) use.notices = `${use.notices ?? ''}${execution.stderr}`;
      return options.source.captureSuitePaths(set.project, execution.run);
    };
    const run = await invoke(scoped);
    return scoped && run.error === null && options.missed?.(run) ? await invoke() : run;
  } finally {
    remove();
  }
}

/**
 * PIP-041/R7: whether a selected proof holds no test of a required scenario, without marking a file that held its
 * tests on the stage tree as failed. When it marks one, the refusal for that scenario stands.
 */
function proofMissed(proof: TestRun, stage: TestRun, required: readonly string[]): boolean {
  const names = (identity: TestIdentity | undefined) => [identity?.path, identity?.name].filter((name) => !!name);
  const failed = new Set(failedWhole(proof).flatMap(names));
  const missing = required.filter((id) => !proof.tests.some((test) => coversScenario(test.name, id)));
  return missing.length > 0 && !missing.some((id) => stage.tests.some((test) =>
    coversScenario(test.name, id) && names(test.identity).some((name) => failed.has(name))));
}

/** What the proof run of a fix compares (PIP-061/R2). */
interface FixProof {
  readonly scenarios: readonly string[];
  /** The code before the implementation: the tester's stubs, on the base the branch holds now. In the build lane, the code before the build. */
  readonly base: string;
  /** The paths where the two clash. */
  readonly conflicts?: readonly string[];
  readonly review: string;
}

/** The proof a done implementer stage owes for the scenarios the unanswered review's tests findings cite, or null when it owes none (PIP-061/R2). */
function fixProof(root: string, ticket: Ticket, newScenarios: readonly string[], policy: TicketPolicy, build: boolean): FixProof | { error: string } | null {
  const { type, history, violates } = ticket.data;
  const review = unansweredReview(ticket.data);
  if (!review) return null;
  const cited = new Set(review.findings.filter((f) => f.tests === true).flatMap((f) => f.cites));
  const judged = history.slice(0, review.at);
  const documented = new Set([...writerDocuments(judged), ...testerDocuments(type, judged)]);
  const scenarios = [...new Set([...newScenarios, ...(type === 'bug' ? violates : [])])].filter((id) => cited.has(id) && !documented.has(id));
  if (scenarios.length === 0) return null;
  const commits = stageCommits(root, ticket, policy.base);
  const first = implementerStages(type, history).map((h) => commits?.get(h)).find((commit) => commit !== undefined)?.from;
  const fork = mergeBase(root, policy.base, 'HEAD');
  const judging = history[review.at];
  const reviewed = judging && commits?.get(judging)?.tip;
  const before = first === undefined || fork === null ? null
    : build ? { tree: fork } : mergeBase(root, policy.base, first) === fork ? { tree: first } : automaticMerge(root, first, fork);
  if (before === null || reviewed === undefined) return { error: 'git could not find the commits of the review and the first implementer stage' };
  const { tree: base, ...clash } = before;
  return { scenarios, base, ...clash, review: reviewed };
}

/**
 * PIP-024, PIP-033 and PIP-061: what the proof run finds after the stage tree has passed its checks. `kept` is the proof run an earlier check kept, which
 * advance reuses on the same trees (R6). A run with no results is the problem of a check that could not run (R5).
 */
async function proofOf(ws: Workspace, ticket: Ticket, ctx: StageContext, claims: ReturnType<typeof writerClaims>, build: boolean, stages: StageRun | null, kept: KeptRun | null, testPolicy: TestPolicy, use: TestRunUse, policy: TicketPolicy | null, documentation?: DocumentationProof, fix?: FixProof): Promise<{ problems: string[]; keep?: () => void }> {
  const branch = policy?.baseBranch ?? 'base';
  const lead = fix && !build ? BEFORE_IMPLEMENTATION : BEFORE_BUILD;
  const scenarios = build ? ctx.newScenarios : fix?.scenarios ?? [];
  const base = fix?.base ?? documentation?.base ?? (policy === null ? null : stages?.context?.mergeBase ?? mergeBase(ws.projectRoot, policy.base, 'HEAD'));
  if (ctx.deltaUnknown === true || base === null) return { problems: [noResults(`${BEFORE_BUILD}the spec at the merge base of HEAD and ${branch} cannot be read`)] };
  if (build && ctx.newScenarios.length === 0) return { problems: [] };
  const context = stages?.context;
  if (!context) return { problems: [noResults(`${lead}git could not write the stage's tree`)] };
  // PIP-041/R7: narrow the proof to the files the stage evidence needs, falling back to the stage selection.
  const staged = stages.full === undefined && context.selection?.scenario ? context.selection : undefined;
  const evidence = stages.full ?? stages.run;
  const required = [...scenarios, ...claims.keys()];
  const needed = ws.config?.scenarioTestCommand !== undefined && context.selection
    ? proofFiles(ws.projectRoot, evidence, required) : null;
  const files = needed?.length ? needed : null;
  const scoped: StageSelection | undefined = files && context.selection
    ? { ...context.selection, mode: 'selected', scenario: { files, changed: [], scope: [], mapped: [] } } : staged;
  const now: StageRunContext = { ...context, base, worktreeSetup: ws.config?.worktreeSetup ?? '', proofSuitePaths: true,
    ...(scoped ? { scopedProof: true } : {}), ...(files ? { proofFiles: files } : {}) };
  let at = use.at;
  let proofMode: ProofMode | undefined;
  const reuse = (mode?: ProofMode) => {
    if (!kept || !reusable(kept, now, mode)) return undefined;
    at = kept.at;
    proofMode = mode;
    sayReuse(use, kept, true, mode === 'selected' ? undefined : kept.run);
    return kept.run;
  };
  const testsSince = (revision: string) => proofTests(ws.projectRoot, revision, context.checkedTree, ctx.testGlobs, policy?.config.testFunctions);
  const tests = documentation?.source ?? testsSince(base);
  const run = reuse(kept?.context.proofMode) ?? await proofRun(ws, ticket, context.checkedTree, base, testPolicy, use, {
    source: tests,
    testGlobs: ctx.testGlobs,
    selection: scoped,
    missed: (selected) => proofMissed(selected, evidence, required),
    setupPaths: documentation?.setupPaths,
    conflicts: fix?.conflicts,
    // Older scoped proof entries recorded the planned selection only. Check which files survived on the proof tree.
    reuse: scoped && kept && kept.context.proofMode === undefined ? reuse : undefined,
  });
  if (scoped) proofMode ??= run.fullRunReason === undefined ? 'selected' : 'full';
  if (run.error !== null) {
    sayStageStartLoad(use, testPolicy, run);
    return { problems: [noResults(`${lead}${run.error.replace(/^the test command wrote no report to \{report\}/, 'the test command wrote no report')}`)] };
  }
  const problems = proofProblems(scenarios, claims, ctx.changedScenarios ?? [], run, tests, build, documentation !== undefined, fix && { scenarios: fix.scenarios, tests: testsSince(fix.review) });
  if (problems.length > 0) {
    sayStageStartLoad(use, testPolicy, run);
    return { problems };
  }
  return { problems, keep: () => { keepTestRun(ws.projectRoot, ticket.id, { ...now, proofMode }, at, run, 'proof'); } };
}

const UNREADABLE_RECORDS = 'could not read the stages committed before this one';

/**
 * The ticket with its recorded stages as committed, so no stage edits what its own review asked for (PIP-061/R1, R2). A reopening
 * the CLI has not committed yet still counts. Null when they cannot be read.
 */
function committedTicket(ws: Workspace, ticket: Ticket): Ticket | null {
  if (!ws.ticketsInRepo || !isRepo(ws.projectRoot)) return ticket;
  const committed = ticketAt(ws.projectRoot, 'HEAD', ticket.file)?.data;
  // Before its first record there is nothing to protect. An emptied event log is no such ticket.
  if (ticket.data.history.length === 0 && !committed?.history.length) return ticket;
  if (!committed) return null;
  const { type, violates, history } = committed;
  const reopenings = ticket.data.history.slice(history.length).filter((entry) => entry.result === 'reopened');
  return { ...ticket, data: { ...ticket.data, type, violates, history: [...history, ...reopenings] } };
}

/** Validates a stage's final message against the working tree, running the tests when needed. */
export async function checkStage(ws: Workspace, live: Ticket, role: Role, message: string, use?: TestRunUse): Promise<ReportCheck> {
  const extracted = extractReport(message);
  const parsed = extracted.report;
  if (!parsed) return refuseWith({ ok: false, problems: [], report: null }, 'unreadable', extracted.problems);
  const ticket = committedTicket(ws, live);
  if (!ticket) return refuseWith({ ok: false, problems: [], report: parsed }, 'unavailableEvidence', [UNREADABLE_RECORDS]);
  // A build stage that gives up its lane is checked as a blocked report is (PIP-021/R10).
  const done = parsed.result === 'done' && !givesUpBuild(ticket, role, parsed);
  const build = isBuildStage(ticket.data, role);
  if (use) {
    delete use.testerWidens;
    delete use.handoffProblems;
    delete use.flakyTests;
    delete use.reusedTiming;
    delete use.policy;
    delete use.testPolicy;
  }
  const { type, lane, history } = ticket.data;
  const wantsHandoff = !done && handoffCandidate(ticket, parsed, null);
  const resolved = (done || wantsHandoff) && (gitContext(ws.specRoot) !== 'none' || gitContext(ws.projectRoot) !== 'none')
    ? resolveTicketPolicy(ws, ticket) : null;
  const policy = resolved && 'config' in resolved ? resolved : null;
  const handoff = wantsHandoff && handoffCandidate(ticket, parsed, policy?.config.maxHandoffs ?? DEFAULT_MAX_HANDOFFS);
  if (use && policy) use.policy = policy;
  const shortRoute = usesShortRoutes(history) || policy?.start?.routingBase !== undefined || (resolved !== null && 'error' in resolved && resolved.recorded);
  const docs = shortRoute && laneOf(type, lane, history) === 'docs' && parsed.lane !== 'full';
  const uncovered = docs && role === 'tester' ? uncoveredForDocs(ticket.data) : undefined;
  const approval = docs && role === 'spec-review' && parsed.verdict === 'approve';
  const wantsRisk = shortRoute && (role === 'implementer' || (role === 'tester' && followsHandoff(history)));
  const needsPathPolicy = wantsHandoff || (done && (role === 'spec-writer' || needsTests(role)));
  const policyFailure = resolved && 'error' in resolved ? resolved : null;
  const fileReport = use?.fileReport;
  if (fileReport?.binding || policyFailure) {
    const checked = checkReportStructure(extracted, stageContext(ws, ticket, role, false, [], null));
    if (fileReport?.binding && !hasStructuralProblem(checked)) {
      fileReport.refusal = fileReport.binding;
      const policyProblems = policyFailure ? stagePolicyProblems(policyFailure, needsPathPolicy, done && wantsRisk, approval) : [];
      // PIP-053/R5: a binding failure leaves the work unchecked and leads any base-policy diagnostic.
      return refuseWith(checked, 'unavailableEvidence', [fileReport.binding.problem, ...policyProblems]);
    }
    if (policyFailure) {
      if (use && done && needsTests(role)) dropTestRun(ws.projectRoot, ticket.id);
      if (hasStructuralProblem(checked)) return checked;
      const unavailable = stagePolicyProblems(policyFailure, needsPathPolicy, done && wantsRisk, approval);
      if (policyFailure.restoreBranch !== undefined && currentBranch(ws.projectRoot) === `ticket/${ticket.id}`) {
        const restored = git(ws.projectRoot, ['switch', '--quiet', '--no-guess', policyFailure.restoreBranch]);
        if (restored.code !== 0) unavailable.push(`cannot restore ${policyFailure.restoreBranch}: ${restored.stderr.trim()}`);
      }
      return refuseWith(checked, 'unavailableEvidence', unavailable, true);
    }
  }
  const config = policy === null ? ws.config : policy.config;
  const lint = (done || handoff) ? stageLint(ws, ticket.id, config, policy !== null, use) : [];
  const stage = policy === null ? ws : {
    ...ws, projectRoot: policy.project, config: policy.config,
    ticketsRel: ws.ticketsRel === '' ? '' : toPosix(relative(policy.project, resolve(ws.projectRoot, ws.ticketsRel))) || '.',
  };
  const baseRef = policy?.base;
  const merging = done && policy !== null && isMergeStage(ticket.data, role) ? mergeStageFacts(stage, ticket, policy) : null;
  if (merging && 'error' in merging) return refuseWith({ ok: false, problems: [], report: parsed }, 'unavailableEvidence', [merging.error]);
  // The branch delta is needed for changed-list, C1 and mutation checks before any project command. A merge stage has none of them.
  const gather = (work: ReturnType<typeof mergeStageFacts> | null): StageContext => {
    const context = stageContext(stage, ticket, role, done && merging === null, lint, config, baseRef);
    return work === null || 'error' in work ? context : { ...context, changedPaths: work.changedPaths, merge: work.merge, givenPaths: work.citedPaths };
  };
  let facts = gather(merging);
  const structure = () => checkReportStructure(extracted, facts);
  // PIP-037/R1: only a structural problem stops the check before the commands. A problem of the stage's work
  // waits in `pure`, so the commands still run and one refusal reports everything.
  let pure = structure();
  // PIP-060/R4: no check can judge files that are still half merged.
  if (merging && merging.unfinished.length > 0) return hasStructuralProblem(pure) ? pure : refuseWith(pure, 'paths', merging.unfinished);
  const configLint = policy !== null && lint.some((f) => f.severity === 'error' && f.rule === 'L001' && f.file === 'config.json');
  if (configLint) {
    if (use && done && needsTests(role)) dropTestRun(ws.projectRoot, ticket.id);
    if (!pure.found?.some(({ kind }) => kind === 'lint')) {
      pure = refuseWith(pure, 'lint', lint.filter((f) => f.severity === 'error' && f.rule === 'L001' && f.file === 'config.json')
        .map((f) => `lint: ${f.rule} ${f.file}:${f.line}: ${f.message}`), true);
    }
    return done && needsTests(role) && !existsSync(join(ws.specRoot, 'config.json'))
      ? refuseWith(pure, 'tests', [noResults('config.json has no testCommand')], true) : pure;
  }
  if (handoff && pure.ok && use?.mode === 'advance') {
    const { problems, unavailable } = handoffBlocks(stage, ticket, use, policy, parsed.testEdits);
    if (problems.length === 0 && unavailable.length > 0) return withUnavailableChecks(pure, unavailable);
    use.handoffProblems = [...problems, ...unavailable];
  }
  const noConfig = done && needsTests(role) && config === null;
  if (noConfig) pure = checkReportEvidence(pure, { ...facts, tests: failedToRun('config.json has no testCommand') });
  const canRunCommands = done && !noConfig && !hasStructuralProblem(pure);
  let stale: string | null = null;
  if (canRunCommands && merging) {
    await writeGenerated(ws); // A spec that does not parse is a lint problem already.
    const rebuilt = await rebuildProjectGenerated(stage, stage.projectRoot, merging.clashing);
    if (!rebuilt.ok) stale = rebuilt.error;
  }
  const generated = canRunCommands ? stale ?? stageGeneratedProblem(stage, facts) : null;
  if (!canRunCommands || generated !== null) {
    if (use && done && needsTests(role)) dropTestRun(ws.projectRoot, ticket.id);
    return generated === null ? pure : refuseWith(pure, 'generated', [generated], true);
  }
  const legacyDocsProbe = use?.mode === 'advance' && role === 'spec-writer' && policy !== null && !shortRoute
    && laneOf(type, lane, history) === 'docs';
  const local = needsTests(role) || approval || legacyDocsProbe ? readLocalTestConfig(ws) : null;
  const localProblem = localConfigDiagnostic(local?.findings ?? []);
  if (localProblem !== '') return refuseWith(pure, 'unavailableEvidence', localProblem.split('\n'), true);
  const testPolicy = effectiveTestPolicy(config, local ?? {});
  if (use) use.testPolicy = testPolicy;
  if (approval && policy) {
    const checks = stageCheckCommands(stage, ticket, role, use, policy);
    const checked = withUnavailableChecks(checkReportEvidence(pure, { ...facts, checkProblems: checks.problems }), checks.unavailable);
    const compared = compareTicket(stage, ticket, policy);
    if ('error' in compared) return refuseWith(checked, 'unavailableEvidence', [NO_BASE_COVERAGE], true);
    const decision = docsApproval(compared);
    if ('unavailable' in decision) return refuseWith(checked, 'unavailableEvidence', [decision.unavailable], true);
    if ('problems' in decision) return refuseWith(checked, 'tests', decision.problems, true);
    return { ...checked, ...decision };
  }
  if (uncovered?.length && policy) {
    const compared = compareTicket(stage, ticket, policy);
    if ('error' in compared) return refuseWith(pure, 'unavailableEvidence', [noResults(compared.error)], true);
    return checkDocsTester(stage, ticket, compared, uncovered, pure, testPolicy, use);
  }
  // PIP-026/S7: validate selection inputs before either kind of command.
  const runsTests = needsTests(role) && merging?.merge.finished !== false;
  const selection = runsTests && policy ? stageRunContext(stage, ticket, role, policy) : undefined;
  if (selection && 'error' in selection) {
    if (use) dropTestRun(ws.projectRoot, ticket.id);
    return checkReportEvidence(pure, { ...facts, selectionProblem: selection.error });
  }
  const testerPolicy = role === 'tester' ? testerRetryPolicy(ticket, parsed, facts.newScenarios) : undefined;
  const claims = build ? writerClaims(ticket) : testerPolicy?.claims ?? new Map();
  let documentation: DocumentationProof | undefined;
  let sourceProblems: string[] = [];
  if (testerPolicy && claims.size > 0) {
    const inputs = documentationProof(stage, ticket, policy, selection?.checkedTree ?? null, facts.testGlobs);
    if ('error' in inputs) {
      if (use) dropTestRun(ws.projectRoot, ticket.id);
      return refuseWith(pure, 'unavailableEvidence', [noResults(BEFORE_BUILD + inputs.error)], true);
    }
    documentation = inputs;
    sourceProblems = documentationProblems(inputs, claims.keys(), facts.changedScenarios ?? []);
  }
  // PIP-057/R2: for a tester after a hand-off, the live stage tree includes the kept code and the repair.
  // Before the ticket's implementation is finished, a merge stage's string checks refuse only as a tester's do (PIP-060/R4).
  const checks = asksForChanges(parsed) ? { problems: [], unavailable: [], passed: true, failed: [] }
    : merging?.merge.finished === false ? stageCheckCommands(stage, ticket, 'tester', use, policy)
    : stageCheckCommands(stage, ticket, role, use, policy, { report: parsed, index: facts.index });
  let checkProblems = checks.problems;
  const checkDiagnostics = [...checkProblems, ...checks.unavailable];
  const documentationChanged = () => documentation !== undefined && policy !== null &&
    (documentation.tree !== treeKey(stage.projectRoot) || documentation.base !== mergeBase(stage.projectRoot, policy.base, 'HEAD'));
  const changedBeforeTests = documentationChanged();
  if (sourceProblems.length > 0 || changedBeforeTests) {
    if (use) {
      dropTestRun(ws.projectRoot, ticket.id);
      for (const problem of checkDiagnostics) say(use, `checks: ${terminalLine(problem)}\n`);
    }
    const checked = withUnavailableChecks(refuseWith(pure, 'checkCommands', checkProblems, true), checks.unavailable);
    return changedBeforeTests
      ? refuseWith(checked, 'unavailableEvidence', [noResults(documentationInputsChanged)], true)
      : refuseWith(checked, 'proof', sourceProblems, true);
  }
  const fix = role === 'implementer' && !merging && policy ? fixProof(stage.projectRoot, ticket, facts.newScenarios, policy, build) : null;
  if (fix && 'error' in fix) return refuseWith(pure, 'unavailableEvidence', [noResults((build ? BEFORE_BUILD : BEFORE_IMPLEMENTATION) + fix.error)], true);
  const needsProof = build || claims.size > 0 || fix !== null;
  // Read before the stage-tree runs drop what an earlier check kept.
  const keptProof = needsProof ? keptTestRun(ws.projectRoot, ticket.id, use, 'proof') : null;
  // Only a command that ran and failed skips full runs; a report mismatch or an unselectable protocol check does not.
  const refused = checks.failed.length > 0;
  const tried = runsTests
    ? await testsFor(stage, ticket, role, testPolicy, use, testerPolicy, { problems: checkDiagnostics, selection, refused }, policy ?? undefined) : null;
  if (tried && 'selectionProblem' in tried) {
    return withUnavailableChecks(checkReportEvidence(pure, { ...facts, checkProblems, selectionProblem: tried.selectionProblem }), checks.unavailable);
  }
  const runs = tried && 'skipped' in tried ? null : tried;
  // PIP-037/R1: a refusing check skipped a full run; the first refusing problem says which tests did not run.
  const fullSkipped = tried !== null && ('skipped' in tried || tried.fullSkipped === true);
  if (fullSkipped) {
    if (use) dropTestRun(ws.projectRoot, ticket.id);
    const notice = runs === null ? ' (tests did not run because this check failed)' : ' (full tests did not run because this check failed)';
    const at = checkProblems.indexOf(checks.failed[0] ?? '');
    checkProblems = checkProblems.map((problem, i) => i === at ? problem + notice : problem);
  }
  if (runs) {
    // The test runner can leave changes. Apply the same pure rules to the tree it leaves.
    facts = gather(merging && policy ? mergeStageFacts(stage, ticket, policy) : null);
    pure = structure();
  }
  const first = fullSkipped ? null : runs?.full ?? runs?.run ?? null;
  const fullResult = first && resolveTestGate(first, testerPolicy?.required);
  const selectedResult = fullSkipped ? (runs && resolveTestGate(runs.run))
    : runs?.full === undefined || runs.context?.selection?.scenario ? null : resolveTestGate(runs.run);
  const tests = fullResult?.run ?? null;
  const ctx = { ...facts, tests: testerPolicy ? first : tests, checkProblems, ...(fullSkipped ? { fullTestsSkipped: true } : {}) };
  const testerRetryProblems: string[] = [];
  if (testerPolicy && fullResult && first.rerun?.error === null) {
    for (const test of fullResult.flipped.filter(testerPolicy.red)) {
      testerRetryProblems.push(`test-first: the required red test "${terminalLine(test.name)}" passed on the rerun`);
    }
    // A failed shortcut widens the lane (or records passed: false); a failed required documented retry refuses.
    const documentedFailures = first.tests.filter((test) => test.status === 'failed' && testerPolicy.documented(test));
    if (documentedFailures.length > 0) {
      const badExitAfterClearing = first.rerun.exitCode !== 0 && documentedFailures.every((test) => fullResult.cleared.has(test));
      if (badExitAfterClearing || fullResult.run.newFailures?.length || first.rerun.suiteExecutionFailed) {
        testerRetryProblems.push(...failedRunProblem(fullResult.run));
      }
    }
  }
  let c = checkReportEvidence(pure, {
    ...ctx,
    ...(selectedResult ? { selectedTests: selectedResult.run } : {}),
    ...(testerPolicy && tests ? { testerPassingResult: tests, testerRetryProblems } : {}),
  });
  const testsRefused = c.found?.some(({ kind }) => kind === 'tests') === true;
  const changedBeforeProof = documentationChanged();
  let keepProof: (() => void) | undefined;
  if (needsProof && c.ok && !changedBeforeProof) {
    const { problems, keep } = await proofOf(stage, ticket, ctx, claims, build, runs, keptProof, testPolicy, use ?? { mode: 'check', at: '', command: 'spec check-report' }, policy, documentation, fix ?? undefined);
    if (problems.length > 0) c = refuseWith(c, 'proof', problems);
    keepProof = keep;
  }
  c = withUnavailableChecks(c, checks.unavailable);
  if (role === 'spec-writer' && type === 'proposal' && facts.specEdited === undefined) {
    c = withUnavailableChecks(c, [SPEC_SCOPE_UNAVAILABLE]);
  }
  if (c.ok && role === 'tester' && c.report?.result === 'done') {
    const handoff = followsHandoff(ticket.data.history);
    const { type, lane, history } = ticket.data;
    const testsLane = laneOf(type, lane, history) === 'tests';
    if (handoff || testsLane) {
      const stubs = baseRef === undefined ? [] : stubsLeftIn(stage, ticket, baseRef, config);
      // A string check can fail outside the tester's files and still disqualify the shortcut.
      const passed = checks.passed && treePasses(tests, stubs, checkProblems);
      // The fix still owes its proof, so the implementer runs again (PIP-008/R14).
      if (handoff) c = { ...c, passed: passed && unansweredReview(ticket.data) === undefined };
      if (testsLane && use?.mode === 'advance') use.testerWidens = !passed;
    }
  }
  const proofInputsChanged = changedBeforeProof || documentationChanged();
  const inputsChanged = runs?.context && (policy && (runs.context.selection || runs.context.retainFull)
    ? runs.timeoutRetryInputsChanged || !selectionStillMatches(stage, ticket, role, runs.context, policy)
    : runs.timeoutRetried && runs.run.error === null && (runs.timeoutRetryInputsChanged || runs.context.checkedTree !== treeKey(stage.projectRoot)));
  runs?.publishFullReport?.();
  if (proofInputsChanged) {
    if (use) dropTestRun(ws.projectRoot, ticket.id);
    const checked = withUnavailableChecks(refuseWith(pure, 'checkCommands', checkProblems, true), checks.unavailable);
    return refuseWith(checked, 'unavailableEvidence', [noResults(documentationInputsChanged)], true);
  }
  if (inputsChanged) {
    if (testsRefused || c.ok) sayStageStartLoad(use, testPolicy, first);
    if (use && needsProof) dropTestRun(ws.projectRoot, ticket.id);
    if (runs.run.error !== null && (runs.full === undefined || runs.full.error !== null)) return c;
    return withUnavailableChecks(checkReportEvidence(pure, { ...ctx, fullTestsSkipped: false, tests: failedToRun('stage test selection inputs changed during the check; run it again') }), checks.unavailable);
  }
  if (use?.reusedTiming && !c.ok && !couldNotRun(c, ws.config !== null)) say(use, use.reusedTiming);
  if (testsRefused) {
    const selected = selectedResult?.run;
    if (selected && (selected.error !== null || (role === 'implementer' && !testRunPassed(selected)))) {
      sayStageStartLoad(use, testPolicy, selected);
    }
    sayStageStartLoad(use, testPolicy, first);
  }
  keepProof?.();
  if (runs && use && !fullSkipped) keepTestRun(ws.projectRoot, ticket.id, runs.context, runs.at, runs.run, 'whole', runs.full);
  if (c.ok && merging) c = { ...c, reviewRequired: true }; // Whatever PIP-043 decides (PIP-060/R5).
  else if (c.ok && wantsRisk && policy && (role === 'implementer' || c.passed === true)) {
    const changesAsked = ordinaryHistory(history).some((h) => h.role === 'reviewer' && h.result === 'done' && h.verdict === 'changes');
    if (changesAsked || [parsed, ...sinceReview(history)].some((stage) => (stage.testEdits?.length ?? 0) > 0)) {
      c = { ...c, reviewRequired: true };
    } else {
      const compared = compareTicket(stage, ticket, policy);
      if ('error' in compared) return refuseWith(c, 'unavailableEvidence', [reviewComparisonProblem(compared.error)], true);
      c = { ...c, reviewRequired: requiresFinalReview(ticket, compared) };
    }
  }
  const flakyTests = [...(selectedResult?.cleared ?? []), ...(fullResult?.cleared ?? [])].map((test) => test.name);
  return flakyTests.length === 0 ? c : { ...c, flakyTests };
}

/**
 * PIP-060/R2, R4, R10: what a merge stage changed, which paths it may change whoever owns them, in which spec files it only edited
 * what its review cites, and what it left unresolved. All of it comes from Git, never from the ticket's live file or the report.
 */
function mergeStageFacts(ws: Workspace, ticket: Ticket, policy: TicketPolicy) {
  const root = ws.projectRoot;
  const work = mergeStageWork(root, ticket.id);
  if ('error' in work) return work;
  const steps = resolutionSteps(root, ticket, policy.base);
  if (steps === null) return { error: 'git could not read the merge stages recorded before this one' };
  const clashing = projectRelative(root, work.conflicts);
  // spec rebuilds these itself, and the start took the base's side of a generated clash.
  const rebuilt = (path: string) => (clashing.includes(path) ? isGenerated(ws, path) : specGenerated(ws).some((g) => path.startsWith(g)));
  const { type, history, questions, lane } = ticket.data;
  const next = ordinaryStage(type, history, questions, lane, policy.start?.routingBase);
  const changed = projectRelative(root, work.changed).filter((path) => !rebuilt(path));
  const conflicts = [...clashing, ...projectRelative(root, steps.flatMap((step) => step.conflicts))];
  const folder = specFolder(ws);
  const spec = changed.filter((path) => !conflicts.includes(path) && isSpecPath(path, folder, ws.config?.specGlobs));
  return {
    clashing,
    changedPaths: changed,
    unfinished: unfinishedMerge(root, policy.baseBranch, policy.start?.mergeTip ?? policy.base, work.changed),
    merge: { conflicts, finished: 'stage' in next ? next.stage === 'reviewer' : 'done' in next },
    citedPaths: citedPaths(root, folder, fixableSpec(ticket.data), work, conflicts, spec),
  };
}

function reviewComparisonProblem(reason: string): string {
  return `final review: cannot determine ticket changes: ${reason}`;
}

function stagePolicyProblems(failure: TicketPolicyFailure, needsPaths: boolean, wantsRisk: boolean, approval: boolean): string[] {
  const { base, baseBranch, error } = failure;
  const pathProblem = "could not establish the stage's path policy from the base";
  const problems = [error];
  if (baseBranch !== null && base !== null) problems.push(`cannot read stage check commands from the committed config on ${baseBranch}`);
  if (baseBranch !== null && error === `base ref ${baseBranch} does not exist`) problems.push(`could not resolve ${baseBranch}`);
  if (needsPaths) problems.push(`${pathProblem}: ${error}`);
  if (wantsRisk) problems.push(reviewComparisonProblem(error));
  if (approval) problems.push(`docs lane: ${error}`);
  return problems;
}

async function checkDocsTester(ws: Workspace, ticket: Ticket, comparison: TicketComparison, uncovered: readonly string[], check: ReportCheck, testPolicy: TestPolicy, use?: TestRunUse): Promise<ReportCheck> {
  const { config, fork, tree, delta, specPrefix, ticketsPrefix, isTest, project } = comparison;
  const stage = { ...ws, projectRoot: project, ticketsRel: ticketsPrefix, config };
  if (stubsLeftIn(stage, ticket, fork).length > 0) {
    return refuseWith(check, 'stubs', ['the docs lane cannot add a SPEC-STUB; report lane: full if code must change'], true);
  }
  const checks = stageCheckCommands(stage, ticket, 'tester', use, comparison, { fork });
  let result = checks.passed ? check : refuseWith(check, 'checkCommands', checks.problems, true);
  const withChecks = (report: ReportCheck) => withUnavailableChecks(report, checks.unavailable);
  if (!config.testCommand.includes('{filter}')) {
    return withChecks(refuseWith(result, 'unavailableEvidence', [noResults('the base testCommand has no {filter} for docs lane selection')], true));
  }
  const namePattern = docsTestPattern(uncovered);
  const context: StageRunContext = {
    specRoot: ws.specRoot, ticket: ticket.id, role: 'tester', tree, checkedTree: tree,
    testCommand: config.testCommand, flakyRerun: config.flakyRerun !== false, namePattern, base: fork, configRevision: comparison.digest,
  };
  const kept = keptTestRun(project, ticket.id, use);
  const keptProof = keptTestRun(project, ticket.id, use, 'proof');
  dropTestRun(project, ticket.id);
  let at = use?.at ?? '';
  let run: TestRun;
  if (use && kept && reusable(kept, context)) {
    sayReuse(use, kept);
    at = kept.at;
    run = kept.run;
  } else {
    const execution = await runTestCommandWithTurn(project, config.testCommand, '', {
      command: use?.command ?? 'spec check-report',
      testTimeoutSeconds: config.testTimeout,
      ...testPolicy,
      skipLoadWait: use?.skipLoadWait,
      ticket: testRunTicket(ws.ticketGit.current),
      location: testRunLocation(project, ws.ticketGit.current),
      captureIdentity: true,
      namePattern,
      ...stageTurnOptions(use),
      beforeStart: use?.beforeRun ?? (() => { if (use) say(use, runningTests); }),
    });
    if (use && !use.stderr) use.notices = `${use.notices ?? ''}${execution.stderr}`;
    run = execution.run;
  }
  if (run.error !== null) return withChecks(refuseWith(result, 'unavailableEvidence', [noResults(run.error)], true));
  if (run.tests.some((test) => test.status !== 'skipped' && !uncovered.some((id) => coversScenario(test.name, id)))) {
    return withChecks(refuseWith(result, 'unavailableEvidence', [noResults('the docs lane test command did not honor name selection')], true));
  }
  const proof = proofTests(project, fork, tree, config.testGlobs, config.testFunctions);
  const withSuites = proof.captureSuitePaths(project, run);
  const unloaded = new Set((run.entries ?? []).flatMap((entry) => entry.independent && entry.identity?.path ? [entry.identity.path] : []));
  const problems = failedRunProblem(run);
  const needsTest = (id: string) => `docs lane: ${id} needs a passing test that the branch added or changed`;
  const renamed = new Map<string, { name: string; file: string }[]>();
  let missingBase = false;
  for (const id of uncovered) {
    const passing = withSuites.tests.filter((test) => test.status === 'passed' && coversScenario(test.name, id))
      .map((test) => ({ test, kind: proof.match(test, true, unloaded).kind }));
    if (passing.some(({ test, kind }) => kind === 'qualified' && !!test.identity?.path && isTest(test.identity.path))) continue;
    const renames = renamedTests(comparison, proof, id, passing.filter(({ kind }) => kind === 'unchanged').map(({ test }) => test));
    if (renames === null) missingBase = true;
    else if (renames.length > 0) renamed.set(id, renames);
    else problems.push(needsTest(id));
  }
  if (problems.length > 0) result = refuseWith(result, 'tests', problems, true);
  if (missingBase) result = refuseWith(result, 'unavailableEvidence', [NO_BASE_COVERAGE], true);

  const needsProof = deltaScenarios(delta).filter((id) => uncovered.includes(id));
  if (needsProof.length > 0 && result.ok) {
    const proofUse = use ?? { mode: 'check', at: '', command: 'spec check-report' };
    const proofContext = { ...context, namePattern: docsTestPattern(needsProof), worktreeSetup: config.worktreeSetup ?? '', proofSuitePaths: true as const };
    const reused = keptProof !== null && reusable(keptProof, proofContext);
    if (reused) sayReuse(proofUse, keptProof, true);
    const prior = reused ? keptProof.run
      : await proofRun({ ...stage, specRoot: resolve(project, specPrefix) }, ticket, tree, fork, testPolicy, proofUse,
        { namePattern: proofContext.namePattern, source: proof, testGlobs: config.testGlobs });
    if (prior.error !== null) return withChecks(refuseWith(result, 'unavailableEvidence', [noResults(BEFORE_BUILD + prior.error)], true));
    if (prior.tests.some((test) => test.status !== 'skipped' && !needsProof.some((id) => coversScenario(test.name, id)))) {
      return withChecks(refuseWith(result, 'unavailableEvidence', [noResults('the docs lane proof command did not honor name selection')], true));
    }
    // A renamed test still has to pass and be unique on the proof tree, from the file that passed it on the stage tree; only
    // its unchanged definition is excused (PIP-068/R1).
    const isRenamed = (test: TestCase) => [...renamed.values()].flat().some(({ name, file }) =>
      test.name === name && proof.declaredBy(test, tree)?.file === file);
    const lost = needsProof.filter((id) => renamed.has(id)
      && !prior.tests.some((test) => test.status === 'passed' && coversScenario(test.name, id) && isRenamed(test)));
    const claims = new Map(needsProof.filter((id) => !lost.includes(id)).map((id) => [id, 'tester' as const]));
    const withRenames: ProofTests = { ...proof, match: (test, changed, failedLoads) =>
      proof.match(test, changed && !isRenamed(test), failedLoads) };
    const proofProblemsFound = [...lost.map(needsTest), ...proofProblems([], claims, needsProof, prior, withRenames, false)];
    if (proofProblemsFound.length > 0) result = refuseWith(result, 'proof', proofProblemsFound, true);
    else if (use) keepTestRun(project, ticket.id, proofContext, reused ? keptProof.at : use.at, prior, 'proof');
  }
  if (treeKey(project) !== tree) {
    dropTestRun(project, ticket.id);
    return withChecks(refuseWith(result, 'unavailableEvidence', [noResults('the docs lane stage tree changed during the check')], true));
  }
  if (use) keepTestRun(project, ticket.id, context, at, run);
  return withChecks(result);
}

/** PIP-008/R13: what stops a blocked implementer report from handing its work to the tester. */
export function handoffBlocks(ws: Workspace, ticket: Ticket, use: TestRunUse, policy: TicketPolicy | null, testEdits?: Report['testEdits']): { problems: string[]; unavailable: string[] } {
  const ctx = stageContext(ws, ticket, 'implementer', true, [], policy?.config ?? ws.config, policy?.base);
  const problems = handoffProblems(ctx, testEdits);
  if (problems.length > 0) return { problems, unavailable: [] };
  const generated = stageGeneratedProblem(ws, ctx);
  if (generated !== null) return { problems: [generated], unavailable: [] };
  const setup = new Set(projectRelative(ws.projectRoot, loadSetupPaths(ws.projectRoot, ticket.id)));
  const testerOwnsDiagnostic = (path: string) => matchesAny(path, ctx.testGlobs) && !matchesAny(path, ctx.protectedGlobs)
    && !isSpecPath(path, ctx.specPrefix, ctx.specGlobs) && !setup.has(path)
    && path !== ctx.ticketsPrefix && !path.startsWith(`${ctx.ticketsPrefix}/`);
  return stageCheckCommands(ws, ticket, 'implementer', use, policy, { testerOwnsDiagnostic });
}

/**
 * Code files where a SPEC-STUB marker the ticket's branch added is still there: counted only where this branch
 * added them, so the marker's own code and docs never count.
 */
function stubsLeftIn(ws: Workspace, ticket: Ticket, base: string, config = ws.config): string[] {
  const root = ws.projectRoot;
  if (!isRepo(root)) return [];
  const setup = new Set(projectRelative(root, loadSetupPaths(root, ticket.id)));
  const testGlobs = config?.testGlobs ?? [];
  const added = addedLinesSince(root, base, config?.codeGlobs ?? []);
  const specPrefix = toPosix(relative(root, ws.specRoot));
  // Generated outputs (format.Config.generated) are rebuilt from source; a marker in them is never a stub left behind.
  const generatedGlobs = config?.generated?.globs ?? [];
  return filesAddingStubs(added.filter((f) =>
    !isSpecPath(f.path, specPrefix, config?.specGlobs) && !matchesAny(f.path, testGlobs) && !matchesAny(f.path, generatedGlobs) && !setup.has(f.path)));
}

/**
 * PIP-021/R5 to R7: whether a done stage of a ticket in a light lane leaves the ticket needing a stage its lane skips, read from
 * git and the CLI's own test run, never from the report. Whatever it cannot establish counts as a gap.
 */
async function laneWidens(ws: Workspace, ticket: Ticket, role: Role, use: TestRunUse): Promise<boolean> {
  const d = ticket.data;
  const lane = laneOf(d.type, d.lane, d.history);
  if (lane === 'full' || !isRepo(ws.projectRoot)) return false;
  const policy = use.policy;
  // The run is the CLI's own, on this tree; a reused one is said by the stage's own check only.
  if (lane === 'docs' && role === 'spec-writer' && policy && use.testPolicy && !usesShortRoutes(d.history) && policy.start?.routingBase === undefined) {
    const stage = { ...ws, projectRoot: policy.project, config: policy.config };
    const probe: TestRunUse = { ...use, mode: 'advance', at: use.at, saysReuse: false };
    const result = await testsFor(stage, ticket, role, use.testPolicy, probe, undefined, undefined, policy);
    use.notices = probe.notices;
    if ('selectionProblem' in result || 'skipped' in result) return true;
    const inputsChanged = result.timeoutRetryInputsChanged || (result.context && (result.context.selection || result.context.retainFull)
      && !selectionStillMatches(stage, ticket, role, result.context, policy));
    result.publishFullReport?.();
    if (inputsChanged) return true;
    const tests = result.full ?? result.run;
    if (!testRunPassed(tests)) return true;
    const delta = ticketDelta(stage, policy.base);
    if (delta === null) return true;
    const scenarios = [...delta.added, ...delta.changed, ...delta.reworded].filter((id) => classifyId(id) === 'scenario');
    return scenarios.some((id) => !tests.tests.some((t) => t.status === 'passed' && coversScenario(t.name, id)));
  }
  if (lane === 'tests' && role === 'spec-writer') {
    const specPrefix = toPosix(relative(ws.projectRoot, ws.specRoot));
    return stageChangedPaths(ws.projectRoot, ticket.id).some((p) => isSpecPath(p, specPrefix, policy?.config.specGlobs));
  }
  if (lane === 'tests' && role === 'tester') return use.testerWidens === true;
  return false;
}

/**
 * The uncommitted paths of a stage, relative to the project (PIP-005). Git names paths from the repository's
 * top, as the setup record does, so what the worktree's setup made (a node_modules link) goes out first and the
 * rest then take the project's own prefix, which the role, ticket and protected rules are written against.
 */
function stageChangedPaths(root: string, ticketId: string): string[] {
  const setup = new Set(loadSetupPaths(root, ticketId));
  return projectRelative(root, changedPaths(root, false, { GIT_OPTIONAL_LOCKS: '0' }).filter((p) => !setup.has(p)));
}

/** PIP-030/R1: only built-in stage lint downgrades findings from other tickets' files. */
function stageLint(ws: Workspace, id: string, policy: Config | null, requireConfig: boolean, use?: TestRunUse): StageContext['lint'] {
  const tickets = ws.lintTickets();
  const ownFiles = new Set([toPosix(join(ws.ticketsRel, `${id}.md`)), ...tickets.tickets.filter((t) => t.id === id).map((t) => t.file)]);
  const findings = lintTickets(tickets).map((f) => {
    const ticketId = f.rule === 'L010' ? f.id?.split('#')[0] : f.id;
    if (f.severity !== 'error' || f.file === ws.ticketsRel || ownFiles.has(f.file) || ticketId === id) return f;
    if (use) say(use, `warning: ${ticketId ?? f.file}: ${f.message} (another ticket; not this stage's problem)\n`);
    return { ...f, severity: 'warning' as const };
  });
  const spec = lintSpec(ws.spec, { budgets: policy?.budgets ?? {} });
  if (requireConfig && ws.config === null && !spec.some((f) => f.rule === 'L001' && f.file === 'config.json')) {
    spec.push({ rule: 'L001', file: 'config.json', line: 1, id: null, severity: 'error', message: 'config.json is missing or unreadable', fix: 'restore a valid config.json' });
  }
  return normalizeFindings([...spec, ...findings]);
}

/**
 * The facts of the working tree a report is checked against. `done` gathers what only a finishing stage
 * needs: the spec delta, the code changes and the stubs left.
 */
function stageContext(
  ws: Workspace, ticket: Ticket, role: Role, done: boolean, lint: StageContext['lint'], pathPolicy: Config | null, base?: string,
): StageContext {
  // A proposal's tester answers for the scenarios its branch added or changed: they must start red.
  // The spec-writer answers for what its branch removed: retired, or kept as a tombstone.
  // The implementer answers for them too: each needs a test in its run (PIP-023/R1).
  const needsDelta = role === 'tester' || role === 'implementer' || (role === 'spec-writer' && ws.unreadable.length === 0);
  const edits = done && base !== undefined && needsDelta && ticket.data.type === 'proposal'
    ? ticketSpecEdits(ws, base) : null;
  const delta = edits?.delta ?? null;
  const repo = isRepo(ws.projectRoot);
  const paths = repo ? stageChangedPaths(ws.projectRoot, ticket.id) : [];
  const codeGlobs = pathPolicy?.codeGlobs ?? [];
  const testGlobs = pathPolicy?.testGlobs ?? [];
  const specGlobs = pathPolicy?.specGlobs ?? [];
  const specPrefix = toPosix(relative(ws.projectRoot, ws.specRoot));
  // The tester's code changes, to check that each is a marked stub.
  const codePaths = paths.filter((p) => p !== '..' && !p.startsWith('../')
    && matchesAny(p, codeGlobs) && !matchesAny(p, testGlobs) && !isSpecPath(p, specPrefix, specGlobs));
  const codeChanges = repo && role === 'tester' && done ? uncommittedHunks(ws.projectRoot, codePaths) : [];
  const stubsLeft = role === 'implementer' && done && pathPolicy !== null && base !== undefined
    ? stubsLeftIn(ws, ticket, base, pathPolicy) : [];
  return {
    spec: ws.spec,
    index: buildIndex(ws.spec),
    wasInSpec: (id) => committedSpec(ws.projectRoot, specFolder(ws), 'HEAD')?.index.byId.has(id) === true,
    ticket,
    role,
    changedPaths: paths,
    specPrefix,
    specGlobs,
    ticketsPrefix: ws.ticketsRel,
    codeGlobs,
    testGlobs,
    protectedGlobs: pathPolicy?.protectedGlobs ?? [],
    machinery: role === 'implementer' && pathPolicy !== null && base !== undefined
      ? namedMachinery(ws, ticket, { base, config: pathPolicy, project: ws.projectRoot, specPrefix }) : [],
    pathPolicyUnavailable: repo && pathPolicy === null,
    lint,
    tests: null,
    newScenarios: delta && (role === 'tester' || role === 'implementer') ? deltaScenarios(delta) : [],
    deltaUnknown: done && delta === null && isBuildStage(ticket.data, role),
    removed: delta && role === 'spec-writer' ? delta.removed : [],
    retiredScenarios: edits && role === 'spec-writer' ? retiredScenarios(edits.delta, edits.after).filter((id) => {
      const old = edits.before.byId.get(id);
      return old?.type === 'scenario' && isLive(statusOf(old, edits.before.byId));
    }) : [],
    unretired: delta && role === 'spec-writer' ? delta.unretired : [],
    specChanged: delta && role === 'spec-writer' ? [...delta.added, ...delta.changed] : [],
    ...(delta && role === 'spec-writer' ? { specEdited: [...delta.added, ...delta.changed, ...delta.reworded, ...delta.removed] } : {}),
    changedScenarios: delta?.changed.filter((id) => classifyId(id) === 'scenario') ?? [],
    takenNumbers: delta && role === 'spec-writer' && base !== undefined ? takenNumberProblems(ws, ticket.id, base) : [],
    codeChanges,
    stubsLeft,
    givenPaths: givenPaths(ws.projectRoot, specFolder(ws), ticket, role, base, paths.filter((path) => isSpecPath(path, specPrefix, specGlobs))),
  };
}

function changedCheckPaths(root: string, base: string | null): string[] | null {
  if (base === null) return null;
  const tree = snapshotTree(root);
  if (tree === null) return null;
  // Disable rename detection so both names of a move are checked against the globs and control paths.
  const diff = git(root, ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--relative', base, tree.checkedTree, '--', '.']);
  return diff.code === 0 ? diff.stdout.split('\0').filter(Boolean) : null;
}

function withUnavailableChecks(check: ReportCheck, unavailable: readonly string[]): ReportCheck {
  return unavailable.length === 0 ? check : refuseWith(check, 'unavailableEvidence', unavailable, true);
}

function stageCheckCommands(
  ws: Workspace, ticket: Ticket, role: Role, use: TestRunUse | undefined, policy: TicketPolicy | null,
  { report, index, fork, testerOwnsDiagnostic }: {
    report?: Report; index?: StageContext['index']; fork?: string; testerOwnsDiagnostic?: (path: string) => boolean;
  } = {},
): ReturnType<typeof runCheckCommands> {
  const root = ws.projectRoot;
  if (policy === null) return runCheckCommands(root, ws.config?.checkCommands ?? [], role, ws.config?.testGlobs ?? []);
  const { base: baseTip, config, project } = policy;
  const configPath = toPosix(relative(root, join(ws.specRoot, 'config.json')));
  const commands = config.checkCommands ?? [];
  const base = commands.some((check) => typeof check !== 'string') ? fork ?? mergeBase(root, baseTip, 'HEAD') : null;
  const hasProtocols = commands.some((check) => typeof check !== 'string' && check.stages === 'protocol');
  const hasIntent = commands.some((check) => typeof check !== 'string' && check.stages === 'intent');
  const paths = hasIntent || (hasProtocols && (role === 'tester' || role === 'implementer')) ? changedCheckPaths(root, base) : null;
  let citesInScope: ((id: string) => boolean) | undefined;
  if (hasProtocols && paths !== null && index && role === 'tester' && !implementerRan(ticket.data.type, ticket.data.history)) {
    const delta = ticket.data.type === 'proposal' ? ticketDelta(ws, baseTip) : null;
    const units = delta === null ? [] : [...delta.added, ...delta.changed, ...delta.reworded, ...delta.removed];
    const features = new Set(ticketScope(units.length ? { ...ticket.data, changed: units } : ticket.data).features);
    citesInScope = (id) => {
      const unit = index.byId.get(id);
      return unit !== undefined && (unit.type === 'rule' || unit.type === 'scenario') && features.has(unit.feature) && isLive(statusOf(unit, index.byId));
    };
  }
  const reuse = use?.mode === 'advance' || role === 'reviewer' || role === 'spec-review';
  const ticketsDir = cacheTicketsDir(ws, config);
  return runCheckCommands(root, commands, role, config.testGlobs, base,
    { specRoot: ws.specRoot, ticket: ticket.id, baseCommit: baseTip, config: policy.digest, reuse,
      ...(ticketsDir === undefined ? {} : { ticketsDir }) },
    { paths, configPath, expected: report?.expectedModelFailures ?? [], citesInScope, testerOwnsDiagnostic },
    project);
}

function findTicket(ws: Workspace, id: string | undefined): Ticket | Out {
  if (!id || !PATTERNS.ticket.test(id)) return usageError(`Unknown ${id ?? '(none)'}.`, USAGE);
  return ws.tickets.tickets.find((t) => t.id === id) ?? usageError(`Unknown ${id}.`, USAGE);
}

/**
 * The ticket whose stage is checked. A branch that made its machinery task unreadable is still checked against the paths
 * the base tip names (PIP-005/R10); lint reports what is wrong with the file.
 */
function checkedTicket(ws: Workspace, id: string | undefined): Ticket | Out {
  const found = findTicket(ws, id);
  if (!('code' in found) || id === undefined || !PATTERNS.ticket.test(id)) return found;
  const path = resolve(ws.ticketsDir, `${id}.md`);
  const live = ws.ticketGit.live.get(id) ?? (existsSync(path)
    ? { text: readFileSync(path, 'utf8'), events: existsSync(eventPath(path)) ? readFileSync(eventPath(path), 'utf8') : undefined } : null);
  const text = live && patchTicketText(live.text, { touches: [] });
  const ticket = text ? parseTicket(`${ws.ticketsRel}/${id}.md`, text, live.events).ticket : null;
  const policy = ticket && resolveTicketPolicy(ws, ticket);
  if (!ticket || !policy || 'error' in policy) return found;
  const touches = namedMachinery(ws, ticket, policy);
  return touches.length === 0 ? found : { ...ticket, data: { ...ticket.data, touches } };
}

/** PIP-063/R5: failed files and suites with no failed test of their own, as PIP-006/R12 writes them. */
function failedWholeDiagnostics(root: string, run: TestRun): string[] {
  const path = runnerPaths(root, false);
  return (run.entries ?? []).flatMap(({ independent, identity, messages = [] }) => {
    if (!independent || !identity) return [];
    const name = identity.kind === 'file' ? path(identity.name).path ?? identity.name : identity.name;
    return messages.map((message) => terminalLine(failedFileDiagnostic({ name, message: plainText(message) })));
  });
}

/** PIP-063/R5: what a failed test of a run given IDs shows under its FAIL line. */
function failureLines({ failureKind, failureMessage, failureFrame }: TestCase): string[] {
  const said = [failureKind, failureMessage].filter(Boolean).join(': ');
  return [...(said ? said.split('\n') : []), ...(failureFrame === undefined ? [] : [`at ${failureFrame}`])].map((line) => `  ${line}`);
}

/** spec test [<scenario ID|TICKET>...]: every test, or those of the scenarios asked for (PIP-063); one line per test. */
export async function cmdTest(ws: Workspace, args: Args, write?: (text: string) => void): Promise<Out> {
  const asked = askedScenarios(ws, args.positionals);
  if ('unknown' in asked) return usageError(`Unknown ${asked.unknown}. spec test takes scenario IDs, ticket IDs, or nothing for every test.`, USAGE);
  const config = ws.config;
  if (!config) return fail('config.json has no testCommand');
  const local = readLocalTestConfig(ws);
  const localProblem = localConfigDiagnostic(local.findings);
  if (localProblem !== '') return fail(localProblem);
  const root = ws.projectRoot;
  const cleanBase = () => {
    try {
      const branch = currentBranch(root);
      return branch !== null && !branch.startsWith('ticket/') && branch === ws.config?.baseBranch && changedPaths(root, true).length === 0;
    }
    catch { return false; }
  };
  // PIP-063/R6: a run given IDs seeds no retained report and no base coverage, whatever it ran.
  const all = args.positionals.length === 0;
  const ids = 'ids' in asked ? asked.ids : [];
  const scenarioCommand = all ? undefined : config.scenarioTestCommand;
  const files = scenarioCommand !== undefined && ids.length > 0 ? scenarioBatchFiles(root, config, ids) : [];
  const nothing = 'empty' in asked ? `${asked.empty} has no scenario in its scope`
    : scenarioCommand !== undefined && files.length === 0 ? `no test ran for ${ids.join(', ')}` : null;
  const revision = all && cleanBase() ? resolveCommit(root, 'HEAD') : null;
  const coverage = { timedOut: false };
  const retained = all && config.scenarioTestCommand !== undefined ? collectFullReport(root) : undefined;
  const execution = nothing !== null
    ? {
        run: {
          exitCode: null, tests: [], error: nothing, elapsedSeconds: 0, limitSeconds: config.testTimeout ?? TEST_TIMEOUT_MS / 1000,
          startLoad: null, endLoad: null, loadWaitSeconds: 0,
        } satisfies TestRun,
        stderr: '', turnWaitSeconds: 0, turnRefused: false,
      }
    : await runTestCommandWithTurn(root, scenarioCommand ?? config.testCommand, scenarioCommand === undefined && ids.length === 1 ? ids[0] ?? '' : '', {
        command: 'spec test',
        testTimeoutSeconds: config.testTimeout,
        ...effectiveTestPolicy(config, local),
        ticket: testRunTicket(ws.ticketGit.current),
        location: testRunLocation(root, ws.ticketGit.current),
        ...(revision === null ? {} : { captureIdentity: true as const }),
        ...(revision === null ? {} : { beforeTimeoutRetry: () => { coverage.timedOut = true; } }),
        ...retained?.options,
        ...(scenarioCommand === undefined ? {} : {
          selection: { base: '', files: files.map((f) => Buffer.from(f.startsWith('-') ? `./${f}` : f)), scenario: true as const },
        }),
        ...(all ? {} : { explainFailures: failureExplainer }),
        ...(write ? { stderr: write } : {}),
      });
  retained?.publish();
  const run = execution.run;
  if (revision !== null && !coverage.timedOut && cleanBase() && resolveCommit(root, 'HEAD') === revision) {
    const { config: committed } = configAt(ws, revision);
    if (committed) keepBaseCoverage(root, specFolder(ws), revision, committed, config, run);
  }
  const passed = run.tests.filter((t) => t.status === 'passed').length;
  const failed = run.tests.filter((t) => t.status === 'failed').length;
  const skipped = run.tests.filter((t) => t.status === 'skipped').length;
  const finished = run.error === null;
  const missing = nothing !== null ? ids
    : finished ? ids.filter((id) => !run.tests.some((t) => coversScenario(t.name, id))) : [];
  const code = testRunPassed(run) && missing.length === 0 ? 0 : 1;
  // A refused launch keeps the exact members of pipeline.NoTestResults.
  const batch = !all && execution.turnRefused !== true;
  // PIP-006/R12: the output-tail diagnostics belong to the implementer's problem text only.
  const out = args.format === 'json'
    ? json({
        exitCode: run.exitCode, tests: run.tests.map(({ name, status, failureKind, firstErrorLine, failureMessage, failureFrame }) => ({
          name, status, ...(failureKind === undefined ? {} : { failureKind }), ...(firstErrorLine === undefined ? {} : { firstErrorLine }),
          ...(failureMessage === undefined ? {} : { failureMessage }), ...(failureFrame === undefined ? {} : { failureFrame }),
        })), error: run.error,
        elapsedSeconds: run.elapsedSeconds, limitSeconds: run.limitSeconds,
        startLoad: run.startLoad, endLoad: run.endLoad, loadWaitSeconds: run.loadWaitSeconds,
        ...(run.fileDurations === undefined ? {} : { fileDurations: run.fileDurations }),
        ...(batch ? {
          scenarios: ids, ...(files.length === 0 ? {} : { files }), turnWaitSeconds: execution.turnWaitSeconds,
          ...(missing.length === 0 ? {} : { missingScenarios: missing }),
        } : {}),
      }, code)
    : !finished
      ? { stdout: '', stderr: `spec test: ${run.error}\n`, code: 1 }
      : (() => {
          const lines = run.tests.flatMap((t) => [
            `${t.status === 'passed' ? 'PASS' : t.status === 'failed' ? 'FAIL' : 'SKIP'} ${t.name}`,
            ...(!all && t.status === 'failed' ? failureLines(t) : []),
          ]);
          lines.push(`${passed} passed, ${failed} failed, ${skipped} skipped (exit ${run.exitCode ?? '?'})`);
          return ok(`${lines.join('\n')}\n`, code);
        })();
  const notes: string[] = [];
  if (batch && nothing === null) {
    const ran = files.length === 0 ? '' : ` in ${files.map(terminalLine).join(', ')}`;
    notes.push(`ran ${ids.join(', ')}${ran}; waited ${displaySeconds.format(execution.turnWaitSeconds ?? 0)}s for a turn`);
  }
  if (!all && finished) {
    if (missing.length > 0) notes.push(`no test ran for ${missing.join(', ')}`);
    notes.push(...failedWholeDiagnostics(root, run));
  }
  return { ...out, stderr: `${execution.stderr}${out.stderr}${notes.map((note) => `spec test: ${note}\n`).join('')}` };
}

/** PIP-004/R10, R11: the final message in a `--report-file`, read as `ticket advance` reads it; an Out when the path cannot be read. */
function readReportFile(root: string, path: string): string | Out {
  const file = resolve(root, path);
  if (!existsSync(file)) return { stdout: '', stderr: `${path} does not exist\n`, code: 2 };
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    const why = err instanceof Error ? err.message.split('\n')[0] : String(err);
    return { stdout: '', stderr: `${path} cannot be read: ${why}\n`, code: 2 };
  }
}

/**
 * `write` puts a line on stderr at once; without it (a caller that has no live stderr) the notice leads the result's stderr.
 */
export async function cmdCheckReport(ws: Workspace, args: Args, stdin: string, now: () => string = () => new Date().toISOString(), write?: (text: string) => void): Promise<Out> {
  const [role, id] = args.positionals;
  if (!role || !(ROLES as readonly string[]).includes(role)) return usageError(`Unknown role ${role ?? '(none)'}. Roles: ${ROLES.join(', ')}`, USAGE);
  const ticket = checkedTicket(ws, id);
  if ('code' in ticket) return ticket;
  let message = stdin;
  if (args.reportFile !== null) {
    const read = readReportFile(ws.projectRoot, args.reportFile);
    if (typeof read !== 'string') return read;
    message = read;
  }
  // PIP-004/R12: the caller sees why it waits, before the tests start.
  const use: TestRunUse = {
    mode: 'check', at: now(), fresh: args.fresh, saysReuse: true, beforeRun: () => { say(use, runningTests); },
    command: 'spec check-report', ...(write ? { stderr: write } : {}),
  };
  const project = ws.ticketGit.current !== ticket.id && ws.ticketGit.worktrees.has(ticket.id) ? worktreeProjectPath(ws, ticket.id) : null;
  const stage = project === null ? ws : await loadWorkspace(resolve(project, relative(ws.projectRoot, ws.specRoot)), null, project, undefined, undefined, 'skip');
  const live = project === null ? ticket : checkedTicket(stage, id);
  if ('code' in live) return live;
  const c = await checkStage(stage, live, role as Role, message, use);
  const code = c.ok ? 0 : 1;
  const { ok: accepted, problems, found, report, flakyTests } = c;
  const verdict = { ok: accepted, problems, found, report };
  const out = args.format === 'json' ? json(verdict, code) : ok(renderReportCheck(c), code);
  const extra = `${use.notices ?? ''}${flakyNotices(flakyTests ?? [])}`;
  return extra === '' ? out : { ...out, stderr: `${extra}${out.stderr}` };
}

/**
 * The finished stage's message: a report file from the main session; else bare report YAML on stdin
 * (a copy that lost its fence). Null when there is none, so
 * a transport slip is refused without touching the ticket.
 */
function stageMessage(ws: Workspace, ticket: string, stdin: string): string | null {
  if (hasReportBlock(stdin)) return stdin;
  const stored = loadReport(ws.projectRoot, ticket);
  if (stored !== null) return stored;
  const wrapped = `\`\`\`report\n${stdin.trim()}\n\`\`\`\n`;
  return stdin.trim() !== '' && extractReport(wrapped).report ? wrapped : null;
}

/** Apply the explicit report's finish bookkeeping once its checks have finished. */
function intakeReport(ws: Workspace, ticket: Ticket, role: Role, message: string, transcript: string | null, prepared: ReportCheck | null): ReturnType<typeof finishReport> {
  // PIP-022/R1: the stored report is consumed only once the check's result is known; a check that could not run
  // touches nothing, so a report another advance stored or consumed meanwhile is never undone.
  const stored = { consumed: false };
  const consume = () => {
    clearSavedReport(ws.projectRoot, ticket.id);
    stored.consumed = true;
  };
  const result = finishReport(role, message, transcript, ticket.id, {
    current: (stage) => (stage === role && ticket.data.status === 'in_progress' && ticket.data.stage === role ? ticket.id : null),
    running: (id) => {
      const current = ws.tickets.tickets.find((t) => t.id === id);
      return current?.data.status === 'in_progress' ? current.data.stage : null;
    },
    checkReport: (stage, id, final, path) => {
      const current = ws.tickets.tickets.find((t) => t.id === id);
      if (!current) {
        consume();
        return { ok: false, problems: [`the report names ${id}, which is not a ticket`], report: null };
      }
      const checked = prepared ?? { ok: false, problems: ['the report check did not run'], report: null };
      if (!couldNotRun(checked, ws.config !== null)) {
        consume();
        if (checked.ok) saveReport(ws.projectRoot, id, final, path);
      }
      return checked;
    },
    bounce: () => bumpReportRefusal(ws.projectRoot, ticket.id, role, ticket.data.history.length),
    keepRefused: (_stage, id, final, path) => {
      if (!stored.consumed) consume();
      saveReport(ws.projectRoot, id, final, path);
    },
    couldNotRun: (check) => couldNotRun(check, ws.config !== null),
  }, true);
  // A report refused before any check (no ticket named, wrong ticket) consumes the stored one as a refused report does.
  if (!stored.consumed && result.unchecked !== true) clearSavedReport(ws.projectRoot, ticket.id);
  return result;
}

/** PIP-022/R1, PIP-053/R5: nothing is recorded, no refusal is counted, exit 3. */
function checkCouldNotRun(ticket: Ticket, role: Role, problems: readonly string[], format: Args['format'], remedy = 'Run the same command again.'): Out {
  if (format === 'json') return json({ ticket: ticket.id, next: null, status: ticket.data.status, problems }, 3);
  return { stdout: '', stderr: `${uncheckedDiagnostic(problems)}\nNothing was recorded and no refusal was counted; ${ticket.id} still has its ${role} stage running.\n${remedy}\n`, code: 3 };
}

/** An advance may be waiting for another advance's full test run. */
const ADVANCE_LOCK_WAIT_MS = 60 * 60_000;

class AdvanceAfterWait extends Error {
  /** Without an output, check the report again using the new admission or ticket data. */
  constructor(readonly out?: Out) {
    super('the live stage was rechecked after waiting for a test turn');
  }
}

/** Records the stage that just finished, builds, commits, and names the next stage. */
export async function cmdAdvance(ws: Workspace, args: Args, stdin: string, now: () => string, reportRoot = ws.projectRoot, redirected = false, write?: (text: string) => void, expected?: Ticket): Promise<Out> {
  const id = args.positionals[1];
  if (!id || !PATTERNS.ticket.test(id)) return usageError(`Unknown ${id ?? '(none)'}.`, USAGE);
  const lockFile = startLockPath(ws.projectRoot, id);
  const acquire = (signal?: AbortSignal) => lockFile === null ? null : withLockDetails(ADVANCE_COMMAND, () => waitForLock(lockFile, ADVANCE_LOCK_WAIT_MS, signal));
  const busy = (holder: number | null) => fail(`another ticket advance of ${id} (pid ${String(holder ?? '?')}) holds ${lockFile}; nothing was recorded, the stage is still running`);
  let lock = await acquire();
  if (lock !== null && !lock.ok) return busy(lock.holder);
  const loadTarget = async () => advanceTarget(await reloadWorkspace(ws, 'skip'), id, redirected, expected);
  const turnWait: TestRunTurnOptions['turnWait'] = lockFile === null || args.reportFile === null ? undefined : {
    beforeWait: () => {
      if (lock?.ok) lock.release();
      lock = null;
    },
    tryResume: () => {
      lock = tryLock(lockFile, { details: ADVANCE_COMMAND });
      return lock.ok;
    },
    resume: async (signal) => {
      if (!lock?.ok) lock = await acquire(signal);
      if (lock !== null && !lock.ok && !signal.aborted) throw new AdvanceAfterWait(busy(lock.holder));
    },
  };
  try {
    let accumulatedNotices: string | undefined;
    for (;;) {
      const use: TestRunUse = { mode: 'advance', at: '', saysReuse: true, command: 'spec ticket advance',
        skipLoadWait: expected !== undefined, ...(write ? { stderr: write } : { notices: accumulatedNotices }) };
      let out: Out;
      try {
        const target = await loadTarget();
        use.at = now();
        out = 'code' in target ? target : await advanceStage(target, args, stdin, now, use, reportRoot, loadTarget, turnWait);
      } catch (error) {
        if (!(error instanceof AdvanceAfterWait)) throw error;
        if (error.out === undefined) {
          accumulatedNotices = use.notices;
          continue;
        }
        out = error.out;
      }
      // PIP-008/R12: a reused run is said first on stderr; stdout does not change.
      const notices = use.stderr ? '' : use.notices ?? '';
      const flakes = flakyNotices(use.flakyTests ?? []);
      return notices === '' && flakes === '' ? out : { ...out, stderr: `${notices}${out.stderr}${flakes}` };
    }
  } finally {
    if (lock?.ok) lock.release();
  }
}

type AdvanceTarget = { readonly ws: Workspace; readonly ticket: Ticket; readonly role: Role };
const noStageRunning = (id: string) => fail(`${id} has no stage running; spec ticket start begins one`);

function setsStageWorkAside(ticket: Ticket, role: Role, check: ReportCheck, use: TestRunUse): boolean {
  const { report } = check;
  return !check.ok || (report !== null && (
    (report.result === 'blocked' && use.handoffProblems?.length !== 0) || givesUpBuild(ticket, role, report)
  ));
}

async function advanceTarget(ws: Workspace, id: string, redirected: boolean, expected?: Ticket): Promise<AdvanceTarget | Out> {
  const ticket = findTicket(ws, id);
  if ('code' in ticket) return ticket;
  if (ticket.data.status === 'absorbed') return fail(`${ticket.id} is closed; nothing recorded`);
  if (!redirected && ws.ticketGit.current !== ticket.id && ws.ticketGit.worktrees.has(ticket.id)) {
    const project = worktreeProjectPath(ws, ticket.id);
    const spec = resolve(project, relative(ws.projectRoot, ws.specRoot));
    const live = await loadWorkspace(spec, null, project, undefined, undefined, 'skip');
    return advanceTarget(live, id, true, expected);
  }
  const role = ticket.data.stage;
  if (ticket.data.status !== 'in_progress' || role === null
    || (expected !== undefined && (expected.data.stage !== role || expected.data.history.length !== ticket.data.history.length))) {
    return noStageRunning(ticket.id);
  }
  if (!isRepo(ws.projectRoot)) return fail(`${ws.projectRoot} is not a git repository`);
  if (ws.ticketGit.current !== ticket.id) {
    const branch = ticketBranch(ticket.id);
    try {
      const detached = rebasingWorktree(ws.projectRoot, branch);
      if (detached !== undefined) {
        return fail(stashOperationRefusal(detached, branch) ?? `the worktree for ${branch} changed; retry the advance`);
      }
    } catch (error) {
      return fail(`cannot verify the worktree for ${ticket.id}: ${String(error)}`);
    }
    if (redirected) {
      return fail(`${ticket.id} was redirected to ${ws.projectRoot}, but this worktree does not own ${branch} (it may be detached or on another branch); check out ${branch} there before advancing`);
    }
  }
  try {
    const closeStash = findStash(ws.projectRoot, closeStashName(ticket.id), true);
    if (closeStash !== null) return fail(restoreStashAdvice(closeStash));
  } catch (error) {
    return fail(`${String(error)}; nothing was recorded`);
  }
  return { ws, ticket, role };
}

async function advanceStage(
  { ws, ticket, role }: AdvanceTarget, args: Args, stdin: string, now: () => string, use: TestRunUse, reportRoot: string,
  loadTarget: () => Promise<AdvanceTarget | Out>, turnWait: TestRunTurnOptions['turnWait'],
): Promise<Out> {
  const hasReportInput = args.reportFile !== null || args.report !== null;
  if (args.reportFile !== null && args.report !== null) return usageError('use either --report-file or --report, not both', USAGE);
  if (args.report !== null && args.report !== '-') return usageError('ticket advance --report takes only - for stdin', USAGE);
  let message: string | null;
  let c: ReportCheck | null;
  let widen: boolean | undefined;
  if (hasReportInput) {
    const file = args.reportFile === null ? null : resolve(reportRoot, args.reportFile);
    if (file !== null) {
      if (!existsSync(file)) return fail(`${args.reportFile} does not exist`);
      message = readFileSync(file, 'utf8');
    } else message = stdin;
    const parsed = extractReport(message).report;
    if (file !== null && parsed?.ticket === ticket.id && parsed.role === role) {
      const readStart = () => loadStageStartRecord(ws.projectRoot, ticket.id, role);
      const start = readStart();
      const binding = (record = readStart()) => reportBinding(ws.projectRoot, ticket.id, role, file, record, now());
      use.fileReport = { binding: binding(start) };
      if (turnWait) use.turnWait = {
        ...turnWait,
        resume: async (signal) => {
          await turnWait.resume(signal);
          if (signal.aborted) return;
          const live = await loadTarget();
          if ('code' in live) throw new AdvanceAfterWait(live);
          if (live.role !== role || live.ticket.data.history.length !== ticket.data.history.length) {
            throw new AdvanceAfterWait(noStageRunning(ticket.id));
          }
          if (live.ws.projectRoot !== ws.projectRoot) throw new AdvanceAfterWait();
          const liveStart = readStart();
          const refusal = binding(liveStart);
          if (refusal) throw new AdvanceAfterWait(checkCouldNotRun(live.ticket, role, [refusal.problem], args.format, refusal.remedy));
          if (JSON.stringify(liveStart) !== JSON.stringify(start) || live.ticket.text !== ticket.text) throw new AdvanceAfterWait();
        },
      };
    }
    c = parsed?.ticket === ticket.id ? await checkStage(ws, ticket, role, message, use) : null;
    if (c && use.fileReport) {
      const intakeRefusal = use.fileReport.refusal;
      if (intakeRefusal) return checkCouldNotRun(ticket, role, c.problems, args.format, intakeRefusal.remedy);
      if (file !== null && !hasStructuralProblem(c)) {
        // The legacy lane check can also wait for a test turn. Finish it before publishing the report.
        if (c.ok && c.report?.result === 'done') widen = c.widensLane ?? await laneWidens(ws, ticket, role, use);
        const refusal = reportBinding(ws.projectRoot, ticket.id, role, file, loadStageStartRecord(ws.projectRoot, ticket.id, role), now());
        if (refusal) return checkCouldNotRun(ticket, role, [refusal.problem], args.format, refusal.remedy);
      }
    }
  } else {
    message = stageMessage(ws, ticket.id, stdin);
    if (message === null) {
      return usageError(`no report for the ${role} stage of ${ticket.id}: pass the role's final message on stdin. Nothing was recorded; the stage is still running.`, USAGE);
    }
    c = await checkStage(ws, ticket, role, message, use);
    use.flakyTests = c.flakyTests;
    if (couldNotRun(c, ws.config !== null)) return checkCouldNotRun(ticket, role, c.problems, args.format);
  }
  let intake: ReturnType<typeof finishReport> | null = null;
  // PIP-022/R1: an independent refusal also uses the intake budget when evidence is unavailable on stdin.
  if (c === null || hasReportInput || c.found?.some(({ kind }) => kind === 'unavailableEvidence')) {
    // Check before consuming a kept report or counting a terminal refusal. The stash checks again
    // under its lock, since a Git operation may begin while advance waits for that lock.
    const recordsRefusal = c?.ok !== true && (c === null || !couldNotRun(c, ws.config !== null))
      && loadReportRefusals(ws.projectRoot, ticket.id, role) >= MAX_BOUNCES - 1;
    // A merge stage's own merge is ended before its work is set aside (PIP-060/R7).
    const ownMerge = isMergeStage(ticket.data, role) && mergingTip(ws.projectRoot) !== null;
    if (!ownMerge && (recordsRefusal || (c?.ok && setsStageWorkAside(ticket, role, c, use)))) {
      const refusal = stashOperationRefusal(ws.projectRoot, ticketBranch(ticket.id));
      if (refusal !== null) return fail(refusal);
    }
    const transcript = args.transcript ?? (hasReportInput ? null : loadTranscriptPath(ws.projectRoot, ticket.id));
    intake = intakeReport(ws, ticket, role, message, transcript, c);
    c = intake.check;
    use.flakyTests = c.flakyTests;
    if (intake.unchecked === true) return checkCouldNotRun(ticket, role, c.problems, args.format);
    if (!c.ok && !intake.kept) {
      const attempt = intake.attempt ?? 1;
      if (args.format === 'json') return json({ ticket: ticket.id, next: null, status: 'in_progress', problems: c.problems, attempt }, 1);
      return fail(`report refused (attempt ${attempt} of ${MAX_BOUNCES}):\n${c.problems.map((p) => `- ${p}`).join('\n')}\n${ticket.id} still has its ${role} stage running`);
    }
  }
  return recordStage(ws, args, ticket, role, c, intake, hasReportInput, now, use, widen);
}

/** PIP-061/R1: whether the fix changed more of the spec than the text its committed spec findings cite; null when either cannot be read. */
function fixReopensSpec(ws: Workspace, live: Ticket, policy: TicketPolicy | undefined): boolean | null {
  const ticket = committedTicket(ws, live);
  if (!ticket) return null;
  // The path rules let no other stage change the spec, and refuse any other spec change of a merge stage (PIP-060/R10).
  if (fixableSpec(ticket.data).length === 0 || isMergeStage(ticket.data, 'implementer')) return false;
  const root = ws.projectRoot;
  const folder = specFolder(ws);
  const stage = policy === undefined ? ws : { ...ws, config: policy.config };
  const paths = stageChangedPaths(root, ticket.id).filter((path) => isSpecPath(path, folder, stage.config?.specGlobs) && !isGenerated(stage, path));
  if (paths.length === 0) return false;
  const tree = treeKey(root);
  const before = committedSpec(root, folder, 'HEAD');
  const after = tree === null ? null : committedSpec(root, folder, tree);
  const given = before && after && writtenTexts(root, folder, ticket, 'implementer', policy?.base, after);
  if (!before || !after || !given) return null;
  return !onlyEditsCited(fixableSpec(ticket.data), given, paths.map((path) => toPosix(relative(folder, path))), before, after);
}

/** The checked stage's record, build and commit, under the ticket's start lock. */
async function recordStage(ws: Workspace, args: Args, ticket: Ticket, role: Role, c: ReportCheck, intake: ReturnType<typeof finishReport> | null, hasReportInput: boolean, now: () => string, use: TestRunUse, checkedWiden?: boolean): Promise<Out> {
  // The finish hook keeps the role's transcript with its report; --transcript wins.
  const transcript = args.transcript ?? (hasReportInput ? null : loadTranscriptPath(ws.projectRoot, ticket.id));
  let specIndex: StageContext['index'] | undefined;
  let specChanged: string[] = [];
  let providers: string[] = [];
  if (c.ok && c.report?.result === 'done' && role === 'spec-writer') {
    const stage = reloadWorkspaceSpec(ws);
    const edits = use.policy && stage.unreadable.length === 0
      ? ticketSpecEdits({ ...stage, projectRoot: use.policy.project }, use.policy.base) : null;
    if (!edits) return checkCouldNotRun(ticket, role, [SPEC_SCOPE_UNAVAILABLE], args.format);
    specIndex = edits.after;
    specChanged = recordedSpecUnits(edits);
    const scope = ticketScope({ touches: ticket.data.touches, violates: [], changed: specChanged });
    // R7 tests whether the provider ID itself is named, even when a numbered unit implies its feature.
    providers = activeScopeGaps(stage.spec, { ...scope, features: scope.units }).map(({ id }) => id);
  }
  const at = now();
  // Keep the pending file: a stats reader that already saw the running stage can still read its count.
  const refusals = loadReportRefusals(ws.projectRoot, ticket.id, role);
  const stageStart = use.policy === undefined ? loadStageStartRecord(ws.projectRoot, ticket.id) : use.policy.start;
  const usage = readTranscriptUsage(transcript);
  const model = isRecordedModel(usage.model) ? usage.model : rememberedModel(ticket, role, stageStart);
  const brief = rememberedBrief(ticket, role, stageStart);
  const waits = rememberedWaits(ws.projectRoot, ticket.id);
  const measured: Measured = {
    duration_s: secondsBetween(stageStart?.stage === role ? stageStart.started : null, at),
    ...(model === undefined ? {} : { model }),
    ...(isRecordedCost(usage.cost_usd) ? { cost_usd: usage.cost_usd } : {}),
    ...(brief === undefined ? {} : { brief }),
    ...(waits === undefined ? {} : { waits }),
    ...(refusals > 0 ? { refusals } : {}),
  };
  // A blocked stage's work is kept for the next run of that stage, never reverted (H1): the CLI
  // stashes it, so a role never has to, and the tree is clean for whatever starts next.
  let stash: string | null = null;
  // PIP-008/R13: an implementer blocked only on tests hands its committed work to the tester, unless its changes
  // fail a check a done implementer stage gets other than the tests; then it is an ordinary block.
  const notHanded = use.handoffProblems ?? [];
  const handoff = c.ok && use.handoffProblems !== undefined && notHanded.length === 0;
  const aside = setsStageWorkAside(ticket, role, c, use);
  const reopenSpec = role === 'implementer' && !aside ? fixReopensSpec(ws, ticket, use.policy) : false;
  if (reopenSpec === null) return checkCouldNotRun(ticket, role, ["could not read the stage's spec changes and the findings committed before it"], args.format);
  if (aside) {
    const branch = ticketBranch(ticket.id);
    // A stage recorded in place without a ticket branch still sets aside work in this checkout.
    if (ws.ticketGit.branches.has(ticket.id) && currentBranch(ws.projectRoot) !== branch) {
      const refusal = stashOperationRefusal(ws.projectRoot, branch);
      return fail(refusal ?? `cannot verify ${ws.projectRoot} as the worktree for ${branch}`);
    }
    const name = blockedStashName(ticket.id, role, ticket.data);
    const stage = use.policy === undefined ? ws : { ...ws, config: use.policy.config };
    const failure = isMergeStage(ticket.data, role) ? setMergeAside(ws.projectRoot, ws.ticketsRel, ticket, (path) => isGenerated(stage, path)) : null;
    if (failure !== null) return fail(`${failure}; nothing was recorded, the stage is still running`);
    const s = stashStage(ws.projectRoot, ws.ticketsRel, ticket.id, name, projectGlobs(stage));
    if ('error' in s) return fail(`${s.error}; nothing was recorded, the stage is still running`);
    if (s.stashed) stash = name;
    const kept = s.stashed && isMergeStage(ticket.data, role) ? findStash(ws.projectRoot, name) : null;
    if (kept !== null && stageStart?.mergeTip !== undefined) rememberKeptMerge(ws.projectRoot, ticket.id, kept, stageStart.mergeTip);
  }
  clearReport(ws.projectRoot, ticket.id);
  const widen = c.ok && c.report?.result === 'done' ? checkedWiden ?? c.widensLane ?? await laneWidens(ws, ticket, role, use) : false;
  const routingBase = ticket.data.history.length === 0 && use.policy === undefined
    ? firstRoutingBase(ws, ticket, role) : stageStart?.routingBase;
  const plan = c.ok && c.report ? planAdvance(ticket, c.report, at, [...specChanged, ...providers], measured, stash, {
    handoff, notHanded, reopenSpec, widen, routingBase, specIndex, passed: c.passed, flakyTests: c.flakyTests,
    reviewRequired: c.reviewRequired, uncoveredScenarios: c.uncoveredScenarios,
  }) : planInvalid(ticket, role, c.problems, at, measured, stash, routingBase);
  const excludes = stageExcludes(ws.projectRoot, ws.ticketsRel, ticket.id);
  // The resolution is the merge's own commit, so the stage commit below holds only the record (PIP-060/R4).
  if (c.ok && c.report?.result === 'done' && isMergeStage(ticket.data, role) && mergingTip(ws.projectRoot) !== null) {
    const added = git(ws.projectRoot, ['add', '-A', '--', '.', ...excludes]);
    const merged = added.code !== 0 ? added
      : git(ws.projectRoot, ['commit', '-q', '-m', withTicketTrailer(`${ticket.id}: sync with ${use.policy?.baseBranch ?? 'base'}`, ticket.id)]);
    if (merged.code !== 0) return fail(`git could not commit the merge: ${merged.stderr.trim() || merged.stdout.trim()}; nothing was recorded, the stage is still running`);
  }
  const updated = await ws.store.update(ticket.id, plan.patch, plan.commitMessage || `${ticket.id} ${role}: invalid report`);
  if (!updated.ok) return fail(updated.error);
  forgetStageWaits(ws.projectRoot, ticket.id);
  if (routingBase !== undefined && ticket.data.history.length === 0) rememberRecordedRouting(ws.projectRoot, ticket.id);
  const result = { ticket: ticket.id, next: plan.next, status: plan.status, problems: c.problems, ...(stash === null ? {} : { stash }), ...(intake?.attempt === null || intake?.attempt === undefined ? {} : { attempt: intake.attempt }) };
  const stashLine = stash === null ? '' : `stash: ${stash}\n`;
  if (!c.ok) {
    if (stageStart !== null) forgetStageStartMeasures(ws.projectRoot, ticket.id, stageStart);
    // Nothing is committed: the stage's changes wait in the stash for the next run of the stage.
    const attemptLine = intake?.attempt === null || intake?.attempt === undefined ? '' : `report refused (attempt ${intake.attempt} of ${MAX_BOUNCES})\n`;
    return args.format === 'json' ? json(result, 1) : { stdout: '', stderr: `${attemptLine}${renderReportCheck(c)}${ticket.id} is blocked; nothing was committed.\n${stashLine}`, code: 1 };
  }
  const built = await writeGenerated(ws);
  // A review that asks for changes is recorded over a spec that does not parse: the stage that follows mends it (PIP-004/R4).
  if (!built.ok && !(c.report && asksForChanges(c.report))) return fail(`build failed after the ${role} stage: ${built.errors.join('; ')}`);
  // Only this ticket's file: another ticket's uncommitted edit must not ride along, and neither does
  // what the worktree's setup made (PIP-008/R6). A tracker's tickets are not in the repository; the
  // store has already saved this one.
  const add = git(ws.projectRoot, ['add', '-A', '--', '.', ...excludes]);
  const addTicket = ws.ticketsInRepo ? git(ws.projectRoot, ['add', '--', ticket.file, ...(existsSync(resolve(ws.projectRoot, eventPath(ticket.file))) ? [eventPath(ticket.file)] : [])]) : add;
  if (add.code !== 0 || addTicket.code !== 0) return fail(`git add failed: ${add.stderr.trim() || addTicket.stderr.trim()}`);
  // Every stage leaves a commit, even one that changed nothing: with a tracker, no ticket file
  // rides along, and the branch must still show each stage.
  const commit = git(ws.projectRoot, ['commit', '-q', '--allow-empty', '-m', withTicketTrailer(plan.commitMessage, ticket.id)]);
  if (commit.code !== 0) return fail(`git commit failed: ${commit.stderr.trim() || commit.stdout.trim()}`);
  if (stageStart !== null) forgetStageStartMeasures(ws.projectRoot, ticket.id, stageStart);
  if (args.format === 'json') return json(result);
  const prior = new Set(ticket.data.changed);
  const scopeAdded = sortIds(providers.filter((id) => !prior.has(id)));
  const updatedScope = new Set(plan.patch.changed);
  const scopeRemoved = specIndex === undefined ? [] : sortIds([...prior].filter((id) => !updatedScope.has(id)));
  const scopeLine = scopeAdded.length > 0 ? `scope: added ${scopeAdded.join(', ')} to changed\n` : '';
  const removedLine = scopeRemoved.length > 0 ? `scope: removed ${scopeRemoved.join(', ')} from changed\n` : '';
  const handoffLine = handoff ? `hand-off ${ticket.data.history.filter(isHandoff).length + 1} of ${use.policy?.config.maxHandoffs ?? DEFAULT_MAX_HANDOFFS}\n` : '';
  const handedLine = notHanded.length === 0 ? '' : `not handed to the tester: ${notHanded.join('; ')}\n`;
  return ok(`${plan.commitMessage}\n${plan.next ? `next: ${plan.next}` : `status: ${plan.status}`}\n${handoffLine}${scopeLine}${removedLine}${handedLine}${stashLine}`);
}
