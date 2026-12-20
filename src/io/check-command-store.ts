import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { commonDir, mergeBase } from './git';
import { snapshotTree } from './test-run-store';

export interface StageCheckCache {
  readonly specRoot: string;
  readonly ticket: string;
  readonly baseCommit: string;
  readonly config: string;
  readonly reuse: boolean;
  readonly ticketsDir?: string;
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex');

/** A finished success is useful only for the same stage inputs. Missing or unreadable cache data is a miss. */
export function withKeptCheck<Result extends { status: number | null; error?: Error }>(
  root: string, slot: number, command: string, scope: 'legacy' | 'all' | 'protocol' | 'intent', base: string | null, cache: StageCheckCache | undefined, run: () => Result,
): Result | null {
  if (!cache) return run();
  const dir = commonDir(root);
  if (!dir) return run();
  const spec = resolve(cache.specRoot);
  const effectiveBase = scope === 'legacy' ? process.env.SPEC_CHECK_BASE ?? null : base;
  const file = join(dir, 'spec', 'check-runs', hash(JSON.stringify([spec, cache.ticket, slot])) + '.json');
  const context = () => {
    try {
      if (scope !== 'legacy' && (base === null || mergeBase(root, cache.baseCommit, 'HEAD') !== base)) return null;
      const snapshot = snapshotTree(root, cache.ticketsDir);
      if (snapshot === null) return null;
      const local = join(spec, 'config.local.json');
      return JSON.stringify({
        finished: true, root: resolve(root), spec, ticket: cache.ticket, slot, command, scope, base: effectiveBase,
        tree: snapshot.tree, excludedTickets: snapshot.excludedTickets,
        config: hash(JSON.stringify([cache.config, readFileSync(join(spec, 'config.json'), 'utf8'), existsSync(local) ? readFileSync(local, 'utf8') : null])),
      });
    } catch {
      return null;
    }
  };
  const before = context();
  if (before !== null && cache.reuse) {
    try {
      if (readFileSync(file, 'utf8') === before) return null;
    } catch {
      // Run it again.
    }
  }
  forget(file);
  const result = run();
  if (before !== null && result.status === 0 && result.error === undefined && context() === before) keep(file, before);
  else forget(file);
  return result;
}

function forget(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    // The local cache must not prevent a fresh check.
  }
}

function keep(file: string, value: string): void {
  const pending = file + '.' + randomUUID();
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(pending, value, { flag: 'wx' });
    renameSync(pending, file);
  } catch {
    forget(pending);
  }
}
