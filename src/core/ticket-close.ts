// Close eligibility, the exact ticket edit, and what the close reports it kept.
import { isMap, isScalar, parseDocument, stringify } from 'yaml';
import type { Ticket } from './model';
import { absorptionEnd } from './ticket-absorption';

export type CloseReason = { key: 'absorbed_into' | 'resolved_by'; value: string };

/** A stash that the close kept or made. */
export interface KeptStash {
  name: string;
  /** Its place in `git stash list` when the close ran, such as "stash@{0}". */
  ref: string;
  /** Its stash commit, abbreviated. */
  commit: string;
}

/** What `spec ticket close --format json` prints. */
export interface CloseResult {
  ticket: string;
  absorbedInto?: string;
  resolvedBy?: string;
  hadAbsorbedTickets?: true;
  warning?: string;
  worktree: string | null;
  branch: string | null;
  tip: string | null;
  unmerged: number;
  stashes: KeptStash[];
  cleanup: string[];
}

/** What the caller read from git about the ticket's file on the base branch. */
export interface CloseFacts {
  readonly base: string;
  /** The ticket's file as committed at the tip of the base branch: null when the base has none, or it does not parse. */
  readonly baseCopy: Ticket | null;
  /** The ticket's file on the base branch has an uncommitted change, staged or not. */
  readonly uncommitted: boolean;
  /** Every ticket in the store, as read from its live copy. */
  readonly tickets: readonly Ticket[];
}

const ONLY = 'only open, blocked or in-progress tickets are closed';

/** A close can clear a running role, but never turn an inconsistent or final ticket into a close record. */
export function canClose({ data }: Ticket): boolean {
  if (data.absorbed_into !== undefined || data.resolved_by !== undefined) return false;
  return data.status === 'in_progress' ? data.stage !== null : (data.status === 'open' || data.status === 'blocked') && data.stage === null;
}

/** Close eligibility problems (TKT-012/R9) and whether the close would leave absorbed tickets (R12). */
export function checkClose(ticket: Ticket, by: Ticket | null, facts: CloseFacts): { problems: string[]; hadAbsorbedTickets: boolean } {
  const problems: string[] = [];
  const id = ticket.id;
  const final = ticket.data.status === 'done' || ticket.data.status === 'absorbed';
  if (final) problems.push(`${id} is ${ticket.data.status}: ${ONLY}`);
  else if (!canClose(ticket)) problems.push(`${id} does not have a valid stage or close state: ${ONLY}`);
  const hadAbsorbedTickets = facts.tickets.some((t) => t.data.status === 'absorbed' && t.data.absorbed_into === id);
  if (hadAbsorbedTickets && ticket.data.stage !== null) problems.push(`${id} has a live ${ticket.data.stage} stage: a ticket that has absorbed others cannot be closed while a stage is running`);
  if (facts.uncommitted) {
    problems.push(`${ticket.file} has uncommitted changes: ask the person to open a bypass with spec bypass from their own terminal in the primary checkout, or to run spec bypass --approve there if policy allows the agent to open it. Commit that file under the bypass, then close ${id}`);
  } else if (!final) {
    const base = facts.baseCopy;
    if (base === null) problems.push(`${id} has no valid file on ${facts.base}: ${ONLY}`);
    else if (!canClose(base)) {
      problems.push(base.data.status === 'done' || base.data.status === 'absorbed'
        ? `${id} is ${base.data.status} on ${facts.base}: ${ONLY}`
        : `${id} has no valid close state on ${facts.base}: ${ONLY}`);
    }
  }
  if (by?.id === id) problems.push(`${id} cannot be superseded by itself`);
  else if (by?.data.status === 'absorbed') {
    const tickets = new Map(facts.tickets.map((t) => [t.id, t.data]));
    tickets.set(by.id, by.data);
    const end = absorptionEnd(by.id, (other) => tickets.get(other));
    if (end.kind === 'resolution') problems.push(`${by.id} was closed as resolved by ${end.id} and cannot supersede ${id}`);
    else if (end.kind === 'ticket') problems.push(`${by.id} is absorbed into ${end.id}: close ${id} as superseded by ${end.id} instead`);
    else problems.push(`${by.id} is absorbed and cannot supersede ${id}`);
  }
  return { problems, hadAbsorbedTickets };
}

const frontmatter = (text: string) => /^(---(\r?\n))([\s\S]*?\r?\n)---(?:\r?\n|$)/.exec(text);

