// Ticket stores. Every store holds tickets in the ticket file format; only where they live
// differs. `files` keeps them in the repository; `command` reaches any tracker through a small
// program that speaks a two-operation protocol (docs/TICKETS.md).
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { gitEnvironment } from './git-environment';
import { z } from 'zod';
import { finding } from '../core/findings';
import { PATTERNS } from '../core/ids';
import type { Ticket, TicketSet } from '../core/model';
import { parseConfig, parseTicket, parseTickets } from '../core/parse/tickets';
import { type SourceFile, sourceFromText, textOf } from '../core/source';
import { type TicketPatch, patchTicketText } from '../core/ticket-edit';
import { EVENTS_SUFFIX, eventPath, hasInlineHistory, splitInlineHistory, stageLines } from '../core/ticket-events';
import { TICKET_EVENTS_FORMAT } from '../core/schemas';
import { isReplacementFile, listFiles, loadDir, replaceFileSync, toPosix, type UnreadableEntry } from './fs';
import { lockPath, tryLock } from './lock';
import { catFiles, git, nonlocalBaseError } from './git';
import { NO_TICKET_GIT, type TicketGitState, commitToBranch, ticketGitState, withTicketTrailer } from './ticket-git';

export type StoreResult = { ok: true; ticket: Ticket } | { ok: false; error: string };

/** A merge reopening may only update the ticket and branch it actually checked. */
interface MergeSnapshot {
  readonly text: string;
  readonly events?: string;
  readonly branch: string;
  readonly tip: string;
}

function branchMatches(root: string, expected: MergeSnapshot): boolean {
  const ref = git(root, ['rev-parse', '--verify', 'refs/heads/' + expected.branch]);
  return ref.code === 0 && ref.stdout.trim() === expected.tip;
}

export interface TicketStore {
  /** The tickets dir relative to the project root when tickets are files in this repository. */
  readonly dirRel: string | null;
  /** Active tickets, read from their live copies when the store is backed by Git. */
  list(git?: TicketGitState): Promise<TicketSet>;
  /** The IDs a new ticket must not take: the tickets `loaded` holds, and whatever else the store keeps. */
  taken(loaded: TicketSet, git: TicketGitState): string[];
  get(id: string): Promise<Ticket | null>;
  /** `note` says why, for stores that keep a history (a commit message, a tracker comment). */
  update(id: string, patch: TicketPatch, note?: string, expected?: MergeSnapshot): Promise<StoreResult>;
  /** Saves a new ticket; refuses an ID that is taken. Returns the path it was written to, if any. */
  create(id: string, text: string): Promise<{ ok: true; file: string | null } | { ok: false; error: string }>;
}

/** The path findings use for a ticket that lives outside the repository. */
export const TRACKER_DIR = 'tracker';

const FIX_TRACKER = 'fix the tickets command in config.json (docs/TICKETS.md)';

function patched(file: string, text: string, patch: TicketPatch, id: string, events?: string, split = false): { text: string; ticket: Ticket; append: string } | { error: string } {
  let append = '';
  let fields = patch;
  if (split && patch.history !== undefined) {
    const { ticket } = parseTicket(file, text, events);
    if (!ticket) return { error: `ticket ${id} has invalid history` };
    const { history, ...otherFields } = patch;
    const existing = ticket.data.history;
    if (!isDeepStrictEqual(history.slice(0, existing.length), existing)) {
      return { error: `updating ${id} would rewrite its existing history` };
    }
    append = stageLines(history.slice(existing.length));
    fields = otherFields;
  }
  const next = Object.keys(fields).length === 0 ? text : patchTicketText(text, fields);
  if (next === null) return { error: `ticket ${id} has no editable frontmatter` };
  const parsed = parseTicket(file, next, events === undefined && append === '' ? undefined : (events ?? '') + append);
  if (!parsed.ticket) return { error: `updating ${id} would break its schema: ${parsed.findings.map((f) => f.message).join('; ')}` };
  return { text: next, ticket: parsed.ticket, append };
}

function writeTicketPatch(path: string, text: string, patch: TicketPatch): void {
  if (patch.stage === undefined && patch.history === undefined) {
    writeFileSync(path, text, 'utf8');
    return;
  }
  // Stats must see the stage and its history together, including during a stage's publication.
  const target = realpathSync(path);
  replaceFileSync(target, text, statSync(target).mode & 0o777);
}

