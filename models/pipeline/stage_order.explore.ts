import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { planAdvance, planInvalid, type AdvancePlan } from '../../src/core/advance';
import { finishReport } from '../../src/core/finish-report';
import { gateTicket } from '../../src/core/gate';
import { activeMergeFailures, backRefusal, isBuildStage, laneOf, nextStage, pipelineOf } from '../../src/core/pipeline';
import {
  checkReport, couldNotRun, extractReport, followsHandoff, givesUpBuild, handoffCandidate, handoffProblems,
  hasReportBlock, proofProblems, refuseWith, testerClaims, treePasses, writerClaims, type ProofTests, type ReportCheck, type StageContext,
} from '../../src/core/report';
import type { HistoryEntry, Role, TicketFrontmatter } from '../../src/core/schemas';
import type { Ticket } from '../../src/core/model';
import type { TestRun } from '../../src/core/test-report';
import { git } from '../../src/io/git';
import { proofTests } from '../../src/io/proof-tests';
import { explore, type Action, type System, type Witness } from '../explore';
import { gaveUpBuild, invariants, probes, witnesses } from './stage_order.invariants';
import { invariants as admissionInvariants, moreProbes, witnesses as admissionWitnesses } from './stage_order.admission.invariants';
import { faultsOf, intakes, invalids, messages, offstageWriter, proofSourceCases, recordsOf, type Check, type Intake, type ProofSourceFixture } from './stage_order.faults';
import { asTicket, at, context, documented, initial, proofRun, reports, type Evidence, type Input, type State } from './stage_order.inputs';

export const outside = [
  'PIP-002/R4, PIP-021/R1, R11: start locks, selecting a worktree and restoring stashes; supply the in-progress record after real gateTicket and nextStage.',
  'PIP-004/R10–R12, PIP-008/R7, R9, R12, PIP-018/R3, PIP-022/R1: file/stdin, git/delta/scope discovery, tests and command execution, kept runs, refusal persistence, CLI output, and writes/stash/commit; supply fixture evidence and keep finishReport counters in memory.',
  'PIP-021/R5–R6: docs-writer test/coverage probe and tests-writer changed-path widening depend on git and CLI execution; fixture writer changes do not exercise these widening decisions.',
  'PIP-061/R1, R2: commits, the units a fix changed and its proof run depend on git and CLI execution; mirror passed: false while a review awaits a done implementer stage.',
  'PIP-021/R7, PIP-008/R14, PIP-024/R3, PIP-033/R1: supply completed test/check and pre-build proof evidence, and mirror when checkStage asks for it; the pure treePasses, testerClaims, writerClaims and proofProblems decide the result.',
  'TKT-006/R1, R2, R4: supply the answer patch, valid question selection and finished-role --back precondition; the real backRefusal decides the test-first refusal, nextStage and gateTicket consume the result.',
  'WSP-010/R1, R2, R6: supply the successful reopen write after a finished refused merge with a named failure, including eligibility, branch/worktree persistence, failure assembly and the lane marker; real pipelineOf and nextStage consume it.',
];

type ReportOutcome = {
  kind: 'admitted' | 'refused' | 'unchecked' | 'invalid';
  problems: readonly string[];
  plan?: AdvancePlan;
  attempt: number | null;
};

export type Output =
  | ReportOutcome
  | { kind: 'checked'; ok: boolean; issues: readonly string[]; base: readonly string[]; handoff?: { candidate: boolean; problems: readonly string[] }; claims?: readonly (readonly [string, string])[] }
  | { kind: 'invalidated'; plan: AdvancePlan }
  | { kind: 'intaken'; unchecked: boolean; ok: boolean; issues: readonly string[]; attempt: number | null; kept: boolean; bound: string | null; bounced: number; keptCalls: number; checked: number }
  | { kind: 'messaged'; ok: boolean; issues: readonly string[]; block: boolean; summary: string | null }
  | { kind: 'back-refused'; refusal: string }
  | { kind: 'answered' | 'back' | 'merge-reopened' | 'lane-edited' };

