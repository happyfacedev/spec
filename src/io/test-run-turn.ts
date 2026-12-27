// Repository-wide turns for the test commands started by spec.
import { gitEnvironment } from './git-environment';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { tmpdir, uptime } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PATTERNS } from '../core/ids';
import type { TestLoadConfig } from '../core/schemas';
import { slowFileNotices, terminalLine, testTimingLine, type FullRunReason, type TestRun } from '../core/test-report';
import { commonDir } from './git';
import { type ShellResult, runShellSync, TEST_TIMEOUT_MS, testRunFromOutput, testTimeoutReason } from './test-command';
import { signalGroup, stopTimedOutTree } from './test-process-tree';
import { prepareStageCommand, type StageCommandArguments } from './stage-command';
import { lowerMilliseconds, sampleTestLoad, waitForTestLoad } from './test-load';
import { TestTurnRequest, type TestRunLocation } from './test-turn-request';

const builtinSpawnSync = process.getBuiltinModule('node:child_process').spawnSync;

export const TEST_RUN_COMMANDS = ['spec test', 'spec check-report', 'spec ticket advance', 'spec merge', 'spec gaps'] as const;
export type TestRunCommand = (typeof TEST_RUN_COMMANDS)[number];

const MAX_BUFFER = 64 * 1024 * 1024;
const STOP_GRACE_MS = 150;
const DEFAULT_NOTICE_INTERVAL_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 100;
const MAX_FRESH_TURN_REJECTIONS = 3;
const TURN_REPLACEMENT_BACKOFF_MS = 100;
const GATE = '.turn-gate';
const NESTED_ENV = 'SPEC_TEST_RUN_PARENT';
const TIMEOUT_ENV = 'SPEC_TEST_RUN_TIMEOUT_MS';
const NOTICE_INTERVAL_ENV = 'SPEC_TEST_RUN_NOTICE_INTERVAL_MS';
const POLL_INTERVAL_ENV = 'SPEC_TEST_RUN_POLL_INTERVAL_MS';

interface TurnRecord {
  readonly pid: number;
  readonly command: string;
  readonly ticket: string | null;
  readonly startedAt: string;
  readonly location?: TestRunLocation;
}

interface HeldTurn {
  readonly path: string;
  readonly record: TurnRecord;
  readonly identity: Pick<BigIntStats, 'dev' | 'ino'>;
  readonly acquisitionId: string;
}

interface ParentMarker {
  readonly pid: number;
  readonly repository: string;
}

export interface TestRetry {
  readonly pattern?: string;
  readonly selection?: StageCommandArguments;
  readonly targets?: readonly number[];
}

export interface TestRunTurnOptions {
  readonly command: TestRunCommand;
  readonly maxTestRuns: number;
  readonly maxWorkers?: number | undefined;
  readonly requireTurn?: boolean | 'repository';
  /** Keep concurrent landing checks interruptible even if a caller intercepts synchronous Git calls. */
  readonly asyncRunner?: boolean;
  readonly showTestPolicy?: boolean;
  readonly skipLoadWait?: boolean | undefined;
  readonly testTimeoutSeconds?: number | undefined;
  readonly testLoad?: TestLoadConfig | undefined;
  /** Merge waits before its lock and credits the wait to its first invocation only. */
  readonly preLockLoadWaitSeconds?: number;
  readonly ticket: string | null;
  readonly location: 'main' | 'worktree' | 'ticket';
  readonly stderr?: (text: string) => void;
  readonly beforeStart?: () => void;
  /** Coordinate a caller's lock with the turn without holding either while waiting for the other. */
  readonly turnWait?: {
    readonly beforeWait: () => void;
    readonly tryResume: () => boolean;
    readonly resume: (signal: AbortSignal) => Promise<void>;
  };
  readonly fullRun?: FullStageInvocation;
  readonly retry?: (first: TestRun) => TestRetry | undefined;
  readonly captureIdentity?: true | 'proof' | 'selection';
  /**
   * Fill in each failed test's message and frame (PIP-063/R5). The caller passes the explainer, so
   * that the protocol models, whose stage globs list what they import, do not load it.
   */
  readonly explainFailures?: (projectRoot: string) => Parameters<typeof testRunFromOutput>[5];
  /** Name selection for the first invocation, using the same shell-safe expansion as a rerun. */
  readonly namePattern?: string;
  /** Full-report retention samples the committed tree on both sides of the original invocation. */
  readonly beforeOriginal?: () => void;
  readonly afterOriginal?: (run: TestRun) => void;
  /** Full captured stdout and stderr for each invocation, before the next one starts. */
  readonly onOutput?: (output: Pick<ShellResult, 'stdout' | 'stderr'>) => void;
  /** Prepare the same tree for the failure rerun, while the first command's turn is still held. */
  readonly beforeRetry?: () => boolean;
  /** Inspect the checked inputs after timeout cleanup and before the retry can change them. */
  readonly beforeTimeoutRetry?: () => void;
  readonly selection?: StageCommandArguments;
  /** A run outside the repository (a proof run) takes its turn in the repository of this folder. */
  readonly repositoryRoot?: string;
  /** Called when the run has ended, also when it is interrupted, before the process ends by the signal. */
  readonly onEnd?: (signal: NodeJS.Signals | null) => void;
}

export interface FullStageInvocation {
  readonly tree: 'stage tree' | 'proof tree';
  readonly reason: FullRunReason;
  /** The files a selection would have run, named once before the first invocation (PIP-026/R8). */
  readonly wouldRun?: readonly string[];
}

export function fullRunNotice({ tree, reason }: FullStageInvocation): string {
  return `tests: full run on ${tree}: ${reason}\n`;
}

