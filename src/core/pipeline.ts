// The fixed pipeline per ticket type, and the next stage given a ticket's history.
import { classifyId, compareIds } from './ids';
import type { HistoryEntry, Lane, Question, Role, TicketFrontmatter, TicketType } from './schemas';

/** Build stages use the implementer role. Both review roles are read-only. */
export const changesFiles = (role: Role | null): boolean =>
  role === 'spec-writer' || role === 'tester' || role === 'implementer';

export const missingStartEvidence = (id: string): string => `${id}: first-stage start evidence is unavailable`;

export function compareStarts(a: number, aId: string, b: number, bId: string): number {
  return a < b ? -1 : a > b ? 1 : compareIds(aId, bId);
}

/** Behaviour changes are test-first: the tester writes failing tests before the implementer starts. */
export const PIPELINES: Readonly<Record<TicketType, readonly Role[]>> = {
  proposal: ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'],
  bug: ['tester', 'implementer', 'reviewer'],
  task: ['implementer', 'reviewer'],
};

/** Possible stages before PIP-043 and PIP-044. */
const LEGACY_LIGHT_PIPELINES: Readonly<Record<Exclude<Lane, 'full'>, readonly Role[]>> = {
  docs: ['spec-writer', 'spec-review', 'reviewer'],
  tests: ['spec-writer', 'tester', 'reviewer'],
  build: ['spec-writer', 'spec-review', 'implementer', 'reviewer'],
};

const LIGHT_PIPELINES: typeof LEGACY_LIGHT_PIPELINES = {
  docs: ['spec-writer', 'spec-review', 'tester'],
  tests: ['spec-writer', 'tester'],
  build: LEGACY_LIGHT_PIPELINES.build,
};

/** The entry that starts a merge stage (PIP-060/R1). */
const startsMerge = (h: HistoryEntry): boolean => h.role === 'implementer' && h.result === 'reopened' && (h.conflicts?.length ?? 0) > 0;

/** A finding on an approval that is work to do; one that starts "Follow-up:" is optional by definition (PIP-004/R5). */
export const isOpenFinding = ({ text }: { readonly text: string }): boolean => !text.trimStart().startsWith('Follow-up:');

/** Whether no ordinary stage is left after this history. The answer is the same for every type, whose pipelines end alike. */
const noStageLeft = (history: readonly HistoryEntry[]): boolean =>
  'done' in ordinaryStage('proposal', history, [], undefined, routingBase(history));

/**
 * The history without merge stages and their reviews (PIP-060/R5 to R7): `seen` holds null for each of their entries, except an
 * approval that sends the ticket on for its open findings, which reads as "changes" with these (R6). `open` is the index the
 * unsettled one starts at, or null: a review's "approve" settles it, and so does a blocked stage while no resolution is committed.
 */
function mergeStages(history: readonly HistoryEntry[]): { readonly seen: readonly (HistoryEntry | null)[]; readonly open: number | null } {
  let open: number | null = null;
  let committed = false;
  const seen = history.map((h, i) => {
    if (startsMerge(h)) {
      open ??= i;
      return null;
    }
    if (open !== null && h.role === 'implementer' && h.result !== 'reopened') {
      committed ||= h.result === 'done';
      if (!committed) open = null;
      return null;
    }
    if (open !== null && committed && h.role === 'reviewer' && h.result !== 'reopened') {
      if (h.result !== 'done' || h.verdict === 'changes') return null;
      const before = history.slice(0, open);
      open = null;
      committed = false;
      const findings = (h.findings ?? []).filter(isOpenFinding);
      return findings.length > 0 && noStageLeft(before) ? { ...h, verdict: 'changes' as const, findings } : null;
    }
    open = null;
    committed = false;
    return h;
  });
  return { seen, open };
}

/** The entries of the merge stage that is not settled yet, its reviews included; empty when there is none. */
export function openMerge(history: readonly HistoryEntry[]): readonly HistoryEntry[] {
  const { open } = mergeStages(history);
  return open === null ? [] : history.slice(open);
}

/** Whether the unsettled merge stage began when no ordinary stage was left, so its review's approval may leave work open (PIP-060/R5). */
export function mergeOfFinished(history: readonly HistoryEntry[]): boolean {
  const { open } = mergeStages(history);
  return open !== null && noStageLeft(history.slice(0, open));
}

/** The history as the rules that read it see it: without merge stages and their reviews (PIP-060/R6). */
export function ordinaryHistory(history: readonly HistoryEntry[]): readonly HistoryEntry[] {
  const { seen } = mergeStages(history);
  return seen.includes(null) ? seen.filter((h) => h !== null) : history;
}

