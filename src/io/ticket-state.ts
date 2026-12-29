// Per-ticket state in the repository's common git directory: worktree setup paths and stage starts.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { Ticket } from '../core/model';
import { type BriefMeasure, readBriefMeasure, type Role, type StageWaits, WaitReason } from '../core/schemas';
import { isRecordedModel } from '../core/transcript';
import { realPath, replaceFileSync } from './fs';
import { commonDir, git } from './git';

const stateDir = (cwd: string, kind: 'setup' | 'stages'): string | null => {
  const common = commonDir(cwd);
  return common === null ? null : join(common, 'spec', kind);
};

const setupPathLines = (file: string): string[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line !== '') : [];

const gitPathEscapes: Readonly<Record<string, string>> = {
  a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
};

function decodeSetupPath(line: string): string {
  if (!line.startsWith('"') || !line.endsWith('"')) return line;
  return line.slice(1, -1).replace(/(?:\\[0-7]{3})+|\\(.)/g, (escaped: string, char?: string): string => {
    if (char !== undefined) return gitPathEscapes[char] ?? char;
    // Older Git listings escape each byte of a UTF-8 sequence as a separate octal value.
    const bytes = escaped.slice(1).split('\\').map((octal) => parseInt(octal, 8));
    return Buffer.from(bytes).toString('utf8');
  });
}

/**
 * Records every untracked path in the worktree at `top` (untracked symlinks included), relative to
 * the repository root as `git status` names them.
 */
