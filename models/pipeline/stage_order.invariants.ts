// Intent checks are append-only (the guard treats a removed or edited check as a weakening).
import { isDeepStrictEqual as equal } from 'node:util';
import type { HistoryEntry, Lane, Role, TicketType } from '../../src/core/schemas';
import type { Edge, Invariant, Probe, Witness } from '../explore';
import { lane, last, mergeFailures, next, ready, type Output } from './stage_order.explore';
import { absent, at, documented, initial, type Input, type State } from './stage_order.inputs';

type Step = Edge<State, Input, Output>;
type Check = (edge: Step) => boolean;
const check = (name: string, rule: string, holds: Check, shape?: (edge: Step) => string): Invariant<State, Input, Output> =>
  ({ name, rule, violations: (edge) => holds(edge) ? [] : [shape?.(edge) ?? 'unexpected outcome'] });
const seen = (name: string, rule: string, reached: Check): Witness<State, Input, Output> => ({ name, rule, reached });
const nextIs = (state: State, role: Role) => {
  const route = next(state);
  return 'stage' in route && route.stage === role;
};
const finalReview = (h: HistoryEntry | undefined) => h?.role === 'reviewer' && h.result === 'done' && h.verdict === 'approve';
const handoff = (h: HistoryEntry | undefined) => h?.role === 'implementer' && h.result === 'blocked' && !!h.blockers?.length;
/** Whether record `i` is a build stage's that gave up the build lane (PIP-021/R10). Any other implementer stage may record lane "full" and still finish (PIP-021/R4). */
export const gaveUpBuild = (history: readonly HistoryEntry[], i: number) =>
  history[i]?.role === 'implementer' && history[0]?.lane === 'build' && history.findIndex((h) => h.lane === 'full') === i;
/** Whether no implementer stage has finished since a reviewer's "changes" (PIP-061/R2). */
const fixing = (history: readonly HistoryEntry[]) => {
  const done = history.findLast((h, i) => h.result === 'done' && (h.role === 'reviewer' || (h.role === 'implementer' && !gaveUpBuild(history, i))));
  return done?.role === 'reviewer' && done.verdict === 'changes';
};
// The input supplies committed base policy independently of the stage's report and tree.
export const handoffLimit = (input: Input & { readonly maxHandoffs?: number }): number => input.maxHandoffs ?? 4;
const records = (edge: Step) => edge.after.data.history.length === edge.before.data.history.length + 1;
const accepted = (edge: Step) => edge.output.kind === 'admitted';
const review = (edge: Step, role: 'reviewer' | 'spec-review', verdict: 'approve' | 'changes') => {
  const entry = last(edge.after);
  return accepted(edge) && entry?.role === role && entry.result === 'done' && entry.verdict === verdict;
};

const full: Record<TicketType, readonly Role[]> = {
  proposal: ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'],
  bug: ['tester', 'implementer', 'reviewer'],
  task: ['implementer', 'reviewer'],
};
const light: Record<Exclude<Lane, 'full'>, readonly Role[]> = {
  docs: ['spec-writer', 'spec-review', 'reviewer'],
  tests: ['spec-writer', 'tester', 'reviewer'],
  build: ['spec-writer', 'spec-review', 'implementer', 'reviewer'],
};
const roles = (type: TicketType, current: Lane) => current === 'full' ? full[type] : light[current];
const reviewQuestions = (state: State) => state.data.questions.filter((q) => q.raised_by === 'overseer');
const roundQuestion = (state: State, role: Role) =>
  reviewQuestions(state).findLast((q) => q.text.startsWith('the ' + role + ' asked for changes '));
/** The done "changes" of a review in each of its counts, the current one last: an approval starts a new one (PIP-001/R3, R7). */
const counts = (state: State, role: Role): readonly number[] => {
  const list = [0];
  for (const h of state.data.history) {
    if (h.role !== role || h.result !== 'done') continue;
    if (h.verdict === 'approve') list.push(0);
    else if (h.verdict === 'changes') list.push((list.pop() ?? 0) + 1);
  }
  return list;
};
const changes = (state: State, role: Role) => counts(state, role).at(-1) ?? 0;
const allChanges = (state: State, role: Role) => counts(state, role).reduce((sum, n) => sum + n, 0);
/** The rounds granted in the current count: each "changes" past the second in an earlier count used up one answer (PIP-002/R8). */
const granted = (state: State, role: Role) =>
  reviewQuestions(state).filter((q) => q.answer !== null && q.text.startsWith('the ' + role + ' asked for changes ')).length
    - counts(state, role).slice(0, -1).reduce((used, n) => used + Math.max(0, n - 2), 0);
function stuckAfterAnswer({ before, after, action }: Step): string {
  const role = last(before)?.role;
  if ((role === 'reviewer' || role === 'spec-review') && action.input.kind === 'answer' && !action.input.back
    && before.data.status === 'blocked' && action.input.question === roundQuestion(before, role)?.id
    && changes(before, role) > 3 + granted(before, role) && 'blocked' in next(after)
    && before.data.history.some((h) => h.role === role && h.result === 'blocked' && h.verdict === 'changes')) {
    return role + ' counted blocked verdicts before asking a person';
  }
  return 'unexpected outcome';
}
const canRunLightException = (state: State) => {
  // Reviewer changes can send the implementer into a light lane. A blocked or explicitly
  // reopened implementer from that fix retains its permission to run.
  if (last(state)?.role === 'implementer' && last(state)?.result === 'reopened'
    && state.data.history.some((h) => h.role === 'implementer' && h.result === 'done')) return true;
  const relevant = state.data.history.findLast((h) => h.role !== 'implementer' && h.result === 'done');
  return relevant?.role === 'reviewer' && relevant.verdict === 'changes';
};