/** Whether a stage of this role resolves a clash with the base (PIP-060). */
export const isMergeStage = (ticket: { readonly history: readonly HistoryEntry[] }, role: Role): boolean =>
  role === 'implementer' && openMerge(ticket.history).length > 0;

/** The base branch recorded at first admission under the new routing, carried by the first stage record. */
export function routingBase(history: readonly HistoryEntry[]): string | undefined {
  const base = history[0]?.routingBase;
  return typeof base === 'string' && base !== '' ? base : undefined;
}

export function usesShortRoutes(history: readonly HistoryEntry[], recorded?: string): boolean {
  return (recorded !== undefined && routingBase(history) === recorded) || ordinaryHistory(history).some((h) => h.reviewRequired !== undefined
    || h.uncoveredScenarios !== undefined || (h.role === 'spec-writer' && h.result === 'reopened' && !!h.mergeFailures?.length));
}

/** Coverage from the approval of the current writer round, while the ticket is still in docs. */
export function uncoveredForDocs({ type, lane, history }: Pick<TicketFrontmatter, 'type' | 'lane' | 'history'>): readonly string[] | undefined {
  if (laneOf(type, lane, history) !== 'docs') return undefined;
  const writer = history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done');
  return history.slice(writer + 1).findLast((h) => h.role === 'spec-review' && h.result === 'done')?.uncoveredScenarios;
}

/**
 * The lane a ticket runs in (PIP-021/R2, R3). The frontmatter lane counts only while the history is empty; after that the
 * first record's lane does, until a record holds "full". Only a proposal has a light lane.
 */
export function laneOf(type: TicketType, frontmatter: Lane | undefined, history: readonly HistoryEntry[]): Lane {
  if (type !== 'proposal') return 'full';
  const first = history[0];
  const started = first === undefined ? frontmatter : first.lane;
  if (started === undefined || started === 'full') return 'full';
  return history.some((h) => h.lane === 'full') ? 'full' : started;
}

/** A stage of the implementer while its ticket is in the build lane: it writes the tests and the code (PIP-021/R9). A merge stage is none. */
export const isBuildStage = (ticket: { readonly type: TicketType; readonly lane?: Lane | undefined; readonly history: readonly HistoryEntry[] }, role: Role): boolean =>
  role === 'implementer' && laneOf(ticket.type, ticket.lane, ticket.history) === 'build' && !isMergeStage(ticket, role);

/** Whether the history's record at `i` is a build stage's: the ticket was in the build lane when that stage ran. */
export const isBuildRecord = (type: TicketType, history: readonly HistoryEntry[], i: number): boolean =>
  i > 0 && mergeStages(history).seen[i]?.role === 'implementer' && laneOf(type, undefined, history.slice(0, i)) === 'build';

/**
 * The implementer stages after which test first no longer binds a tester stage (PIP-006/R9): any record of one, except that a
 * build stage's counts only when it ended done in its lane; any other left no code on the branch (PIP-021/R10).
 */
export function implementerStages(type: TicketType, history: readonly HistoryEntry[]): readonly HistoryEntry[] {
  const { seen } = mergeStages(history);
  return history.filter((h, i) => seen[i]?.role === 'implementer' && h.result !== 'reopened' && (!isBuildRecord(type, history, i) || (h.result === 'done' && h.lane !== 'full')));
}

export const implementerRan = (type: TicketType, history: readonly HistoryEntry[]): boolean => implementerStages(type, history).length > 0;

/** What was recorded since the last done reviewer stage. */
export function sinceReview(recorded: readonly HistoryEntry[]): readonly HistoryEntry[] {
  const history = ordinaryHistory(recorded);
  return history.slice(history.findLastIndex((h) => h.role === 'reviewer' && h.result === 'done') + 1);
}

/** PIP-006/R11 counts even an implementer record that left no code on the branch. */
export const hasImplementerRecord = (history: readonly HistoryEntry[]): boolean =>
  ordinaryHistory(history).some((h) => h.role === 'implementer');

export const writerDocuments = (history: readonly HistoryEntry[]): readonly string[] =>
  history.findLast((h) => h.role === 'spec-writer' && h.result === 'done')?.documents ?? [];

/** The same eligible tester record supplies both the reviewer's brief and the review routing (PIP-014/R6). */
export function testerDocuments(type: TicketType, recorded: readonly HistoryEntry[]): readonly string[] {
  if (type !== 'proposal') return [];
  const history = ordinaryHistory(recorded);
  const writer = history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done');
  const implementer = history.findIndex((h) => h.role === 'implementer');
  if (implementer !== -1 && implementer <= writer) return [];
  return history.slice(writer + 1, implementer === -1 ? undefined : implementer)
    .findLast((h) => h.role === 'tester' && h.result === 'done')?.documents ?? [];
}

