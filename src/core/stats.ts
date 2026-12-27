// `spec stats` (PIP-020): ticket history, questions and running-stage refusal counts.
import { MAX_BOUNCES } from './finish-report';
import { compareIds, compareStrings } from './ids';
import type { Ticket } from './model';
import { laneOf, ordinaryHistory, uncoveredForDocs } from './pipeline';
import { terminalLine } from './test-report';
import { FINDING_CLASSES, readBriefMeasure, readStageWaits, ROLES, type Role, type TicketType } from './schemas';

type Verdict = 'approve' | 'changes';

/** How many rounds one review took to approve, over the tickets it approved. */
export interface RoundStats {
  readonly approved: number;
  readonly meanRounds: number | null;
  readonly firstRound: number | null;
}

export interface RunningStageStats {
  readonly role: Role;
  readonly attempts: number | null;
  readonly limit: typeof MAX_BOUNCES;
}

export interface TicketStats {
  readonly id: string;
  readonly type: TicketType;
  readonly stages: number;
  readonly duration_s: number | null;
  readonly timed: number;
  readonly lead_time_s: number | null;
  readonly minimum: number;
  readonly rounds: Readonly<Record<string, number>>;
  readonly blocked: number;
  readonly reopened: number;
  readonly refusals: number;
  readonly answered: number;
  readonly flaky: number;
  readonly specReview: readonly Verdict[];
  readonly review: readonly Verdict[];
  readonly findings: Readonly<Record<string, number>>;
  readonly running: RunningStageStats | null;
}

export interface RoleStats {
  readonly role: Role;
  readonly stages: number;
  readonly duration_s: number | null;
  readonly median_s: number | null;
  readonly timed: number;
  readonly cost_usd: number | null;
  readonly costed: number;
}

export interface StatsTotals {
  readonly tickets: number;
  readonly stages: number;
  readonly minimum: number;
  readonly blocked: number;
  readonly reopened: number;
  readonly refusals: number;
  readonly answered: number;
  readonly specReview: RoundStats;
  readonly review: RoundStats;
  readonly findings: Readonly<Record<string, number>>;
}

export interface BriefStatsRow {
  readonly ticket: string;
  readonly entry: number;
  readonly role: Role;
  readonly tokens: number;
  readonly budget: number;
}

export interface BriefStats {
  readonly stages: readonly BriefStatsRow[];
  readonly overByTicket: Readonly<Record<string, number>>;
  readonly overByRole: Readonly<Partial<Record<Role, number>>>;
}

export interface WaitStats {
  readonly reason: string;
  readonly stages: number;
  readonly duration_s: number;
}

export interface StatsResult {
  readonly spec: string;
  readonly tickets: readonly TicketStats[];
  readonly totals: StatsTotals;
  readonly roles: readonly RoleStats[];
  readonly briefs?: BriefStats;
  readonly waits?: readonly WaitStats[];
  readonly mergesByDay: Readonly<Record<string, number>>;
  readonly flakyTests: Readonly<Record<string, number>>;
}

export const UNCLASSIFIED = 'unclassified';
/** The keys of a findings count, in the order they are shown. */
const FINDING_KEYS: readonly string[] = [...FINDING_CLASSES, UNCLASSIFIED];

const MINIMUM: Readonly<Record<TicketType, number>> = { proposal: 5, bug: 3, task: 2 };

/** A findings count with its keys in class order, leaving out the classes with none. */
function ordered(counts: ReadonlyMap<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of FINDING_KEYS) {
    const n = counts.get(key);
    if (n !== undefined && n > 0) out[key] = n;
  }
  return out;
}

function sumCounts(parts: readonly Readonly<Record<string, number>>[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const part of parts) for (const [key, n] of Object.entries(part)) counts.set(key, (counts.get(key) ?? 0) + n);
  return ordered(counts);
}