function testFirstShape(edge: Step): string[] {
  const { after } = edge;
  if (after.data.type === 'task' || lane(after) !== 'full' || after.data.status !== 'open'
    || !nextIs(after, 'implementer') || after.data.history.some((h) => h.role === 'tester' && h.result === 'done')) return [];
  const history = after.data.history;
  const entry = last(after);
  if (!entry || (entry.role === 'implementer' && entry.result !== 'reopened' && entry.lane !== 'full')) return [];
  const widening = history.find((h) => h.lane === 'full');
  const cause = entry.mergeFailures?.length ? 'merge reopening' : entry.result === 'reopened' ? '--back implementer' : entry.role + ' ' + entry.result + (entry.verdict ? '/' + entry.verdict : '');
  const first = history[0]?.lane ?? 'full';
  const pivot = widening ? widening.role + ' ' + widening.result + (widening.verdict ? '/' + widening.verdict : '') : 'none';
  return [after.data.type + ' ' + first + ' | widened by ' + pivot + ' | ' + cause];
}

function knownRefusal(edge: Step): string | undefined {
  const input = edge.action.input;
  if (input.kind !== 'report') return;
  const { report: r } = input;
  const findings = r.findings;
  const build = r.role === 'implementer' && lane(edge.before) === 'build';
  if (r.result === 'blocked' && r.blockers.length === 0) return 'result blocked needs at least one blocker: { text, cites }';
  if (r.blockers.some((b) => b.tests)) {
    if (edge.before.data.type === 'task') return 'a task has no tester stage: fix the test in this stage, and drop tests: true from the blocker';
    if (build) return 'the build lane has no tester stage: fix the test in this stage, and drop tests: true from the blocker';
    if (r.blockers.some((b) => b.external)) return 'a blocker is marked tests or external, not both';
  }
  if ((r.role === 'reviewer' || r.role === 'spec-review') && r.result === 'blocked' && (r.verdict !== null || findings.length > 0)) {
    return 'a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict';
  }
  if (r.role === 'reviewer') {
    if (findings.some((f) => f.spec) && edge.before.data.type !== 'proposal') {
      return 'a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal';
    }
    if (findings.some((f) => f.tests) && r.verdict !== 'changes') return 'a finding marked tests: true needs verdict changes';
    if (findings.some((f) => f.cites.includes(absent))) return 'a finding cites ' + absent + ', which does not exist';
    if (r.verdict === 'approve' && r.summary.includes('Missing')) return 'an approval names a gap; give changes, or reword if it is not one';
  }
  if (r.result === 'done' && r.verdict === null && (r.role === 'reviewer' || r.role === 'spec-review')) {
    return 'the ' + r.role + ' sets verdict: approve or changes';
  }
  if (r.role === 'implementer' && !build && r.mutations?.length) return 'only the tester lists mutations; leave them out of the implementer\'s report';
}

function recordedReport(edge: Step): boolean {
  const input = edge.action.input;
  if (input.kind !== 'report' || !accepted(edge)) return true;
  const { report: r } = input;
  const h = last(edge.after);
  if (!h || !records(edge)) return false;
  const review = r.role === 'reviewer' || r.role === 'spec-review';
  const writesDocs = r.result === 'done' && (r.role === 'spec-writer' || r.role === 'tester');
  const build = r.role === 'implementer' && lane(edge.before) === 'build' && r.lane !== 'full';
  const namesMutations = r.result === 'done' && (r.role === 'tester' || build);
  const optional = <T>(keep: boolean, value?: T[]) => keep && value?.length ? value : undefined;
  const expectedSummary = r.summary.trim().split(/\s+/).join(' ');
  const subject = edge.before.data.id + ' ' + r.role + ': ' + expectedSummary;
  const expectedSubject = subject.length > 120 ? subject.slice(0, 119).trimEnd() + '…' : subject;
  return h.at === at && h.role === r.role && h.result === r.result && h.summary === expectedSummary && h.verdict === r.verdict
    && h.duration_s === 7 && h.refusals === (edge.before.refusals || undefined)
    && equal(h.findings, optional(review, r.findings)) && equal(h.documents, optional(writesDocs, r.documents))
    && equal(h.checklist, optional(r.result === 'done' && r.role === 'spec-writer', r.checklist))
    && equal(h.mutations, optional(namesMutations, r.mutations))
    && equal(h.assumed, r.assumed) && 'plan' in edge.output && edge.output.plan?.commitMessage === expectedSubject;
}

