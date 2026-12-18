// `spec stats` (PIP-020): reads tickets and pending refusals and prints the measures; changes nothing.
import { join } from 'node:path';
import { PATTERNS } from '../core/ids';
import type { Ticket } from '../core/model';
import type { StageRole } from '../core/schemas';
import { buildStats, renderStats } from '../core/stats';
import { pendingReportRefusals } from '../io/report-store';
import { completionMergeTimes } from '../io/stats-history';
import { ticketGitState } from '../io/ticket-git';
import type { Workspace } from '../io/workspace';
import { type Args, USAGE } from './args';
import { type Out, json, ok, usageError } from './output';
import { unknownTicket } from './tickets';

/** True when `text` is a real day written YYYY-MM-DD. */
export function isRealDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Refusals live in the running stage's checkout; attribution uses the same ticket snapshot as its history. */
export function pendingAttempts(ws: Workspace): (ticket: Ticket, role: StageRole) => number | null {
  let state = ws.store.dirRel === null || ws.ticketsInRepo ? ws.ticketGit : null;
  return (ticket, role) => {
    state ??= ticketGitState(ws.projectRoot, null, ws.config?.baseBranch ?? 'main');
    const worktree = state.worktrees.get(ticket.id);
    if (worktree === undefined && state.branches.has(ticket.id)) return null;
    const project = worktree === undefined ? ws.projectRoot : join(worktree, state.prefix);
    return pendingReportRefusals(project, ticket, role);
  };
}

/** The UTC day, as YYYY-MM-DD, a history entry's `at` was recorded on. */
function dayOf(at: string): string {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? at.slice(0, 10) : new Date(ms).toISOString().slice(0, 10);
}

function measureMerge(ticket: Ticket, mergedAt: number | undefined) {
  if (mergedAt === undefined) return undefined;
  const first = ticket.data.history[0];
  const start = first?.duration_s === undefined ? NaN : Date.parse(first.at) - first.duration_s * 1000;
  const elapsed = mergedAt - start;
  return {
    day: new Date(mergedAt).toISOString().slice(0, 10),
    leadTime: Number.isFinite(elapsed) && elapsed >= 0 ? Math.floor(elapsed / 1000) : null,
  };
}

export function cmdStats(ws: Workspace, args: Args): Out {
  const { tickets } = ws.allTickets();
  for (const id of args.positionals) if (!PATTERNS.ticket.test(id) || !tickets.some((t) => t.id === id)) return unknownTicket(ws, id);
  const since = args.since;
  if (since !== null && !isRealDay(since)) return usageError(`--since is a date as YYYY-MM-DD, not ${since}`, USAGE);
  const merges = completionMergeTimes(ws.projectRoot, ws.config?.baseBranch ?? 'main');
  const result = buildStats(ws.spec.version, tickets, args.positionals,
    since === null ? null : (firstAt) => dayOf(firstAt) >= since, pendingAttempts(ws),
    (ticket) => measureMerge(ticket, merges.get(ticket.id)));
  return args.format === 'json' ? json(result) : ok(renderStats(result));
}