/** The fewest stages the ticket's type needs: its lane's stages for a proposal still in a light lane, 4 for a proposal recorded before the spec review existed (PIP-020/R2). */
function minimumOf(ticket: Ticket): number {
  const { type, lane } = ticket.data;
  const running = laneOf(type, lane, ticket.data.history);
  const history = ordinaryHistory(ticket.data.history);
  const review = history.findLast((h) => h.reviewRequired !== undefined)?.reviewRequired === false ? 0 : 1;
  if (running === 'docs') return ticket.data.status === 'done' && uncoveredForDocs(ticket.data)?.length === 0 ? 2 : 3;
  if (running === 'tests') return ticket.data.status === 'done' && history.at(-1)?.role === 'tester' ? 2 : 3;
  if (running === 'build') return 3 + review;
  // A proposal that left its light lane runs the full order, whatever its tester stage did first; the rule of 4 is for legacy histories only.
  if (type === 'proposal' && history.some((h) => h.lane === 'full')) return MINIMUM[type] - 1 + review;
  const ran = (role: Role) => history.some((h) => h.role === role && h.result !== 'reopened');
  if (type === 'proposal' && history.some((h) => h.role === 'tester' && h.result === 'done') && !ran('spec-review')) return 3 + review;
  return MINIMUM[type] - 1 + review;
}

type PendingRefusals = (ticket: Ticket, role: Role) => number | null;
type MeasureMerge = (ticket: Ticket) => { day: string; leadTime: number | null } | undefined;

function flakyNames(ticket: Ticket): string[] {
  return ticket.data.history.flatMap(({ result, flakyTests }) =>
    result !== 'reopened' && Array.isArray(flakyTests) && flakyTests.every((name: unknown) => typeof name === 'string') ? flakyTests : []);
}

const runningRole = (ticket: Ticket): Role | null => ticket.data.status === 'in_progress' ? ticket.data.stage : null;

export function ticketStats(ticket: Ticket, pending: PendingRefusals, leadTime: number | null = null): TicketStats {
  const { history, questions } = ticket.data;
  const role = runningRole(ticket);
  const running: RunningStageStats | null = role === null ? null : { role, attempts: pending(ticket, role), limit: MAX_BOUNCES };
  const stages = history.filter((h) => h.result !== 'reopened');
  const timedStages = stages.filter((h) => h.duration_s !== undefined);
  const duration_s = timedStages.length === 0 ? null : timedStages.reduce((sum, h) => sum + (h.duration_s ?? 0), 0);
  const rounds: Record<string, number> = {};
  for (const role of ROLES) {
    const n = stages.filter((h) => h.role === role).length;
    if (n > 0) rounds[role] = n;
  }
  const verdicts = (role: Role): Verdict[] => history.filter((h) => h.role === role && h.verdict !== null).map((h) => h.verdict as Verdict);
  const counts = new Map<string, number>();
  for (const h of history) {
    if (h.role !== 'reviewer' && h.role !== 'spec-review') continue;
    for (const f of h.findings ?? []) {
      const cls = typeof f.class === 'string' && (FINDING_CLASSES as readonly string[]).includes(f.class) ? f.class : UNCLASSIFIED;
      counts.set(cls, (counts.get(cls) ?? 0) + 1);
    }
  }
  return {
    id: ticket.id,
    type: ticket.data.type,
    stages: stages.length,
    duration_s,
    timed: timedStages.length,
    lead_time_s: leadTime,
    minimum: minimumOf(ticket),
    rounds,
    blocked: history.filter((h) => h.result === 'blocked').length,
    reopened: history.length - stages.length,
    refusals: history.reduce((sum, h) => sum + (h.refusals ?? 0), running?.attempts ?? 0),
    answered: questions.filter((q) => q.answer !== null).length,
    flaky: flakyNames(ticket).length,
    specReview: verdicts('spec-review'),
    review: verdicts('reviewer'),
    findings: ordered(counts),
    running,
  };
}

/** Rounds over the tickets whose latest verdict is approve: every verdict is a round (PIP-020/R5). */
export function roundStats(sequences: readonly (readonly Verdict[])[]): RoundStats {
  const approved = sequences.filter((s) => s.at(-1) === 'approve');
  if (approved.length === 0) return { approved: 0, meanRounds: null, firstRound: null };
  const total = approved.reduce((sum, s) => sum + s.length, 0);
  return { approved: approved.length, meanRounds: total / approved.length, firstRound: approved.filter((s) => s.length === 1).length / approved.length };
}