function wouldRunNotice(files: readonly string[] | undefined): string {
  if (files === undefined) return '';
  const more = files.length - 10;
  return `tests: a selection would run ${files.length === 1 ? '1 file' : `${files.length} files`}: `
    + `${files.slice(0, 10).map(terminalLine).join(', ')}${more > 0 ? `, and ${more} more` : ''}\n`;
}

export interface TestRunTurnResult {
  readonly run: TestRun;
  /** Waiting and test diagnostics when there was no live stderr writer. */
  readonly stderr: string;
  /** Seconds spent waiting for test turns, replacements included (PIP-063/R7). */
  readonly turnWaitSeconds?: number;
  /** The command never started: every new turn was lost before its launch (PIP-039/R2). */
  readonly turnRefused?: boolean;
}

export function testRunLocation(projectRoot: string, ticket: string | null): 'main' | 'worktree' | 'ticket' {
  if (ticket !== null && PATTERNS.ticket.test(ticket)) return 'ticket';
  try {
    return lstatSync(join(projectRoot, '.git')).isFile() ? 'worktree' : 'main';
  } catch {
    return 'main';
  }
}

export function testRunTicket(ticket: string | null): string | null {
  return ticket !== null && PATTERNS.ticket.test(ticket) ? ticket : null;
}

interface Holder {
  readonly pid: number;
  readonly record: TurnRecord | null;
}

const signalCode = (signal: NodeJS.Signals): number => (signal === 'SIGINT' ? 130 : signal === 'SIGHUP' ? 129 : 143);

// The tsx CLI spawns a child with its preflight module. A direct Node launch owns its own turn.
function turnProcessId(): number {
  const tsxChild = process.argv[1]?.endsWith('.ts') && process.execArgv.some((arg) => /[/\\]tsx[/\\]dist[/\\]preflight\.cjs$/.test(arg));
  return tsxChild && process.ppid > 1 ? process.ppid : process.pid;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function canonicalRepository(projectRoot: string): string | null {
  const repository = commonDir(projectRoot);
  if (repository === null) return null;
  try {
    return realpathSync(resolve(projectRoot, repository));
  } catch {
    return null;
  }
}

function recordFile(runDir: string, pid: number): string {
  return join(runDir, String(pid));
}

function acquisitionFile(path: string): string {
  return `${path}.acquisition`;
}

function isRecordName(entry: string): boolean {
  const pid = Number(entry);
  return Number.isSafeInteger(pid) && pid > 0 && entry === String(pid);
}

function validStartedAt(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if (match === null || Number.isNaN(Date.parse(value))) return false;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year ?? 0, (month ?? 0) - 1, day ?? 0);
  date.setUTCHours(hour ?? -1, minute ?? -1, second ?? -1, 0);
  return date.getUTCFullYear() === year && date.getUTCMonth() === (month ?? 0) - 1 && date.getUTCDate() === day
    && date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second;
}

function parsedRecord(path: string, pid: number): TurnRecord | null {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const record = value as Partial<TurnRecord>;
    const fields = Object.keys(record);
    if (fields.some((field) => !['pid', 'command', 'ticket', 'startedAt', 'location'].includes(field))) return null;
    if (record.pid !== pid || typeof record.command !== 'string' || !(record.ticket === null || typeof record.ticket === 'string')) return null;
    if (typeof record.startedAt !== 'string' || !validStartedAt(record.startedAt)) return null;
    if (record.location !== undefined && !['ticket', 'main', 'worktree'].includes(record.location)) return null;
    return record as TurnRecord;
  } catch {
    return null;
  }
}

function recordIsFree(path: string, pid: number, bootTime: number): boolean {
  return liveRecord(path, pid, bootTime) === null;
}

function liveRecord(path: string, pid: number, bootTime: number): TurnRecord | null {
  try {
    const stats = statSync(path);
    if (!stats.isFile() || stats.mtimeMs <= bootTime || !processAlive(pid)) return null;
    return parsedRecord(path, pid);
  } catch {
    return null;
  }
}

function matchesTurnRecord(turn: HeldTurn): boolean {
  const stats = lstatSync(turn.path, { bigint: true, throwIfNoEntry: false });
  if (stats?.dev !== turn.identity.dev || stats.ino !== turn.identity.ino) return false;
  const original = turn.record;
  const record = liveRecord(turn.path, original.pid, new Date().getTime() - uptime() * 1000);
  return record !== null && record.command === original.command && record.ticket === original.ticket
    && record.startedAt === original.startedAt && record.location === original.location;
}

function matchesAcquisition(turn: HeldTurn): boolean {
  const path = acquisitionFile(turn.path);
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true
    && readFileSync(path, 'utf8') === turn.acquisitionId;
}

function ownsTurn(turn: HeldTurn): boolean {
  try {
    return matchesAcquisition(turn) && matchesTurnRecord(turn);
  } catch {
    return false;
  }
}

/**
 * Turns taken by runs in this process and not yet given back. Runs of one process share its pid, so a record named
 * after that pid can be another of its runs' turn rather than a run's own record.
 */
const turnsInProcess = new Set<HeldTurn>();

/**
 * Whether a run counts the held record named after its own pid as a holder. It never does once it has held a turn in
 * this invocation, or when the record has an acquisition ID that no other run of this process holds: its new turn
 * replaces that record. Another run of this process holding that record, and a record without an acquisition file
 * (a pre-PIP-039 holder, such as a parent run's turn), still count.
 */
function countsOwnRecord(runDir: string, pid: number): boolean {
  // PIP-039/R1: a record under this run's own pid never holds it up; it counts only while another
  // run of this same process holds that turn (several runs in one process share a pid).
  const path = recordFile(runDir, pid);
  for (const turn of turnsInProcess) if (turn.path === path) return true;
  return false;
}