export const next = ({ data }: State) => nextStage(data.type, data.history, data.questions, data.lane);
export const lane = ({ data }: State) => laneOf(data.type, data.lane, data.history);
export const mergeFailures = ({ data }: State) => activeMergeFailures(data.history);
export const last = ({ data }: State) => data.history.at(-1);

export function ready(state: State) {
  const ticket = asTicket(state.data);
  const { spec, index } = context(state, ticket, 'reviewer', 'green');
  return gateTicket(spec, index, ticket.id, ticket, []).ready;
}

function runningRole(state: State): Role | null {
  const { data } = state;
  if (data.status === 'in_progress') return data.stage;
  const route = next(state);
  return data.status === 'open' && 'stage' in route && ready(state) ? route.stage : null;
}

/** The review a fix stage answers: the last finished stage, testers and given-up builds aside (PIP-001/R3). */
function reviewToFix(history: readonly HistoryEntry[]): HistoryEntry | undefined {
  const done = history.findLast((h, i) => h.result === 'done' && h.role !== 'tester' && !gaveUpBuild(history, i));
  return done?.role === 'reviewer' && done.verdict === 'changes' ? done : undefined;
}

/** Whether a reviewer's changes still await a done implementer stage; the CLI then records passed: false (PIP-061/R2). */
function awaitsFix(history: readonly HistoryEntry[]): boolean {
  const done = history.findLast((h, i) => h.result === 'done' && (h.role === 'reviewer' || (h.role === 'implementer' && !gaveUpBuild(history, i))));
  return done?.role === 'reviewer' && done.verdict === 'changes';
}

/** States that judge a fault the same way: what a check reads of the ticket besides the report. */
function leafKey(state: State): string {
  const { data: d } = state;
  const role = runningRole(state);
  if (role === null) return 'messages ' + d.type;
  return JSON.stringify([role, d.type, lane(state), isBuildStage(d, role), state.evidence, d.history.length === 0,
    d.history.some((h) => h.role === 'implementer'), d.history.some((h) => h.role === 'tester' && h.result === 'done'),
    d.history.some((h) => h.mutations?.length), d.history.some((h) => h.role === 'spec-writer' && h.result === 'done'),
    d.changed.length > 0, d.history.some((h) => h.documents?.length), d.history.findLast((h) => h.role === 'spec-writer' && h.result === 'done')?.documents?.length ?? 0,
    d.history.filter((h) => h.blockers?.length).length,
    // What a fix stage may change depends on the findings it answers (PIP-061/R1).
    role === 'implementer' ? reviewToFix(d.history)?.findings?.map((f) => [f.spec, f.cites]) : undefined]);
}

function* leaves(state: State): Iterable<Action<Input>> {
  const role = runningRole(state);
  if (role !== null) {
    yield* faultsOf(state, role);
    yield* recordsOf(state, role);
    yield* invalids(role);
    if (state.data.type !== 'proposal') yield* offstageWriter(state);
  } else {
    yield* messages(state);
    yield* intakes(state);
  }
}

function* actions(state: State): Iterable<Action<Input>> {
  const { data } = state;
  if (data.status !== 'in_progress') {
    const open = data.questions.filter((q) => q.answer === null);
    const questions = open.length > 0 ? open : data.questions.slice(-1);
    const finished = new Set(data.history.filter((entry) => entry.result === 'done').map((entry) => entry.role));
    for (const q of questions) {
      if (q.answer === null) yield { label: 'answer ' + q.id, input: { kind: 'answer', question: q.id } };
      for (const back of finished) yield { label: 'answer ' + q.id + ' --back ' + back, input: { kind: 'answer', question: q.id, back } };
    }
  }
  if (data.status === 'done') {
    yield { label: 'refused merge', input: { kind: 'merge-refused' } };
    return;
  }
  if (data.type === 'proposal' && data.history.length > 0 && data.lane !== 'full') {
    yield { label: 'edit frontmatter to full', input: { kind: 'edit-lane', lane: 'full' } };
  }
  const route = next(state);
  const role = data.status === 'in_progress' ? data.stage :
    data.status === 'open' && 'stage' in route && ready(state) ? route.stage : null;
  if (role !== null) yield* reports(state, role);
}

