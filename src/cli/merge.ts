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
import { GIT_LOCALE, cleanAbandonedCandidates, createCandidate, gitDetail, gitTip, inside, mergeGit, prepareCandidate, restoreCandidate, shellIssue, type Candidate } from './merge-candidate';
import { acquireMergeLock, mergeLine, mergeProgress, mergeStatus, type MergeProgress } from './merge-progress';
import { addedPaths, branchIssue, dirtyMessage, indexLockIssue, pathsInCheckout, publishCandidate, publishError } from './merge-publish';
import { type Out, json, ok, usageError } from './output';
import { SETUP_LOCK_WAIT_MS, busyMessage } from './worktree';
import { specFolder } from './committed-spec';
import { inProgressOperation } from '../io/git-operation';
import type { Ticket } from '../core/model';
import { prepareRenumber } from './sync-renumber';
import { mergeOrderFor } from './overlap';
import { syncWithBase } from './tickets';
import { mergesByUnit } from './unit-sync';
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

async function mergeTicket(
  ws: Workspace, id: string, env: NodeJS.ProcessEnv, write: Write, onRemoved: (path: string) => void, notices: string[],
  localConfig: () => ReturnType<typeof readLocalTestConfig>, byAgent: boolean,
): Promise<MergeResult | { configError: string }> {
  return runMerge(ws, id, env, write, notices, localConfig, {
    eligible: (current, base) => 'ticket' in mergePreflight(current, id, base, byAgent),
    attempt: (current, life) => mergeAttempt(current, id, life, onRemoved, byAgent),
    refuse: (error) => refusal(id, error),
    again: `spec merge ${id}`,
  });
}