export function saveSetupPaths(top: string, ticket: string): void {
  const dir = stateDir(top, 'setup');
  if (dir === null) return;
  // Keep Unicode literal. Git still escapes special characters such as newlines within the line.
  const r = git(top, ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard']);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${ticket}.txt`);
  // Keep old paths, using the current spelling when Git lists a path again.
  const paths = new Map(setupPathLines(file).map((line) => [decodeSetupPath(line), line]));
  if (r.code === 0) {
    for (const line of r.stdout.split('\n')) {
      if (line !== '') paths.set(decodeSetupPath(line), line);
    }
  }
  writeFileSync(file, paths.size === 0 ? '' : `${[...paths.values()].join('\n')}\n`);
}

const failedFile = (cwd: string, ticket: string): string | null => {
  const dir = stateDir(cwd, 'setup');
  return dir === null ? null : join(dir, `${ticket}.failed`);
};

/**
 * A checkout's identity is a token kept in its own git admin directory: `git worktree move` keeps
 * that directory, and a new `git worktree add` makes a fresh one.
 */
const tokenFile = (path: string): string | null => {
  const r = git(path, ['rev-parse', '--git-dir']);
  return r.code === 0 ? join(resolve(path, r.stdout.trim()), 'spec-setup-failed') : null;
};

/** Marks the setup of the ticket's worktree at `path` as failed: the next add to that same checkout runs it again. */
export function markSetupFailed(cwd: string, ticket: string, path: string): void {
  const file = failedFile(cwd, ticket);
  const own = tokenFile(path);
  if (file === null || own === null) return;
  const token = randomUUID();
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(own, `${token}\n`);
  writeFileSync(file, `${token}\n`);
}

/** True when the ticket's last setup failed in the checkout at `path`, and in no other. */
export const setupFailed = (cwd: string, ticket: string, path: string): boolean => {
  const file = failedFile(cwd, ticket);
  const own = tokenFile(path);
  if (file === null || own === null || !existsSync(file) || !existsSync(own)) return false;
  try {
    const token = readFileSync(file, 'utf8').trim();
    return token !== '' && readFileSync(own, 'utf8').trim() === token;
  } catch {
    return false;
  }
};

const pendingFile = (cwd: string, ticket: string): string | null => {
  const dir = stateDir(cwd, 'setup');
  return dir === null ? null : join(dir, `${ticket}.pending`);
};

/**
 * Records that a worktree add for the ticket is under way at `path`, before git makes the checkout
 * and until its setup outcome is recorded (WSP-001/R7): a process that dies in between leaves the
 * marker, so the next add or stage start runs worktreeSetup again. The file is written whole or not at all.
 */
export function markSetupPending(cwd: string, ticket: string, path: string): void {
  const file = pendingFile(cwd, ticket);
  if (file === null) return;
  mkdirSync(join(file, '..'), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, `${resolve(path)}\n`);
  renameSync(temporary, file);
}

/** True when an add made or reused the checkout at `path` and never recorded its setup outcome. */
export const setupPending = (cwd: string, ticket: string, path: string): boolean => {
  const file = pendingFile(cwd, ticket);
  if (file === null || !existsSync(file)) return false;
  try {
    // The path was written before the checkout existed, so both sides are resolved now.
    return realPath(readFileSync(file, 'utf8').trim()) === realPath(path);
  } catch {
    return false;
  }
};

/** True when worktreeSetup has to run again in the checkout at `path`: its last setup failed or never finished. */
export const setupUnfinished = (cwd: string, ticket: string, path: string): boolean => setupFailed(cwd, ticket, path) || setupPending(cwd, ticket, path);

/** Removes the pending-setup marker. */
export function clearSetupPending(cwd: string, ticket: string): void {
  const file = pendingFile(cwd, ticket);
  if (file !== null) rmSync(file, { force: true });
}

/** Both setup markers of a ticket whose worktree is gone: the failure marker and the pending marker. */
export function clearSetupMarkers(cwd: string, ticket: string): void {
  clearSetupFailed(cwd, ticket);
  clearSetupPending(cwd, ticket);
}

/** Forgets what a removed or replaced checkout left: its failure marker and its setup record. */
export function clearSetupState(cwd: string, ticket: string, record: boolean): void {
  clearSetupFailed(cwd, ticket);
  const dir = stateDir(cwd, 'setup');
  if (record && dir !== null) rmSync(join(dir, `${ticket}.txt`), { force: true });
}

/** Removes the failed-setup marker. */
export function clearSetupFailed(cwd: string, ticket: string): void {
  const file = failedFile(cwd, ticket);
  if (file !== null) rmSync(file, { force: true });
}

/** The paths saveSetupPaths recorded for the ticket; empty when none were. */
export function loadSetupPaths(cwd: string, ticket: string): string[] {
  const dir = stateDir(cwd, 'setup');
  return dir === null ? [] : setupPathLines(join(dir, `${ticket}.txt`)).map(decodeSetupPath);
}

/** A ticket's current stage start, shared by every worktree of the repository. */
export interface StageStartRecord {
  readonly stage: string;
  readonly started: string;
  readonly model?: unknown;
  readonly brief?: unknown;
  readonly entries?: unknown;
  readonly routingBase?: string | undefined;
  readonly ticketTip?: string | undefined;
  /** Merge stages only: the base tip the stage started on (PIP-060/R4, R8). */
  readonly mergeTip?: string | undefined;
}

/** Writes a start record whole while the caller holds the ticket's start lock. */
export function writeStageStartRecord(cwd: string, ticket: string, record: StageStartRecord): void {
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return;
  mkdirSync(dir, { recursive: true });
  replaceFileSync(join(dir, `${ticket}.json`), `${JSON.stringify(record)}\n`);
}

/** Remembers the stage start and the measures available from its task (PIP-025/R2, PIP-047/R2). */
export function saveStageStart(cwd: string, ticket: string, stage: string, started: string, model?: string | null, entries?: number, routingBase?: string, brief?: BriefMeasure, ticketTip?: string, mergeTip?: string): void {
  const savedModel = isRecordedModel(model) ? model : undefined;
  const measure = readBriefMeasure(brief);
  const remembered = entries !== undefined && Number.isInteger(entries) && entries >= 0 && (savedModel !== undefined || measure !== undefined)
    ? { model: savedModel, brief: measure, entries } : {};
  writeStageStartRecord(cwd, ticket, { stage, started, ...remembered, routingBase, ticketTip, mergeTip });
  if (routingBase !== undefined) ensureStageRoutingMarker(cwd, ticket, entries);
}

/** Completes routing evidence for a saved routing base, preserving an existing recorded phase. */
export function ensureStageRoutingMarker(cwd: string, ticket: string, entries?: number): void {
  if (entries !== undefined && entries > 0) {
    rememberRecordedRouting(cwd, ticket);
    return;
  }
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return;
  const marker = join(dir, `${ticket}.routing`);
  if (!existsSync(marker)) replaceFileSync(marker, '');
}

/** Withdraws the start record while the caller still holds the ticket's start lock. */
export function clearStageStart(cwd: string, ticket: string, withdrawRouting = false): void {
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return;
  rmSync(join(dir, `${ticket}.json`), { force: true });
  if (withdrawRouting) rmSync(join(dir, `${ticket}.routing`), { force: true });
}

/** The bounded model for this role and live history position, not one from an earlier start. */
export function rememberedModel(ticket: Ticket, role: Role, start: StageStartRecord | null): string | undefined {
  return start?.stage === role && start.entries === ticket.data.history.length && isRecordedModel(start.model) ? start.model : undefined;
}

/** Uses the brief measured for this role at the ticket's current history position. */
export function rememberedBrief(ticket: Ticket, role: Role, start: StageStartRecord | null): BriefMeasure | undefined {
  return start?.stage === role && start.entries === ticket.data.history.length ? readBriefMeasure(start.brief) : undefined;
}

/** The current stage start record for this ticket, or null when none was recorded. */
/** Records that the admission ref must now also have a copy in the first history entry. */
export function rememberRecordedRouting(cwd: string, ticket: string): void {
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return;
  const marker = join(dir, `${ticket}.routing`);
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== 'recorded\n') replaceFileSync(marker, 'recorded\n');
}

