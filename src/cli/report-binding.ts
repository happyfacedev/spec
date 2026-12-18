import fs from 'node:fs';
import type { Role } from '../core/schemas';
import { resolveCommit } from '../io/git';
import { ticketBranch } from '../io/ticket-git';
import type { StageStartRecord } from '../io/ticket-state';

export interface ReportBindingRefusal {
  readonly problem: string;
  readonly remedy: string;
}

/** PIP-053 checks metadata on the submitted path (following symlinks) and the live ticket ref. */
export function reportBinding(
  root: string, ticket: string, role: Role, file: string, start: StageStartRecord | null, now: string,
): ReportBindingRefusal | null {
  const restart = `Run spec next ${ticket} --restart.`;
  const started = Date.parse(start?.started ?? '');
  const clock = Date.parse(now);
  let modified = Number.NaN;
  try {
    modified = fs.statSync(file).mtimeMs;
  } catch {
    // The report bytes may be readable even when its modification time is unavailable.
  }
  const startKnown = Number.isFinite(started);
  const fileDate = new Date(modified);
  const fileKnown = Number.isFinite(fileDate.getTime());
  if (!startKnown || !fileKnown || !Number.isFinite(clock) || modified <= started || modified > clock + 2_000) {
    const fileTime = fileKnown ? fileDate.toISOString() : 'unavailable';
    const startTime = startKnown ? start?.started : 'unavailable';
    return {
      problem: `report file ${file} has modification time ${fileTime}; stage start time is ${startTime}. The file must be newer than the stage start and no more than two seconds ahead of the CLI clock.`,
      remedy: startKnown ? 'Write the report again for the current stage.' : restart,
    };
  }
  if (role !== 'reviewer' && role !== 'spec-review') return null;
  const startingTip = start?.ticketTip;
  const liveTip = resolveCommit(root, `refs/heads/${ticketBranch(ticket)}`);
  if (startingTip !== undefined && startingTip === liveTip) return null;
  return {
    problem: `${ticket} review start tip: ${startingTip ?? 'unavailable'}; live ticket tip: ${liveTip ?? 'unavailable'}. Both tips must match to record the review.`,
    remedy: restart,
  };
}