export const invariants: readonly Invariant<State, Input, Output>[] = [
  check('done only on reviewer approval', 'PIP-001/S4, S9', ({ after }) =>
    after.data.status !== 'done' || finalReview(last(after)) && equal(next(after), { done: true })),
  check('open has a permitted next stage', 'PIP-001/R1–R9, PIP-021/R1, R8', ({ after }) => {
    if (after.data.status !== 'open') return true;
    const route = next(after);
    // An answer to a different question can leave the round-limit blocker active.
    if (!ready(after)) return after.data.questions.some((q) => q.answer === null);
    return 'stage' in route && (roles(after.data.type, lane(after)).includes(route.stage)
      || (route.stage === 'implementer' && canRunLightException(after)));
  }, stuckAfterAnswer),
  check('lane stays fixed or widens', 'PIP-021/R2–R4, R8', ({ before, after, action, output }) => {
    if (before.data.history.length > 0 && lane(before) !== lane(after) && lane(after) !== 'full') return false;
    if (before.data.history.length > 0 && action.input.kind === 'edit-lane' && lane(before) !== lane(after)) return false;
    if (after.data.type !== 'proposal') return lane(after) === 'full';
    if (before.data.history.length === 0 && action.input.kind === 'report' && output.kind === 'invalid') {
      const expected = before.data.lane === 'full' ? undefined : before.data.lane;
      return last(after)?.lane === expected && lane(after) === (expected ?? 'full');
    }
    if (action.input.kind === 'report' && output.kind === 'admitted') {
      if (action.input.report.lane === 'full' && lane(after) !== 'full') return false;
      if (before.data.history.length === 0 && action.input.report.lane !== 'full') {
        return lane(after) === (before.data.lane ?? 'full')
          && last(after)?.lane === (before.data.lane === 'full' ? undefined : before.data.lane);
      }
    }
    return true;
  }),
  check('light stages follow their lane', 'PIP-001/R9, PIP-021/R1, R8', ({ before, action }) => {
    if (action.input.kind !== 'report') return true;
    const current = lane(before);
    const role = action.input.report.role;
    const order = roles(before.data.type, current);
    if (before.data.history.length === 0) return role === order[0];
    return order.includes(role) || role === 'implementer' && canRunLightException(before);
  }),
  check('limits wait for a person and grant one round', 'PIP-001/R3, R7; PIP-002/R8', (edge) => {
    const { before, after, action } = edge;
    for (const role of ['reviewer', 'spec-review'] as const) {
      if (review(edge, role, 'changes') && changes(after, role) > 2 + granted(before, role)) {
        const q = roundQuestion(after, role);
        const reason = `the ${role} asked for changes ${changes(after, role)} times; a person must decide`;
        if (after.data.status !== 'blocked' || ready(after) || !equal(next(after), { blocked: reason })
          || q?.kind !== 'blocker' || q.answer !== null || q.text !== reason + '. How should ' + after.data.id + ' proceed?') return false;
      }
      if (action.input.kind === 'answer' && !action.input.back && action.input.question === roundQuestion(before, role)?.id
        && last(before)?.role === role && last(before)?.result === 'done' && before.data.status === 'blocked') {
        if (granted(after, role) !== granted(before, role) + 1 || 'blocked' in next(after)) return false;
      }
    }
    return true;
  }, stuckAfterAnswer),
  check('test hand-offs are bounded and route on tree result', 'PIP-008/R13, R14; PIP-001/R8', (edge) => {
    const { before, after, action } = edge;
    if (action.input.kind !== 'report' || !accepted(edge)) return true;
    const { report: r, evidence } = action.input;
    const h = last(after);
    if (r.role === 'implementer' && r.result === 'blocked') {
      const canHand = before.data.type !== 'task' && lane(before) !== 'build' && roles(before.data.type, lane(before)).includes('tester')
        && r.blockers.length > 0 && r.blockers.every((b) => b.tests) && before.data.history.filter(handoff).length < handoffLimit(action.input);
      if (canHand && evidence !== 'stub') {
        return equal(h?.blockers, r.blockers) && after.data.status === 'open' && nextIs(after, 'tester') && equal(after.data.questions, before.data.questions);
      }
      if (h?.blockers !== undefined || after.data.status !== 'blocked' || ready(after)
        || after.data.questions.length !== before.data.questions.length + r.blockers.length) return false;
      if (canHand && evidence === 'stub') return after.data.questions.at(-1)?.text.endsWith('Not handed to the tester: SPEC-STUB is still in src/fixture.ts; replace every stub with the real code') === true;
    }
    if (r.role === 'tester' && r.result === 'done') {
      const lastWork = before.data.history.findLast((h) => h.result !== 'reopened' && (h.role === 'implementer' || h.role === 'reviewer'));
      // Lint and typecheck use the combined tree (PIP-057/R2). The evidence also
      // includes the ordinary tester test verdict (PIP-006/R9, PIP-026, PIP-008/R14).
      // Until an implementer stage proves the tests a review asked for, the tester never skips it (PIP-008/R14, PIP-061/R2).
      if (lastWork && handoff(lastWork)) {
        const fix = fixing(before.data.history.slice(0, before.data.history.lastIndexOf(lastWork)));
        return h?.passed === (!fix && evidence !== 'red' && evidence !== 'stub') && nextIs(after, h.passed ? 'reviewer' : 'implementer');
      }
      return h?.passed === undefined;
    }
    return h?.passed === undefined;
  }),
  { name: 'test first', rule: 'PIP-001 intent, PIP-021/R9–R10, WSP-010/R2', violations: testFirstShape },
  check('report checks precede recording', 'PIP-004/R2–R9, R13; PIP-018/R3; PIP-022/R1; PIP-046/R3; PIP-053/R5', (edge) => {
    if (edge.action.input.kind !== 'report' || !('problems' in edge.output)) return true;
    const { before, after, output } = edge;
    const problem = knownRefusal(edge);
    if (problem && (output.kind === 'unchecked' || !equal(output.problems, [problem]))) return false;
    if (edge.action.label.endsWith('approve follow-up') && !accepted(edge)) return false;
    if (output.kind === 'admitted') return output.attempt === null && output.problems.length === 0;
    if (output.kind === 'unchecked') {
      // The explorer can admit the stage on the same edge as its first report.
      const route = before.data.status === 'in_progress' ? { stage: before.data.stage } : next(before);
      return 'stage' in route && route.stage !== null && output.problems.length > 0 && output.attempt === null
        && equal(after.data, { ...before.data, status: 'in_progress', stage: route.stage })
        && after.refusals === before.refusals;
    }
    if (output.attempt !== before.refusals + 1 || !output.problems.length) return false;
    if (output.kind === 'refused') return after.data.status === 'in_progress' && !records(edge)
      && output.attempt < 3 && after.refusals === output.attempt && equal(after.data.questions, before.data.questions);
    const q = after.data.questions.at(-1);
    const role = edge.action.input.report.role;
    return output.attempt === 3 && records(edge) && last(after)?.result === 'blocked'
      && last(after)?.summary === 'invalid report' && last(after)?.verdict === null
      && last(after)?.refusals === 3 && after.data.status === 'blocked' && after.data.stage === null
      && q?.id === `Q${before.data.questions.length + 1}` && q.raised_by === role && q.kind === 'blocker'
      && q.answer === null && q.default === null
      && q.text === 'The ' + role + ' stage ended with an invalid report: ' + output.problems.join('; ') + '. Answer to resume.';
  }),
  check('accepted reports preserve the stage record and subject', 'PIP-008/R1, R10, R11; PIP-019/R3', recordedReport),
  check('advance plan status and next agree with its record', 'PIP-008/R2, R6, R13', ({ after, output }) => {
    if (!('plan' in output) || !output.plan) return true;
    const route = next(after);
    return output.plan.status === after.data.status && after.data.stage === null
      && output.plan.next === (after.data.status === 'open' && 'stage' in route ? route.stage : null);
  }),
  check('reopening resumes the requested role', 'PIP-001/R4, WSP-010/R2, TKT-006/R4', (edge) => {
    const { after, action } = edge;
    if (action.input.kind === 'merge-refused') {
      return after.data.status === 'open' && nextIs(after, 'implementer')
        && equal(mergeFailures(after), ['EXP-001/S2 fixture']) && equal(after.data.questions, edge.before.data.questions);
    }
    if (action.input.kind === 'answer' && action.input.back && edge.output.kind === 'back') return nextIs(after, action.input.back);
    return true;
  }),
  check('a blocked review judges nothing', 'PIP-004/R14, PIP-001/R3, R7', (edge) => {
    const { after, action, output } = edge;
    if (action.input.kind !== 'report') return true;
    const { report: r } = action.input;
    const judges = (r.role === 'reviewer' || r.role === 'spec-review') && r.result === 'blocked' && (r.verdict !== null || r.findings.length > 0);
    // A report that sets a verdict or findings on a blocked review is refused and records nothing.
    if (judges && !(output.kind === 'refused' || output.kind === 'invalid' && last(after)?.verdict === null && last(after)?.findings === undefined)) return false;
    // Only a finished review is a round: no recorded blocked review changes the round counts.
    const route = next(after);
    if ('blocked' in route) {
      const role = last(after)?.role;
      if (role !== 'reviewer' && role !== 'spec-review') return false;
      return changes(after, role) > 2 + granted(after, role);
    }
    return true;
  }),
  check('an answer leaves a runnable stage or a question', 'TKT-006/R2, PIP-001/R3, R7, PIP-002/R8', ({ before, after, action, output }) => {
    if (action.input.kind !== 'answer' || output.kind === 'back-refused') return true;
    const asked = action.input.question;
    const question = before.data.questions.find((q) => q.id === asked);
    if (!question || question.answer !== null) return true;
    if (after.data.status === 'open') {
      const route = next(after);
      // Another unanswered question may still hold a round-limit blocker; with none, a stage must run.
      return !ready(after) ? after.data.questions.some((q) => q.answer === null) : 'stage' in route;
    }
    return after.data.status === 'done';
  }, stuckAfterAnswer),
  check('--back implementer waits for a finished tester', 'TKT-006/R4, PIP-001/R12', ({ before, after, action, output }) => {
    if (action.input.kind !== 'answer' || action.input.back !== 'implementer') return true;
    const testerPending = roles(before.data.type, lane(before)).includes('tester') && !before.data.history.some((h) => h.role === 'tester' && h.result === 'done');
    if (!testerPending) return output.kind === 'back' && nextIs(after, 'implementer');
    return output.kind === 'back-refused' && equal(after, before);
  }),
  check('the implementer waits for a finished tester', 'PIP-001/R12, PIP-021/R3, R8', ({ after }) => {
    // Where the lane runs a tester and none has finished, only a merge reopening (WSP-010/R2) may name the implementer.
    if (after.data.status !== 'open' || after.data.type === 'task' || !roles(after.data.type, lane(after)).includes('tester')
      || after.data.history.some((h) => h.role === 'tester' && h.result === 'done') || !nextIs(after, 'implementer')) return true;
    return mergeFailures(after) !== undefined || last(after)?.result === 'reopened';
  }),
  check('a review that asks for changes keeps the lane', 'PIP-021/R8', (edge) => !review(edge, 'reviewer', 'changes')
    || edge.action.input.kind === 'report' && edge.action.input.report.lane === 'full' || lane(edge.after) === lane(edge.before)),
];

