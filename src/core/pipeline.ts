// The fixed pipeline per ticket type, and the next stage given a ticket's history.
import { compareIds } from './ids';
import type { HistoryEntry, Lane, Question, ReviewFinding, Role, TicketType } from './schemas';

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

/** The base branch recorded at first admission under the new routing, carried by the first stage record. */
export function routingBase(history: readonly HistoryEntry[]): string | undefined {
  const base = history[0]?.routingBase;
  return typeof base === 'string' && base !== '' ? base : undefined;
}

export function usesShortRoutes(history: readonly HistoryEntry[], recorded?: string): boolean {
  return (recorded !== undefined && routingBase(history) === recorded) || history.some((h) => h.reviewRequired !== undefined
    || h.uncoveredScenarios !== undefined || (h.role === 'spec-writer' && h.result === 'reopened' && !!h.mergeFailures?.length));
}

/** Coverage from the approval of the current writer round, while the ticket is still in docs. */
export function uncoveredForDocs({ type, lane, history }: Pick<import('./schemas').TicketFrontmatter, 'type' | 'lane' | 'history'>): readonly string[] | undefined {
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

/** A stage of the implementer while its ticket is in the build lane: it writes the tests and the code (PIP-021/R9). */
export const isBuildStage = (ticket: { readonly type: TicketType; readonly lane?: Lane | undefined; readonly history: readonly HistoryEntry[] }, role: Role): boolean =>
  role === 'implementer' && laneOf(ticket.type, ticket.lane, ticket.history) === 'build';

/** Whether the history's record at `i` is a build stage's: the ticket was in the build lane when that stage ran. */
export const isBuildRecord = (type: TicketType, history: readonly HistoryEntry[], i: number): boolean =>
  i > 0 && history[i]?.role === 'implementer' && laneOf(type, undefined, history.slice(0, i)) === 'build';

/**
 * Whether the implementer has run, so test first no longer binds a tester stage (PIP-006/R9): any record of it, except that a
 * build stage's counts only when it ended done in its lane; any other left no code on the branch (PIP-021/R10).
 */
export const implementerRan = (type: TicketType, history: readonly HistoryEntry[]): boolean =>
  history.some((h, i) => h.role === 'implementer' && h.result !== 'reopened' && (!isBuildRecord(type, history, i) || (h.result === 'done' && h.lane !== 'full')));

/** PIP-006/R11 counts even an implementer record that left no code on the branch. */
export const hasImplementerRecord = (history: readonly HistoryEntry[]): boolean =>
  history.some((h) => h.role === 'implementer');

export const writerDocuments = (history: readonly HistoryEntry[]): readonly string[] =>
  history.findLast((h) => h.role === 'spec-writer' && h.result === 'done')?.documents ?? [];

/** The same eligible tester record supplies both the reviewer's brief and the review routing (PIP-014/R6). */
export function testerDocuments(type: TicketType, history: readonly HistoryEntry[]): readonly string[] {
  if (type !== 'proposal') return [];
  const writer = history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done');
  const implementer = history.findIndex((h) => h.role === 'implementer');
  if (implementer !== -1 && implementer <= writer) return [];
  return history.slice(writer + 1, implementer === -1 ? undefined : implementer)
    .findLast((h) => h.role === 'tester' && h.result === 'done')?.documents ?? [];
}

export function hasSpecFinding(type: TicketType, history: readonly HistoryEntry[], findings: readonly ReviewFinding[]): boolean {
  const documents = new Set(testerDocuments(type, history));
  return findings.some((f) => f.spec === true || f.cites.some((id) => documents.has(id)));
}

/** The latest merge reopening still awaiting the reopened role's work (WSP-010/R4, R5). */
export function activeMergeFailures(history: readonly HistoryEntry[], role: 'implementer' | 'spec-writer' = 'implementer'): readonly string[] | undefined {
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
    : (history.length === 0 || usesShortRoutes(history, recorded) ? LIGHT_PIPELINES : LEGACY_LIGHT_PIPELINES)[lane];
}

/** In a pipeline with a tester stage, the tests are the tester's: the implementer changes code only. */
export const testerOwnsTests = (type: TicketType): boolean => PIPELINES[type].includes('tester');

/** Reviewer "changes" sends the ticket back to the implementer at most this many times. */
export const MAX_REVIEW_ROUNDS = 2;

/** Spec-review "changes" sends the proposal back to the spec-writer at most this many times; counted apart from the reviewer's (PIP-001/R7). */
export const MAX_SPEC_ROUNDS = 2;

export type Next = { stage: Role } | { done: true } | { blocked: string };

/** An answered blocker question carrying the legacy `raised_by: overseer` attribution grants one more round (PIP-002/R8). */
const answeredRoundQuestions = (questions: readonly Question[], who: 'reviewer' | 'spec-review'): number =>
  questions.filter((q) => q.kind === 'blocker' && q.raised_by === 'overseer' && q.answer !== null && q.text.startsWith(`the ${who} asked for changes `)).length;

/** An implementer record that handed its work to the tester: blocked, with its blockers kept (PIP-008/R13). */
export const isHandoff = (h: HistoryEntry): boolean => h.role === 'implementer' && h.result === 'blocked' && (h.blockers?.length ?? 0) > 0;

/** How many hand-offs a ticket may take before a test blocker needs a person (PIP-008/R13). */
export const MAX_HANDOFFS = 2;

/** Whether the ticket's pipeline runs a tester and none has finished done: the implementer may not run yet (PIP-001/R12). */
export const testerPending = (type: TicketType, lane: Lane | undefined, history: readonly HistoryEntry[], recorded?: string): boolean =>
  pipelineOf(type, lane, history, recorded).includes('tester') && !history.some((h) => h.role === 'tester' && h.result === 'done');

/** Why `ticket answer --back implementer` is refused while the tester has not finished (TKT-006/R4), or null when it is not. */
export const backRefusal = (id: string, type: TicketType, lane: Lane | undefined, history: readonly HistoryEntry[], role: Role): string | null =>
  role === 'implementer' && testerPending(type, lane, history)
    ? `${id} runs a tester stage and none has finished: tests come first, so go back to tester, not implementer`
    : null;

/**
 * The next stage. PIP-001/R12 holds the implementer back while a tester is pending, except in a merge reopening and what resumes
 * it (WSP-010/R2), and for a reopened entry as it stands (PIP-001/R4).
 */
export function nextStage(type: TicketType, history: readonly HistoryEntry[], questions: readonly Question[] = [], lane?: Lane, recorded?: string): Next {
  const route = routeOf(type, history, questions, lane, recorded);
  if ('stage' in route && route.stage === 'implementer' && history.at(-1)?.result !== 'reopened' && activeMergeFailures(history) === undefined
    && testerPending(type, lane, history, recorded)) return { stage: 'tester' };
  return route;
}

function routeOf(type: TicketType, history: readonly HistoryEntry[], questions: readonly Question[], lane?: Lane, recorded?: string): Next {
  const pipeline = pipelineOf(type, lane, history, recorded);
  const last = history[history.length - 1];
  if (!last) return { stage: pipeline[0] ?? 'implementer' };
  // A build stage that gave up its lane, done or blocked, is followed by the tester (PIP-021/R10).
  if (last.lane === 'full' && isBuildRecord(type, history, history.length - 1)) return { stage: 'tester' };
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
  // Only a finished review is a round: a blocked one did not judge anything (PIP-001/R3, R7).
  const rounds = history.filter((h) => h.role === 'reviewer' && h.result === 'done' && h.verdict === 'changes').length;
  const specRounds = history.filter((h) => h.role === 'spec-review' && h.result === 'done' && h.verdict === 'changes').length;
  if (last.role === 'spec-review' && last.verdict === 'changes') {
    if (specRounds > MAX_SPEC_ROUNDS + answeredRoundQuestions(questions, 'spec-review')) return { blocked: `the spec-review asked for changes ${specRounds} times; a person must decide` };
    return { stage: 'spec-writer' };
  }
  if (last.role === 'spec-review' && last.uncoveredScenarios !== undefined && laneOf(type, lane, history) === 'docs') {
    return last.uncoveredScenarios.length === 0 ? { done: true } : { stage: 'tester' };
  }
  if (last.role === 'reviewer') {
    if (last.verdict !== 'changes') return { done: true };
    if (rounds > MAX_REVIEW_ROUNDS + answeredRoundQuestions(questions, 'reviewer')) return { blocked: `the reviewer asked for changes ${rounds} times; a person must decide` };
    // A finding that names a gap in the spec goes back to the first stage that can fix it (PIP-001/R5).
    if (hasSpecFinding(type, history, last.findings ?? [])) {
      const back = pipeline.find((r) => r === 'spec-writer' || r === 'tester');
      if (back) return { stage: back };
    }
    // A finding that asks only for tests goes to the tester first; a task has no tester stage (PIP-001/R6).
    if (last.findings?.some((f) => f.tests === true) && pipeline.includes('tester')) return { stage: 'tester' };
    return { stage: 'implementer' };
  }
  // After a review round the fix goes straight back to review.
  if (last.role === 'implementer' && rounds > 0) return { stage: 'reviewer' };
  if (last.role === 'implementer' && last.reviewRequired === false) return { done: true };
  const after = pipeline[pipeline.indexOf(last.role) + 1];
  return after ? { stage: after } : { done: true };
}