interface MergeOperation<Result> {
  eligible: (ws: Workspace, base: MergeBase) => boolean;
  attempt: (ws: Workspace, life: AttemptLifecycle) => Promise<Result | 'moved' | 'needsPolicy'>;
  refuse: (error: string) => Result;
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
  if (path === null) return operation.refuse(`${root} is not a git repository`);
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
  if (typeof lock === 'string') return operation.refuse(lock);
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
      if (unable) return operation.refuse(unable);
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
      return operation.refuse(`${(await reloadWorkspace(ws, 'skip', operation.ticketView)).config?.baseBranch ?? 'main'} moved while testing; run ${operation.again} again`);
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
  const configPath = toPosix(relative(root, join(ws.specRoot, 'config.json')));
  const configBlob = mergeGit(root, ['show', `${before}:./${configPath}`]);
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

/** Read-only checks shared by the load decision and the authoritative merge under the lock. */
function mergePreflight(ws: Workspace, id: string, mergeBase: MergeBase, byAgent: boolean) {
  const { base, before } = mergeBase;
  const root = ws.projectRoot;
  const checkout = pathsInCheckout(root);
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
  const order = mergeOrderFor(ws)(ticket);
  if ('error' in order) return { error: order.error } as const;
  const dependency = order.dependencies[0];
  if (dependency !== undefined) return { error: dependency.text } as const;
  const earlier = order.after[0];
  if (earlier !== undefined) return { error: mergeHoldText(earlier) } as const;
  const renumber = prepareRenumber(ws, id, tip, before);
  if (renumber && 'error' in renumber) return { error: renumber.error } as const;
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

async function mergeChecks(
  candidate: Candidate, commit: string, merged: Workspace, base: MergeBase, branch: string, life: AttemptLifecycle, report: boolean,
): Promise<string | null> {
  const { config, before } = base;
  if (await life.interrupted()) return 'merge interrupted';

  life.progress.step('lint');
  const lint = cmdLint(merged, parseArgs(['lint']), candidate.root);
  if (lint.code !== 0) {
    if (!report) return `after merging ${branch} the spec has lint errors; ${branch} stays unmerged`;
    return `lint failed: ${lint.stderr || lint.stdout}`.trimEnd();
  }
  if (report) life.write('lint passed\n');
  for (const check of config.checkCommands ?? []) {
    if (typeof check !== 'string' && check.stages === 'intent') continue;
    const command = typeof check === 'string' ? check : check.command;
    const env = typeof check === 'string' ? process.env : { ...process.env, SPEC_CHECK_BASE: before };
    life.progress.step('check', command);
    const issue = shellIssue(await life.shell(candidate.root, command, env, 10 * 60_000), report);
    if (issue !== null) return `check failed: ${mergeLine(command)} (${issue}); ${branch} stays unmerged`;
    if (report) life.write(`check passed (${mergeLine(command)})\n`);
    const restored = restoreCandidate(candidate, commit);
    if (restored !== null) return publishError(restored);
  }
  return null;
}

async function mergeGate(
  root: string, candidate: Candidate, commit: string, merged: Workspace, base: MergeBase, checkoutTop: string,
  branch: string, life: AttemptLifecycle, policy: MergeTestPolicy, report = false,
): Promise<{ error: string } | { error: string; failures: string[]; output: TestOutput[] }
  | { first: TestRun; retained: ReturnType<typeof collectFullReport> | undefined }> {
  const { config } = base;
  const { local, testLoad, loadWaitSeconds } = policy;
  const checkError = await mergeChecks(candidate, commit, merged, base, branch, life, report);
  if (checkError !== null) return { error: checkError };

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
  if (restored !== null) return { error: publishError(restored) };
  const result = resolveTestGate(first);
  const checked = enabled ? result.run : first;
  if (enabled) life.flakes.push(...[...result.cleared].map((test) => test.name));
  if (!testRunPassed(checked)) {
    if (await life.interrupted()) return { error: 'merge interrupted' };
    if (hasLoadThreshold(testLoad)) {
      const line = testStartLoadLine(checked);
      if (line !== '') life.write(line);
    }
    return { ...testFailure(branch, checked, enabled ? undefined : result), output };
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

async function mergeAttempt(
  ws: Workspace, id: string, life: AttemptLifecycle, onRemoved: (path: string) => void, byAgent: boolean,
): Promise<MergeResult | 'moved' | 'needsPolicy'> {
  const no = (error: string) => refusal(id, error);
  const root = ws.projectRoot;
  const baseConfig = mergeBaseConfig(ws);
  if ('error' in baseConfig) return no(baseConfig.error);
  const { base, baseRef, before, config } = baseConfig;
  const preflight = mergePreflight(ws, id, baseConfig, byAgent);
  if (preflight.error !== undefined) return no(preflight.error);
  if (preflight.merged !== undefined) {
    life.progress.step('cleanup');
    const left = await removeMergedWorktree(root, id, base, onRemoved);
    const tail = left.removed !== undefined ? `; removed its worktree ${left.removed}` : left.busy !== undefined ? `; its worktree was not removed: ${left.busy}` : '';
    return no(`${preflight.merged} is already merged into ${base}${tail}`);
  }
  if (await life.interrupted()) return no('merge interrupted');
  if (life.policy === undefined) return 'needsPolicy';

  const { checkout, branch, sync } = preflight;
  let { ticket, tip } = preflight;
  const original = createCandidate(ws, id, before, life.write);
  if ('error' in original) return no(original.error);
  let candidate = original;
  life.track(candidate);
  let rebuiltOnSync = false;
  if (sync) {
    const synced = await syncMergeBranch(ws, candidate, ticket, branch, base, before, tip);
    if ('error' in synced) return no(synced.error);
    tip = synced.tip;
    ticket = synced.ticket;
    rebuiltOnSync = synced.rebuilt;
  }
  // Every candidate of this merge is prepared here, so none is gated or published before the check of its machinery.
  const prepare = async (parentTip: string) => {
    const made = await prepareCandidate(ws, candidate, { config, ticket, branch, before: parentTip, tip }, life.shell, checkGenerated(ws, base, candidate));
    if ('error' in made || !byAgent) return made;
    const refused = personNeeded(ws, ticket, { ...baseConfig, before: parentTip }, parentTip, made.commit);
    return refused === null ? made : { error: refused, final: true };
  };
  const tested = await prepare(before);
  if ('error' in tested) return no(tested.error);
  const gate = await mergeGate(root, candidate, tested.commit, tested.workspace, baseConfig, checkout.top, branch, life, life.policy);
  if ('error' in gate) {
    if (!('failures' in gate)) return no(gate.error);
    const { failures } = gate;
    const error = gate.error + saveMergeTestOutput(root, id, gate.output);
    life.cleanup();
    if (await life.interrupted() || failures.length === 0) return no(error);
    if (gitTip(root, `refs/heads/${branch}`) !== tip) return no(error + '; could not reopen: the ticket branch changed during the merge');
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
      if (!updated.ok) return no(error + '; could not reopen: ' + singleLineDiagnostic(updated.error));
    } catch (err) {
      return no(error + '; could not reopen: ' + singleLineDiagnostic(err instanceof Error ? err.message : String(err)));
    }
    return { ...no(error), next };
  }

  let prepared = tested;
  let parent = before;
  try {
    for (;;) {
      if (await life.interrupted()) return no('merge interrupted');
      life.progress.step('publishing');
      const { commit, workspace: merged } = prepared;
      const published = publishCandidate(ws, merged, candidate.path, id, base, parent, commit, life.write);
      if ('error' in published) return no(published.error);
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
      const replacement = createCandidate(ws, id, next, life.write);
      if ('error' in replacement) return 'moved';
      candidate = replacement;
      life.track(candidate);
      let updated;
      try {
        updated = await prepare(next);
      } catch {
        return 'moved';
      }
      if ('final' in updated) return no(updated.error);
      if ('error' in updated || !changesOnlyInTickets(root, tested.commit, updated.commit, directory, false)) return 'moved';
      const checkError = await mergeChecks(candidate, updated.commit, updated.workspace, { ...baseConfig, before: next }, branch, life, false);
      if (checkError !== null) return no(checkError);
      prepared = updated;
      parent = next;
    }
  } catch (error) {
    return no(publishError(mergeLine(String(error))));
  } finally {
    life.cleanup();
  }

  const { workspace: merged, rebuilt } = prepared;
  const { busy: worktreeBusy, kept: worktreeKept } = await removeMergedWorktree(root, id, base, onRemoved);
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
  return {
    ok: true, ticket: id, commit: mergeGit(root, ['rev-parse', '--short', baseRef]).stdout.trim(), rebuilt: rebuilt || rebuiltOnSync,
    ...(worktreeBusy === undefined ? {} : { worktreeBusy }),
    ...(worktreeKept === undefined ? {} : { worktreeKept }),
    ...(afterMergeError === undefined ? {} : { afterMergeError }),
  };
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
    const published = publishCandidate(ws, merged, candidate.path, id, base, before, commit, life.write, {
      retry: `spec land ${ids.join(' ')}`,
      recheckBypass: () => activeLandingBypass(root)?.id === bypass.id ? null
        : 'bypass recheck failed: the approval is no longer active; open an approved bypass with spec bypass',
    });
    if ('error' in published) return { error: `publication failed: ${published.error}` };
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
      refuse: (error) => ({ error }),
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
  const results: MergeResult[] = [];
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
  for (const id of ids) {
    const result = await mergeTicket(selected, id, { ...process.env, ...env }, emit, onRemoved, flaky, localConfig, byAgent);
    if ('configError' in result) return { stdout: '', stderr: `${result.configError}\n${notices}`, code: 2 };
    results.push(result);
  }
  if (removed.some((path) => inside(fold(caller), fold(path)))) emit(`your working directory ${caller} was removed; cd ${root}\n`);
  const code = results.every((r) => r.ok && r.afterMergeError === undefined) ? 0 : 1;
  const out = args.format === 'json'
    ? json(results, code)
    : ok(`${results.map((r) => (r.ok ? `${r.ticket}: merged (${r.commit}${r.rebuilt ? ', generated files rebuilt' : ''})${r.worktreeBusy !== undefined ? `, but its worktree was not removed: ${r.worktreeBusy}` : ''}${r.worktreeKept !== undefined ? `, but its worktree was kept: ${r.worktreeKept}` : ''}${r.afterMergeError !== undefined ? `, but ${r.afterMergeError}` : ''}` : `${r.ticket}: not merged, ${r.error}${r.next ? `; next: ${r.next}` : ''}`)).join('\n')}\n`, code);
  return { ...out, stderr: `${notices}${out.stderr}${flaky.join('')}` };
}