type Staged = Pick<TicketFrontmatter, 'type' | 'history'>;

/** A review that asked for work: its place in the history, and its findings. */
type ReviewAt = { readonly at: number; readonly findings: NonNullable<HistoryEntry['findings']> };

/** The reviewer's "changes" that is the last done stage among those `counts` keeps, merge stages and builds that gave up their lane aside. */
function lastChanges({ type, history }: Staged, counts: (role: Role) => boolean): ReviewAt | undefined {
  const { seen } = mergeStages(history);
  const at = seen.findLastIndex((h, i) => h?.result === 'done' && counts(h.role) && !(h.lane === 'full' && isBuildRecord(type, history, i)));
  const last = seen[at];
  return last?.role === 'reviewer' && last.verdict === 'changes' ? { at, findings: last.findings ?? [] } : undefined;
}

/** The review no done implementer stage has answered yet, whatever stages ran since (PIP-061/R2, PIP-008/R14). */
export const unansweredReview = (ticket: Staged): ReviewAt | undefined => lastChanges(ticket, (role) => role === 'implementer' || role === 'reviewer');

/** The review the ticket's next implementer stage answers when it is a fix stage (PIP-001/R3); a merge stage's is the last done one of its merge (PIP-060/R10). */
export function fixReview(ticket: Staged): ReviewAt | undefined {
  const { history } = ticket;
  const { open } = mergeStages(history);
  if (open === null) return lastChanges(ticket, (role) => role !== 'tester');
  const at = history.findLastIndex((h, i) => i > open && h.role === 'reviewer' && h.result === 'done');
  const review = history[at];
  return review?.verdict === 'changes' ? { at, findings: review.findings ?? [] } : undefined;
}

/** The units whose text the ticket's fix stage may change: what its spec findings cite; empty while the spec is closed to it (PIP-061/R1). */
export function fixableSpec(ticket: Staged): readonly string[] {
  if (ticket.type !== 'proposal') return [];
  const documents = testerDocuments(ticket.type, ticket.history);
  const findings = fixReview(ticket)?.findings.filter((f) => f.spec === true || f.cites.some((id) => documents.includes(id))) ?? [];
  return [...new Set(findings.flatMap((f) => f.cites))];
}

/** A finding of an approving spec review that gives the exact new text of the one unit it cites (PIP-072/R1). */
export interface GivenText {
  readonly id: string;
  readonly text: string;
  readonly finding: NonNullable<HistoryEntry['findings']>[number];
}

/** The texts the ticket's latest done spec review gave, and that review; none unless it approved (PIP-072/R2). */
export function givenTexts({ type, history }: Staged): { readonly approval: HistoryEntry; readonly texts: readonly GivenText[] } | null {
  const approval = history.findLast((h) => h.role === 'spec-review' && h.result === 'done');
  if (type !== 'proposal' || approval?.verdict !== 'approve') return null;
  const texts = (approval.findings ?? []).flatMap((finding) => {
    const { cites: [id, ...more], newText: text } = finding;
    return typeof text !== 'string' || id === undefined || more.length > 0 ? [] : [{ id, text, finding }];
  });
  return texts.length === 0 ? null : { approval, texts };
}

/** Those a stage of this role may write, unless they lapsed: the stage that writes the ticket's tests, never a merge stage (PIP-072/R2). */
export function writableTexts(ticket: Pick<TicketFrontmatter, 'type' | 'lane' | 'history'>, role: Role): ReturnType<typeof givenTexts> {
  const { type, lane, history } = ticket;
  const given = isBuildStage(ticket, role) || (role === 'tester' && pipelineOf(type, lane, history).includes('tester')) ? givenTexts(ticket) : null;
  if (given === null || laneOf(type, lane, history) !== 'docs') return given;
  // The docs lane's approval credited the tests of the other scenarios (PIP-044/R2).
  const uncovered = uncoveredForDocs(ticket) ?? [];
  return { ...given, texts: given.texts.filter(({ id }) => classifyId(id) === 'rule' || uncovered.includes(id)) };
}