/**
 * tickets/<ID>.md under the project root. A ticket absorbed or done and merged on the base branch
 * is read and written there; otherwise a newer ticket-branch copy is used. Paths in results are
 * project-root-relative.
 */
export class FileTicketStore implements TicketStore {
  readonly dirRel: string;
  readonly base: string;
  readonly split: boolean;

  constructor(
    readonly dir: string,
    readonly projectRoot: string,
    base?: string,
    format?: number,
    readonly specFolder?: string,
  ) {
    const configFile = resolve(projectRoot, 'spec/config.json');
    const config = base === undefined && existsSync(configFile) ? parseConfig('spec/config.json', readFileSync(configFile, 'utf8')).config : null;
    this.base = base ?? config?.baseBranch ?? 'main';
    this.split = (format ?? config?.formatVersion ?? 0) >= TICKET_EVENTS_FORMAT;
    this.dirRel = toPosix(relative(projectRoot, dir));
  }

  list(state: TicketGitState = this.state()): Promise<TicketSet> {
    return Promise.resolve(this.snapshot(state).tickets);
  }

  snapshot(state: TicketGitState, readErrors?: Map<string, string>) {
    const skipped: UnreadableEntry[] | undefined = readErrors === undefined ? undefined : [];
    const archive = join(this.dir, 'archive');
    const ignore = (name: string, full: string) => (dirname(full) === archive && /^\d{4}$/.test(name)) || isReplacementFile(name);
    const files = new Map(loadDir(this.dir, this.projectRoot, skipped, ignore)
      .filter((f) => f.path.endsWith('.md') || f.path.endsWith(EVENTS_SUFFIX)).map((f) => [f.path, f]));
    const localArchives = this.archivePaths();
    const archived = new Set([...localArchives.keys(), ...state.archives?.keys() ?? []]);
    const archivedOnBase = (path: string) => {
      const id = basename(path, path.endsWith(EVENTS_SUFFIX) ? EVENTS_SUFFIX : '.md');
      return state.archives?.has(id) && !localArchives.has(id);
    };
    // An unreadable live copy must not fall back to this checkout.
    for (const path of readErrors?.keys() ?? []) {
      files.delete(path);
      files.delete(eventPath(path));
    }
    for (const [id, live] of state.live) {
      if (archived.has(id)) continue;
      const path = `${this.dirRel}/${id}.md`;
      files.set(path, sourceFromText(path, live.text));
      files.delete(eventPath(path));
      if (live.events !== undefined) files.set(eventPath(path), sourceFromText(eventPath(path), live.events));
    }
    const active = [...files.values()].filter((f) => !archivedOnBase(f.path));
    for (const { path, reason } of skipped ?? []) if (!files.has(path) && !readErrors?.has(path)) readErrors?.set(path, reason);
    const tickets = parseTickets(active, this.specFolder);
    let all: TicketSet | undefined;
    let lint: TicketSet | undefined;
    const withArchive = () => {
      if (archived.size === 0) return tickets;
      all ??= parseTickets([...active, ...archiveFiles()], this.specFolder);
      return all;
    };
    const archiveFiles = (only?: ReadonlySet<string>, definitionsOnly = false): SourceFile[] => {
      const paths = (id: string, file: string) => only && !only.has(id) ? [] : definitionsOnly ? [file] : [file, eventPath(file)];
      const local = [...localArchives].flatMap(([id, names]) => names.flatMap((name) => paths(id, name))).flatMap((file) => {
        try {
          const content = readFileSync(resolve(this.projectRoot, file));
          return [{ path: file, content }];
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT' && file.endsWith(EVENTS_SUFFIX)) return [];
          if (readErrors === undefined) throw error;
          readErrors.set(file, error instanceof Error ? error.message : String(error));
          return [];
        }
      });
      const base = [...state.archives ?? []].flatMap(([id, file]) => localArchives.has(id) ? [] : paths(id, file));
      return state.lintBaseTip === null ? local : [...local, ...this.filesAt(state.lintBaseTip, base)];
    };
    const archivedDependencies = () => {
      const relevant = new Set(tickets.tickets.flatMap((t) => t.data.depends_on));
      // Absorbed dependencies can redirect through one or more archived definitions.
      const loaded = new Map<string, Ticket>();
      while (relevant.size > 0) {
        const batch = parseTickets(archiveFiles(relevant, true)).tickets;
        relevant.clear();
        for (const ticket of batch) {
          loaded.set(ticket.id, ticket);
          const target = ticket.data.absorbed_into;
          if (target !== undefined && !loaded.has(target)) relevant.add(target);
        }
      }
      return [...loaded.values()];
    };
    let deps: Ticket[] | undefined;
    return {
      tickets,
      allTickets: withArchive,
      archivedDependencies: () => deps ??= archivedDependencies(),
      lintTickets: () => {
        if (state.lintBaseTip === null) return withArchive();
        if (lint) return lint;
        const ids = new Set([...tickets.tickets.map((t) => t.id), ...archived]);
        const present = new Set([...files.keys(), ...Array.from(ids, (id) => toPosix(join(this.dirRel, `${id}.md`)))]);
        const extra = this.baseFiles(state.lintBaseTip, present).filter((file) => {
          if (file.path.endsWith(EVENTS_SUFFIX)) return true;
          // A ticket already present can have a different filename in the base tip.
          const { ticket, findings } = parseTicket(file.path, textOf(file));
          return !(ticket && ids.has(ticket.id)) && !findings.some((f) => f.id !== null && ids.has(f.id));
        });
        lint = extra.length === 0 ? withArchive() : parseTickets([...active, ...archiveFiles(), ...extra], this.specFolder);
        return lint;
      },
    };
  }