function straight(type: TicketType, expected: readonly Role[], selected: Lane | undefined, exact = true): Check {
  return ({ after }) => after.data.type === type && (!exact || after.data.lane === selected)
    && after.data.status === 'done' && equal(after.data.history.map((h) => h.role), expected)
    && after.data.history.every((h) => h.result === 'done');
}

export const witnesses: readonly Witness<State, Input, Output>[] = [
  seen('full proposal order with default lane', 'PIP-001/R1, R9', straight('proposal', full.proposal, undefined)),
  seen('full proposal order with explicit full lane', 'PIP-001/R1, R9', straight('proposal', full.proposal, 'full')),
  seen('full bug order', 'PIP-001/R1', straight('bug', full.bug, undefined)),
  seen('full task order', 'PIP-001/R1', straight('task', full.task, undefined)),
  seen('approval finishes', 'PIP-001/S4, S9', ({ after }) => after.data.status === 'done' && finalReview(last(after))),
  seen('answered blocker resumes same role', 'PIP-001/R2', (edge) => {
    const blocked = last(edge.before);
    return edge.output.kind === 'answered' && blocked?.result === 'blocked' && ready(edge.after)
      && nextIs(edge.after, blocked.role);
  }),
  seen('plain changes and fix return to review', 'PIP-001/R3', (edge) =>
    accepted(edge) && last(edge.before)?.role === 'reviewer' && last(edge.before)?.verdict === 'changes'
    && last(edge.after)?.role === 'implementer' && last(edge.after)?.result === 'done' && nextIs(edge.after, 'reviewer')),
  seen('reviewer limit blocks and one answer grants a round', 'PIP-001/R3, PIP-002/R8', (edge) =>
    edge.output.kind === 'answered' && roundQuestion(edge.before, 'reviewer')?.answer === null
    && changes(edge.before, 'reviewer') === 3 && !ready(edge.before) && ready(edge.after) && nextIs(edge.after, 'implementer')),
  seen('--back schedules a finished role', 'PIP-001/R4, TKT-006/R4', ({ after, action, output }) =>
    output.kind === 'back' && action.input.kind === 'answer' && !!action.input.back && nextIs(after, action.input.back)),
  ...(['bug', 'task'] as const).map((type) => seen(type + ' accepts older spec finding in history', 'PIP-001/R3, S15',
    ({ before, action }) => before.data.type === type && last(before)?.findings?.some((finding) => finding.spec) === true
      && action.input.kind === 'report' && action.input.report.role === 'implementer')),
  seen('older proposal continues from its recorded stage', 'PIP-001/R1, S23', ({ before, action }) =>
    before.data.type === 'proposal' && before.data.history[0]?.summary === 'legacy' && last(before)?.role === 'tester'
    && action.input.kind === 'report' && action.input.report.role === 'implementer'),
  seen('spec finding goes to the fix stage', 'PIP-001/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && !!last(edge.after)?.findings?.some((f) => f.spec) && nextIs(edge.after, 'implementer')),
  seen('documented citation with a tests mark goes to the fix stage', 'PIP-001/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes tests cites document'
    && edge.before.data.history.some((h) => h.role === 'tester' && h.documents?.includes(documented)) && nextIs(edge.after, 'implementer')),
  seen('unmarked documented citation goes to the fix stage', 'PIP-001/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes cites document'
    && edge.before.data.history.some((h) => h.role === 'tester' && h.documents?.includes(documented)) && nextIs(edge.after, 'implementer')),
  seen('undocumented citation does not send reviewer back to writer', 'PIP-001/R3, R5, PIP-014/R6', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes'
    && edge.before.data.history.some((h) => h.role === 'tester' && h.documents?.includes(documented)) && nextIs(edge.after, 'implementer')),
  seen('tests finding goes to the fix stage', 'PIP-001/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.before.data.type !== 'task' && edge.action.label === 'reviewer changes tests'
    && nextIs(edge.after, 'implementer')),
  seen('separate marks go to one fix stage', 'PIP-001/R3, S13', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes mixed' && nextIs(edge.after, 'implementer')),
  seen('task tests finding returns to implementer', 'PIP-001/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.before.data.type === 'task' && edge.action.label === 'reviewer changes tests'
    && !nextIs(edge.after, 'tester') && nextIs(edge.after, 'implementer')),
  seen('spec-review approval leads to tester', 'PIP-001/R7', (edge) => review(edge, 'spec-review', 'approve') && nextIs(edge.after, 'tester')),
  seen('spec-review changes return to writer', 'PIP-001/R7', (edge) => review(edge, 'spec-review', 'changes') && nextIs(edge.after, 'spec-writer')),
  seen('spec-review limit blocks and one answer grants a round', 'PIP-001/R7, PIP-002/R8', (edge) =>
    edge.output.kind === 'answered' && roundQuestion(edge.before, 'spec-review')?.answer === null
    && changes(edge.before, 'spec-review') === 3 && !ready(edge.before) && ready(edge.after) && nextIs(edge.after, 'spec-writer')),
  seen('review limit ignores spec-review rounds', 'PIP-001/R3, R7', (edge) =>
    review(edge, 'reviewer', 'changes') && allChanges(edge.after, 'spec-review') >= 2 && changes(edge.after, 'reviewer') === 1
    && edge.after.data.status === 'open'),
  seen('an approval starts the count of rounds anew', 'PIP-001/R3, S42', (edge) =>
    review(edge, 'reviewer', 'changes') && allChanges(edge.after, 'reviewer') === 3 && changes(edge.after, 'reviewer') === 1
    && edge.after.data.status === 'open' && nextIs(edge.after, 'implementer')),
  seen('second hand-off accepted', 'PIP-001/R8, PIP-008/R13', (edge) => accepted(edge) && handoff(last(edge.after))
    && edge.after.data.history.filter(handoff).length === 2 && nextIs(edge.after, 'tester')),
  seen('third hand-off needs a person', 'PIP-008/R13', (edge) =>
    edge.action.label === 'implementer blocked tests' && accepted(edge) && edge.before.data.history.filter(handoff).length === 2
    && !handoff(last(edge.after)) && edge.after.data.status === 'blocked' && !ready(edge.after)),
  seen('default fourth hand-off reaches the tester', 'PIP-001/R8, PIP-008/R13, S28', (edge) =>
    !('maxHandoffs' in edge.action.input) && accepted(edge) && handoff(last(edge.after))
    && edge.after.data.history.filter(handoff).length === 4 && nextIs(edge.after, 'tester')),
  seen('default fifth hand-off needs a person', 'PIP-008/R13, S28', (edge) =>
    !('maxHandoffs' in edge.action.input) && edge.action.label === 'implementer blocked tests' && accepted(edge)
    && edge.before.data.history.filter(handoff).length === 4 && !handoff(last(edge.after))
    && edge.after.data.status === 'blocked' && !ready(edge.after)),
  ...([true, false] as const).map((passed) => seen('hand-off tester passed=' + String(passed), 'PIP-001/R8, PIP-008/R14',
    (edge) => accepted(edge) && last(edge.after)?.passed === passed && nextIs(edge.after, passed ? 'reviewer' : 'implementer'))),
  seen('a passing tester in a fix round returns to the implementer', 'PIP-001/R3, PIP-008/R14, S29', (edge) =>
    accepted(edge) && edge.action.label === 'tester done green' && handoff(last(edge.before))
    && fixing(edge.before.data.history.slice(0, -1)) && last(edge.after)?.passed === false && nextIs(edge.after, 'implementer')),
  ...(['docs', 'tests', 'build'] as const).map((selected) => seen(selected + ' lane order', 'PIP-001/R9, PIP-021/R1',
    straight('proposal', light[selected], selected))),
  seen('first light record wins over later edit', 'PIP-021/R2', ({ before, after, output }) =>
    output.kind === 'lane-edited' && lane(before) !== 'full' && lane(after) === lane(before) && after.data.lane === 'full'),
  seen('later full record keeps the full lane', 'PIP-021/R3', (edge) =>
    accepted(edge) && lane(edge.before) === 'full' && edge.before.data.history.some((h) => h.lane === 'full')
    && last(edge.after)?.lane === undefined && lane(edge.after) === 'full'),
  ...(['done', 'blocked'] as const).map((result) => seen('explicit full on ' + result + ' widens', 'PIP-021/R4',
    (edge) => accepted(edge) && last(edge.after)?.result === result && lane(edge.before) !== 'full'
      && edge.action.input.kind === 'report' && edge.action.input.report.lane === 'full' && lane(edge.after) === 'full')),
  seen('plain light-lane review keeps lane and sends implementer', 'PIP-021/R8', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes' && lane(edge.before) === 'docs'
    && lane(edge.after) === 'docs' && nextIs(edge.after, 'implementer')),
  seen('marked light-lane review keeps lane and sends implementer', 'PIP-021/R8', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes tests' && lane(edge.before) !== 'full'
    && lane(edge.after) === lane(edge.before) && nextIs(edge.after, 'implementer')),
  ...(['done', 'blocked'] as const).map((result) => seen('build gives up on ' + result, 'PIP-021/R10',
    (edge) => accepted(edge) && lane(edge.before) === 'build' && last(edge.after)?.role === 'implementer'
      && last(edge.after)?.result === result && last(edge.after)?.lane === 'full' && nextIs(edge.after, 'tester'))),
  seen('build can give up with no test results', 'PIP-021/R10', (edge) =>
    accepted(edge) && lane(edge.before) === 'build' && edge.action.label === 'implementer done full missing evidence'
    && lane(edge.after) === 'full' && nextIs(edge.after, 'tester')),
  seen('answered build blocker moves on to tester', 'PIP-021/R10', (edge) =>
    edge.output.kind === 'answered' && last(edge.after)?.role === 'implementer' && last(edge.after)?.lane === 'full'
    && last(edge.after)?.result === 'blocked' && ready(edge.after) && nextIs(edge.after, 'tester')),
  seen('light-lane merge refusal reopens implementer in full', 'WSP-010/R2, PIP-001/R4', (edge) =>
    edge.output.kind === 'merge-reopened' && lane(edge.before) === 'docs' && lane(edge.after) === 'full' && nextIs(edge.after, 'implementer')),
  seen('widening review runs the tester before the implementer', 'PIP-001/R12, PIP-021/R3', (edge) =>
    review(edge, 'reviewer', 'changes') && edge.action.label === 'reviewer changes full' && lane(edge.before) !== 'full'
    && lane(edge.after) === 'full' && !edge.after.data.history.some((h) => h.role === 'tester' && h.result === 'done') && nextIs(edge.after, 'tester')),
  seen('answered widening implementer block resumes with the tester', 'PIP-001/R12, PIP-021/R3', (edge) =>
    edge.output.kind === 'answered' && last(edge.after)?.role === 'implementer' && last(edge.after)?.result === 'blocked'
    && !handoff(last(edge.after)) && lane(edge.after) === 'full' && ready(edge.after) && nextIs(edge.after, 'tester')),
  seen('merge reopening still names the implementer', 'WSP-010/R2, PIP-001/R12', (edge) =>
    edge.output.kind === 'merge-reopened' && !edge.after.data.history.some((h) => h.role === 'tester' && h.result === 'done')
    && lane(edge.after) === 'full' && nextIs(edge.after, 'implementer')),
  seen('--back implementer is refused before a tester finished', 'TKT-006/R4, PIP-001/R12', ({ action, output }) =>
    output.kind === 'back-refused' && action.input.kind === 'answer' && action.input.back === 'implementer'),
  seen('--back implementer after a finished tester', 'TKT-006/R4, PIP-001/R12', ({ before, action, output }) =>
    output.kind === 'back' && action.input.kind === 'answer' && action.input.back === 'implementer'
    && before.data.history.some((h) => h.role === 'tester' && h.result === 'done')),
  seen('blocked review with a verdict is refused', 'PIP-004/R14', ({ action, output }) =>
    output.kind === 'refused' && action.input.kind === 'report' && action.input.report.result === 'blocked'
    && (action.input.report.role === 'reviewer' || action.input.report.role === 'spec-review') && action.input.report.verdict !== null),
  seen('blocked reviews are not rounds', 'PIP-001/R3, R7', (edge) =>
    accepted(edge) && last(edge.after)?.role === 'reviewer' && last(edge.after)?.verdict === 'changes'
    && edge.before.data.history.filter((h) => h.role === 'reviewer' && h.result === 'blocked').length >= 3
    && edge.after.data.status === 'open' && nextIs(edge.after, 'implementer')),
  seen('older blocked verdicts are not rounds', 'PIP-001/R3, R7', (edge) =>
    accepted(edge) && last(edge.after)?.role === 'implementer'
    && edge.before.data.history.filter((h) => h.result === 'blocked' && h.verdict === 'changes').length >= 3
    && nextIs(edge.after, 'reviewer')),
  seen('older blocked spec-review verdicts are not rounds', 'PIP-001/R7', (edge) =>
    accepted(edge) && last(edge.after)?.role === 'spec-writer'
    && edge.before.data.history.filter((h) => h.role === 'spec-review' && h.result === 'blocked' && h.verdict === 'changes').length >= 3
    && nextIs(edge.after, 'spec-review')),
  seen('answer after the limit question leaves a stage', 'TKT-006/R2, PIP-002/R8', (edge) =>
    edge.output.kind === 'answered' && last(edge.before)?.role === 'reviewer' && last(edge.before)?.verdict === 'changes'
    && changes(edge.before, 'reviewer') === 3 && edge.after.data.status === 'open' && ready(edge.after) && nextIs(edge.after, 'implementer')),
  seen('third refusal records real planInvalid', 'PIP-018/R3', (edge) => edge.output.kind === 'invalid' && edge.output.attempt === 3),
  seen('missing test results do not use a refusal', 'PIP-022/R1', (edge) => edge.output.kind === 'unchecked' && edge.output.attempt === null),
];

// Longer specified traces pin outcomes beyond the BFS bound, with ordinary raw actions.
const proposal = ['spec-writer done', 'spec-review approve', 'tester done', 'implementer done'];
const fix = ['reviewer changes', 'implementer done'];
const hand = ['implementer blocked tests', 'tester done'];
const specRound = ['spec-writer done', 'spec-review changes'];
const legacy = (type: TicketType, history: HistoryEntry[]): State => {
  const state = initial(type);
  return { ...state, data: { ...state.data, history } };
};
const oldDone = (role: Role): HistoryEntry => ({ at, role, result: 'done', summary: 'legacy', verdict: null, assumed: [] });
const oldSpecFinding: HistoryEntry = {
  ...oldDone('reviewer'), verdict: 'changes',
  findings: [{ spec: true, cites: [documented], text: 'Old spec finding.' }],
};
const oldBlockedReviews = (count: number, role: 'reviewer' | 'spec-review'): HistoryEntry[] =>
  Array.from({ length: count }, () => ({ ...oldDone(role), result: 'blocked' as const, verdict: 'changes' as const, findings: [{ cites: [documented], text: 'Old blocked finding.' }] }));
const oldChanges = (role: 'reviewer' | 'spec-review'): HistoryEntry => ({ ...oldDone(role), verdict: 'changes', findings: [{ cites: [documented], text: 'Old finding.' }] });
export const probes: readonly Probe<State>[] = [
  { initial: legacy('proposal', [oldDone('spec-writer'), oldDone('tester')]), actions: ['implementer done', 'reviewer approve'] },
  { initial: legacy('bug', [oldDone('tester'), oldDone('implementer'), oldSpecFinding]), actions: ['implementer done', 'reviewer approve'] },
  { initial: legacy('task', [oldDone('implementer'), oldSpecFinding]), actions: ['implementer done', 'reviewer approve'] },
  { initial: initial('proposal'), actions: [...proposal, ...fix, ...fix, 'reviewer changes', 'answer Q1', 'implementer done', 'reviewer changes', 'answer Q2'] },
  { initial: initial('proposal'), actions: [...specRound, ...specRound, ...specRound, 'answer Q1', ...specRound, 'answer Q2', ...proposal, 'reviewer changes'] },
  { initial: initial('bug'), actions: ['tester done', ...hand, ...hand, 'implementer blocked tests', 'answer Q1'] },
  { initial: initial('bug'), actions: ['tester done', 'implementer blocked tests', 'tester done green', 'reviewer approve'] },
  { initial: initial('bug'), actions: ['tester done', 'implementer done', 'reviewer changes', 'implementer blocked tests', 'tester done green', 'implementer done', 'reviewer approve'] },
  { initial: initial('proposal', 'full', 'delta'), actions: ['spec-writer done', 'spec-review approve', 'tester done documents', 'implementer done', 'reviewer changes tests cites document'] },
  { initial: initial('proposal', 'full', 'delta'), actions: ['spec-writer done', 'spec-review approve', 'tester done documents', 'implementer done', 'reviewer changes cites document'] },
  { initial: initial('proposal', 'full', 'delta'), actions: ['spec-writer done', 'spec-review approve', 'tester done documents', 'implementer done', 'reviewer changes'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer approve', 'refused merge'] },
  { initial: initial('proposal', 'build'), actions: ['spec-writer done', 'spec-review approve', 'implementer blocked full', 'answer Q1', 'tester done'] },
  { initial: initial('proposal', 'build'), actions: ['spec-writer done', 'spec-review approve', 'implementer done', 'reviewer changes full'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer blocked full', 'answer Q1', 'reviewer changes'] },
  { initial: initial('proposal', 'build'), actions: ['spec-writer done', 'spec-review approve', 'implementer done', 'reviewer blocked full', 'answer Q1', 'reviewer changes'] },
  // A blocked review that sets a verdict is refused (PIP-004/R14) and the review goes on from a plain block.
  { initial: initial('proposal', 'build'), actions: ['spec-writer done', 'spec-review approve', 'implementer done', 'reviewer blocked changes full', 'reviewer blocked approve full', 'reviewer blocked full', 'answer Q1', 'reviewer changes'] },
  { initial: initial('proposal'), actions: ['spec-writer done', 'spec-review blocked changes', 'spec-review blocked', 'answer Q1', 'spec-review blocked', 'answer Q2', 'spec-review blocked', 'answer Q3', 'spec-review changes', 'spec-writer done', 'spec-review approve'] },
  { initial: initial('task'), actions: ['implementer done', 'reviewer blocked changes', 'reviewer blocked', 'answer Q1', 'reviewer blocked', 'answer Q2', 'reviewer blocked', 'answer Q3', 'reviewer changes', 'implementer done', 'reviewer approve'] },
  { initial: initial('task'), actions: ['implementer done', 'reviewer blocked', 'answer Q1', 'reviewer blocked', 'answer Q2', 'reviewer blocked', 'answer Q3', 'reviewer changes', 'implementer done', 'reviewer changes', 'implementer done', 'reviewer changes', 'answer Q4', 'implementer done'] },
  // The reviewer's approval ends a count of two; the merge refusal reopens the ticket and the next "changes" is the first of a new count.
  { initial: initial('task'), actions: ['implementer done', ...fix, ...fix, 'reviewer approve', 'refused merge', 'implementer done', 'reviewer changes'] },
  // Histories recorded before a blocked review's verdict was refused: those records are not rounds.
  { initial: legacy('task', [oldDone('implementer'), ...oldBlockedReviews(3, 'reviewer'), oldChanges('reviewer')]), actions: ['implementer done', 'reviewer approve'] },
  { initial: legacy('proposal', [oldDone('spec-writer'), ...oldBlockedReviews(3, 'spec-review'), oldChanges('spec-review')]), actions: ['spec-writer done', 'spec-review approve'] },
  { initial: initial('proposal'), actions: [...proposal, 'reviewer blocked', 'answer Q1 --back implementer'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer blocked', 'answer Q1', 'reviewer approve', 'refused merge', 'answer Q1 --back reviewer', 'reviewer changes'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer blocked', 'answer Q1', 'reviewer changes', 'implementer done full', 'answer Q1 --back implementer'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer blocked', 'answer Q1', 'reviewer approve full', 'refused merge', 'answer Q1 --back reviewer', 'reviewer changes'] },
  { initial: initial('proposal', 'build'), actions: ['spec-writer done', 'spec-review approve', 'implementer done', 'reviewer blocked', 'answer Q1', 'reviewer approve full', 'answer Q1 --back implementer'] },
];