/** The latest merge reopening still awaiting the reopened role's work (WSP-010/R4, R5). */
export function activeMergeFailures(recorded: readonly HistoryEntry[], role: 'implementer' | 'spec-writer' = 'implementer'): readonly string[] | undefined {
  const history = ordinaryHistory(recorded);
  for (let i = history.length - 1; i >= 0; i--) {
    const entry = history[i];
    if (!entry) continue;
    if (entry.result === 'done' && (entry.role === role || (role === 'implementer' && entry.role === 'reviewer'))) break;
    if (entry.role === role && entry.result === 'reopened' && entry.mergeFailures?.length) return entry.mergeFailures;
  }
  return undefined;
}

/** The stages of a ticket's lane, in order. */
export function pipelineOf(type: TicketType, frontmatter: Lane | undefined, history: readonly HistoryEntry[], recorded?: string): readonly Role[] {
  const lane = laneOf(type, frontmatter, history);
  return lane === 'full' ? PIPELINES[type]
    : (ordinaryHistory(history).length === 0 || usesShortRoutes(history, recorded) ? LIGHT_PIPELINES : LEGACY_LIGHT_PIPELINES)[lane];
}

/** In a pipeline with a tester stage, the tests are the tester's: the implementer lists each one it changes (PIP-005/R1). */
export const testerOwnsTests = (type: TicketType): boolean => PIPELINES[type].includes('tester');

/** Reviewer "changes" sends the ticket back to the implementer at most this many times since its latest approval (PIP-001/R3). */
export const MAX_REVIEW_ROUNDS = 2;

/** Spec-review "changes" sends the proposal back to the spec-writer at most this many times since its latest approval; counted apart from the reviewer's (PIP-001/R7). */
export const MAX_SPEC_ROUNDS = 2;

export type Next = { stage: Role } | { done: true } | { blocked: string };

/** An answered blocker question carrying the legacy `raised_by: overseer` attribution grants one more round (PIP-002/R8). */
const answeredRoundQuestions = (questions: readonly Question[], who: 'reviewer' | 'spec-review'): number =>
  questions.filter((q) => q.kind === 'blocker' && q.raised_by === 'overseer' && q.answer !== null && q.text.startsWith(`the ${who} asked for changes `)).length;

/**
 * The "changes" of this review in the count that is running, and in each other one. Its "approve" starts a new count (PIP-001/R3,
 * R7), and the reviews of a merge stage have one of their own (PIP-060/R5). Only a finished review is a round: a blocked one did
 * not judge anything.
 */
function roundCounts(history: readonly HistoryEntry[], who: 'reviewer' | 'spec-review'): { readonly current: number; readonly others: readonly number[] } {
  const { seen, open } = mergeStages(history);
  const own = [0];
  const merge = [0];
  history.forEach((h, i) => {
    const ordinary = seen[i] === h;
    if (ordinary) merge.push(0);
    if (h.role !== who || h.result !== 'done') return;
    const counts = ordinary ? own : merge;
    if (h.verdict === 'approve') counts.push(0);
    else if (h.verdict === 'changes') counts.push((counts.pop() ?? 0) + 1);
  });
  const current = (open === null ? own : merge).pop() ?? 0;
  return { current, others: [...own, ...merge] };
}

/** Why no further round of this review may follow, or null when one may. Each "changes" over the limit in another count used up one answer (PIP-002/R8). */
function roundLimit(history: readonly HistoryEntry[], questions: readonly Question[], who: 'reviewer' | 'spec-review'): { blocked: string } | null {
  const { current, others } = roundCounts(history, who);
  const most = who === 'reviewer' ? MAX_REVIEW_ROUNDS : MAX_SPEC_ROUNDS;
  const granted = answeredRoundQuestions(questions, who) - others.reduce((used, n) => used + Math.max(0, n - most), 0);
  return current > most + granted ? { blocked: `the ${who} asked for changes ${current} times; a person must decide` } : null;
}

/** An implementer record that handed its work to the tester: blocked, with its blockers kept (PIP-008/R13). */
export const isHandoff = (h: HistoryEntry): boolean => h.role === 'implementer' && h.result === 'blocked' && (h.blockers?.length ?? 0) > 0;

/** The hand-off limit when the base config omits it (PIP-008/R13). */
export const DEFAULT_MAX_HANDOFFS = 4;

/** Whether the ticket's pipeline runs a tester and none has finished done: the implementer may not run yet (PIP-001/R12). */
export const testerPending = (type: TicketType, lane: Lane | undefined, history: readonly HistoryEntry[], recorded?: string): boolean =>
  pipelineOf(type, lane, history, recorded).includes('tester') && !history.some((h) => h.role === 'tester' && h.result === 'done');