/** Edit only the scalar source ranges, with no YAML reserialization. */
function closedScalars(before: Ticket): { text: string; insertAt: number; lineEnd: string; indent: string; flow: boolean } | null {
  if (!canClose(before)) return null;
  const fm = frontmatter(before.text);
  const [, opening, lineEnd, yaml] = fm ?? [];
  if (opening === undefined || lineEnd === undefined || yaml === undefined) return null;
  const doc = parseDocument(yaml);
  if (!isMap(doc.contents)) return null;
  const statusPair = doc.contents.items.find(({ key }) => isScalar(key) && key.value === 'status');
  const status = statusPair?.value;
  if (!isScalar(status) || !isScalar(statusPair?.key)) return null;
  const [start, end] = status.range;
  const scalar = yaml.slice(start, end);
  if (scalar.includes('\n')) return null;
  const value = status.type === 'QUOTE_SINGLE' ? "'absorbed'" : status.type === 'QUOTE_DOUBLE' ? '"absorbed"' : 'absorbed';
  const afterStatus = yaml.indexOf('\n', end) + 1;
  if (afterStatus === 0) return null;
  let insertAt = afterStatus + value.length - scalar.length;
  let changed = yaml.slice(0, start) + value + yaml.slice(end);
  if (before.data.stage !== null) {
    const stage = doc.get('stage', true);
    if (!isScalar(stage) || !stage.range) return null;
    const [stageStart, stageEnd] = stage.range;
    if (yaml.slice(stageStart, stageEnd).includes('\n')) return null;
    const shift = stageStart > start ? value.length - scalar.length : 0;
    changed = changed.slice(0, stageStart + shift) + 'null' + changed.slice(stageEnd + shift);
    if (stageStart < start) insertAt += 'null'.length - (stageEnd - stageStart);
  }
  const keyStart = statusPair.key.range[0];
  const indent = /^[ \t]*/.exec(yaml.slice(yaml.lastIndexOf('\n', keyStart - 1) + 1, keyStart))?.[0] ?? '';
  return { text: opening + changed + before.text.slice(opening.length + yaml.length), insertAt: opening.length + insertAt, lineEnd, indent, flow: doc.contents.flow === true };
}

const reasonLine = (reason: CloseReason): string => `${reason.key}: ${stringify(reason.value).trimEnd()}`;

export function closedTicketText(before: Ticket, reason: CloseReason): string | null {
  const edit = closedScalars(before);
  if (edit === null || edit.flow) return null;
  return edit.text.slice(0, edit.insertAt) + edit.indent + reasonLine(reason) + edit.lineEnd + edit.text.slice(edit.insertAt);
}

/** Old superseded closes are valid with the reason line anywhere in the frontmatter. */
export function exactClose(before: Ticket, after: Ticket, reason: CloseReason): boolean {
  const written = after.data;
  if (before.id !== after.id || written.status !== 'absorbed' || written.stage !== null || written[reason.key] !== reason.value
    || written[reason.key === 'absorbed_into' ? 'resolved_by' : 'absorbed_into'] !== undefined) return false;
  const edit = closedScalars(before);
  const [, opening, , yaml] = frontmatter(after.text) ?? [];
  if (edit === null || opening === undefined || yaml === undefined) return false;
  const lines = yaml.split(edit.lineEnd);
  const tail = after.text.slice(opening.length + yaml.length);
  const added = (edit.flow ? '' : edit.indent) + reasonLine(reason);
  return lines.some((line, at) => line === added
    && opening + [...lines.slice(0, at), ...lines.slice(at + 1)].join(edit.lineEnd) + tail === edit.text);
}

/** The text output: the first line, then one line for each of the worktree, branch and stashes that were kept (TKT-012/R12). */
export function renderClose(result: CloseResult, base: string, recorded: number): string {
  const id = result.ticket;
  const how = result.resolvedBy === undefined ? `absorbed into ${result.absorbedInto ?? '?'}` : `resolved by ${result.resolvedBy}`;
  const lines = [`${id} ${how} (closed; nothing was removed)`];
  if (result.worktree !== null) lines.push(`kept worktree ${result.worktree}: spec worktree remove ${id} removes it`);
  if (result.branch !== null) {
    const advice = result.unmerged > 0
      ? `with ${String(result.unmerged)} commits not on ${base} and the ${String(recorded)} recorded stages of ${id}: git branch -D ${result.branch} discards them`
      : `every commit on it on ${base}: git branch -d ${result.branch} removes it`;
    lines.push(`kept branch ${result.branch} at ${result.tip ?? '?'}, ${advice}`);
  }
  for (const s of result.stashes) {
    lines.push(`kept stash "${s.name}" at ${s.ref} (${s.commit}): when git rev-parse --short ${s.ref} still prints ${s.commit}, git stash drop ${s.ref} discards it`);
  }
  if (result.hadAbsorbedTickets) lines.push(`${id} had absorbed tickets`);
  return `${lines.join('\n')}\n`;
}

/** The commands a person may run to remove what was kept, in the order the text prints them (TKT-012/R12). */
export function closeCleanup(result: Omit<CloseResult, 'cleanup'>): string[] {
  const cleanup: string[] = [];
  if (result.worktree !== null) cleanup.push(`spec worktree remove ${result.ticket}`);
  if (result.branch !== null) cleanup.push(`git branch ${result.unmerged > 0 ? '-D' : '-d'} ${result.branch}`);
  for (const s of result.stashes) cleanup.push(`git stash drop ${s.ref}`);
  return cleanup;
}
