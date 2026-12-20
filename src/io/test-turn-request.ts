import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  accessSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { PATTERNS } from '../core/ids';
import type { TestRunCommand } from './test-run-turn';

export type TestRunLocation = 'main' | 'worktree' | 'ticket';

interface RequestFields {
  readonly pid: number;
  readonly command: TestRunCommand;
  readonly ticket: string | null;
  readonly location: TestRunLocation;
  readonly maxTestRuns: number;
}

interface TurnRequest extends RequestFields {
  readonly requestedAt: number;
  readonly requestId: string;
}

const REGISTRATION = 'spec-test-turn-request';
const REGISTRATION_PROGRAM = 'IFS= read -r registration';

function digest(repository: string, request: TurnRequest): string {
  const { pid, command, ticket, location, maxTestRuns, requestedAt, requestId } = request;
  return createHash('sha256').update(JSON.stringify([repository, pid, command, ticket, location, maxTestRuns, requestedAt, requestId])).digest('hex');
}

function readRequest(path: string, pid: number, commands: readonly TestRunCommand[]): TurnRequest | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    if (!fstatSync(fd).isFile()) return null;
    const record = JSON.parse(readFileSync(fd, 'utf8')) as TurnRequest | null;
    if (!record || Object.keys(record).length !== 7 || record.pid !== pid || !commands.includes(record.command)) return null;
    if (!['main', 'worktree', 'ticket'].includes(record.location)) return null;
    if (record.location === 'ticket' ? typeof record.ticket !== 'string' || !PATTERNS.ticket.test(record.ticket) : record.ticket !== null) return null;
    if (!Number.isSafeInteger(record.maxTestRuns) || record.maxTestRuns < 1) return null;
    if (!Number.isSafeInteger(record.requestedAt) || record.requestedAt < 0 || typeof record.requestId !== 'string' || record.requestId === '') return null;
    return record;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readMark(path: string): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    if (!fstatSync(fd).isFile() || fstatSync(fd).size > 1024) return null;
    return readFileSync(fd, 'utf8').trim();
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** PIP-039/R3: `spec merge` requests and requests a merge has passed rank first, then by request time and pid. */
function precedes(left: TurnRequest, leftMarked: boolean, right: TurnRequest, rightMarked: boolean): boolean {
  const priority = Number(right.command === 'spec merge' || rightMarked) - Number(left.command === 'spec merge' || leftMarked);
  return (priority || left.requestedAt - right.requestedAt || left.pid - right.pid) < 0;
}

/**
 * The helper lives on a private stdin pipe closed by its waiter or by the OS at exit. A process
 * snapshot ties the helper to its waiting parent even while that parent is stopped. A file in the
 * queue cannot create that parent/child relationship, and reuse of the parent's PID cannot restore it.
 */
function registeredDigests(): Map<string, number> | null {
  const listing = spawnSync('/bin/ps', ['-ww', '-ax', '-o', 'pid=', '-o', 'ppid=', '-o', 'stat=', '-o', 'command='], {
    encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' }, timeout: 1000, maxBuffer: 8 * 1024 * 1024,
  });
  const error: NodeJS.ErrnoException | undefined = listing.error;
  if (error?.code === 'ETIMEDOUT') return null;
  if (listing.status !== 0) throw error ?? Object.assign(new Error('could not inspect waiting processes'), { code: 'EIO' });
  const registrations = new Map<string, number>();
  const parents = new Map<number, number>();
  const helpers: { parent: number; owner: number; hash: string }[] = [];
  for (const line of listing.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!match || match[3]?.startsWith('Z')) continue;
    const pid = Number(match[1]);
    const parent = Number(match[2]);
    parents.set(pid, parent);
    const command = match[4] ?? '';
    const prefix = `/bin/sh -c ${REGISTRATION_PROGRAM} ${REGISTRATION} `;
    if (!command.startsWith(prefix)) continue;
    const registration = /^(\d+) ([0-9a-f]{64})$/.exec(command.slice(prefix.length));
    if (registration?.[2]) helpers.push({ parent, owner: Number(registration[1]), hash: registration[2] });
  }
  for (const { parent, owner, hash } of helpers) {
    // tsx's launcher owns the public PID while its child executes the CLI.
    if (parents.has(owner) && (parent === owner || parents.get(parent) === owner)) registrations.set(hash, owner);
  }
  return registrations;
}

export class TestTurnRequest {
  readonly directory: string;
  private readonly path: string;
  private published: { request: TurnRequest; hash: string; helper: ChildProcess } | null = null;
  /** The earlier eligible requests this merge passes if it takes the turn after the last isNext (PIP-039/R3). */
  private passing: TurnRequest[] = [];

  constructor(
    private readonly repository: string,
    private readonly fields: RequestFields,
    private readonly commands: readonly TestRunCommand[],
  ) {
    this.directory = join(repository, 'spec-test-requests');
    this.path = join(this.directory, String(fields.pid));
  }

  private matches(hash: string): boolean {
    const onDisk = readRequest(this.path, this.fields.pid, this.commands);
    return onDisk !== null && digest(this.repository, onDisk) === hash;
  }