/** Why `ticket answer --back implementer` is refused while the tester has not finished (TKT-006/R4), or null when it is not. */
export const backRefusal = (id: string, type: TicketType, lane: Lane | undefined, history: readonly HistoryEntry[], role: Role): string | null =>
  role === 'implementer' && testerPending(type, lane, history)
    ? `${id} runs a tester stage and none has finished: tests come first, so go back to tester, not implementer`
    : null;

/**
 * The next stage. An unsettled merge stage and its review come first (PIP-060/R5). PIP-001/R12 holds the implementer back while a
 * tester is pending, except in a merge reopening and what resumes it (WSP-010/R2), and for a reopened entry as it stands (PIP-001/R4).
 */
export function nextStage(type: TicketType, history: readonly HistoryEntry[], questions: readonly Question[] = [], lane?: Lane, recorded?: string): Next {
  const merge = openMerge(history);
  if (merge.length === 0) return ordinaryStage(type, history, questions, lane, recorded);
  if (merge.at(-1)?.result === 'reopened') return { stage: 'implementer' };
  // What was last committed or judged decides, so a resolution is never left unreviewed (PIP-060/R5, R7).
  return merge.findLast((h) => h.result === 'done')?.role === 'reviewer'
    ? roundLimit(history, questions, 'reviewer') ?? { stage: 'implementer' } : { stage: 'reviewer' };
}

/** Whether the ticket has no stage left but a merge stage's (PIP-060/R1). */
export const hasFinished = ({ type, history, questions, lane, status }: Pick<TicketFrontmatter, 'type' | 'history' | 'questions' | 'lane' | 'status'>): boolean =>
  status === 'done' || 'done' in ordinaryStage(type, history, questions, lane);

/** The stage the ticket goes on with once no merge stage is open (PIP-060/R4, R5). */
export function ordinaryStage(type: TicketType, history: readonly HistoryEntry[], questions: readonly Question[] = [], lane?: Lane, recorded?: string): Next {
  const route = routeOf(type, history, questions, lane, recorded);
  if ('stage' in route && route.stage === 'implementer' && ordinaryHistory(history).at(-1)?.result !== 'reopened' && activeMergeFailures(history) === undefined
    && testerPending(type, lane, history, recorded)) return { stage: 'tester' };
  return route;
}

function routeOf(type: TicketType, history: readonly HistoryEntry[], questions: readonly Question[], lane?: Lane, recorded?: string): Next {
  const pipeline = pipelineOf(type, lane, history, recorded);
  const { seen } = mergeStages(history);
  const at = seen.findLastIndex((h) => h !== null);
  const last = seen[at];
  if (!last) return { stage: pipeline[0] ?? 'implementer' };
  // A build stage that gave up its lane, done or blocked, is followed by the tester (PIP-021/R10).
  if (last.lane === 'full' && isBuildRecord(type, history, at)) return { stage: 'tester' };
  // PIP-001/R8: a hand-off runs the tester; its passed decides between the reviewer and the implementer.
  if (pipeline.includes('tester')) {
    if (isHandoff(last)) return { stage: 'tester' };
    if (last.role === 'tester' && last.result === 'done' && last.passed === true) {
      return last.reviewRequired === false ? { done: true } : { stage: 'reviewer' };
    }
  }
  // A blocked stage resumes where it stopped once its blocker is answered.
  // A reopened stage (`ticket answer --back`) runs next, the same way.
  if (last.result === 'blocked' || last.result === 'reopened') return { stage: last.role };
  if (last.role === 'spec-review' && last.verdict === 'changes') return roundLimit(history, questions, 'spec-review') ?? { stage: 'spec-writer' };
  if (last.role === 'spec-review' && last.uncoveredScenarios !== undefined && laneOf(type, lane, history) === 'docs') {
    return last.uncoveredScenarios.length === 0 ? { done: true } : { stage: 'tester' };
  }
  if (last.role === 'reviewer') {
    if (last.verdict !== 'changes') return { done: true };
    // The docs lane has no implementer, so the open findings of an approved merge go to the spec-writer (PIP-060/R5).
    if (history[at]?.verdict === 'approve' && laneOf(type, lane, history) === 'docs') return { stage: 'spec-writer' };
    return roundLimit(history, questions, 'reviewer') ?? { stage: 'implementer' };
  }
  // After a review round the fix goes straight back to review.
  if (last.role === 'implementer' && ordinaryHistory(history).some((h) => h.role === 'reviewer' && h.result === 'done' && h.verdict === 'changes')) return { stage: 'reviewer' };
  if (last.role === 'implementer' && last.reviewRequired === false) return { done: true };
  const after = pipeline[pipeline.indexOf(last.role) + 1];
  return after ? { stage: after } : { done: true };
}