function releaseTurn(turn: HeldTurn): void {
  turnsInProcess.delete(turn);
  try {
    if (!ownsTurn(turn)) return;
    rmSync(turn.path, { force: true });
    if (!lstatSync(turn.path, { throwIfNoEntry: false }) && matchesAcquisition(turn)) {
      rmSync(acquisitionFile(turn.path), { force: true });
    }
  } catch (error) {
    // Inaccessible turn files do not change the result of the command that just finished.
    if (!isFileSystemError(error)) throw error;
  }
}

function reapStale(runDir: string): void {
  const bootTime = new Date().getTime() - uptime() * 1000;
  for (const entry of readdirSync(runDir)) {
    if (!isRecordName(entry)) continue;
    const pid = Number(entry);
    const path = recordFile(runDir, pid);
    if (!recordIsFree(path, pid, bootTime)) continue;
    rmSync(acquisitionFile(path), { force: true });
    rmSync(path, { recursive: true, force: true });
  }
}

function compareFileAge(a: string, b: string): number {
  try {
    const left = statSync(a, { bigint: true }).mtimeNs;
    const right = statSync(b, { bigint: true }).mtimeNs;
    return left < right ? -1 : left > right ? 1 : a.localeCompare(b, undefined, { numeric: true });
  } catch {
    return a.localeCompare(b, undefined, { numeric: true });
  }
}

function holdersInOrder(runDir: string): Holder[] {
  return readdirSync(runDir)
    .filter(isRecordName)
    .sort((a, b) => compareFileAge(recordFile(runDir, Number(a)), recordFile(runDir, Number(b))))
    .map((entry) => {
      const pid = Number(entry);
      return { pid, record: parsedRecord(recordFile(runDir, pid), pid) };
    });
}

function liveHoldersInOrder(runDir: string): Holder[] {
  const bootTime = new Date().getTime() - uptime() * 1000;
  return holdersInOrder(runDir).filter(({ pid }) => !recordIsFree(recordFile(runDir, pid), pid, bootTime));
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n]+/g, ' ');
}

function isFileSystemError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && typeof (error as NodeJS.ErrnoException).code === 'string';
}

function displayHolder(holder: Holder): string {
  const record = holder.record;
  if (!record || !(TEST_RUN_COMMANDS as readonly string[]).includes(record.command)) return `an unknown run (pid ${holder.pid})`;
  if (record.ticket !== null && PATTERNS.ticket.test(record.ticket) && record.location === 'ticket') {
    return `"${record.command}" on ${record.ticket} (pid ${holder.pid})`;
  }
  if (record.ticket === null && record.location === 'main') {
    return `"${record.command}" in the main checkout (pid ${holder.pid})`;
  }
  if (record.ticket === null && record.location === 'worktree') {
    return `"${record.command}" in a worktree without a ticket (pid ${holder.pid})`;
  }
  return `an unknown run (pid ${holder.pid})`;
}

function readParentMarker(environment: NodeJS.ProcessEnv, repository: string): ParentMarker | null {
  try {
    const parsed: unknown = JSON.parse(environment[NESTED_ENV] ?? '');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const marker = parsed as Partial<ParentMarker>;
    if (!Number.isSafeInteger(marker.pid) || (marker.pid ?? 0) < 1 || typeof marker.repository !== 'string' || marker.repository !== repository) return null;
    const pid = marker.pid as number;
    const parentRecord = recordFile(join(repository, 'spec-test-runs'), pid);
    if (recordIsFree(parentRecord, pid, new Date().getTime() - uptime() * 1000)) return null;
    return marker as ParentMarker;
  } catch {
    return null;
  }
}

export function hasParentTestTurn(projectRoot: string, environment: NodeJS.ProcessEnv): boolean {
  const repository = canonicalRepository(projectRoot);
  return repository !== null && readParentMarker(environment, repository) !== null;
}

