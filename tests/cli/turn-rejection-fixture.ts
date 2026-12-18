import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import type { Request } from './ordered-turn-fixture';
import { testRunClock, waitFor } from './stage-selection-fixture';

export const TURN_REJECTION = 'could not verify the test turn after 3 attempts';
export const TURN_PROBLEM = 'the test command gave no results: ' + TURN_REJECTION;

/** Remove the held record at the load sample immediately before the launch ownership check. */
export function rejectLaunchTurns(repo: string, reject: (count: number) => boolean, load = [0, 0, 0]) {
  const git = join(fs.realpathSync(repo), '.git');
  const request = join(git, 'spec-test-requests', String(process.pid));
  const held = join(git, 'spec-test-runs', String(process.pid));
  const requests: { request: Request; at: number }[] = [];
  const rejections: { id: string; at: number }[] = [];
  const restoreClock = testRunClock();
  const rename = fs.renameSync;
  const publisher = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    rename(from, to);
    if (to === request) {
      requests.push({ request: JSON.parse(fs.readFileSync(request, 'utf8')) as Request, at: performance.now() });
    }
  });
  const samples = vi.spyOn(os, 'loadavg').mockImplementation(() => {
    if (fs.existsSync(held) && reject(rejections.length)) {
      const id = fs.readFileSync(held + '.acquisition', 'utf8');
      rejections.push({ id, at: performance.now() });
      fs.rmSync(held);
    }
    return load;
  });
  syncBuiltinESMExports();
  return {
    request, held, requests, rejections,
    restore() {
      publisher.mockRestore();
      samples.mockRestore();
      restoreClock();
    },
  };
}

export async function withRejectedLaunches<T extends { stdout: string; stderr: string }>(
  repo: string, run: () => Promise<T>, armed = () => true,
): Promise<T> {
  // Let a fourth launch through on the old code so the test reports its failure without spinning.
  const turns = rejectLaunchTurns(repo, (count) => count < 3 && armed());
  try {
    let completed: T | undefined;
    const running = run().then((out) => { completed = out; return out; });
    await waitFor(() => turns.rejections.length > 0 || completed !== undefined, running, 'the run reached the launch check or finished');
    expect(turns.rejections.length, completed ? completed.stdout + '\n' + completed.stderr : undefined).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(300);
    const out = await running;
    expect(turns.rejections).toHaveLength(3);
    return out;
  } finally {
    turns.restore();
  }
}