export function totalsOf(rows: readonly TicketStats[]): StatsTotals {
  const sum = (pick: (row: TicketStats) => number) => rows.reduce((n, row) => n + pick(row), 0);
  return {
    tickets: rows.length,
    stages: sum((r) => r.stages),
    minimum: sum((r) => r.minimum),
    blocked: sum((r) => r.blocked),
    reopened: sum((r) => r.reopened),
    refusals: sum((r) => r.refusals),
    answered: sum((r) => r.answered),
    specReview: roundStats(rows.map((r) => r.specReview)),
    review: roundStats(rows.map((r) => r.review)),
    findings: sumCounts(rows.map((r) => r.findings)),
  };
}

function roleStatsOf(tickets: readonly Ticket[]): RoleStats[] {
  return ROLES.flatMap((role) => {
    const stages = tickets.flatMap((ticket) => ticket.data.history.filter((entry) => entry.role === role && entry.result !== 'reopened'));
    if (stages.length === 0) return [];
    const durations = stages.flatMap((entry) => entry.duration_s === undefined ? [] : [entry.duration_s]);
    const costs = stages.flatMap((entry) => entry.cost_usd === undefined ? [] : [entry.cost_usd]);
    const sortedDurations = [...durations].sort((a, b) => a - b);
    const middle = Math.floor(sortedDurations.length / 2);
    const median_s = sortedDurations.length === 0
      ? null
      : sortedDurations.length % 2 === 1
        ? sortedDurations[middle] ?? null
        : Math.floor(((sortedDurations[middle - 1] ?? 0) + (sortedDurations[middle] ?? 0)) / 2);
    return [{
      role,
      stages: stages.length,
      duration_s: durations.length === 0 ? null : durations.reduce((sum, value) => sum + value, 0),
      median_s,
      timed: durations.length,
      cost_usd: costs.length === 0 ? null : costs.reduce((sum, value) => sum + value, 0),
      costed: costs.length,
    }];
  });
}

function briefStatsOf(tickets: readonly Ticket[]): BriefStats | undefined {
  const stages: BriefStatsRow[] = [];
  const overByTicket: Record<string, number> = {};
  const overByRole: Partial<Record<Role, number>> = {};
  for (const ticket of tickets) {
    for (const [index, stage] of ticket.data.history.entries()) {
      if (stage.result === 'reopened') continue;
      const brief = readBriefMeasure(stage.brief);
      if (brief === undefined) continue;
      stages.push({ ticket: ticket.id, entry: index + 1, role: stage.role, ...brief });
      const over = brief.tokens > brief.budget ? 1 : 0;
      overByTicket[ticket.id] = (overByTicket[ticket.id] ?? 0) + over;
      overByRole[stage.role] = (overByRole[stage.role] ?? 0) + over;
    }
  }
  if (stages.length === 0) return undefined;
  stages.sort((a, b) => b.tokens - a.tokens || compareIds(a.ticket, b.ticket) || a.entry - b.entry);
  return { stages, overByTicket, overByRole };
}

/** PIP-064/R4: one row per reason, longest time first, then by name. */
function waitStatsOf(tickets: readonly Ticket[]): WaitStats[] {
  const rows = new Map<string, WaitStats>();
  for (const { result, waits } of tickets.flatMap((ticket) => ticket.data.history)) {
    if (result === 'reopened') continue;
    for (const [reason, time] of readStageWaits(waits)) {
      const row = rows.get(reason);
      rows.set(reason, { reason, stages: (row?.stages ?? 0) + 1, duration_s: (row?.duration_s ?? 0) + time });
    }
  }
  return [...rows.values()].sort((a, b) => b.duration_s - a.duration_s || compareStrings(a.reason, b.reason));
}

/**
 * The tickets to measure: `ids` (even with an empty history), else every ticket with history or a running stage;
 * then, with `since`, only those whose first entry's `at` it accepts (the caller reads the clock-free
 * UTC day rule). In ID order.
 */
