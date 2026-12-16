import { isDeepStrictEqual } from 'node:util';
import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Ticket } from '../core/model';
import { parseTicket } from '../core/parse/tickets';
import { FORMAT_VERSION } from '../core/schemas';
import { EVENTS_SUFFIX, eventPath, splitInlineHistory } from '../core/ticket-events';
import { isReplacementFile, loadDir, replaceFileSync } from '../io/fs';
import { currentBranch, git, isRepo, resolveCommit } from '../io/git';
import { lockPath, tryLock } from '../io/lock';
import { applyArchive, archivePlan } from '../io/ticket-archive';
import { ticketAttributeUpdate } from '../io/ticket-attributes';
import type { Workspace } from '../io/workspace';
import { FileTicketStore } from '../io/ticket-store';
import { type Args, USAGE } from './args';
import { setJsonPath } from './config-set';
import { commitWithToken } from './enforcement';
import { type Out, json, ok, usageError } from './output';
import { isRealDay } from './stats';

const fail = (error: unknown): Out => ({ code: 1, stdout: '', stderr: `${error instanceof Error ? error.message : String(error)}\n` });

function ticketFiles(ws: Workspace, withArchive = false) {
  const sources = loadDir(ws.ticketsDir, ws.projectRoot, undefined, (name, full) =>
    isReplacementFile(name) || (!withArchive && full === join(ws.ticketsDir, 'archive')));
  const byPath = new Map(sources.map((source) => [source.path, Buffer.from(source.content).toString('utf8')]));
  for (const [file] of byPath) {
    if (file.endsWith(EVENTS_SUFFIX) && !byPath.has(file.slice(0, -EVENTS_SUFFIX.length) + '.md')) throw new Error(`${file} has no ticket definition`);
  }
  return [...byPath].filter(([file]) => file.endsWith('.md')).map(([file, text]) => ({
    file, text, events: byPath.get(eventPath(file)),
  }));
}

function requireTicket(file: string, text: string, events?: string): Ticket {
  const parsed = parseTicket(file, text, events);
  const errors = parsed.findings.filter((f) => f.severity === 'error');
  if (parsed.ticket === null || errors.length > 0) throw new Error(`${file}: ${errors.map((f) => f.message).join('; ') || 'invalid ticket'}`);
  return parsed.ticket;
}

function publishFile(path: string, text: string): void {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && !entry.isFile()) throw new Error(`${path} is not a regular file`);
  replaceFileSync(path, text, entry && (entry.mode & 0o777));
}

export function cmdMigrateTickets(ws: Workspace, args: Args, now: string): Out {
  if (args.positionals.length !== 1 || args.positionals[0] !== 'tickets') return usageError('usage: spec migrate tickets [--write]', USAGE);
  if (!(ws.store instanceof FileTicketStore)) return fail('ticket migration requires a file ticket store');
  if (ws.config === null || (ws.config.formatVersion ?? 0) > FORMAT_VERSION) return fail('ticket migration requires a supported spec config');
  const lockFile = args.write ? lockPath(ws.projectRoot, 'merge.lock') : null;
  const lock = lockFile === null ? null : tryLock(lockFile);
  if (lock && !lock.ok) return fail('another merge or ticket archive is running');
  try {
    const edits: { file: string; definition: string; events: string; existingEvents?: string }[] = [];
    const tickets: Ticket[] = [];
    let records = 0;
    const ids = new Set<string>();
    for (const { file, text, events } of ticketFiles(ws, true)) {
      const split = splitInlineHistory(text);
      if (split !== null && events !== undefined && events !== split.events) {
        throw new Error(`${file} has both inline history and a different event log`);
      }
      const ticket = requireTicket(file, text, split === null ? events : undefined);
      if (ids.has(ticket.id)) throw new Error(`${ticket.id} has more than one definition`);
      ids.add(ticket.id);
      tickets.push(ticket);
      if (split === null) continue;
      const migrated = requireTicket(file, split.definition, split.events);
      if (!isDeepStrictEqual(ticket.data, migrated.data) || ticket.body !== migrated.body) {
        throw new Error(`migrating ${file} would change its data or body`);
      }
      records += ticket.data.history.length;
      edits.push({ file, ...split, existingEvents: events });
    }
    const root = ws.projectRoot;
    const splitFiles = new Set(edits.filter((edit) => edit.events !== '').map((edit) => edit.file));
    const moves = archivePlan(ws, tickets, now, null, ws.ticketsInRepo && isRepo(root), splitFiles);
    const configChanged = ws.config.formatVersion !== FORMAT_VERSION;
    const attributes = ticketAttributeUpdate(root);
    if (args.write) {
      // The log is published first. A retry recognizes the exact log and removes the inline copy.
      for (const edit of edits) {
        if (edit.events !== '' && edit.existingEvents === undefined) publishFile(resolve(root, eventPath(edit.file)), edit.events);
        publishFile(resolve(root, edit.file), edit.definition);
      }
      applyArchive(root, moves);
      if (attributes !== null) publishFile(resolve(root, '.gitattributes'), attributes);
      if (configChanged) {
        const path = join(ws.specRoot, 'config.json');
        publishFile(path, setJsonPath(readFileSync(path, 'utf8'), ['formatVersion'], FORMAT_VERSION));
      }
    }
    const archived = moves.filter((move) => move.from.endsWith('.md')).length;
    const summary = { dryRun: !args.write, definitions: edits.length, events: records, archived, configChanged, attributesChanged: attributes !== null };
    return args.format === 'json' ? json(summary) : ok(`${args.write ? 'Migrated' : 'Dry run'}: ${edits.length} ticket definitions, ${records} stage events, ${archived} archived; format ${FORMAT_VERSION}${attributes === null ? '' : ', union merge attribute'}${args.write ? '' : ' (use --write to apply)'}\n`);
  } catch (error) {
    return fail(error);
  } finally {
    lock?.release();
  }
}

