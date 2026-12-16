// The last accepted report of each ticket's running stage, kept inside the git directory so it is
// never committed. A session can stage a report for `ticket advance` to read when stdin is empty,
// so the main session records a stage without copying the role's message (a copy can lose its fence).
// Beside it, the path of the role's transcript, so advance can record the stage's model and cost.
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { MAX_BOUNCES } from '../core/finish-report';
import type { Ticket } from '../core/model';
import type { StageRole } from '../core/schemas';
import { replaceFileSync } from './fs';
import { git } from './git';

function storeDir(projectRoot: string): string | null {
  const r = git(projectRoot, ['rev-parse', '--git-dir']);
  return r.code === 0 ? join(resolve(projectRoot, r.stdout.trim()), 'spec', 'reports') : null;
}

export function saveReport(projectRoot: string, ticket: string, message: string, transcript: string | null = null): void {
  const dir = storeDir(projectRoot);
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${ticket}.md`), message);
  if (transcript === null) rmSync(join(dir, `${ticket}.transcript`), { force: true });
  else writeFileSync(join(dir, `${ticket}.transcript`), transcript);
}

export function loadReport(projectRoot: string, ticket: string): string | null {
  const dir = storeDir(projectRoot);
  const file = dir ? join(dir, `${ticket}.md`) : null;
  return file && existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** The transcript path saved with the ticket's report; null when none was. */
export function loadTranscriptPath(projectRoot: string, ticket: string): string | null {
  const dir = storeDir(projectRoot);
  const file = dir ? join(dir, `${ticket}.transcript`) : null;
  return file && existsSync(file) ? readFileSync(file, 'utf8').trim() || null : null;
}

const refusalPath = (dir: string, ticket: string, role: StageRole): string => join(dir, `${ticket}.${role}.refusals`);

const taggedCount = /^(0|[1-9][0-9]*) ([0-3])\n$/;
const legacyCount = /^([1-3])\n$/;

export function bumpReportRefusal(projectRoot: string, ticket: string, role: StageRole, entries = 0): number {
  const dir = storeDir(projectRoot);
  if (!dir) return 1;
  mkdirSync(dir, { recursive: true });
  const file = refusalPath(dir, ticket, role);
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const tagged = text === null ? null : taggedCount.exec(text);
  const previous = Number(tagged?.[2] ?? text) || 0;
  const canonical = tagged !== null || (text !== null && legacyCount.test(text));
  const next = canonical ? Math.min(previous + 1, MAX_BOUNCES) : previous + 1;
  // Keep the file's run tag (or its legacy format). Stats, not intake, checks attribution.
  const tag = tagged?.[1] ?? (text === null ? String(entries) : null);
  replaceFileSync(file, tag === null ? `${next}\n` : `${tag} ${next}\n`);
  return next;
}

/** How many reports of the ticket's running stage were refused so far; 0 when none. */
export function loadReportRefusals(projectRoot: string, ticket: string, role: StageRole): number {
  const dir = storeDir(projectRoot);
  const file = dir ? refusalPath(dir, ticket, role) : null;
  if (file === null || !existsSync(file)) return 0;
  const text = readFileSync(file, 'utf8');
  return Number(taggedCount.exec(text)?.[2] ?? text) || 0;
}

/** Read-only, strict attribution for stats; intake has its own interpretation of the file. */
export function pendingReportRefusals(projectRoot: string, ticket: Ticket, role: StageRole): number | null {
  const dir = storeDir(projectRoot);
  if (dir === null) return null;
  const file = refusalPath(dir, ticket.id, role);
  try {
    if (!statSync(file).isFile()) return null;
    const text = readFileSync(file, 'utf8');
    const tagged = taggedCount.exec(text);
    const { history } = ticket.data;
    if (tagged !== null) return tagged[1] === String(history.length) ? Number(tagged[2]) : null;
    const legacy = legacyCount.exec(text);
    return legacy !== null && !history.some((h) => h.role === role && h.result !== 'reopened') ? Number(legacy[1]) : null;
  } catch {
    return null;
  }
}

/** Establish the budget before a newly started stage is published. */
export function beginReportRefusals(projectRoot: string, ticket: string, role: StageRole, entries: number): void {
  const dir = storeDir(projectRoot);
  if (dir === null) throw new Error('cannot find the checkout’s Git directory');
  mkdirSync(dir, { recursive: true });
  replaceFileSync(refusalPath(dir, ticket, role), `${entries} 0\n`);
}

export function clearReportRefusals(projectRoot: string, ticket: string, role: StageRole): void {
  const dir = storeDir(projectRoot);
  if (dir !== null) rmSync(refusalPath(dir, ticket, role), { force: true });
}

export function clearSavedReport(projectRoot: string, ticket: string): void {
  const dir = storeDir(projectRoot);
  if (!dir) return;
  rmSync(join(dir, `${ticket}.md`), { force: true });
  rmSync(join(dir, `${ticket}.transcript`), { force: true });
}

export function clearReport(projectRoot: string, ticket: string): void {
  const dir = storeDir(projectRoot);
  if (!dir || !existsSync(dir)) return;
  clearSavedReport(projectRoot, ticket);
}