export function buildStats(
  spec: string, tickets: readonly Ticket[], ids: readonly string[], since: ((firstAt: string) => boolean) | null,
  pending: PendingRefusals, measureMerge: MeasureMerge = () => undefined,
): StatsResult {
  const chosen = ids.length > 0 ? tickets.filter((t) => ids.includes(t.id)) : tickets.filter((t) => t.data.history.length > 0 || runningRole(t) !== null);
  const kept = since === null ? chosen : chosen.filter((t) => {
    const first = t.data.history[0];
    return first !== undefined && since(first.at);
  });
  const orderedTickets = [...kept].sort((a, b) => compareIds(a.id, b.id));
  const mergesByDay = new Map<string, number>();
  const flaky = new Map<string, number>();
  const rows = orderedTickets.map((ticket) => {
    const merge = measureMerge(ticket);
    if (merge !== undefined) {
      mergesByDay.set(merge.day, (mergesByDay.get(merge.day) ?? 0) + 1);
    }
    for (const name of flakyNames(ticket)) flaky.set(name, (flaky.get(name) ?? 0) + 1);
    return ticketStats(ticket, pending, merge?.leadTime);
  });
  const briefs = briefStatsOf(orderedTickets);
  const waits = waitStatsOf(orderedTickets);
  return { spec, tickets: rows, totals: totalsOf(rows), roles: roleStatsOf(orderedTickets),
    ...(briefs === undefined ? {} : { briefs }), ...(waits.length === 0 ? {} : { waits }), mergesByDay: Object.fromEntries(mergesByDay), flakyTests: Object.fromEntries(flaky) };
}

const cell = (n: number) => String(n);
const verdictsCell = (v: readonly Verdict[]) => (v.length === 0 ? '-' : v.join(', '));
export const countsText = (counts: Readonly<Record<string, number>>): string => {
  const parts = Object.entries(counts).map(([key, n]) => `${key} ${n}`);
  return parts.length === 0 ? '' : parts.join(', ');
};

function roundsLine(label: string, r: RoundStats): string {
  if (r.meanRounds === null || r.firstRound === null) return `${label}: no ticket approved yet`;
  return `${label}: ${r.meanRounds.toFixed(1)} rounds to approve, ${Math.round(r.firstRound * 100)}% approved in one round (${r.approved} ${r.approved === 1 ? 'ticket' : 'tickets'})`;
}

const COLUMNS = ['ticket', 'stages', 'time', 'timed', 'lead time', 'blocked', 'reopened', 'refused', 'answered', 'spec review', 'review', 'findings', 'flaky', 'running'] as const;
const NUMERIC = new Set(['stages', 'timed', 'blocked', 'reopened', 'refused', 'flaky', 'answered']);
const ROLE_COLUMNS = ['role', 'stages', 'time', 'median', 'timed', 'cost', 'costed'] as const;
const ROLE_NUMERIC = new Set(['stages', 'timed', 'costed', 'cost']);
const BRIEF_COLUMNS = ['ticket', 'entry', 'role', 'tokens', 'budget'] as const;
const BRIEF_NUMERIC = new Set(['entry', 'tokens', 'budget']);
const WAIT_COLUMNS = ['reason', 'stages', 'time'] as const;
const WAIT_NUMERIC = new Set(['stages']);