function answer(data: TicketFrontmatter, question: string, back?: Role): TicketFrontmatter {
  const questions = data.questions.map((q) => q.id === question ? { ...q, answer: 'Proceed with another round.' } : q);
  if (!back) return { ...data, questions, status: data.status === 'blocked' ? 'open' : data.status };
  const entry: HistoryEntry = { at, role: back, result: 'reopened', summary: 'reopened by ' + data.id + '#' + question, verdict: null, assumed: [] };
  return { ...data, status: 'open', questions, history: [...data.history, entry] };
}

function reopen(data: TicketFrontmatter): TicketFrontmatter {
  const entry: HistoryEntry = {
    at, role: 'implementer', result: 'reopened', summary: 'reopened after full merge tests failed',
    verdict: null, assumed: [], mergeFailures: ['EXP-001/S2 fixture'],
    ...(pipelineOf(data.type, data.lane, data.history).includes('implementer') ? {} : { lane: 'full' }),
  };
  return { ...data, status: 'open', stage: null, history: [...data.history, entry] };
}

/** Admission faults without source fixtures supply the proof reader's evidence directly. */
const suppliedProof: ProofTests = {
  match: (test, changed) => !changed || test.name.endsWith(' changed') ? 'qualified' : 'unchanged',
  isExpectedFailure: () => false,
  fileCovers: () => false,
};

function fixtureProof(root: string, fixture: ProofSourceFixture): ProofTests {
  mkdirSync(root);
  const gitOutput = (...args: string[]) => {
    const result = git(root, args);
    if (result.code !== 0) throw new Error('proof source fixture: git ' + args.join(' ') + ': ' + result.stderr);
    return result.stdout.trim();
  };
  gitOutput('init', '-q');
  for (const [tree, files] of [['base', fixture.base], ['proof', fixture.tree]] as const) {
    for (const [file, contents] of Object.entries(files)) {
      const path = join(root, tree, file);
      mkdirSync(dirname(path), { recursive: true });
      if (typeof contents === 'string' || Buffer.isBuffer(contents)) writeFileSync(path, contents);
      else symlinkSync(contents.symlink, path);
    }
  }
  gitOutput('add', '--', 'base', 'proof');
  return proofTests(root, gitOutput('write-tree', '--prefix=base/'), gitOutput('write-tree', '--prefix=proof/'), ['tests/**', 'fixtures/**']);
}

/** The admission the CLI runs for one stage: checkReport, then the proof run of a tester's claims or a build stage. */
function admit(ticket: Ticket, role: Role, ctx: StageContext, evidence: Evidence, final: string, proof?: TestRun | 'clean', source = suppliedProof): ReportCheck {
  const build = isBuildStage(ticket.data, role);
  const checked = checkReport(final, ctx);
  const report = checked.report;
  if (!checked.ok || !report || report.result !== 'done' || givesUpBuild(ticket, role, report)) return checked;
  const claims = build ? writerClaims(ticket) : testerClaims(ticket, report, ctx.newScenarios);
  if (!build && (role !== 'tester' || claims.size === 0)) return checked;
  const added = build ? ctx.newScenarios : [];
  // The clean proof run fails every scenario the branch added on an assertion, and passes each one a claim documents (PIP-024/R3).
  const agreeing: TestRun = { exitCode: 1, error: null, tests: [...new Set([...added, ...claims.keys()])].map((s) =>
    claims.has(s) ? { name: s + ' fixture', status: 'passed' } : { name: s + ' fixture', status: 'failed', failureKind: 'assertion' }) };
  const problems = proofProblems(added, claims, ctx.changedScenarios ?? [], proof === 'clean' ? agreeing : proof ?? proofRun(evidence), source, build);
  return problems.length ? { ...checked, ok: false, problems } : checked;
}

const messageOf = (report: unknown) => '\x60\x60\x60report\n' + JSON.stringify(report) + '\n\x60\x60\x60';