  isPublished(): boolean {
    if (!this.published) return false;
    const { hash, helper } = this.published;
    if (helper.exitCode !== null || helper.signalCode !== null || !this.matches(hash)) return false;
    accessSync(this.directory, constants.R_OK | constants.W_OK | constants.X_OK);
    return true;
  }

  publish(): void {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    if (this.isPublished()) return;
    accessSync(this.directory, constants.R_OK | constants.W_OK | constants.X_OK);
    this.clear();
    const attempt = randomUUID();
    const temporary = join(this.directory, `.tmp-${this.fields.pid}-${attempt}`);
    const request = { ...this.fields, requestId: attempt, requestedAt: Number(process.hrtime.bigint() / 1_000_000n) };
    const hash = digest(this.repository, request);
    const helper = spawn('/bin/sh', ['-c', REGISTRATION_PROGRAM, REGISTRATION, String(request.pid), hash], { stdio: ['pipe', 'ignore', 'ignore'] });
    helper.on('error', () => { /* An unsuccessful spawn has no registration to inspect. */ });
    helper.stdin.on('error', () => { /* The helper can already have exited. */ });
    try {
      if (helper.pid === undefined) throw Object.assign(new Error('could not register test turn request'), { code: 'EIO' });
      writeFileSync(temporary, JSON.stringify(request), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.path);
      this.published = { request, hash, helper };
    } finally {
      if (!this.published) {
        helper.stdin.destroy();
        rmSync(temporary, { force: true });
      }
    }
  }

  /**
   * Called under the turn gate, after publication and once this run has capacity. `holders` are the pids of the live
   * held records; each request counts all of them but the one named after its own pid.
   */
  isNext(holders: readonly number[]): boolean {
    this.passing = [];
    const own = this.published?.request;
    if (!own || !this.published || !this.matches(this.published.hash)) return false;
    const entries = readdirSync(this.directory);
    const requests = new Map<number, TurnRequest>();
    for (const entry of entries) {
      const pid = Number(entry);
      if (!Number.isSafeInteger(pid) || pid <= 0 || entry !== String(pid)) continue;
      const request = pid === own.pid ? own : readRequest(join(this.directory, entry), pid, this.commands);
      if (request) requests.set(pid, request);
    }
    // PIP-039/R3: a mark counts only while it names its pid's current request ID; any other mark is removed.
    const marked = new Set<number>();
    for (const entry of entries) {
      const match = /^(\d+)\.passed$/.exec(entry);
      if (!match) continue;
      const pid = Number(match[1]);
      const path = join(this.directory, entry);
      const request = entry === `${pid}.passed` ? requests.get(pid) : undefined;
      if (request !== undefined && readMark(path) === request.requestId) {
        marked.add(pid);
        continue;
      }
      try {
        rmSync(path, { force: true });
      } catch {
        // A mark that cannot be removed still counts for nothing.
      }
    }
    const ownMarked = marked.has(own.pid);
    const earlier: TurnRequest[] = [];
    const passable: TurnRequest[] = [];
    for (const [pid, request] of requests) {
      if (pid === own.pid || holders.filter((holder) => holder !== pid).length >= request.maxTestRuns) continue;
      if (precedes(request, marked.has(pid), own, ownMarked)) earlier.push(request);
      else if (own.command === 'spec merge' && request.command !== 'spec merge' && request.requestedAt < own.requestedAt) {
        passable.push(request);
      }
    }
    if (earlier.length === 0 && passable.length === 0) return true;
    const registrations = registeredDigests();
    if (registrations === null) {
      if (earlier.length > 0) return false;
      // Passed requests are not predecessors, so an incomplete inspection does not hold the merge back; an
      // unverified request can be marked as well, since a mark only reorders requests that are verified later.
      this.passing = passable;
      return true;
    }
    const genuine = (request: TurnRequest) => registrations.get(digest(this.repository, request)) === request.pid;
    if (earlier.some(genuine)) return false;
    this.passing = passable.filter(genuine);
    return true;
  }

  /** PIP-039/R3: called once this merge has taken its turn; marks each earlier eligible request it passed. */
  markPassed(): void {
    const passing = this.passing;
    this.passing = [];
    for (const { pid, requestId } of passing) {
      const temporary = join(this.directory, `.tmp-${pid}-${randomUUID()}.passed`);
      try {
        writeFileSync(temporary, requestId, { mode: 0o600, flag: 'wx' });
        renameSync(temporary, join(this.directory, `${pid}.passed`));
      } catch {
        // A missing mark only leaves that request behind later merges; it never decides a result.
        rmSync(temporary, { force: true });
      }
    }
  }

  clear(): void {
    if (!this.published) return;
    const { request, hash, helper } = this.published;
    this.published = null;
    this.passing = [];
    helper.stdin?.destroy();
    try {
      // PIP-039/R3: the waiter removes its own mark when its request leaves the queue or it asks again.
      const markPath = `${this.path}.passed`;
      if (readMark(markPath) === request.requestId) rmSync(markPath, { force: true });
      if (this.matches(hash)) rmSync(this.path, { force: true });
    } catch {
      // An inaccessible record is left unregistered and cannot affect admission.
    }
  }
}