function durationText(seconds: number | null): string {
  if (seconds === null) return '-';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

/** Round a number's shortest decimal representation to cents, with halfway values up. */
function costText(value: number): string {
  if (!Number.isFinite(value)) return `$${String(value)}`;
  const [coefficient = '0', exponentText] = value.toString().toLowerCase().split('e');
  const exponent = Number(exponentText ?? 0);
  const [whole = '0', fraction = ''] = coefficient.split('.');
  const digits = BigInt(`${whole}${fraction}` || '0');
  const decimalPlaces = fraction.length - exponent;
  let cents: bigint;
  if (decimalPlaces <= 2) {
    cents = digits * 10n ** BigInt(2 - decimalPlaces);
  } else {
    const divisor = 10n ** BigInt(decimalPlaces - 2);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    cents = quotient + (remainder * 2n >= divisor ? 1n : 0n);
  }
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function renderTable(columns: readonly string[], rows: readonly (readonly string[])[], numeric: ReadonlySet<string>): string {
  const widths = columns.map((name, i) => Math.max(name.length, ...rows.map((row) => row[i]?.length ?? 0)));
  const line = (cells: readonly string[]) => cells
    .map((text, i) => (numeric.has(columns[i] ?? '') ? text.padStart(widths[i] ?? 0) : text.padEnd(widths[i] ?? 0)))
    .join('  ')
    .trimEnd();
  return [line(columns), ...rows.map(line)].join('\n');
}

function roleRows(roles: readonly RoleStats[]): string {
  const rows = roles.map((role) => [
    role.role,
    cell(role.stages),
    durationText(role.duration_s),
    durationText(role.median_s),
    `${role.timed}/${role.stages}`,
    role.cost_usd === null ? '-' : costText(role.cost_usd),
    `${role.costed}/${role.stages}`,
  ]);
  return renderTable(ROLE_COLUMNS, rows, ROLE_NUMERIC);
}

function renderBriefStats({ stages, overByTicket, overByRole }: BriefStats): string {
  const ticketCounts = new Map<string, number>();
  const roleCounts = new Map<Role, number>();
  const rows = stages.map(({ ticket, entry, role, tokens, budget }) => {
    ticketCounts.set(ticket, (ticketCounts.get(ticket) ?? 0) + 1);
    roleCounts.set(role, (roleCounts.get(role) ?? 0) + 1);
    return [ticket, cell(entry), role, cell(tokens), cell(budget)];
  });
  const tickets = [...ticketCounts.keys()].sort(compareIds);
  const byTicket = tickets.map((ticket) => `${ticket} ${overByTicket[ticket]}/${ticketCounts.get(ticket)}`).join(', ');
  const byRole = ROLES.filter((role) => roleCounts.has(role)).map((role) => `${role} ${overByRole[role]}/${roleCounts.get(role)}`).join(', ');
  return `\nbriefs:\n${renderTable(BRIEF_COLUMNS, rows, BRIEF_NUMERIC)}\nover budget by ticket: ${byTicket}\nover budget by role: ${byRole}\n`;
}

const renderWaitStats = (waits: readonly WaitStats[]): string => `\nwaits:\n${renderTable(WAIT_COLUMNS,
  waits.map(({ reason, stages, duration_s }) => [reason, cell(stages), durationText(duration_s)]), WAIT_NUMERIC)}\n`;

function runningText(running: RunningStageStats | null): string {
  return running === null ? '-' : `${running.role} ${running.attempts ?? '?'}/${running.limit}`;
}

function codePointOrder(a: string, b: string): number {
  const right = b[Symbol.iterator]();
  for (const char of a) {
    const next = right.next();
    if (next.done) return 1;
    const difference = (char.codePointAt(0) ?? 0) - (next.value.codePointAt(0) ?? 0);
    if (difference) return difference;
  }
  return right.next().done ? 0 : -1;
}

/** The text output: a table with one row per ticket, then totals, role measures and observed flakes. */
export function renderStats(result: StatsResult): string {
  if (result.tickets.length === 0) return 'no tickets with a recorded stage\n';
  const rows = result.tickets.map((t) => [
    t.id, `${t.stages}/${t.minimum}`, durationText(t.duration_s), `${t.timed}/${t.stages}`, durationText(t.lead_time_s),
    cell(t.blocked), cell(t.reopened), cell(t.refusals), cell(t.answered), verdictsCell(t.specReview),
    verdictsCell(t.review), countsText(t.findings) || '-', cell(t.flaky), runningText(t.running),
  ]);
  const table = renderTable(COLUMNS, rows, NUMERIC);
  const t = result.totals;
  const totals = [
    `total: ${t.tickets} tickets, ${t.stages} stages for a minimum of ${t.minimum}, ${t.blocked} blocked, ${t.reopened} reopened, ${t.refusals} refused, ${t.answered} answered`,
    roundsLine('spec review', t.specReview),
    roundsLine('review', t.review),
    `findings: ${countsText(t.findings) || 'none'}`,
  ];
  const flakes = Object.entries(result.flakyTests).sort(([a, x], [b, y]) => y - x || codePointOrder(a, b));
  const mergeDays = Object.keys(result.mergesByDay).sort();
  return `${table}\n\n${totals.join('\n')}${result.roles.length === 0 ? '' : `\n\n${roleRows(result.roles)}`}\n`
    + (result.briefs === undefined ? '' : renderBriefStats(result.briefs))
    + (result.waits === undefined ? '' : renderWaitStats(result.waits))
    + (mergeDays.length === 0 ? '' : '\nmerges per day:\n' + mergeDays.map((day) => `${day} ${result.mergesByDay[day]}\n`).join(''))
    + (flakes.length === 0 ? '' : '\nflaky tests:\n' + flakes.map(([name, count]) => `${count} ${terminalLine(name)}\n`).join(''));
}
