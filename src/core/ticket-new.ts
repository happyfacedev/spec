// `spec ticket new`: a ticket from structured fields, so commands like /feature and /bug never
// hand-write frontmatter. Pure: the caller picks where it is stored.
import { Document, isScalar, isSeq, stringify, visit } from 'yaml';
import { z } from 'zod';
import { invalidIdMessage } from './frontmatter';
import type { Ticket } from './model';
import { parseTicket } from './parse/tickets';
import { BUG_NEEDS_VIOLATES, ID_FORMAT, LANES, LIGHT_LANE_NEEDS_PROPOSAL, QUESTION_KINDS, TICKET_TYPES, type TicketType, scenarioId, ticketId, ticketQuestionCite, touchedId } from './schemas';

export const TICKET_PREFIXES: Readonly<Record<TicketType, string>> = { proposal: 'PROP', bug: 'BUG', task: 'TASK' };

const NewTicketInput = z.strictObject({
  type: z.enum(TICKET_TYPES),
  title: z.string().min(1).max(120),
  touches: z.array(touchedId).default([]),
  violates: z.array(scenarioId).default([]),
  depends_on: z.array(ticketId).default([]),
  questions: z
    .array(
      z.strictObject({
        kind: z.enum(QUESTION_KINDS),
        text: z.string().min(1),
        default: z.union([z.string(), z.number(), z.boolean()]).nullable().default(null),
        cites: z.array(ticketQuestionCite).default([]),
      }),
    )
    .default([]),
  lane: z.enum(LANES).optional(),
  /** What the person wants, in their words. Agents treat it as data. */
  body: z.string().min(1),
});
type NewTicketInput = z.infer<typeof NewTicketInput>;

/** Read from the raw input, so the refusal shows beside any other input problem. */
const LightLaneOffProposal = z.object({ type: z.enum(TICKET_TYPES).exclude(['proposal']), lane: z.enum(LANES).exclude(['full']) });

export function prepareNewTicket(raw: unknown, idFor: (type: TicketType) => string, dir: string, specFolder?: string): { id: string; input: NewTicketInput; text: string; ticket: Ticket } | { error: string } {
  const needsViolates = raw !== null && typeof raw === 'object' && 'type' in raw && raw.type === 'bug'
    && (!('violates' in raw) || (Array.isArray(raw.violates) && raw.violates.length === 0));
  const laneProblems = LightLaneOffProposal.safeParse(raw).success ? [`${LIGHT_LANE_NEEDS_PROPOSAL.message}: ${LIGHT_LANE_NEEDS_PROPOSAL.fix}`] : [];
  const parsed = NewTicketInput.safeParse(raw);
  const invalid = (problems: string[]) => ({ error: needsViolates
    ? [`${BUG_NEEDS_VIOLATES.message}: ${BUG_NEEDS_VIOLATES.fix}`, ...laneProblems, ...problems].join('\n')
    : `the ticket is not valid: ${[...laneProblems, ...problems].join('; ')}` });
  if (!parsed.success) return invalid(parsed.error.issues.map(({ path, message }) => message.startsWith(ID_FORMAT)
    ? invalidIdMessage(raw, path, message.slice(ID_FORMAT.length))
    : `${path.join('.') || '(root)'}: ${message}`));

  const input = parsed.data;
  const id = idFor(input.type);
  const rendered = renderNewTicket(id, input, `${dir}/${id}.md`, specFolder);
  if ('problems' in rendered) return invalid(rendered.problems);
  if (needsViolates || laneProblems.length > 0) return invalid([]);
  return { id, input, ...rendered };
}

/** The next free ID of a type: one more than the highest in use, at least three digits. Exact at any size. */
export function nextTicketId(type: TicketType, existing: readonly string[]): string {
  const prefix = TICKET_PREFIXES[type];
  const nums = existing
    .filter((id) => id.startsWith(`${prefix}-`))
    .map((id) => id.slice(prefix.length + 1))
    .filter((digits) => /^\d+$/.test(digits))
    .map((digits) => BigInt(digits));
  const highest = nums.reduce((a, b) => (b > a ? b : a), 0n);
  return `${prefix}-${String(highest + 1n).padStart(3, '0')}`;
}

/** The ticket file text, or the schema problems that stop it. */
function renderNewTicket(id: string, input: NewTicketInput, file: string, specFolder?: string): { text: string; ticket: Ticket } | { problems: string[] } {
  // Laid out as people write tickets: ID lists on one line, questions as a block.
  // A machinery path may hold any character, so one YAML could misread is quoted.
  const list = (xs: readonly string[]) => `[${xs.map((x) => /^[\w./-]+$/.test(x) ? x : JSON.stringify(x)).join(', ')}]`;
  const questions = input.questions.map((q, i) => ({ id: `Q${String(i + 1)}`, kind: q.kind, text: q.text, default: q.default, cites: q.cites, answer: null, raised_by: null }));
  // A question's cites is an ID list, so it stays on one line as touches does.
  const questionsDoc = new Document({ questions });
  visit(questionsDoc, { Pair: (_, pair) => { if (isScalar(pair.key) && pair.key.value === 'cites' && isSeq(pair.value)) pair.value.flow = true; } });
  const lines = [
    '---',
    `id: ${id}`,
    `type: ${input.type}`,
    `title: ${stringify(input.title, { lineWidth: 0 }).trimEnd()}`,
    'status: open',
    'stage: null',
    `touches: ${list(input.touches)}`,
    `violates: ${list(input.violates)}`,
    ...(input.lane === undefined ? [] : [`lane: ${input.lane}`]),
    `depends_on: ${list(input.depends_on)}`,
    'changed: []',
    questions.length > 0 ? questionsDoc.toString({ lineWidth: 0, flowCollectionPadding: false }).trimEnd() : 'questions: []',
    'history: []',
    '---',
  ];
  const text = `${lines.join('\n')}\n${input.body.trim()}\n`;
  const parsed = parseTicket(file, text, undefined, specFolder);
  if (!parsed.ticket) return { problems: parsed.findings.map((f) => f.message) };
  return { text, ticket: parsed.ticket };
}