function writeRecord(runDir: string, pid: number, options: TestRunTurnOptions): HeldTurn {
  const path = recordFile(runDir, pid);
  const acquisitionId = randomUUID();
  const temporary = join(runDir, `.tmp-${pid}-${acquisitionId}`);
  const temporaryAcquisition = acquisitionFile(temporary);
  const record: TurnRecord = {
    pid,
    command: options.command,
    ticket: options.ticket,
    startedAt: new Date().toISOString(),
    location: options.location,
  };
  try {
    writeFileSync(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    writeFileSync(temporaryAcquisition, acquisitionId, { mode: 0o600, flag: 'wx' });
    const { dev, ino } = lstatSync(temporary, { bigint: true });
    const turn = { path, record, identity: { dev, ino }, acquisitionId };
    renameSync(temporary, path);
    try {
      renameSync(temporaryAcquisition, acquisitionFile(path));
    } catch (error) {
      if (matchesTurnRecord(turn)) rmSync(path, { force: true });
      throw error;
    }
    return turn;
  } finally {
    rmSync(temporary, { force: true });
    rmSync(temporaryAcquisition, { force: true });
  }
}

function recreateRunDirectory(runDir: string): void {
  statSync(dirname(runDir));
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
}

function reapAbandonedGateCandidates(runDir: string): void {
  for (const entry of readdirSync(runDir)) {
    const match = /^\.turn-gate-(\d+)-/.exec(entry);
    if (match === null) continue;
    const candidate = join(runDir, entry);
    try {
      const modifiedAt = statSync(candidate).mtimeMs;
      let ownerPid = Number(match[1]);
      try {
        const recordedPid = Number(readFileSync(join(candidate, 'owner'), 'utf8').trim());
        if (Number.isSafeInteger(recordedPid) && recordedPid > 0) ownerPid = recordedPid;
      } catch {
        // A contender can be killed before it writes the owner file.
      }
      if (!processAlive(ownerPid) || Date.now() - modifiedAt > 30_000) rmSync(candidate, { recursive: true, force: true });
    } catch {
      // The candidate may have been renamed or removed by its owner.
    }
  }
}

function staleGate(gate: string): boolean {
  try {
    // A gate left before the machine started is stale even if its process number now names a live process.
    if (statSync(gate).mtimeMs <= Date.now() - uptime() * 1000) return true;
  } catch {
    return false;
  }
  try {
    const ownerPath = join(gate, 'owner');
    const pid = Number(readFileSync(ownerPath, 'utf8').trim());
    if (Number.isSafeInteger(pid) && pid > 0) return !processAlive(pid);
  } catch {
    // A gate without a readable owner can be left only by an interrupted write.
  }
  try {
    return Date.now() - statSync(gate).mtimeMs > 2_000;
  } catch {
    return false;
  }
}

function sameEntry(path: string, identity: Pick<BigIntStats, 'dev' | 'ino'>): boolean {
  const stats = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stats?.dev === identity.dev && stats.ino === identity.ino;
}

/**
 * Moves aside and removes the gate judged stale, never one that replaced it. A live gate can still replace it in the
 * instant before the move; its holder then finds it no longer holds the gate and gives back what it took (underGate).
 */
function reclaimStaleGate(gate: string): boolean {
  const judged = lstatSync(gate, { bigint: true, throwIfNoEntry: false });
  if (judged === undefined || !staleGate(gate)) return false;
  let ownerPid = process.pid;
  try {
    const pid = Number(readFileSync(join(gate, 'owner'), 'utf8').trim());
    if (Number.isSafeInteger(pid) && pid > 0) ownerPid = pid;
  } catch {
    // The stale gate may have been left before its owner was written.
  }
  const stale = join(dirname(gate), `${GATE}-${ownerPid}-stale-${randomUUID()}`);
  if (!sameEntry(gate, judged)) return false;
  try {
    renameSync(gate, stale);
  } catch {
    return false;
  }
  rmSync(stale, { recursive: true, force: true });
  return true;
}

async function underGate<T>(
  runDir: string,
  interrupted: () => boolean,
  wait: (ms: number) => Promise<void>,
  pollIntervalMs: number,
  action: (holdsGate: () => boolean) => T,
): Promise<T | null> {
  const gate = join(runDir, GATE);
  const token = randomUUID();
  const holdsGate = (): boolean => {
    try {
      return readFileSync(join(gate, 'token'), 'utf8') === token;
    } catch {
      return false;
    }
  };
  const missing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  let restoredMissingDirectory = false;
  while (!interrupted()) {
    let candidate: string;
    try {
      candidate = mkdtempSync(join(runDir, `${GATE}-${process.pid}-`));
    } catch (error) {
      if (missing(error) && !restoredMissingDirectory) {
        recreateRunDirectory(runDir);
        restoredMissingDirectory = true;
        continue;
      }
      throw error;
    }
    try {
      writeFileSync(join(candidate, 'owner'), String(process.pid), { mode: 0o600 });
      writeFileSync(join(candidate, 'token'), token, { mode: 0o600 });
      renameSync(candidate, gate);
    } catch (error) {
      rmSync(candidate, { recursive: true, force: true });
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' && !restoredMissingDirectory) {
        recreateRunDirectory(runDir);
        restoredMissingDirectory = true;
        continue;
      }
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
      if (reclaimStaleGate(gate)) continue;
      await wait(pollIntervalMs);
      continue;
    }
    try {
      reapAbandonedGateCandidates(runDir);
      return action(holdsGate);
    } catch (error) {
      // A person removed the folder while this run held the gate: make it again once and start over.
      if (!missing(error) || restoredMissingDirectory || lstatSync(runDir, { throwIfNoEntry: false }) !== undefined) throw error;
      recreateRunDirectory(runDir);
      restoredMissingDirectory = true;
    } finally {
      try {
        if (holdsGate()) rmSync(gate, { recursive: true, force: true });
      } catch {
        // A gate that cannot be removed is reclaimed by the next waiter.
      }
    }
  }
  return null;
}

function makeTestRun(error: string): TestRun {
  return { exitCode: null, tests: [], error };
}