/** A direct `spec check-report`: the same admission, nothing recorded. */
function check(state: State, input: Check, readProofSource: (fixture: ProofSourceFixture) => ProofTests): { after: State; output: Output } {
  const run = (report: Check['report'], evidence: Evidence, over: Pick<Check, 'ctx' | 'ticket' | 'proof' | 'proofSource'>) => {
    const ticket = asTicket({ ...state.data, status: 'in_progress', stage: input.stage, ...over.ticket });
    const ctx = { ...context(state, ticket, input.stage, evidence), ...over.ctx };
    return admit(ticket, input.stage, ctx, evidence, messageOf(report), over.proof ?? 'clean', over.proofSource && readProofSource(over.proofSource));
  };
  const result = run(input.report, input.evidence, input);
  const base = run(input.baseline.report, input.baseline.evidence, {});
  const output: Output = { kind: 'checked', ok: result.ok, issues: result.problems, base: base.problems };
  if (input.claims) {
    const ticket = asTicket({ ...state.data, status: 'in_progress', stage: input.stage, ...input.ticket });
    const ctx = { ...context(state, ticket, input.stage, input.evidence), ...input.ctx };
    return { after: state, output: { ...output, claims: [...testerClaims(ticket, input.report, ctx.newScenarios)] } };
  }
  if (input.handoff) {
    const ticket = asTicket({ ...state.data, status: 'in_progress', stage: input.stage, ...input.ticket });
    const ctx = { ...context(state, ticket, input.stage, input.evidence), ...input.ctx };
    return { after: state, output: { ...output, handoff: { candidate: handoffCandidate(ticket, input.report), problems: handoffProblems(ctx) } } };
  }
  return { after: state, output };
}

function finish(state: State, input: Extract<Input, { kind: 'report' }>): { after: State; output: ReportOutcome } {
  const { data } = state;
  const route = next(state);
  const role = data.status === 'in_progress' ? data.stage : 'stage' in route ? route.stage : null;
  if (role === null) throw new Error('No running stage can receive a report');
  const ticket = asTicket({ ...data, ...(input.record?.prior ? { changed: [...input.record.prior] } : {}), status: 'in_progress', stage: role });
  const ctx = context(state, ticket, role, input.evidence);
  // A JSON object is valid YAML. The actual Markdown, YAML and schema parser receives the report.
  const message = messageOf(input.report);
  const intake = finishReport(role, message, null, ticket.id, {
    current: () => ticket.id,
    running: (id) => id === ticket.id ? role : null,
    checkReport: (_role, _id, final) => admit(ticket, role, ctx, input.evidence, final),
    couldNotRun: (check) => couldNotRun(check, true),
    bounce: () => state.refusals + 1,
    keepRefused: () => {},
  }, true);
  const { check, attempt } = intake;
  if (intake.unchecked || (!check.ok && !intake.kept)) {
    return {
      after: { ...state, data: ticket.data, refusals: attempt ?? state.refusals },
      output: { kind: intake.unchecked ? 'unchecked' : 'refused', problems: check.problems, attempt },
    };
  }
  const measured = {
    duration_s: 7,
    ...(input.record?.model === undefined ? {} : { model: input.record.model }),
    ...(input.record?.brief === undefined ? {} : { brief: input.record.brief }),
    ...(state.refusals || attempt ? { refusals: attempt ?? state.refusals } : {}),
  };
  const report = check.ok ? check.report : null;
  let plan: AdvancePlan;
  if (!report) plan = planInvalid(ticket, role, check.problems, at, measured);
  else {
    const candidate = handoffCandidate(ticket, report, input.maxHandoffs);
    const notHanded = candidate ? handoffProblems(ctx) : [];
    const testerDone = role === 'tester' && report.result === 'done';
    const followed = testerDone && followsHandoff(data.history);
    const testsLane = testerDone && lane(state) === 'tests';
    const passed = (followed || testsLane) && treePasses(ctx.tests, ctx.stubsLeft, ctx.checkProblems ?? [])
      && !(followed && awaitsFix(data.history));
    // The CLI excludes retired units from the tree delta and checks retained touches against the live index.
    const retired = new Set(input.record?.retired);
    const specChanged = (input.record?.specChanged ?? []).filter((id) => !retired.has(id));
    const byId = retired.size === 0 ? ctx.index.byId : new Map([...ctx.index.byId].filter(([id]) => !retired.has(id)));
    plan = planAdvance(ticket, report, at, specChanged, measured, input.record?.stash ?? null, {
      handoff: candidate && notHanded.length === 0, notHanded,
      specIndex: { ...ctx.index, byId },
      ...(input.record?.flakyTests ? { flakyTests: input.record.flakyTests } : {}),
      ...(followed ? { passed } : {}), ...(testsLane ? { widen: !passed } : {}),
    });
  }
  return {
    after: { ...state, data: { ...data, ...plan.patch }, refusals: 0 },
    output: { kind: report ? 'admitted' : 'invalid', problems: check.problems, plan, attempt },
  };
}

