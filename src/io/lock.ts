// Locks in the repository's common git directory, shared by every worktree: a file that holds its
// owner's pid and a token. A lock whose owner has died is taken over.
//
// A lock is created by linking a temp file that already holds the pid, so a lock file is never
// empty. Taking over a dead lock is atomic (ADR-002): only a contender that holds the lock's
// takeover guard (another such file, `<lock>.takeover`) removes it. While a lock's owner is dead
// and the guard is held, nothing else can remove, release or replace that lock, so the guard holder
// removes exactly the dead one. A guard is held for a few system calls; one left by a dead process
// is moved aside, and anything moved that was not that dead guard is linked back.
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { replaceFileSync } from './fs';
import { commonDir } from './git';
import { isAlive } from './ticket-state';

export type Lock = { ok: true; update: (details: string) => void; release: () => void } | { ok: false; holder: number | null };

/** `<git common dir>/spec/<name>`, or null outside a repository. */
export const lockPath = (cwd: string, name: string): string | null => {
  const common = commonDir(cwd);
  return common === null ? null : join(common, 'spec', name);
};

/** The command a remove or a close writes into the start lock it holds, so `spec next` can say who holds it (CLI-009/S22). */
export const REMOVE_COMMAND = 'spec worktree remove';
export const CLOSE_COMMAND = 'spec ticket close';

/** The command an advance writes into the start lock it holds while it records a stage (CLI-009/S22). */
export const ADVANCE_COMMAND = 'spec ticket advance';

/**
 * The command a live lock owner wrote into its lock when `spec next` must call it busy, not running; otherwise null.
 * A remove or a close is busy whatever the ticket's status; an advance is busy once it has recorded the stage, so the ticket is no longer in progress.
 */
export const busyCommand = (owner: Pick<Seen, 'details'> | null, status: string): string | null =>
  owner !== null && (owner.details === REMOVE_COMMAND || owner.details === CLOSE_COMMAND || (owner.details === ADVANCE_COMMAND && status !== 'in_progress')) ? owner.details : null;

/** Shared by start, restart, advance, close and worktree removal. */
export const startLockPath = (cwd: string, ticket: string): string | null => lockPath(cwd, join('start', `${ticket}.lock`));

interface Seen {
  readonly pid: number | null;
  readonly token: string;
  readonly details: string;
  readonly ino: number;
  readonly mtimeMs: number;
}

/** What is at `path` now, or null when nothing is. */
function inspect(path: string): Seen | null {
  try {
    const st = statSync(path);
    const [pid, token = '', ...details] = readFileSync(path, 'utf8').trim().split(' ');
    const n = Number(pid);
    return { pid: Number.isInteger(n) && n > 0 ? n : null, token, details: details.join(' '), ino: st.ino, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/** A lock written before locks held a token, or by a process that died writing it, may hold no pid. */
const dead = (s: Seen, keepUnknownOwner = false): boolean =>
  s.pid === null ? !keepUnknownOwner && Date.now() - s.mtimeMs > 10_000 : !isAlive(s.pid);

/** Inspect a live lock without taking or cleaning it up. */
export function lockOwner(path: string): Pick<Seen, 'pid' | 'token' | 'details'> | null {
  const seen = inspect(path);
  return seen !== null && !dead(seen) ? { pid: seen.pid, token: seen.token, details: seen.details } : null;
}

export const lockHeld = (path: string): boolean => lockOwner(path) !== null;

const unique = (path: string, kind: string) => `${path}.${String(process.pid)}.${randomBytes(6).toString('hex')}.${kind}`;

/** Creates `path` holding this process's pid and `token`; false when it exists. */
function create(path: string, token: string, details = ''): boolean {
  const tmp = unique(path, 'tmp');
  writeFileSync(tmp, `${String(process.pid)} ${token}${details === '' ? '' : ' ' + details}\n`);
  try {
    linkSync(tmp, path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Removes `path` only if it is still the file `seen` describes; puts back anything else it moved. */
function removeIfSame(path: string, seen: Seen): void {
  const aside = unique(path, 'stale');
  try {
    renameSync(path, aside);
  } catch {
    return;
  }
  const moved = inspect(aside);
  if (moved !== null && moved.ino !== seen.ino) {
    try {
      linkSync(aside, path);
    } catch {
      // Something new is at `path` already; the file moved aside held a guard, not a lock.
    }
  }
  rmSync(aside, { force: true });
}

let pendingDetails = '';

/** Locks `run` takes while it runs are written with `details`; for a caller whose lock calls must keep their arguments. */
export function withLockDetails<T>(details: string, run: () => T): T {
  const before = pendingDetails;
  pendingDetails = details;
  try {
    return run();
  } finally {
    pendingDetails = before;
  }
}

/** One attempt: the lock, or the pid that holds it. */
export function tryLock(path: string, { keepUnknownOwner = false, details = pendingDetails } = {}): Lock {
  mkdirSync(dirname(path), { recursive: true });
  const token = randomBytes(8).toString('hex');
  const held = (): Lock => ({
    ok: true,
    update: (details) => {
      const seen = inspect(path);
      if (seen?.pid !== process.pid || seen.token !== token) return;
      // Preserve the live owner header atomically: a waiter always sees a held lock during updates.
      replaceFileSync(path, `${process.pid} ${token} ${details}\n`, 0o600);
    },
    release: () => {
      if (inspect(path)?.token === token) rmSync(path, { force: true });
    },
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    if (create(path, token, details)) return held();
    const seen = inspect(path);
    if (seen === null) continue;
    if (!dead(seen, keepUnknownOwner)) return { ok: false, holder: seen.pid };
    const guard = `${path}.takeover`;
    const guardToken = randomBytes(8).toString('hex');
    if (!create(guard, guardToken)) {
      const g = inspect(guard);
      if (g !== null && dead(g)) removeIfSame(guard, g);
      return { ok: false, holder: seen.pid };
    }
    try {
      // Under the guard: a lock whose owner is dead stays as it is until the guard holder removes it.
      const again = inspect(path);
      if (again !== null && dead(again, keepUnknownOwner)) rmSync(path, { force: true });
    } finally {
      if (inspect(guard)?.token === guardToken) rmSync(guard, { force: true });
    }
  }
  return { ok: false, holder: inspect(path)?.pid ?? null };
}

/** Waits for the lock, polling, up to `timeoutMs`. */
export async function waitForLock(path: string, timeoutMs: number, signal?: AbortSignal): Promise<Lock> {
  const until = Date.now() + timeoutMs;
  const details = pendingDetails; // every attempt names the caller, not only the first (withLockDetails ends before the second)
  for (;;) {
    const l = tryLock(path, { details });
    const remaining = until - Date.now();
    if (l.ok || remaining <= 0 || signal?.aborted) return l;
    await new Promise((done) => setTimeout(done, Math.min(100, remaining)));
  }
}

/** waitForLock, for callers that cannot await: the thread sleeps between attempts. */
export function waitForLockSync(path: string, timeoutMs: number): Lock {
  const until = Date.now() + timeoutMs;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const l = tryLock(path);
    if (l.ok || Date.now() >= until) return l;
    Atomics.wait(nap, 0, 0, 50);
  }
}