function processGroupAlive(pid: number | undefined): boolean {
  if (pid === undefined) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function waitForProcessGroupExit(pid: number | undefined): Promise<void> {
  while (processGroupAlive(pid)) await new Promise<void>((resolveWait) => { setTimeout(resolveWait, 10); });
}

/** Kills what is left of a stopped command's tree and waits, for a bounded time, until none of it runs. */
async function waitForTreeExit(tree: ReturnType<typeof stopTimedOutTree>): Promise<void> {
  const deadline = Date.now() + 20 * STOP_GRACE_MS;
  tree.kill();
  while (!tree.allGone() && Date.now() < deadline) {
    await new Promise<void>((resolveWait) => { setTimeout(resolveWait, 10); });
    tree.kill();
  }
}

async function waitWithoutTurn(
  runDir: string,
  ownerPid: number,
  command: TestRunCommand,
  maxTestRuns: number,
  noticeIntervalMs: number,
  pollIntervalMs: number,
  wait: (ms: number) => Promise<void>,
  interrupted: () => boolean,
  write: (text: string) => void,
  turnlessNotice: string,
): Promise<void> {
  const limit = Math.max(1, Math.floor(maxTestRuns));
  let firstNotice = true;
  let lastNotice = 0;
  let pendingTurnlessNotice = turnlessNotice;
  while (!interrupted()) {
    let holders: Holder[];
    try {
      const observed = holdersInOrder(runDir);
      const bootTime = Date.now() - uptime() * 1000;
      const countsOwn = countsOwnRecord(runDir, ownerPid);
      holders = observed.filter(({ pid }) => (pid !== ownerPid || countsOwn) && !recordIsFree(recordFile(runDir, pid), pid, bootTime));
    } catch {
      if (pendingTurnlessNotice !== '') write(pendingTurnlessNotice);
      return;
    }
    if (holders.length < limit) {
      if (pendingTurnlessNotice !== '') write(pendingTurnlessNotice);
      return;
    }

    const now = Date.now();
    if (firstNotice || now - lastNotice >= noticeIntervalMs) {
      const waiting = `${command}: waiting for a test run to finish: ${holders.map(displayHolder).join(', ')}\n`;
      write(firstNotice
        ? `${pendingTurnlessNotice}${waiting}${command}: each turn is a file in ${runDir}; remove one whose process is not a spec run to free its turn\n`
        : waiting);
      pendingTurnlessNotice = '';
      firstNotice = false;
      lastNotice = now;
    }
    await wait(pollIntervalMs);
  }
  if (pendingTurnlessNotice !== '') write(pendingTurnlessNotice);
}

function runShell(
  projectRoot: string,
  command: string,
  environment: NodeJS.ProcessEnv,
  timeoutMs: number | null,
  setStop: (stop: (signal: NodeJS.Signals) => void) => void,
  interrupted: () => boolean,
  verifyTimeoutCleanup = false,
): Promise<ShellResult> {
  return new Promise((resolveResult) => {
    const started = performance.now();
    let child: ChildProcess;
    try {
      child = spawn('/bin/sh', ['-c', command], {
        cwd: projectRoot,
        env: gitEnvironment('target', environment),
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      if (!verifyTimeoutCleanup) throw error;
      resolveResult({
        status: null, signal: null, stdout: '', stderr: '', error: errorMessage(error),
        elapsedSeconds: (performance.now() - started) / 1000,
      });
      return;
    }
    let stdout = '';
    let stderr = '';
    const sizes = { stdout: 0, stderr: 0 };
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    let spawnError: string | null = null;
    let overflow = false;
    let timedOut = false;
    let stopped = false;
    let escalation: NodeJS.Timeout | null = null;
    let cleanupDeadline: NodeJS.Timeout | null = null;
    let cleanup: ReturnType<typeof stopTimedOutTree> | null = null;
    let finished = false;
    let exit: Pick<ShellResult, 'status' | 'signal'> = { status: null, signal: null };
    const finish = (timeoutCleanupVerified?: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (escalation) clearTimeout(escalation);
      if (cleanupDeadline) clearTimeout(cleanupDeadline);
      if (cleanup) {
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
      }
      resolveResult({
        ...exit, stdout: stdout + decoders.stdout.end(), stderr: stderr + decoders.stderr.end(),
        error: spawnError ?? (overflow ? 'spawnSync /bin/sh ENOBUFS' : null),
        elapsedSeconds: (performance.now() - started) / 1000,
        ...(timedOut ? { timedOut: true, timeoutCleanupVerified } : {}),
      });
    };
    // An interrupt stops every process the command started, also one that left its process group or session.
    let stopping: ReturnType<typeof stopTimedOutTree> | null = null;
    const stop = (signal: NodeJS.Signals) => {
      if (stopped) return;
      stopped = true;
      if (child.pid === undefined) return;
      const tree = stopTimedOutTree(child.pid, signal);
      stopping = tree;
      escalation = setTimeout(() => { tree.kill(); }, STOP_GRACE_MS);
    };
    setStop(stop);
    const timer = timeoutMs === null ? undefined : setTimeout(() => {
      if (verifyTimeoutCleanup && (stopped || child.pid === undefined)) return;
      timedOut = true;
      if (!verifyTimeoutCleanup || child.pid === undefined) {
        stop('SIGTERM');
        return;
      }
      stopped = true;
      const tree = stopTimedOutTree(child.pid);
      cleanup = tree;
      // The shell can close before its descendants. Let TERM handlers finish before escalating,
      // and bound verification even if a survivor keeps the shell's output pipes open.
      escalation = setTimeout(() => {
        if (tree.allGone()) { finish(true); return; }
        tree.kill();
        cleanupDeadline = setTimeout(() => { finish(tree.allGone()); }, STOP_GRACE_MS);
      }, STOP_GRACE_MS);
    }, timeoutMs);
    const add = (part: 'stdout' | 'stderr', chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      sizes[part] += bytes.byteLength;
      if (sizes[part] > MAX_BUFFER) {
        overflow = true;
        stop('SIGTERM');
        return;
      }
      const decoded = decoders[part].write(bytes);
      if (part === 'stdout') stdout += decoded;
      else stderr += decoded;
    };
    child.stdout?.on('data', (chunk: Buffer | string) => { add('stdout', chunk); });
    child.stderr?.on('data', (chunk: Buffer | string) => { add('stderr', chunk); });
    child.once('error', (error: NodeJS.ErrnoException) => {
      spawnError = error.code ? `spawnSync /bin/sh ${error.code}` : error.message;
    });
    child.once('exit', (status, signal) => { exit = { status, signal }; });
    child.once('close', (status, signal) => {
      if (finished) return;
      exit = { status, signal };
      if (cleanup) {
        if (cleanup.allGone()) finish(true);
        return;
      }
      void (async () => {
        clearTimeout(timer);
        if (escalation) clearTimeout(escalation);
        if (stopped || interrupted()) {
          signalGroup(child.pid, 'SIGKILL');
          await waitForProcessGroupExit(child.pid);
          if (stopping) await waitForTreeExit(stopping);
        }
        finish();
      })();
    });
  });
}

/** Expand a runner pattern as shell data, regardless of how the placeholder is quoted. */
function retryCommand(template: string, report: string, variable: string): string {
  const expansion = '${' + variable + '}';
  return template.replace(/\\.|'[^']*'|"(?:[^"\\]|\\.)*"|\{filter\}/gs, (part) => {
    if (part === '{filter}') return '"' + expansion + '"';
    if (part.startsWith("'")) return part.replaceAll('{filter}', () => "'\"" + expansion + "\"'");
    if (part.startsWith('"')) return part.replaceAll('{filter}', () => expansion);
    return part;
  }).replaceAll('{report}', report);
}

/** Runs a spec-started command, and any gate retry, under one repository-wide turn. */
export async function runTestCommandWithTurn(
  projectRoot: string,
  template: string,
  filter: string,
  options: TestRunTurnOptions,
): Promise<TestRunTurnResult> {
  if (filter !== '' && !PATTERNS.scenario.test(filter)) {
    return { run: { exitCode: null, tests: [], error: `invalid filter ${filter}` }, stderr: '' };
  }
  const repository = canonicalRepository(options.repositoryRoot ?? projectRoot);
  const requireRepository = options.requireTurn === 'repository';
  if (requireRepository && repository === null) {
    return { run: makeTestRun('could not verify the repository for the required test turn'), stderr: '' };
  }
  const baseTimeoutMs = options.testTimeoutSeconds === undefined ? TEST_TIMEOUT_MS : options.testTimeoutSeconds * 1000;
  const testTimeoutMs = lowerMilliseconds(process.env, TIMEOUT_ENV, baseTimeoutMs);
  const retryTimeout = options.command === 'spec test' || options.command === 'spec check-report' || options.command === 'spec ticket advance';
  const noticeIntervalMs = lowerMilliseconds(process.env, NOTICE_INTERVAL_ENV, DEFAULT_NOTICE_INTERVAL_MS);
  const pollIntervalMs = lowerMilliseconds(process.env, POLL_INTERVAL_ENV, DEFAULT_POLL_INTERVAL_MS);
  let interrupted: NodeJS.Signals | null = null;
  const loadWait = new AbortController();
  let wake: (() => void) | null = null;
  let stopChild: ((signal: NodeJS.Signals) => void) | null = null;
  let notices = '';
  let heldTurn: HeldTurn | null = null;
  const write = (text: string) => {
    if (options.stderr) options.stderr(text);
    else notices += text;
  };
  const onInterrupt = (signal: NodeJS.Signals) => {
    interrupted ??= signal;
    loadWait.abort();
    wake?.();
    stopChild?.(signal);
  };
  const onSigint = () => { onInterrupt('SIGINT'); };
  const onSigterm = () => { onInterrupt('SIGTERM'); };
  const onSighup = () => { onInterrupt('SIGHUP'); };
  const wasInterrupted = () => interrupted !== null;
  const signalReceived = () => interrupted;
  const channel = process as NodeJS.Process & { send?: unknown };
  const onDisconnect = () => { onInterrupt('SIGTERM'); };
  process.on('SIGINT', onSigint);
  process.on('SIGTERM', onSigterm);
  process.on('SIGHUP', onSighup);
  if (typeof channel.send === 'function') process.on('disconnect', onDisconnect);
  const ownerPid = turnProcessId();
  const runDir = repository === null ? null : join(repository, 'spec-test-runs');
  const limit = Math.max(1, Math.floor(options.maxTestRuns));
  const request = repository === null ? null : new TestTurnRequest(repository, {
    pid: ownerPid, command: options.command, ticket: options.ticket, location: options.location, maxTestRuns: limit,
  }, TEST_RUN_COMMANDS);
  const ownerMonitor = ownerPid === process.pid ? null : setInterval(() => {
    if (!processAlive(ownerPid)) onInterrupt('SIGTERM');
  }, 50);

  const pause = (ms: number): Promise<void> => new Promise((resolvePause) => {
    if (wasInterrupted()) {
      resolvePause();
      return;
    }
    const timer = setTimeout(() => {
      wake = null;
      resolvePause();
    }, ms);
    wake = () => {
      clearTimeout(timer);
      wake = null;
      resolvePause();
    };
  });

  // Set once this invocation has taken a turn: a later request replaces the record under its pid instead of counting it.
  const acquire = async (required: boolean): Promise<HeldTurn | null> => {
    if (runDir === null || request === null) return null;
    // A run never counts, waits on or names a record named after its own pid; its new turn replaces that record.
    const othersOf = (holders: Holder[]) => {
      const countsOwn = countsOwnRecord(runDir, ownerPid);
      return holders.filter(({ pid }) => pid !== ownerPid || countsOwn);
    };
    const blockingHolders = (): Holder[] | null => {
      try {
        if (!request.isPublished()) return null;
        accessSync(runDir, constants.W_OK | constants.X_OK);
        const holders = othersOf(liveHoldersInOrder(runDir));
        return holders.length < limit ? null : holders;
      } catch (error) {
        if (!isFileSystemError(error)) throw error;
        // Confirm directory loss or inaccessibility under the gate before deciding how to wait.
        return null;
      }
    };
    let lastNotice = -Infinity;
    let explainedHolders = false;
    while (!wasInterrupted()) {
      const observed = blockingHolders();
      let holders = observed ?? [];
      let waitingForAccess: string | null = null;
      try {
        if (observed === null) {
          const turn = await underGate(runDir, wasInterrupted, pause, pollIntervalMs, (holdsGate) => {
            reapStale(runDir);
            const live = liveHoldersInOrder(runDir);
            holders = othersOf(live);
            try {
              request.publish();
              if (holders.length >= limit || !request.isNext(live.map(({ pid }) => pid))) return null;
            } catch (error) {
              if (!isFileSystemError(error)) throw error;
              waitingForAccess = `cannot keep a test turn request in ${request.directory}; waiting for access`;
              return null;
            }
            const taken = writeRecord(runDir, ownerPid, options);
            // Another run may have taken a gate moved aside before this record was visible: give the turn back.
            if (!holdsGate()) {
              releaseTurn(taken);
              return null;
            }
            request.markPassed();
            request.clear();
            turnsInProcess.add(taken);
            return taken;
          });
          if (turn !== null) return turn;
        }
      } catch (error) {
        if (!isFileSystemError(error)) throw error;
        if (!required) {
          request.clear();
          const notice = `${options.command}: no turn can be kept in ${runDir}: ${errorMessage(error)}; running without one\n`;
          await waitWithoutTurn(runDir, ownerPid, options.command, limit, noticeIntervalMs, pollIntervalMs, pause, wasInterrupted, write, notice);
          return null;
        }
        try {
          request.publish();
        } catch (requestError) {
          if (!isFileSystemError(requestError)) throw requestError;
        }
        waitingForAccess = `cannot keep a required test turn in ${runDir}; waiting for access`;
      }

      if (wasInterrupted()) break;
      const now = Date.now();
      if (now - lastNotice >= noticeIntervalMs) {
        const waiting = waitingForAccess ?? (holders.length === 0
          ? 'waiting for a test turn' : `waiting for a test run to finish: ${holders.map(displayHolder).join(', ')}`);
        write(`${options.command}: ${waiting}\n`);
        if (waitingForAccess === null && holders.length > 0 && !explainedHolders) {
          write(`${options.command}: each turn is a file in ${runDir}; remove one whose process is not a spec run to free its turn\n`);
          explainedHolders = true;
        }
        lastNotice = now;
      }
      await pause(pollIntervalMs);
    }
    return null;
  };

  let turnWaitSeconds = 0;
  let turnRefused = false;
  const timedWait = async <T>(wait: () => Promise<T>): Promise<T> => {
    const from = performance.now();
    try {
      return await wait();
    } finally {
      turnWaitSeconds += (performance.now() - from) / 1000;
    }
  };
  const acquireForRun = (required: boolean) => timedWait(() => coordinatedTurn(required));

  const coordinatedTurn = async (required: boolean): Promise<HeldTurn | null> => {
    const coordination = options.turnWait;
    if (!coordination) return acquire(required);
    while (!wasInterrupted()) {
      coordination.beforeWait();
      let turn = await acquire(required);
      if (wasInterrupted()) return turn;
      try {
        const retry = !coordination.tryResume() && turn !== null;
        if (retry && turn !== null) {
          releaseTurn(turn);
          turn = null;
        }
        await coordination.resume(loadWait.signal);
        if (!retry) return turn;
      } catch (error) {
        if (turn !== null) releaseTurn(turn);
        throw error;
      }
    }
    return null;
  };

  try {
    const workers = options.maxWorkers === undefined ? undefined : String(options.maxWorkers);
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      SPEC_TEST_TIMEOUT_MS: String(testTimeoutMs),
      ...(workers === undefined ? {} : { SPEC_TEST_MAX_WORKERS: workers, VITEST_MAX_WORKERS: workers }),
    };
    const policyTiming = options.showTestPolicy
      ? `; maxTestRuns=${limit} maxWorkers=${options.maxWorkers ?? 'off'} testLoad=${options.testLoad?.max1m ?? 'off'}/${options.testLoad?.max5m ?? 'off'}`
      : '';
    const parent = repository === null ? null : readParentMarker(environment, repository);
    if (parent === null) heldTurn = await acquireForRun(requireRepository || options.requireTurn === true);
    if (wasInterrupted()) return { run: makeTestRun('test run interrupted'), stderr: notices };
    if (repository !== null && (parent !== null || heldTurn !== null)) {
      const marker = parent ?? { pid: ownerPid, repository };
      environment[NESTED_ENV] = JSON.stringify(marker);
    } else {
      environment[NESTED_ENV] = undefined;
    }
    let preLockLoadWaitSeconds = options.preLockLoadWaitSeconds ?? 0;
    let initialAcquisition = heldTurn !== null;
    let wouldRun = wouldRunNotice(options.fullRun?.wouldRun);
    const invoke = async (retry?: TestRetry): Promise<{ run: TestRun; outcome?: ShellResult }> => {
      // A retry or rerun can carry over a turn acquired for a previous invocation.
      let freshTurn = initialAcquisition;
      initialAcquisition = false;
      let rejectedTurns = 0;
      const selection = retry?.selection ?? options.selection;
      const temporary = mkdtempSync(join(tmpdir(), 'spec-tests-'));
      const report = join(temporary, 'report');
      try {
        let command: string | null;
        const env = { ...environment };
        const pattern = retry === undefined ? options.namePattern : retry.pattern;
        if (pattern !== undefined) {
          const variable = '_spec_filter_' + randomUUID().replaceAll('-', '');
          env[variable] = pattern;
          command = retryCommand(template, report, variable);
        } else {
          command = selection === undefined
            ? template.replaceAll('{filter}', filter).replaceAll('{report}', report)
            : prepareStageCommand(template, selection, temporary, report);
        }
        if (command === null) return { run: makeTestRun(selection?.scenario ? 'invalid scenarioTestCommand' : 'invalid stageTestCommand') };
        let loadWaitSeconds = preLockLoadWaitSeconds;
        preLockLoadWaitSeconds = 0;
        let prepareOriginal = retry === undefined ? options.beforeOriginal : undefined;
        let startLoad: ReturnType<typeof sampleTestLoad>;
        for (;;) {
          if (heldTurn !== null && !options.skipLoadWait && options.command !== 'spec merge') {
            loadWaitSeconds += await waitForTestLoad(options.testLoad, env, write, loadWait.signal, loadWaitSeconds);
          }
          if (wasInterrupted()) return { run: makeTestRun('test run interrupted') };
          prepareOriginal?.();
          prepareOriginal = undefined;
          startLoad = sampleTestLoad();
          if (heldTurn === null || ownsTurn(heldTurn)) break;
          releaseTurn(heldTurn);
          heldTurn = null;
          if (freshTurn) {
            rejectedTurns++;
            if (rejectedTurns === MAX_FRESH_TURN_REJECTIONS) {
              turnRefused = true;
              return {
                run: {
                  ...makeTestRun(`could not verify the test turn after ${rejectedTurns} attempts`),
                  elapsedSeconds: 0,
                  limitSeconds: testTimeoutMs / 1000,
                  startLoad: null,
                  endLoad: null,
                  loadWaitSeconds,
                },
              };
            }
            await timedWait(() => pause(rejectedTurns * TURN_REPLACEMENT_BACKOFF_MS));
          }
          heldTurn = await acquireForRun(true);
          if (heldTurn === null) return { run: makeTestRun('test run interrupted') };
          freshTurn = true;
        }
        if (retry === undefined && options.fullRun) {
          write(fullRunNotice(options.fullRun) + wouldRun);
          wouldRun = '';
        }
        const childProcess = process.getBuiltinModule('node:child_process');
        // Tests inject shell launch/timeout errors here; real runs use interruptible process groups.
        const outcome = !options.asyncRunner && selection === undefined && pattern === undefined && childProcess.spawnSync !== builtinSpawnSync
          ? runShellSync(projectRoot, command, env, testTimeoutMs)
          : await runShell(projectRoot, command, env, testTimeoutMs, (stop) => { stopChild = stop; }, wasInterrupted, true);
        options.onOutput?.(outcome);
        const endLoad = sampleTestLoad();
        const run = {
          ...testRunFromOutput(projectRoot, report, outcome, testTimeoutMs, options.captureIdentity ?? (options.retry !== undefined),
            options.explainFailures?.(projectRoot)),
          startLoad, endLoad, loadWaitSeconds,
        };
        if (!retry && !wasInterrupted()) options.afterOriginal?.(run);
        write(testTimingLine(run, policyTiming) + slowFileNotices(run));
        return { run: wasInterrupted() ? makeTestRun('test run interrupted') : run, outcome };
      } finally {
        stopChild = null;
        rmSync(temporary, { recursive: true, force: true });
      }
    };
    const execute = async (retry?: TestRetry) => {
      const first = await invoke(retry);
      if (!retryTimeout || !first.outcome?.timedOut || !first.outcome.timeoutCleanupVerified || wasInterrupted()) return first;
      options.beforeTimeoutRetry?.();
      write(`${testTimeoutReason(testTimeoutMs)}; retrying once\n`);
      return invoke(retry);
    };
    options.beforeStart?.();
    const first = await execute();
    const retry = !wasInterrupted() && !first.outcome?.timedOut && (parent !== null || heldTurn !== null)
      ? options.retry?.(first.run) : undefined;
    const rerun = retry && options.beforeRetry?.() !== false ? await execute(retry) : undefined;
    const run = options.fullRun ? { ...first.run, fullRunReason: options.fullRun.reason } : first.run;
    return {
      run: rerun ? { ...run, rerun: rerun.run, ...(retry?.targets === undefined ? {} : { retryTargets: retry.targets }) } : run,
      stderr: notices,
      turnWaitSeconds,
      turnRefused,
    };
  } finally {
    request?.clear();
    if (heldTurn !== null) releaseTurn(heldTurn);
    if (ownerMonitor !== null) clearInterval(ownerMonitor);
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);
    process.off('SIGHUP', onSighup);
    if (typeof channel.send === 'function') process.off('disconnect', onDisconnect);
    const signal = signalReceived();
    options.onEnd?.(signal);
    if (signal !== null) {
      process.kill(process.pid, signal);
      process.exit(signalCode(signal));
    }
  }
}