function intake(input: Intake): Output {
  const calls = { bounced: 0, kept: 0, checked: 0 };
  const result = finishReport(input.role, input.message, null, 'agent', {
    current: () => input.bound,
    running: () => input.running,
    checkReport: () => {
      calls.checked++;
      const check = { ok: input.problems.length === 0 && input.unsaid !== true, problems: [...input.problems], report: null };
      return input.unavailablePolicy ? refuseWith(check, 'unavailableEvidence', input.problems) : check;
    },
    ...(input.couldNotRun === 'none' ? {} : { couldNotRun: (checked: ReportCheck) => input.couldNotRun === 'real' ? couldNotRun(checked, input.hasTestCommand ?? true) : input.couldNotRun === true }),
    bounce: () => {
      calls.bounced++;
      return input.attempt;
    },
    keepRefused: () => {
      calls.kept++;
    },
  }, ...(input.terminal === 'default' ? [] : [input.terminal]));
  return { kind: 'intaken', unchecked: result.unchecked === true, ok: result.check.ok, issues: result.check.problems, attempt: result.attempt, kept: result.kept,
    bound: result.bound, bounced: calls.bounced, keptCalls: calls.kept, checked: calls.checked };
}

function step(state: State, input: Input, readProofSource: (fixture: ProofSourceFixture) => ProofTests): { after: State; output: Output } {
  if (input.kind === 'report') return finish(state, input);
  if (input.kind === 'check') return check(state, input, readProofSource);
  if (input.kind === 'intake') return { after: state, output: intake(input) };
  if (input.kind === 'invalid') {
    const ticket = asTicket({ ...state.data, status: 'in_progress', stage: input.role });
    const plan = planInvalid(ticket, input.role, input.problems, at, { duration_s: 7 }, input.stash);
    return { after: { ...state, data: { ...state.data, ...plan.patch } }, output: { kind: 'invalidated', plan } };
  }
  if (input.kind === 'message') {
    // The YAML library prints a warning for a tag it does not know; the report reader does not care.
    const warn = process.emitWarning.bind(process);
    process.emitWarning = () => {};
    try {
      const { report, problems } = extractReport(input.text);
      return { after: state, output: { kind: 'messaged', ok: report !== null, issues: problems, block: hasReportBlock(input.text), summary: report?.summary ?? null } };
    } finally {
      process.emitWarning = warn;
    }
  }
  const { data } = state;
  if (input.kind === 'answer') {
    const refusal = input.back ? backRefusal(data.id, data.type, data.lane, data.history, input.back) : null;
    if (refusal !== null) return { after: state, output: { kind: 'back-refused', refusal } };
    return {
      after: { ...state, data: answer(data, input.question, input.back) },
      output: { kind: input.back ? 'back' : 'answered' },
    };
  }
  if (input.kind === 'merge-refused') return {
    after: { ...state, data: reopen(data) }, output: { kind: 'merge-reopened' },
  };
  return {
    after: { ...state, data: { ...data, lane: input.lane } }, output: { kind: 'lane-edited' },
  };
}

