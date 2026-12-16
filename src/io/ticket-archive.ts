import { existsSync, lstatSync, mkdirSync, renameSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { PATTERNS } from '../core/ids';
import type { Ticket } from '../core/model';
import { parseTicket } from '../core/parse/tickets';
import { EVENTS_SUFFIX, eventPath } from '../core/ticket-events';
import { listFiles, toPosix } from './fs';
import { git } from './git';
import type { Workspace } from './workspace';

export interface ArchiveMove {
  readonly from: string;
  readonly to: string;
}

export const terminalTicket = (ticket: Ticket): boolean => ticket.data.status === 'done' || ticket.data.status === 'absorbed';

function lastDay(root: string, ticket: Ticket, withGit: boolean, now: string): string {
  const last = ticket.data.history.findLast((record) => Number.isFinite(Date.parse(record.at)));
  if (last) return new Date(last.at).toISOString().slice(0, 10);
  if (withGit) {
    const date = git(root, ['log', '-1', '--format=%cs', '--', ticket.file]).stdout.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  }
  return now.slice(0, 10);
}

export function archivePlan(ws: Workspace, tickets: readonly Ticket[], now: string, before: string | null, withGit: boolean, splitFiles: ReadonlySet<string> = new Set()): ArchiveMove[] {
  const root = ws.projectRoot;
  const moves: ArchiveMove[] = [];
  const archived = new Set(listFiles(join(ws.ticketsDir, 'archive')).filter((file) => file.endsWith('.md')).map((file) => basename(file)));
  for (const ticket of tickets) {
    const file = ticket.file;
    if (!terminalTicket(ticket) || basename(file) !== `${ticket.id}.md` || !existsSync(resolve(root, file))) continue;
    if (toPosix(relative(ws.ticketsDir, resolve(root, file))).startsWith('archive/')) continue;
    if (ticket.data.status === 'done' && ws.ticketGit.branches.has(ticket.id) && !ws.ticketGit.mergedIntoBase.has(ticket.id)) continue;
    const day = lastDay(root, ticket, withGit, now);
    if (before !== null && day >= before) continue;
    if (archived.has(basename(file))) throw new Error(`${ticket.id} already has an archive destination`);
    archived.add(basename(file));
    const to = `${ws.ticketsRel}/archive/${day.slice(0, 4)}/${ticket.id}.md`;
    moves.push({ from: file, to });
    if (splitFiles.has(file) || existsSync(resolve(root, eventPath(file)))) moves.push({ from: eventPath(file), to: eventPath(to) });
  }
  for (const { from, to } of moves) {
    if (lstatSync(resolve(root, to), { throwIfNoEntry: false })) throw new Error(`${to} already exists`);
    const src = lstatSync(resolve(root, from), { throwIfNoEntry: false });
    if (src && !src.isFile()) throw new Error(`${from} is not a regular file`);
    // Refuse an archive path redirected through a symlink.
    for (const dir of [join(ws.ticketsDir, 'archive'), dirname(resolve(root, to))]) {
      const entry = lstatSync(dir, { throwIfNoEntry: false });
      if (entry && !entry.isDirectory()) throw new Error(`${dir} is not an archive directory`);
    }
  }
  return moves;
}

export function applyArchive(root: string, plan: readonly ArchiveMove[]): () => void {
  const moved: ArchiveMove[] = [];
  const undo = () => {
    for (const { from, to } of moved.reverse()) renameSync(resolve(root, to), resolve(root, from));
    moved.length = 0;
  };
  try {
    for (const move of plan) {
      const to = resolve(root, move.to);
      mkdirSync(dirname(to), { recursive: true });
      if (lstatSync(to, { throwIfNoEntry: false })) throw new Error(`${move.to} already exists`);
      renameSync(resolve(root, move.from), to);
      moved.push(move);
    }
    return undo;
  } catch (error) {
    undo();
    throw error;
  }
}

interface ArchiveEntry { readonly mode: string; readonly sha: string }

/** Archive commits may only relocate exact copies of terminal definitions and their event logs. */
export function archiveIssue(
  tickets: string,
  paths: readonly string[],
  before: ReadonlyMap<string, ArchiveEntry>,
  after: ReadonlyMap<string, ArchiveEntry>,
  readBefore: (file: string) => string | null,
): string | null {
  const pending = new Set(paths);
  for (const to of paths) {
    const parts = to.startsWith(`${tickets}/archive/`) ? to.slice(tickets.length + '/archive/'.length).split('/') : [];
    const [year, name] = parts;
    if (parts.length !== 2 || !/^\d{4}$/.test(year ?? '') || !name?.endsWith('.md') || !PATTERNS.ticket.test(basename(name, '.md'))) continue;
    const candidates = paths.filter((path) => path.startsWith(`${tickets}/`) && !path.startsWith(`${tickets}/archive/`) && basename(path) === name);
    const from = candidates.length === 1 ? candidates[0] : undefined;
    const unchanged = (source: string, target: string): boolean => {
      const old = before.get(source);
      const next = after.get(target);
      return old !== undefined && ['100644', '100755'].includes(old.mode) && next?.mode === old.mode && old.sha === next.sha
        && !before.has(target) && !after.has(source) && pending.has(source) && pending.has(target);
    };
    if (from === undefined || !unchanged(from, to)) return `${to} must be the exact content and mode of one active ticket`;
    const content = readBefore(from);
    const ticket = content === null ? null : parseTicket(from, content).ticket;
    if (!ticket || !terminalTicket(ticket)) return `${from} is not a closed ticket`;
    pending.delete(from);
    pending.delete(to);
    if (before.has(eventPath(from))) {
      if (!unchanged(eventPath(from), eventPath(to))) return `${eventPath(to)} must move with its ticket unchanged`;
      pending.delete(eventPath(from));
      pending.delete(eventPath(to));
    }
  }
  const orphan = [...pending].find((path) => path.endsWith(EVENTS_SUFFIX));
  if (orphan) return `${orphan} is an event log without its ticket move`;
  return paths.length > 0 && pending.size === 0 ? null : 'an archive commit must only move closed tickets and their event logs';
}