/** Runs a shell command without taking a test-run turn. */
export type PlainShell = (cwd: string, command: string, environment: NodeJS.ProcessEnv, timeoutMs?: number) => Promise<ShellResult>;

/**
 * Does `work`, whose shell commands an interrupt stops with every process they started; `cleanup` then runs before
 * the process ends by the signal.
 */
export async function withInterruptCleanup<T>(
  cleanup: () => void,
  work: (shell: PlainShell, interrupted: () => Promise<boolean>, signal: AbortSignal) => Promise<T>,
): Promise<T> {
  let interrupted: NodeJS.Signals | null = null;
  const abort = new AbortController();
  let stopChild: ((signal: NodeJS.Signals) => void) | null = null;
  const handlers = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((signal) => {
    const handler = () => {
      interrupted ??= signal;
      abort.abort();
      stopChild?.(signal);
    };
    process.on(signal, handler);
    return { signal, handler };
  });
  const received = (): NodeJS.Signals | null => interrupted;
  // A signal that arrived during synchronous work is delivered only once the event loop turns.
  const delivered = () => new Promise<void>((resolveTurn) => { setImmediate(resolveTurn); });
  try {
    return await work(async (cwd, command, environment, timeoutMs) => {
      await delivered();
      const signal = received();
      if (signal !== null) return { status: null, signal, stdout: '', stderr: '', error: 'interrupted' };
      try {
        return await runShell(cwd, command, environment, timeoutMs ?? null, (stop) => { stopChild = stop; }, () => received() !== null);
      } finally {
        stopChild = null;
      }
    }, async () => {
      await delivered();
      return received() !== null;
    }, abort.signal);
  } finally {
    await delivered();
    for (const { signal, handler } of handlers) process.off(signal, handler);
    const signal = received();
    if (signal !== null) {
      cleanup();
      process.kill(process.pid, signal);
      process.exit(signalCode(signal));
    }
  }
}
