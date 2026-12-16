import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import * as locks from '../../src/io/lock';

export function barrier<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** Pause the first admission attempt with its per-ticket lock held. Bound old per-ticket waits
 * to one real attempt, and report any such wait so the test cannot mistake it for a fast refusal. */
export async function raceAtAdmission<T, U>(
  repo: string, id: string, start: () => Promise<T>, contend: () => Promise<U>,
) {
  const root = realpathSync(repo);
  const repoLock = join(root, '.git/spec/start.lock');
  const ticketLock = join(root, '.git/spec/start', id + '.lock');
  const reached = barrier<boolean>();
  const resume = barrier();
  let paused = false;
  let busyWaits = 0;
  const wait = locks.waitForLock;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (path, ms) => {
    if (path === repoLock && !paused) {
      paused = true;
      reached.resolve(locks.lockHeld(ticketLock));
      await resume.promise;
    }
    if (path === ticketLock && paused) {
      busyWaits++;
      return wait(path, 0);
    }
    return wait(path, ms);
  });
  const first = start();
  try {
    expect(await Promise.race([reached.promise, first.then(() => 'returned before admission')])).toBe(true);
    const second = await contend();
    expect(locks.lockHeld(ticketLock)).toBe(true);
    resume.resolve();
    return { winner: await first, contender: second, busyWaits };
  } finally {
    resume.resolve();
    await Promise.allSettled([first]);
    spy.mockRestore();
  }
}