function key({ data: d, evidence, refusals }: State): string {
  // Retain order, marks, citations, passed and declarations. Omit timestamps and prose that never
  // affect routing; preserve question attribution and whether an answered question grants a round.
  return JSON.stringify([d.type, d.lane, evidence, d.status, d.stage, refusals, d.changed,
    d.history.map((h) => [h.role, h.result, h.verdict, h.lane, h.passed, h.documents,
      h.findings?.map((f) => [f.spec, f.tests, f.cites]), h.blockers?.length,
      h.mutations?.map((m) => m.scenario), h.mergeFailures?.length]),
    d.questions.map((q) => [q.id, q.kind, q.raised_by, q.answer !== null,
      q.raised_by === 'overseer' ? q.text : undefined]),
  ]);
}

const proofSourceWitnesses: readonly Witness<State, Input, Output>[] = ([
  ['non-source-fixtures', 'PIP-033/S23', 'proof comparison encounters non-source fixtures with a file identity'],
  ['non-source-fixtures-suite-only', 'PIP-033/S23', 'proof comparison encounters non-source fixtures with only a suite identity'],
  ['unreadable-source', 'PIP-033/S23', 'proof comparison encounters unreadable base source'],
  ['unlisted-base-copy', 'PIP-033/S24', 'proof comparison encounters a base copy with an unlisted extension'],
  ['unlisted-proof-path', 'PIP-033/S24', 'proof lookup encounters a reported symlink with an unlisted extension'],
  ['listed-extension-changed', 'PIP-033/S25', 'proof comparison encounters a changed definition with an uppercase extension'],
  ['listed-extension-unchanged', 'PIP-033/S25', 'proof comparison encounters an unchanged definition with an uppercase extension'],
] as const).filter(([fault]) => Object.hasOwn(proofSourceCases, fault)).map(([fault, rule, name]) => ({
  name,
  rule,
  reached: ({ action: { input }, output }) => input.kind === 'check' && input.case === 'proof-source.' + fault
    && input.proofSource !== undefined && output.kind === 'checked' && output.base.length === 0
    && (fault === 'unreadable-source'
      ? !output.ok && output.issues.some((issue) => issue.includes(documented) && issue.includes('unverifiable'))
      : output.ok || output.issues.some((issue) => issue.includes(`the documentation claim for ${documented} needs a passing test`))),
}));

const system: Omit<System<State, Input, Output>, 'step'> = {
  initial: [
    initial('proposal'), initial('proposal', 'full'), initial('proposal', 'docs'),
    initial('proposal', 'tests'), initial('proposal', 'build'),
    initial('bug'), initial('task'), initial('proposal', 'full', 'delta'),
    initial('proposal', 'build', 'delta'),
  ],
  describe: ({ data, evidence }) => [data.type, data.lane ?? 'default', ...(evidence === 'delta' ? ['scenario delta'] : [])].join(' '),
  key, actions, invariants: [...invariants, ...admissionInvariants], witnesses: [...witnesses, ...admissionWitnesses, ...proofSourceWitnesses],
  leaves: (state) => leaves(state),
  leafKey: (state) => leafKey(state),
};

const handoffRound = ['implementer blocked tests', 'tester done'];
const defaultHandoffProbe = {
  initial: initial('bug'),
  actions: ['tester done', ...handoffRound, ...handoffRound, 'implementer blocked tests with default limit',
    'tester done', ...handoffRound, 'implementer blocked tests'],
};

export function stageOrder(failFast?: (name: string, shape: string) => boolean) {
  const root = mkdtempSync(join(tmpdir(), 'spec-proof-source-'));
  const readers = new Map<ProofSourceFixture, ProofTests>();
  const readProofSource = (fixture: ProofSourceFixture) => {
    let reader = readers.get(fixture);
    if (!reader) {
      reader = fixtureProof(join(root, String(readers.size)), fixture);
      readers.set(fixture, reader);
    }
    return reader;
  };
  try {
    return explore({ ...system, step: (state, input) => step(state, input, readProofSource) }, {
      depth: 5, randomDepth: 32, seeds: Array.from({ length: 96 }, (_, i) => 0x5902 + i * 0x9e3779b9),
      probes: [...probes, ...moreProbes, defaultHandoffProbe], failFast,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export default { name: 'stage order', run: stageOrder, outside };