export function archiveTickets(ws: Workspace, now: string, before: string | null, mergeLockHeld = false): { archived: string[] } | { error: string } {
  if (!(ws.store instanceof FileTicketStore)) return { error: 'ticket archive requires a file ticket store' };
  const root = ws.projectRoot;
  const inRepo = ws.ticketsInRepo && isRepo(root);
  const base = ws.config?.baseBranch ?? 'main';
  if (inRepo && currentBranch(root) !== base) return { error: `run spec ticket archive from ${base}` };
  // Automatic archive runs inside the existing merge lock.
  const lockFile = !mergeLockHeld && inRepo ? lockPath(root, 'merge.lock') : null;
  const lock = lockFile === null ? null : tryLock(lockFile);
  if (lock && !lock.ok) return { error: 'another merge or ticket archive is running' };
  try {
    const tickets = ticketFiles(ws).map(({ file, text, events }) => requireTicket(file, text, events));
    const moves = archivePlan(ws, tickets, now, before, inRepo);
    if (moves.length === 0) return { archived: [] };
    const paths = moves.flatMap(({ from, to }) => [from, to]);
    const parent = inRepo ? resolveCommit(root, 'HEAD') : null;
    if (inRepo && parent === null) return { error: 'archive requires committed tickets' };
    if (parent !== null) {
      const status = git(root, ['--literal-pathspecs', 'status', '--porcelain', '-z', '--untracked-files=all', '--', ...paths]);
      if (status.code !== 0 || status.stdout !== '') return { error: 'commit changes to the tickets being archived first' };
    }
    const undo = applyArchive(root, moves);
    if (parent !== null) {
      const add = git(root, ['--literal-pathspecs', 'add', '-A', '--', ...paths]);
      const done = add.code !== 0 ? add : commitWithToken(ws, { kind: 'archive' },
        ['commit', '-q', '-m', 'spec: archive closed tickets\n\nSpec-Archive: tickets', '--', ...paths], parent);
      if (done.code !== 0) {
        git(root, ['--literal-pathspecs', 'reset', '-q', parent, '--', ...paths]);
        undo();
        return { error: done.stderr.trim() || 'git could not commit the archive' };
      }
    }
    return { archived: tickets.filter((ticket) => moves.some((move) => move.from === ticket.file)).map((ticket) => ticket.id) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  } finally {
    lock?.release();
  }
}

export function cmdArchiveTickets(ws: Workspace, args: Args, now: string): Out {
  if (args.positionals.length !== 1 || (args.allDone && args.before !== null) || (args.before !== null && !isRealDay(args.before))) {
    return usageError('usage: spec ticket archive [--before YYYY-MM-DD|--all-done]', USAGE);
  }
  const result = archiveTickets(ws, now, args.before);
  if ('error' in result) return fail(result.error);
  return args.format === 'json' ? json(result) : ok(`Archived ${result.archived.length} ticket(s)${result.archived.length === 0 ? '' : ': ' + result.archived.join(', ')}\n`);
}
