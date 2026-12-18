// `spec show <ID>`: one unit as stored, plus generated backlinks (used by, cited by).
import { classifyId, compareIds, compareStrings, refsMatch } from './ids';
import type { Spec, Term, Ticket, Unit } from './model';
import type { HistoryEntry, Question, StageRole } from './schemas';
import { singleLineDiagnostic } from './test-report';
import { type Link, type UnitIndex, statusOf, titleOf } from './units';

export interface ShownUnit {
  id: string;
  type: Unit['type'] | 'term';
  file: string;
  line: number;
  status: string | null;
  supersededBy?: string;
  text: string;
  usedBy: { id: string; kind: string; title: string }[];
  citedBy: { id: string; title: string }[];
}

export interface ShownWait {
  kind: string;
  tickets?: readonly string[];
}

export interface ShownNext {
  action: 'delegate' | 'merge' | 'waiting' | 'done' | 'error';
  role?: StageRole;
  reason?: ShownWait;
  blockers?: string[];
}

type ShownQuestion = Pick<Question, 'id' | 'kind' | 'text'>;
type ShownStage = Pick<HistoryEntry, 'role' | 'result' | 'summary'> & { verdict: NonNullable<HistoryEntry['verdict']> | null };

export interface ShownTicket {
  id: string;
  type: Ticket['data']['type'];
  status: Ticket['data']['status'];
  stage: StageRole | null;
  attempts: number | null;
  depends_on: readonly string[];
  changed: readonly string[];
  questions: ShownQuestion[];
  history: ShownStage[];
  mergeFailures?: readonly string[];
  next: ShownNext;
}

export function showTicket(ticket: Ticket, attempts: number | null, next: ShownNext, mergeFailures: readonly string[] | undefined): ShownTicket {
  const { id, data: { type, status, stage, depends_on, changed, questions, history } } = ticket;
  return {
    id, type, status, stage: status === 'in_progress' ? stage : null, attempts,
    depends_on, changed,
    questions: questions.filter((q) => q.answer === null).map(({ id, kind, text }) => ({ id, kind, text })),
    history: history.slice(-3).map(({ role, result, verdict, summary }) => ({ role, result, verdict: verdict ?? null, summary: singleLineDiagnostic(summary) })),
    ...(mergeFailures === undefined ? {} : { mergeFailures }),
    next,
  };
}

export function renderShownTicket(s: ShownTicket): string {
  const list = (items: readonly string[]) => items.join(', ') || '-';
  const lines = [
    `id: ${s.id}`, `type: ${s.type}`, `status: ${s.status}`, `stage: ${s.stage ?? '-'}`,
    `attempts: ${s.attempts ?? (s.stage === null ? '-' : '?')}`,
    `depends_on: ${list(s.depends_on)}`, `changed: ${list(s.changed)}`,
    s.questions.length === 0 ? 'questions: []' : 'questions:',
    ...s.questions.map((q) => `  - ${q.id} (${q.kind}): ${singleLineDiagnostic(q.text)}`),
    'history:', ...s.history.map((h) => `  - ${h.role} ${h.result} ${h.verdict ?? '-'}: ${h.summary}`),
  ];
  if (s.mergeFailures !== undefined) lines.push('mergeFailures:', ...s.mergeFailures.map((failure) => `  - ${singleLineDiagnostic(failure)}`));
  lines.push('next:', `  action: ${s.next.action}`);
  if (s.next.role !== undefined) lines.push(`  role: ${s.next.role}`);
  if (s.next.reason !== undefined) {
    lines.push('  reason:', `    kind: ${s.next.reason.kind}`);
    if (s.next.reason.tickets !== undefined) lines.push(`    tickets: ${list(s.next.reason.tickets)}`);
  }
  if (s.next.blockers !== undefined) lines.push('  blockers:', ...s.next.blockers.map((b) => `    - ${singleLineDiagnostic(b)}`));
  return `${lines.join('\n')}\n`;
}

const isContractish = (id: string) => {
  const k = classifyId(id);
  return k === 'contract' || k === 'field';
};

/** Links into `id`. Contract targets use ref matching: an entity and its fields reach each other. */
export function linksInto(index: UnitIndex, id: string): Link[] {
  const match = isContractish(id) ? (to: string) => isContractish(to) && refsMatch(to, id) : (to: string) => to === id;
  return index.links.filter((l) => l.kind !== 'superseded_by' && match(l.to));
}

function storedText(u: Unit): string {
  if ((u.type === 'scenario' || u.type === 'rule') && u.supersededBy) return `Status: removed · Superseded by: ${u.supersededBy.id}`;
  return u.type === 'rule' ? `- R${u.n}: ${u.text}` : u.text;
}

export function findTerm(spec: Spec, name: string): Term | null {
  const key = name.toLowerCase();
  return spec.terms.find((t) => t.term.toLowerCase() === key || t.aliases.some((a) => a.toLowerCase() === key)) ?? null;
}

export function showUnit(spec: Spec, index: UnitIndex, id: string): ShownUnit | null {
  const u = index.byId.get(id);
  if (u) {
    const into = linksInto(index, id).filter((l) => l.from !== id);
    const titled = (from: string) => {
      const owner = index.byId.get(from.split('#')[0] ?? from);
      return owner ? titleOf(owner) : '';
    };
    const usedBy = into
      .filter((l) => l.kind !== 'cites')
      .map((l) => ({ id: l.from, kind: l.to === id ? l.kind : `${l.kind} ${l.to}`, title: titled(l.from) }));
    const citedBy = [...new Map(into.filter((l) => l.kind === 'cites').map((l) => [l.from, { id: l.from, title: titled(l.from) }])).values()];
    usedBy.sort((a, b) => compareIds(a.id, b.id) || compareStrings(a.kind, b.kind));
    citedBy.sort((a, b) => compareIds(a.id, b.id));
    return {
      id, type: u.type, file: u.file, line: u.line, status: statusOf(u, index.byId),
      ...(u.type === 'field' && u.supersededBy ? { supersededBy: u.supersededBy.id } : {}),
      text: storedText(u), usedBy, citedBy,
    };
  }
  const t = findTerm(spec, id);
  if (t) return { id: t.term, type: 'term', file: t.file, line: t.line, status: null, text: t.text, usedBy: [], citedBy: [] };
  return null;
}

export function renderShown(s: ShownUnit): string {
  const lines = [`${s.file}:${s.line}`, '', s.text.replace(/\n+$/, '')];
  if (s.usedBy.length > 0 || s.citedBy.length > 0) lines.push('', '## Backlinks (generated)');
  if (s.usedBy.length > 0) {
    lines.push('Used by:');
    for (const u of s.usedBy) lines.push(`- ${u.id} ${u.kind}${u.title ? ` — ${u.title}` : ''}`);
  }
  if (s.citedBy.length > 0) {
    lines.push('Cited by:');
    for (const c of s.citedBy) lines.push(`- ${c.id}${c.title ? ` — ${c.title}` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}