  private archivePaths(): Map<string, string[]> {
    const archive = join(this.dir, 'archive');
    const result = new Map<string, string[]>();
    if (!existsSync(archive)) return result;
    for (const year of readdirSync(archive, { withFileTypes: true })) {
      if (!year.isDirectory() || !/^\d{4}$/.test(year.name)) continue;
      for (const name of readdirSync(join(archive, year.name))) {
        if (!name.endsWith('.md')) continue;
        const id = basename(name, '.md');
        const paths = result.get(id) ?? [];
        paths.push(`${this.dirRel}/archive/${year.name}/${name}`);
        result.set(id, paths);
      }
    }
    return result;
  }

  private filesAt(tip: string, paths: readonly string[]): SourceFile[] {
    const blobs = catFiles(this.projectRoot, paths.map((path) => `${tip}:./${path}`));
    return paths.flatMap((path, i) => blobs[i] ? [{ path, content: blobs[i] }] : []);
  }

  private baseFiles(tip: string, present: ReadonlySet<string>): SourceFile[] {
    const dir = this.dirRel;
    const listed = git(this.projectRoot, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--name-only', tip, '--', dir === '' ? '.' : `${dir}/`]);
    if (listed.code !== 0) return [];
    const paths = listed.stdout.split('\0').filter((path) => path.endsWith('.md') && !present.has(path) && !/^\d{4}\//.test(path.startsWith(`${dir}/archive/`) ? path.slice(`${dir}/archive/`.length) : ''));
    return this.filesAt(tip, paths.flatMap((path) => [path, eventPath(path)]));
  }

  /** Reserve IDs even when a definition cannot be parsed or is archived. */
  taken(loaded: TicketSet, state: TicketGitState): string[] {
    const named = listFiles(this.dir).filter((name) => name.endsWith('.md')).map((name) => basename(name, '.md'));
    return [...new Set([...loaded.tickets.map((t) => t.id), ...named, ...state.branches, ...state.archives?.keys() ?? []])].filter((id) => PATTERNS.ticket.test(id));
  }

  private state(): TicketGitState {
    return this.dirRel.startsWith('..') ? NO_TICKET_GIT : ticketGitState(this.projectRoot, this.dirRel, this.base);
  }

  get(id: string): Promise<Ticket | null> {
    return Promise.resolve(this.snapshot(this.state()).allTickets().tickets.find((t) => t.id === id) ?? null);
  }

  update(id: string, patch: TicketPatch, note?: string, expected?: MergeSnapshot): Promise<StoreResult> {
    if (!PATTERNS.ticket.test(id)) return Promise.resolve({ ok: false, error: `${id} is not a ticket ID` });
    const path = lockPath(this.projectRoot, `ticket-store-${id}.lock`);
    const lock = path === null ? null : tryLock(path);
    if (lock && !lock.ok) return Promise.resolve({ ok: false, error: `${id} is being updated by another process` });
    try {
      return Promise.resolve(this.write(id, patch, note, expected));
    } finally {
      lock?.release();
    }
  }

  create(id: string, text: string): Promise<{ ok: true; file: string } | { ok: false; error: string }> {
    return Promise.resolve(this.createFile(id, text));
  }

  private createFile(id: string, text: string): { ok: true; file: string } | { ok: false; error: string } {
    const state = this.state();
    if (this.taken(this.snapshot(state).tickets, state).includes(id)) return { ok: false, error: `${id} already exists` };
    const file = `${this.dirRel}/${id}.md`;
    const abs = resolve(this.projectRoot, file);
    if (existsSync(abs)) return { ok: false, error: `${file} already exists` };
    mkdirSync(this.dir, { recursive: true });
    const split = this.split ? splitInlineHistory(text) : null;
    // The creation API can also receive an imported legacy definition with its history.
    const definition = split?.events === '' ? split.definition : text;
    try {
      writeFileSync(abs, definition, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return { ok: false, error: `${file} already exists` };
      throw error;
    }
    return { ok: true, file };
  }

  private write(id: string, patch: TicketPatch, note: string | undefined, expected: MergeSnapshot | undefined): StoreResult {
    const state = this.state();
    const file = `${this.dirRel}/${id}.md`;
    if (state.archives?.has(id) || this.archivePaths().has(id)) return { ok: false, error: `ticket ${id} is archived` };
    const live = state.live.get(id);
    if (live?.branch === null) return { ok: false, error: nonlocalBaseError(this.base) };
    const here = resolve(this.projectRoot, file);
    const target = live?.worktree ? join(live.worktree, state.prefix, file) : here;
    const historyFile = eventPath(target);
    const text = live ? live.text : existsSync(here) ? readFileSync(here, 'utf8') : null;
    const events = live ? live.events : existsSync(historyFile) ? readFileSync(historyFile, 'utf8') : undefined;
    if (expected && !branchMatches(this.projectRoot, expected)) return { ok: false, error: 'the ticket branch changed during the merge' };
    if (expected && (text !== expected.text || events !== expected.events)) return { ok: false, error: 'the live ticket changed during the merge' };
    if (text === null) return { ok: false, error: `ticket ${id} is not in the store` };
    const next = patched(file, text, patch, id, events, (this.split && !hasInlineHistory(text)) || events !== undefined);
    if ('error' in next) return { ok: false, error: next.error };
    if (next.text === text && next.append === '') return { ok: true, ticket: next.ticket };
    if (live?.worktree === null) {
      const extra = next.append === '' ? undefined : new Map([[eventPath(file), (events ?? '') + next.append]]);
      const c = commitToBranch(this.projectRoot, live.branch, file, next.text, withTicketTrailer(note ?? `${id}: update the ticket`, id), live.tip, extra);
      if (!c.ok) return { ok: false, error: c.error };
    } else if (next.append === '') writeTicketPatch(target, next.text, patch);
    else {
      const entry = lstatSync(historyFile, { throwIfNoEntry: false });
      if (entry && !entry.isFile()) return { ok: false, error: `${historyFile} is not a regular event log` };
      const append = () => {
        appendFileSync(historyFile, next.append, 'utf8');
        return null;
      };
      try {
        if (next.text === text) append();
        else {
          const targetFile = realpathSync(target);
          replaceFileSync(targetFile, next.text, statSync(targetFile).mode & 0o777, append);
        }
      } catch (error) {
        // Restore only the uncommitted append if writing or publishing the paired definition failed.
        const current = lstatSync(historyFile, { throwIfNoEntry: false });
        if (current?.isFile()) {
          if (entry && current.size > entry.size) truncateSync(historyFile, entry.size);
          else if (!entry) unlinkSync(historyFile);
        }
        throw error;
      }
    }
    return { ok: true, ticket: next.ticket };
  }
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

const ListReply = z.object({ tickets: z.array(z.object({ id: z.string(), text: z.string() })) });
const PutReply = z.union([z.object({ ok: z.literal(true) }).loose(), z.object({ ok: z.literal(false), error: z.string() }).loose()]);

/**
 * Any tracker, through a program: `<command> list` prints `{"tickets":[{"id","text"}]}`;
 * `<command> put <ID>` reads `{"id","text","previous","note"}` on stdin and saves the text.
 * `text` is the ticket in the ticket file format. The command is the project's own, so it runs in
 * a shell; the only value added to it is a validated ticket ID.
 */
export class CommandTicketStore implements TicketStore {
  readonly dirRel = null;

  constructor(
    readonly command: string,
    readonly projectRoot: string,
    readonly specFolder?: string,
  ) {}

  private call(args: string, input = ''): { ok: true; stdout: string } | { ok: false; error: string } {
    const { spawnSync } = process.getBuiltinModule('node:child_process');
    const r = spawnSync('/bin/sh', ['-c', `${this.command} ${args}`], { cwd: this.projectRoot, env: gitEnvironment('target'), encoding: 'utf8', input, timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
    if (r.error) return { ok: false, error: `the tickets command failed: ${r.error.message}` };
    if (r.status !== 0) return { ok: false, error: `the tickets command exited ${String(r.status)}: ${r.stderr.trim().split('\n').slice(-3).join(' | ')}` };
    return { ok: true, stdout: r.stdout };
  }

  list(): Promise<TicketSet> {
    const r = this.call('list');
    const fail = (message: string): TicketSet => ({
      tickets: [],
      findings: [finding('L020', TRACKER_DIR, 1, null, message, FIX_TRACKER, 'error')],
    });
    if (!r.ok) return Promise.resolve(fail(r.error));
    let reply: z.infer<typeof ListReply>;
    try {
      reply = ListReply.parse(JSON.parse(r.stdout));
    } catch {
      return Promise.resolve(fail('`list` did not print {"tickets":[{"id","text"}]}'));
    }
    // An entry whose ID is not a ticket ID is left out of the tickets and reported as a warning.
    const set = parseTickets(reply.tickets.filter((t) => PATTERNS.ticket.test(t.id)).map((t) => sourceFromText(`${TRACKER_DIR}/${t.id}.md`, t.text)), this.specFolder);
    const skipped = reply.tickets
      .filter((t) => !PATTERNS.ticket.test(t.id))
      .map((t) => finding('L020', TRACKER_DIR, 1, null, `\`list\` listed "${t.id}", which is not a ticket ID`, FIX_TRACKER, 'warning'));
    return Promise.resolve({ ...set, findings: [...set.findings, ...skipped] });
  }

  taken(loaded: TicketSet): string[] {
    return loaded.tickets.map((t) => t.id);
  }

  async get(id: string): Promise<Ticket | null> {
    return (await this.list()).tickets.find((t) => t.id === id) ?? null;
  }

  async create(id: string, text: string): Promise<{ ok: true; file: null } | { ok: false; error: string }> {
    if (!PATTERNS.ticket.test(id)) return { ok: false, error: `${id} is not a ticket ID` };
    if (await this.get(id)) return { ok: false, error: `${id} already exists in the tracker` };
    const r = this.call(`put ${id}`, JSON.stringify({ id, text, previous: null, note: `${id}: new ticket` }));
    if (!r.ok) return { ok: false, error: r.error };
    const reply = PutReply.safeParse(parseJson(r.stdout));
    if (reply.success && !reply.data.ok) return { ok: false, error: `the tracker refused the ticket: ${reply.data.error}` };
    return { ok: true, file: null };
  }

  async update(id: string, patch: TicketPatch, note?: string, expected?: MergeSnapshot): Promise<StoreResult> {
    if (!PATTERNS.ticket.test(id)) return { ok: false, error: `${id} is not a ticket ID` };
    const current = await this.get(id);
    if (expected && !branchMatches(this.projectRoot, expected)) return { ok: false, error: 'the ticket branch changed during the merge' };
    if (expected && current?.text !== expected.text) return { ok: false, error: 'the live ticket changed during the merge' };
    if (!current) return { ok: false, error: `ticket ${id} is not in the tracker` };
    const next = patched(current.file, current.text, patch, id);
    if ('error' in next) return { ok: false, error: next.error };
    const r = this.call(`put ${id}`, JSON.stringify({ id, text: next.text, previous: current.text, note: note ?? null }));
    if (!r.ok) return { ok: false, error: r.error };
    // An empty reply is success; so is any reply that is not a refusal.
    const reply = PutReply.safeParse(parseJson(r.stdout));
    if (reply.success && !reply.data.ok) return { ok: false, error: `the tracker refused the update: ${reply.data.error}` };
    return { ok: true, ticket: next.ticket };
  }
}