export function readStageRouting(cwd: string, ticket: string): { start: StageStartRecord | null; recordedStage: boolean } | { error: string } {
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return { start: null, recordedStage: false };
  const start = readStageStart(dir, ticket);
  if (start && 'error' in start) return start;
  const marker = join(dir, `${ticket}.routing`);
  if (!existsSync(marker)) return { start, recordedStage: false };
  if (start?.routingBase === undefined) {
    return { error: `the stage-start record for ${ticket} is missing routingBase (sync the ticket worktree with main to update its pinned CLI)` };
  }
  try {
    const phase = readFileSync(marker, 'utf8');
    if (phase === '' || phase === 'recorded\n') return { start, recordedStage: phase === 'recorded\n' };
  } catch {
    // An unreadable marker cannot prove that a history copy has not been recorded.
  }
  return { error: `cannot read the stage-start record for ${ticket}` };
}

function readStageStart(dir: string, ticket: string): StageStartRecord | null | { error: string } {
  const file = join(dir, `${ticket}.json`);
  const error = { error: `cannot read the stage-start record for ${ticket}` };
  try {
    const r = z.object({
      stage: z.string(), started: z.string(), model: z.unknown().optional(), brief: z.unknown().optional(),
      entries: z.unknown().optional(), routingBase: z.string().min(1).optional(), ticketTip: z.unknown().optional(), mergeTip: z.unknown().optional(),
    }).safeParse(JSON.parse(readFileSync(file, 'utf8')));
    if (!r.success) return error;
    const { ticketTip, mergeTip, ...record } = r.data;
    const commit = (value: unknown): value is string => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
    return { ...record, ...(commit(ticketTip) ? { ticketTip } : {}), ...(commit(mergeTip) ? { mergeTip } : {}) };
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : error;
  }
}

export function loadStageStartRecord(cwd: string, ticket: string, stage?: string): StageStartRecord | null {
  const dir = stateDir(cwd, 'stages');
  const record = dir === null ? null : readStageStart(dir, ticket);
  return record && !('error' in record) && (stage === undefined || record.stage === stage) ? record : null;
}

/** When the ticket's `stage` was started; null when none was recorded for that stage. */
export function loadStageStart(cwd: string, ticket: string, stage: string): string | null {
  return loadStageStartRecord(cwd, ticket, stage)?.started ?? null;
}

