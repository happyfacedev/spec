import { PATTERNS } from '../core/ids';
import { terminalLine } from '../core/test-report';
import { lockOwner, tryLock, type Lock } from '../io/lock';

const MINUTE = 60_000;
const DEFAULT_WAIT = 30 * MINUTE;
const phases = ['preparing', 'generated-files check', 'lint', 'check', 'tests', 'publishing', 'cleanup', 'afterMerge'] as const;
type Phase = typeof phases[number];

interface Progress {
  ticket: string;
  acquired: string;
  phase: Phase;
  since: string;
  check?: string;
}

type Write = (text: string) => void;

export const mergeLine = terminalLine;

const seconds = (ms: number) => Math.max(0, Math.floor(ms / 1000));
const phaseLabel = (record: Progress) => record.phase === 'check' ? `check: ${record.check ?? ''}` : record.phase;

function readProgress(owner: NonNullable<ReturnType<typeof lockOwner>>): Progress | null {
  if (!owner.token || owner.pid === null || !owner.details) return null;
  try {
    const p = JSON.parse(owner.details) as Partial<Progress> | null;
    const iso = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value))
      && new Date(value).toISOString() === value;
    if (!p || typeof p.ticket !== 'string' || !PATTERNS.ticket.test(p.ticket)
      || !p.phase || !phases.includes(p.phase) || !iso(p.acquired) || !iso(p.since) || !p.acquired || !p.since
      || p.since < p.acquired
      || (p.phase === 'check' ? typeof p.check !== 'string' || p.check === '' || mergeLine(p.check) !== p.check : p.check !== undefined)) return null;
    return p as Progress;
  } catch {
    return null;
  }
}

export function mergeStatus(lock: string): string {
  const owner = lockOwner(lock);
  if (!owner) return 'no merge running';
  const p = readProgress(owner);
  return p ? `merge running: ${p.ticket}, ${phaseLabel(p)} since ${p.since}` : 'merge running: ticket, step and start time unknown';
}

export async function acquireMergeLock(
  path: string, id: string, ms: string | undefined, write: Write, retry = `spec merge ${id}`,
): Promise<Extract<Lock, { ok: true }> | string> {
  const value = ms !== undefined && /^\d+$/.test(ms) ? Number(ms) : 0;
  const wait = value > 0 && value < DEFAULT_WAIT ? value : DEFAULT_WAIT;
  const began = Date.now();
  let notice = began + MINUTE;
  for (;;) {
    const lock = tryLock(path);
    if (lock.ok) return lock;
    const now = Date.now();
    if (now >= notice || now >= began + wait) {
      const owner = lockOwner(path);
      const record = owner ? readProgress(owner) : null;
      const ticket = record?.ticket ?? 'unknown';
      if (now >= notice) {
        const duration = record ? `${seconds(now - Date.parse(record.acquired))}s` : 'unknown duration';
        write(`${id}: waiting for merge lock held by ${ticket} (${duration})\n`);
        notice = began + (Math.floor((now - began) / MINUTE) + 1) * MINUTE;
      }
      if (now >= began + wait) {
        return `another merge (${ticket}, pid ${owner?.pid ?? 'unknown'}) held the lock for at least ${wait === DEFAULT_WAIT ? '30 minutes' : `${wait} ms`}; run ${retry} again`;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000, notice - now, began + wait - now)));
  }
}

export function mergeProgress(lock: Extract<Lock, { ok: true }>, ticket: string, write: Write) {
  const acquired = new Date().toISOString();
  const start = performance.now();
  let elapsed = 0;
  let since = acquired;
  return {
    step(phase: Phase, command?: string) {
      elapsed = Math.max(elapsed, performance.now() - start);
      const time = new Date().toISOString();
      if (time > since) since = time;
      const check = phase === 'check' && command !== undefined ? mergeLine(command) : undefined;
      const record: Progress = {
        ticket, phase, acquired, since,
        ...(check === undefined ? {} : { check }),
      };
      try {
        lock.update(JSON.stringify(record));
      } catch {
        // Progress is informational, not a gate.
      }
      if (phase === 'generated-files check' || phase === 'lint' || phase === 'check' || phase === 'tests') write(`[${seconds(elapsed)}s] ${ticket}: ${phaseLabel(record)}\n`);
    },
  };
}

export type MergeProgress = ReturnType<typeof mergeProgress>;