/** Removes the consumed task measures and entry count, keeping the stage's start time. */
export function forgetStageStartMeasures(cwd: string, ticket: string, record: StageStartRecord): void {
  if (record.model === undefined && record.brief === undefined && record.entries === undefined) return;
  const dir = stateDir(cwd, 'stages');
  if (dir === null) return;
  const file = join(dir, `${ticket}.json`);
  try {
    const expected = JSON.stringify(record);
    const { stage, started, routingBase, ticketTip, mergeTip } = record;
    replaceFileSync(file, `${JSON.stringify({ stage, started, routingBase, ticketTip, mergeTip })}\n`, undefined, () =>
      JSON.stringify(loadStageStartRecord(cwd, ticket)) === expected ? null : 'stage start changed');
  } catch {
    // The consumed history entry keeps stale start measures from being used again.
  }
}

const keptFile = (cwd: string, ticket: string): string | null => {
  const dir = stateDir(cwd, 'stages');
  return dir === null ? null : join(dir, `${ticket}.kept`);
};

/** Remembers the base tip a blocked merge stage worked on, for the stash that keeps its work (PIP-060/R3). */
export function rememberKeptMerge(cwd: string, ticket: string, stash: string, tip: string): void {
  const file = keptFile(cwd, ticket);
  if (file === null) return;
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    replaceFileSync(file, `${stash} ${tip}\n`);
  } catch {
    // Without it the next merge stage's brief says that spec cannot tell what changed since.
  }
}

/** The base tip remembered for this stash, or null when there is none. */
export function keptMergeTip(cwd: string, ticket: string, stash: string): string | null {
  const file = keptFile(cwd, ticket);
  try {
    const [of, tip] = file === null ? [] : readFileSync(file, 'utf8').trim().split(' ');
    return of === stash && tip !== undefined ? tip : null;
  } catch {
    return null;
  }
}

const waitsFile = (cwd: string, ticket: string): string | null => {
  const dir = stateDir(cwd, 'stages');
  return dir === null ? null : join(dir, `${ticket}.waits`);
};

/** Ended waits in milliseconds, and the wait that has not ended. */
const WaitsFile = z.object({
  ended: z.partialRecord(WaitReason, z.number().nonnegative()),
  open: z.object({ reason: WaitReason, at: z.number() }).optional(),
});

/** What the ticket's wait file holds; nothing when it is missing or cannot be read (PIP-064/R3). */
function readWaitsFile(file: string): z.infer<typeof WaitsFile> {
  try {
    return WaitsFile.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return { ended: {} };
  }
}

/** Ends the ticket's open wait at `at`, then remembers `reason` when one is given (PIP-064/R1). */
export function rememberStageWait(cwd: string, ticket: string, at: string, reason?: WaitReason): void {
  const file = waitsFile(cwd, ticket);
  if (file === null) return;
  const { ended, open } = readWaitsFile(file);
  if (open === undefined && reason === undefined) return;
  const time = Date.parse(at);
  if (open !== undefined) ended[open.reason] = (ended[open.reason] ?? 0) + Math.max(0, time - open.at);
  if (reason === 'noted') ended.noted = 0;
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    replaceFileSync(file, `${JSON.stringify({ ended, ...(reason === undefined || reason === 'noted' ? {} : { open: { reason, at: time } }) })}\n`);
  } catch {
    // A wait that cannot be written is lost and changes no answer or start (PIP-064/R3).
  }
}

/** The ticket's ended waits in whole seconds, or undefined when there are none (PIP-064/R2). */
export function rememberedWaits(cwd: string, ticket: string): StageWaits | undefined {
  const file = waitsFile(cwd, ticket);
  const ended = file === null ? [] : Object.entries(readWaitsFile(file).ended);
  return ended.length === 0 ? undefined : Object.fromEntries(ended.map(([reason, ms]) => [reason, Math.floor(ms / 1000)]));
}

/** Forgets waits that the history now holds, so each is recorded once (PIP-064/R2). */
export function forgetStageWaits(cwd: string, ticket: string): void {
  const file = waitsFile(cwd, ticket);
  try {
    if (file !== null) rmSync(file, { force: true });
  } catch {
    // Waits that cannot be removed do not stop the recording (PIP-064/R3).
  }
}

/** True while a process with this pid exists; one owned by another user (EPERM) exists too. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
