// Fault inputs: the report shapes admission must refuse or accept, built as one change to a clean
// report. They are leaf actions (models/explore): every distinct kind of state judges each of them,
// and none is explored further. The expected outcome of each is asserted, from the rule text, in
// stage_order.admission.invariants.ts under the case name given here.
import { gzipSync } from 'node:zlib';
import type { Finding } from '../../src/core/findings';
import { isBuildStage } from '../../src/core/pipeline';
import type { StageContext } from '../../src/core/report';
import type { Question, Report, Role, TicketFrontmatter } from '../../src/core/schemas';
import type { Recording } from './stage_order.inputs';
import type { FileHunks } from '../../src/core/stubs';
import type { TestCase, TestIdentity, TestRun } from '../../src/core/test-report';
import type { Action } from '../explore';
import {
  absent, blocker, checklist, documented, feature, finding, invariant, mutation, rule, scenarios, testBlocker, undocumented,
  type Evidence, type Input, type State,
} from './stage_order.inputs';

export const specPath = 'spec/modules/example/x.md';
export const testPath = 'tests/a.test.ts';
export const codePath = 'src/a.ts';
export const stubPath = 'src/stub.ts';
export const docPath = 'docs/readme.md';
export const ticketPath = 'tickets/PROP-001.md';
export const protectedPath = 'protected/k.ts';
export const longText = 'A sentence that is far longer than the sixty characters a problem keeps of a finding.';

export const lintFinding = (n: number, severity: Finding['severity'] = 'error'): Finding => ({
  rule: 'L008', severity, file: `modules/f${n}.md`, line: n, id: documented, message: `broken ${n}`, fix: 'fix it',
});

type ProofFile = string | Buffer | { readonly symlink: string };

export interface ProofSourceFixture {
  readonly base: Readonly<Record<string, ProofFile>>;
  readonly tree: Readonly<Record<string, ProofFile>>;
  readonly identity: TestIdentity;
}

export interface Check {
  readonly kind: 'check';
  /** The name the expected outcome is looked up by. */
  readonly case: string;
  /** The role whose stage is running; the report may name another. */
  readonly stage: Role;
  readonly report: Report;
  readonly evidence: Evidence;
  /** The clean report, checked on the same ticket, so a refusal is read as a difference. */
  readonly baseline: { readonly report: Report; readonly evidence: Evidence };
  readonly ctx?: Partial<StageContext>;
  readonly ticket?: Partial<TicketFrontmatter>;
  /** The proof run for tester claims and build stages, when it is not the evidence's. */
  readonly proof?: TestRun;
  readonly proofSource?: ProofSourceFixture;
  /** Also ask whether the report is a candidate for a hand-off to the tester, and what stops one (PIP-008/R13). */
  readonly handoff?: true;
  /** Also ask which scenarios the report's claims document (PIP-006/R10, R11). */
  readonly claims?: true;
}

/** finishReport's own binding and bookkeeping (PIP-018/R2, R3, PIP-022/R1), with the caller's operations as data. */
export interface Intake {
  readonly kind: 'intake';
  readonly case: string;
  readonly role: Role;
  readonly message: string;
  /** What the run is bound to: a ticket ID, or null when no stage runs here. */
  readonly bound: string | null;
  /** The role running the ticket the report names, when this run is bound to none. */
  readonly running: Role | null;
  /** The problems the report check gives; none means it is accepted. */
  readonly problems: readonly string[];
  /** The attempt count the refusal gets. */
  readonly attempt: number;
  /** The hook's finish leaves the third refusal to the agent: its default has no terminal argument. */
  readonly terminal: boolean | 'default';
  /** What the caller says of a check that could not run: 'real' asks couldNotRun itself; the hook has no such operation. */
  readonly couldNotRun: boolean | 'real' | 'none';
  readonly hasTestCommand?: boolean;
  readonly unavailablePolicy?: true;
  /** A check that refuses without naming a problem. */
  readonly unsaid?: boolean;
}

/** A report that failed its checks, recorded as a blocked stage (PIP-008/R4, R9, PIP-021/R11). */
export interface Invalid {
  readonly kind: 'invalid';
  readonly case: string;
  readonly role: Role;
  readonly problems: readonly string[];
  readonly stash: string | null;
}

export interface Message {
  readonly kind: 'message';
  readonly case: string;
  readonly text: string;
}

interface Extra {
  readonly evidence?: Evidence;
  readonly ctx?: Partial<StageContext>;
  readonly ticket?: Partial<TicketFrontmatter>;
  readonly proof?: TestRun;
  readonly proofSource?: ProofSourceFixture;
  readonly handoff?: true;
  readonly claims?: true;
}

const fence = (body: string, marker = '```') => `${marker}report\n${body}\n${marker}`;

/** The clean report each role ends a stage with, and the evidence it needs. */
export function clean(state: State, role: Role): { fields: Partial<Report>; evidence: Evidence } {
  const { data } = state;
  const fields: Partial<Report> = {};
  if (role === 'spec-writer') fields.checklist = checklist;
  if (role === 'tester' && data.type === 'bug') fields.mutations = [mutation(undocumented)];
  if (role === 'tester' && state.evidence === 'delta') fields.mutations = scenarios.map(mutation);
  // A build stage names its wrong implementations as a tester does (PIP-019/R5).
  if (role === 'implementer' && state.evidence === 'delta' && isBuildStage(data, role)) fields.mutations = scenarios.map(mutation);
  if (role === 'reviewer' || role === 'spec-review') fields.verdict = 'approve';
  return { fields, evidence: role === 'tester' && (data.type === 'bug' || state.evidence === 'delta') ? 'red' : 'green' };
}

export const statedReport = (state: State, role: Role, fields: Partial<Report>): Report => ({
  role, ticket: state.data.id, result: 'done', summary: 'Stage recorded.',
  changed: [], assumed: [], blockers: [], verdict: null, findings: [], ...fields,
});

const others = (role: Role): Role => role === 'tester' ? 'implementer' : 'tester';
const failing = (name: string, line?: string): TestCase =>
  ({ name, status: 'failed', failureKind: 'assertion', ...(line === undefined ? {} : { firstErrorLine: line }) });
const passing = (name: string): TestCase => ({ name, status: 'passed' });
const hunks = (path: string, ...added: string[]): FileHunks => ({ path, hunks: [{ removed: [], added }] });
const baseDefinition = "test('EXP-001/S1', () => { expect(6).toBeGreaterThan(0); });";
const proofDefinition = "test('EXP-001/S1', () => { expect(6).toBe(6); });";
const renderPath = 'tests/render.test.tsx';
const movedPath = 'tests/moved.test.ts';
const jsx = "const view = <span>Don't</span>; ";
const regexAndDivision = 'const quote = /"/; const n = (12) / 3 / 2; ';
const normalBase = { [testPath]: baseDefinition };
const normalProof = { [testPath]: proofDefinition };
const fixtures = {
  'fixtures/pinned.cjs.gz': gzipSync(proofDefinition),
  'fixtures/copied-test.txt': proofDefinition,
};
const unlisted = 'tests/a.test.rb';
const upperCaseSource = 'tests/a.test.TS';
const proofPath = (name = testPath, path = name): TestIdentity => ({ kind: 'file', name, path });
export const proofSourceCases: Readonly<Record<string, ProofSourceFixture>> = {
  'regex-or-division': {
    base: { [testPath]: regexAndDivision + baseDefinition },
    tree: { [testPath]: regexAndDivision + proofDefinition }, identity: proofPath(),
  },
  'regex-title': {
    base: normalBase, tree: { [testPath]: String.raw`export default /test('EXP-001\/S1', () => {})/;` }, identity: proofPath(),
  },
  'unchanged-moved-test': {
    base: { [testPath]: 'const quote = /"/; ' + proofDefinition },
    tree: { [movedPath]: proofDefinition }, identity: proofPath(movedPath),
  },
  'unrelated-base': {
    base: { ...normalBase, [renderPath]: jsx + "test('Other', () => {});" }, tree: normalProof, identity: proofPath(),
  },
  'same-path': {
    base: { [testPath]: ') /x/;' }, tree: normalProof, identity: proofPath(),
  },
  'possible-title': {
    base: { ...normalBase, [renderPath]: jsx + String.raw`test('EXP-001/S1', () => {});` }, tree: normalProof, identity: proofPath(),
  },
  'possible-retitled-copy': {
    base: { ...normalBase, [renderPath]: jsx + "test('Old title', () => { expect(6).toBe(6); });" }, tree: normalProof, identity: proofPath(),
  },
  'non-source-fixtures': {
    base: { ...normalBase, ...fixtures }, tree: { ...normalProof, ...fixtures }, identity: proofPath(),
  },
  'non-source-fixtures-suite-only': {
    base: { ...normalBase, ...fixtures }, tree: { ...normalProof, ...fixtures }, identity: { kind: 'suite', name: 'unit' },
  },
  'unreadable-source': {
    base: { ...normalBase, ...fixtures, 'tests/unreadable.test.ts': Buffer.from([0xff]) },
    tree: { ...normalProof, ...fixtures }, identity: proofPath(),
  },
  'unlisted-base-copy': {
    base: { ...normalBase, [unlisted]: proofDefinition }, tree: { ...normalProof, [unlisted]: proofDefinition }, identity: proofPath(),
  },
  'unlisted-proof-path': {
    base: { ...normalBase, [unlisted]: proofDefinition },
    tree: { ...normalProof, [unlisted]: { symlink: 'a.test.ts' } }, identity: proofPath(unlisted, testPath),
  },
  'listed-extension-changed': {
    base: { [upperCaseSource]: baseDefinition }, tree: { [upperCaseSource]: proofDefinition }, identity: proofPath(upperCaseSource),
  },
  'listed-extension-unchanged': {
    base: { [upperCaseSource]: proofDefinition }, tree: { [upperCaseSource]: proofDefinition }, identity: proofPath(upperCaseSource),
  },
};

/** The fault inputs of a running stage, for the ticket in `state`. */
export function faultsOf(state: State, stage: Role): Action<Input>[] {
  const { data } = state;
  const base = clean(state, stage);
  const out: Action<Input>[] = [];
  const baseline = { report: statedReport(state, stage, base.fields), evidence: base.evidence };
  const add = (name: string, fields: Partial<Report>, extra: Extra = {}) => out.push({
    label: stage + ' check ' + name,
    input: {
      kind: 'check', case: name, stage, evidence: extra.evidence ?? base.evidence, baseline,
      report: statedReport(state, stage, { ...base.fields, ...fields }),
      ...(extra.ctx ? { ctx: extra.ctx } : {}), ...(extra.ticket ? { ticket: extra.ticket } : {}),
      ...(extra.proof ? { proof: extra.proof } : {}),
      ...(extra.proofSource ? { proofSource: extra.proofSource } : {}),
      ...(extra.handoff ? { handoff: true as const } : {}),
      ...(extra.claims ? { claims: true as const } : {}),
    },
  });
  const blocked: Partial<Report> = { result: 'blocked', blockers: [blocker], verdict: null, findings: [], checklist: [] };

  // PIP-004/S4–S6: the report names the running stage, and the stage is running.
  add('frame.clean', {});
  add('frame.role', { role: others(stage) });
  add('frame.ticket', { ticket: 'TASK-103' });
  add('frame.open', {}, { ticket: { status: 'open', stage: null } });
  add('frame.blocked', {}, { ticket: { status: 'blocked', stage } });
  add('frame.other-stage', {}, { ticket: { stage: others(stage) } });

  // PIP-004/R2, S7–S9: blocked has a blocker, done has none.
  add('blockers.none', { ...blocked, blockers: [] });
  add('blockers.listed-on-done', { blockers: [blocker] });
  add('blockers.blocked-ok', blocked);
  add('blockers.blocked-keeps-changes', blocked, { ctx: { changedPaths: [codePath] } });
  add('blockers.blocked-lint-ignored', blocked, { ctx: { lint: [lintFinding(1)] } });
  add('blockers.blocked-no-tests', blocked, { ctx: { tests: null } });
  // PIP-004/R14, S31: a blocked review judges nothing.
  add('blocked-review.verdict', { ...blocked, verdict: 'approve' });
  add('blocked-review.findings', { ...blocked, findings: [finding()] });
  add('blocked-review.both', { ...blocked, verdict: 'changes', findings: [finding()] });
  // PIP-004/S13: only the reviewer and the spec review set a verdict or findings.
  add('verdict.stray', { verdict: 'approve' });
  add('verdict.stray-findings', { findings: [finding()] });
  add('verdict.stray-no-class', { findings: [{ cites: [undocumented], text: 'Correct the example.' }] });
  add('verdict.stray-both', { verdict: 'changes', findings: [finding(), finding(documented)] });
  // PIP-004/R9, S23: a blocker marked tests belongs to the implementer on a proposal or bug.
  add('tests-blocker.one', { ...blocked, blockers: [testBlocker] });
  add('tests-blocker.external', { ...blocked, blockers: [{ ...testBlocker, external: true }] });
  add('tests-blocker.two', { ...blocked, blockers: [testBlocker, { ...testBlocker, text: 'The other test is wrong.' }] });
  add('tests-blocker.mixed', { ...blocked, blockers: [blocker, testBlocker] });
  add('tests-blocker.external-only', { ...blocked, blockers: [{ ...blocker, external: true }] });
  add('tests-blocker.false-mark', { ...blocked, blockers: [{ ...testBlocker, tests: false }] });

  // PIP-004/R3, S10–S12: every ID named exists, and an assumed question is an open preference.
  add('cites.changed-missing', { changed: [absent] });
  add('cites.changed-known', { changed: [documented, feature] });
  add('cites.blocker-missing', { ...blocked, blockers: [{ ...blocker, cites: [absent] }] });
  add('cites.blocker-two-missing', { ...blocked, blockers: [{ ...blocker, cites: [absent, 'EXP-001/S98'] }] });
  add('cites.blocker-ticket', { ...blocked, blockers: [{ ...blocker, cites: [data.id, data.id + '#Q1', documented, rule, invariant] }] });
  add('cites.blocker-foreign-question', { ...blocked, blockers: [{ ...blocker, cites: ['PROP-202#Q1'] }] });
  add('cites.blocker-other-suffix', { ...blocked, blockers: [{ ...blocker, cites: [data.id + '#R1'] }] });
  add('cites.assumed-foreign', { assumed: [{ question: 'PROP-202#Q1', value: 'alphabetical' }] });
  const open: Question = { id: 'Q9', kind: 'preference', text: 'Which order?', default: 'alphabetical', cites: [], answer: null, raised_by: null };
  const withQuestion = (question: Question) => ({ ticket: { questions: [...data.questions, question] } });
  add('cites.assumed-open-preference', { assumed: [{ question: data.id + '#Q9', value: 'alphabetical' }] }, withQuestion(open));
  add('cites.assumed-answered', { assumed: [{ question: data.id + '#Q9', value: 'alphabetical' }] }, withQuestion({ ...open, answer: 'newest' }));
  add('cites.assumed-blocker', { assumed: [{ question: data.id + '#Q9', value: 'alphabetical' }] }, withQuestion({ ...open, kind: 'blocker', default: null }));
  add('cites.assumed-new', { assumed: [{ new: 'A default the stage chose', value: 'alphabetical' }] });
  add('cites.assumed-two', { assumed: [{ question: 'PROP-202#Q1', value: 'a' }, { question: 'PROP-202#Q2', value: 'b' }] });

  // PIP-004/R7: only the spec-writer gives a checklist.
  add('checklist-other.done', { checklist: checklist?.slice(0, 1) });
  add('checklist-other.blocked', { ...blocked, checklist: checklist?.slice(0, 1) });
  add('checklist-other.empty', { checklist: [] });
  // PIP-019/R1, S3: only the tester and a build stage list mutations.
  add('mutations-other.done', { mutations: [mutation(undocumented)] });
  add('mutations-other.blocked', { ...blocked, mutations: [mutation(undocumented)] });
  add('mutations.empty', { mutations: [] });
  add('mutations.unknown', { mutations: [...(base.fields.mutations ?? []), mutation(absent)] });
  add('mutations.feature', { mutations: [...(base.fields.mutations ?? []), mutation(feature)] });
  add('mutations.missing', { mutations: [] });
  add('mutations.all-but-one', { mutations: base.fields.mutations?.slice(0, 1) ?? [] });
  add('mutations.duplicate', { mutations: [...(base.fields.mutations ?? []), ...(base.fields.mutations ?? [])] });
  if (stage === 'tester') {
    const added = { newScenarios: [...scenarios, 'EXP-001/S3'], tests: { exitCode: 1, error: null, tests: [passing(documented + ' fixture'), failing(undocumented + ' fixture'), failing('EXP-001/S3 fixture')] } };
    add('mutations.new-scenario', { mutations: [...scenarios, 'EXP-001/S3'].map(mutation) }, { ctx: added });
    add('mutations.unlisted-new-scenario', { mutations: scenarios.map(mutation) }, { ctx: added });
  }

  // PIP-006/R11, PIP-021/R12: only a done spec-writer or tester on a proposal lists documents.
  add('documents.done', { documents: [documented] });
  add('documents.blocked', { ...blocked, documents: [documented] });
  add('documents.unknown', { documents: [absent] });
  add('documents.twice', { documents: [documented, documented] });
  if (stage === 'spec-writer') add('documents.in-scope', { documents: [documented] }, { ctx: { specChanged: [documented] } });
  if (stage === 'tester') add('documents.in-scope', { documents: [documented], mutations: [mutation(documented), ...(base.fields.mutations ?? [])] }, { ctx: { newScenarios: [documented] } });
  add('documents.empty', { documents: [] });

  // PIP-004/R4, S14: lint errors refuse a done stage, warnings never do.
  for (const n of [1, 2, 5, 6, 7]) add('lint.errors-' + String(n), {}, { ctx: { lint: Array.from({ length: n }, (_, i) => lintFinding(i + 1)) } });
  add('lint.warnings', {}, { ctx: { lint: [lintFinding(1, 'warning'), lintFinding(2, 'warning')] } });
  add('lint.mixed', {}, { ctx: { lint: [lintFinding(1, 'warning'), lintFinding(2)] } });
  add('lint.six-with-warning', {}, { ctx: { lint: [lintFinding(1, 'warning'), ...Array.from({ length: 6 }, (_, i) => lintFinding(i + 2))] } });
  add('lint.gives-up-build', { lane: 'full' }, { ctx: { lint: [lintFinding(1)] } });

  // PIP-005, PIP-004/R4: the changed paths fit the role.
  for (const [name, paths] of Object.entries({
    spec: [specPath], test: [testPath], code: [codePath], ticket: [ticketPath], protected: [protectedPath], doc: [docPath],
    'spec-and-test': [specPath, testPath], 'code-and-doc': [codePath, docPath], 'two-code': [codePath, 'src/b.ts'],
    'ticket-and-code': [ticketPath, codePath], 'ticket-only': [ticketPath, 'tickets/TASK-002.md'],
    'two-spec': [specPath, 'spec/modules/example/y.md'], 'two-test': [testPath, 'tests/b.test.ts'], 'two-doc': [docPath, 'docs/b.md'],
    'two-protected': [protectedPath, 'protected/j.ts'], 'spec-root': ['spec'], 'tickets-root': ['tickets'], 'spec-lookalike': ['specs/x.md'], 'tickets-lookalike': ['tickets-x/y.md'],
  })) add('paths.' + name, {}, { ctx: { changedPaths: paths } });
  const intent = 'models/workspace/turns.qnt';
  const manifest = 'models/workspace/turns.gate.json';
  const runner = 'models/run.ts';
  const modelPathPolicy = {
    specGlobs: ['models/**/*.qnt', 'models/**/*.invariants.ts'],
    testGlobs: ['tests/**', 'models/**/*.gate.json'],
    codeGlobs: ['src/**', runner],
  };
  add('model-paths.intent', {}, { ctx: { ...modelPathPolicy, changedPaths: [intent] } });
  add('model-paths.manifest', {}, { ctx: { ...modelPathPolicy, changedPaths: [manifest] } });
  add('model-paths.runner', {}, { ctx: {
    ...modelPathPolicy, changedPaths: [runner], codeChanges: [hunks(runner, 'return 1;')],
  } });

  add('paths.spec-writer-bad-type', {}, { ctx: { changedPaths: [specPath] } });
  add('paths.stub-left', {}, { ctx: { stubsLeft: [stubPath] } });
  add('paths.stub-left-two', {}, { ctx: { stubsLeft: [stubPath, 'src/other.ts'] } });
  add('paths.marked-stub', {}, { ctx: { changedPaths: [codePath], codeChanges: [hunks(codePath, 'throw new Error("SPEC-STUB")')] } });
  add('paths.unmarked-code', {}, { ctx: { changedPaths: [codePath], codeChanges: [hunks(codePath, 'return 1;')] } });
  add('paths.unmarked-long', {}, { ctx: { changedPaths: [codePath], codeChanges: [hunks(codePath, 'x'.repeat(100))] } });
  add('paths.blank-stub-line', {}, { ctx: { changedPaths: [codePath], codeChanges: [hunks(codePath, '   ')] } });
  add('paths.removed-code', {}, { ctx: { changedPaths: [codePath], codeChanges: [{ path: codePath, hunks: [{ removed: ['return 2;'], added: [] }] }] } });
  add('paths.unmarked-other-file', {}, { ctx: { changedPaths: [codePath], codeChanges: [hunks('src/untouched.ts', 'return 1;')] } });

  // PIP-004/R8, S22, PIP-007/R9: a finding names its class; a spec review's cites exist and carry no mark.
  const bare = (text: string, extra: object = {}) => ({ cites: [undocumented], text, ...extra });
  add('review.no-class', { verdict: 'changes', findings: [bare('Correct the example.')] });
  add('review.no-class-long', { verdict: 'changes', findings: [bare(longText)] });
  add('review.no-class-approve', { verdict: 'approve', findings: [bare('Follow-up: tidy the wording.')] });
  add('review.no-class-two', { verdict: 'changes', findings: [bare('First.'), finding(), bare('Third.')] });
  add('review.class-other', { verdict: 'changes', findings: [{ ...finding(), class: 'other' }] });
  add('review.verdict-null', { verdict: null });
  add('review.changes-no-findings', { verdict: 'changes', findings: [] });
  add('review.finding-no-cites', { verdict: 'changes', findings: [{ ...finding(), cites: [] }] });
  add('review.finding-no-cites-long', { verdict: 'changes', findings: [{ ...finding(), cites: [], text: longText }] });
  add('review.finding-cites-missing', { verdict: 'changes', findings: [finding(absent)] });
  add('review.finding-cites-question', { verdict: 'changes', findings: [{ ...finding(), cites: [data.id + '#Q9'] }] }, withQuestion(open));
  add('review.finding-cites-ticket', { verdict: 'changes', findings: [{ ...finding(), cites: [data.id] }] });
  add('review.finding-cites-invariant', { verdict: 'changes', findings: [{ ...finding(), cites: [invariant, rule] }] });
  add('review.finding-cites-two-missing', { verdict: 'changes', findings: [{ ...finding(), cites: [absent, 'EXP-001/S98'] }, finding(absent)] });
  add('review.spec-approve', { verdict: 'approve', findings: [finding(undocumented, { spec: true })] });
  add('review.spec-changes', { verdict: 'changes', findings: [finding(undocumented, { spec: true })] });
  add('review.tests-approve', { verdict: 'approve', findings: [finding(undocumented, { tests: true })] });
  add('review.tests-changes', { verdict: 'changes', findings: [finding(undocumented, { tests: true })] });
  add('review.both-marks-approve', { verdict: 'approve', findings: [finding(undocumented, { spec: true, tests: true })] });
  add('review.both-marks-changes', { verdict: 'changes', findings: [finding(undocumented, { spec: true, tests: true })] });
  add('review.two-marked-approve', { verdict: 'approve', findings: [finding(undocumented, { spec: true }), finding(documented, { tests: true })] });
  add('review.spec-follow-up-approve', { verdict: 'approve', findings: [{ ...finding(undocumented, { spec: true }), text: 'Follow-up: the spec lacks a rule.' }] });
  add('review.spec-mark-false', { verdict: 'approve', findings: [{ ...finding(), spec: false, tests: false }] });
  add('review.paths', {}, { ctx: { changedPaths: [codePath] } });
  add('review.paths-blocked', blocked, { ctx: { changedPaths: [codePath] } });
  add('review.paths-with-lint', {}, { ctx: { changedPaths: [codePath], lint: [lintFinding(1)] } });
  add('review.paths-ticket-only', {}, { ctx: { changedPaths: [ticketPath], lint: [lintFinding(1)] } });

  // PIP-004/R5, S18, S29: an approval names no gap.
  const approve = (summary: string, ...texts: string[]): Partial<Report> =>
    ({ verdict: 'approve', summary, findings: texts.map((text) => ({ ...finding(), text })) });
  for (const word of ['does not', "doesn't", 'not implemented', 'missing', 'TODO', 'DOES NOT', 'Not Implemented', 'todo']) {
    add('gap.summary ' + word, approve(`Clean, but the build ${word} write it.`));
    add('gap.finding ' + word, approve('Every checklist item holds.', `The retry path ${word} a test.`));
    add('gap.follow-up ' + word, approve('Every checklist item holds.', `Follow-up: the retry path ${word} a test.`));
  }
  add('gap.padded-follow-up', approve('Every item holds.', '  Follow-up: the log is missing a word.'));
  add('gap.lower-follow-up', approve('Every item holds.', 'follow-up: the log is missing a word.'));
  add('gap.inner-follow-up', approve('Every item holds.', 'Note Follow-up: the log is missing a word.'));
  add('gap.changes', { verdict: 'changes', summary: 'Missing the retry path; it does not work.', findings: [{ ...finding(), text: 'It is not implemented, a TODO remains.' }] });
  add('gap.clean-finding', approve('Every checklist item holds.', 'Tidy the log wording.'));
  add('gap.one-of-two', approve('Every checklist item holds.', 'Tidy the log wording.', 'The retry path is missing.'));
  add('gap.words-apart', approve('It does  not matter, not  implemented or to do.'));
  add('gap.none', { verdict: 'approve' });
  add('gap.across-fields', approve('Every checklist item holds, it does ', 'not matter.'));

  // PIP-005/R1–R2, PIP-021/R9: more path shapes by stage are generated above; tests and proof follow.
  // PIP-006, PIP-022/R1, PIP-023/R1: a stage that finishes needs the test results it is owed.
  const run = (exitCode: number | null, tests: TestCase[], extra: Partial<TestRun> = {}): TestRun => ({ exitCode, error: null, tests, ...extra });
  const both = [passing(documented + ' fixture'), passing(undocumented + ' fixture')];
  add('tests.not-run', {}, { ctx: { tests: null } });
  add('tests.unavailable', {}, { ctx: { tests: run(null, [], { error: 'the test command failed to start' }) } });
  add('tests.ended-early', {}, { ctx: { tests: run(null, [], { error: 'the run timed out', endedEarly: true }) } });
  add('tests.selection-problem', {}, { ctx: { selectionProblem: 'the selected tests could not be configured' } });
  add('tests.check-problems', {}, { ctx: { checkProblems: ['npm run lint failed'] } });
  add('tests.check-problems-two', {}, { ctx: { checkProblems: ['npm run lint failed', 'npm run types failed'] } });
  add('tests.failing', {}, { ctx: { tests: run(1, [failing(documented + ' fixture'), passing(undocumented + ' fixture')]) } });
  add('tests.failing-silent', {}, { ctx: { tests: run(1, both) } });
  add('tests.failing-tail', {}, { ctx: { tests: run(1, both, { outputTail: ['first line', 'second\nline'] }) } });
  add('tests.failing-files', {}, { ctx: { tests: run(1, both, { failedFiles: [{ name: 'a.test.ts', message: 'boom' }] }) } });
  add('tests.failing-many', {}, { ctx: { tests: run(1, [...['A', 'B', 'C', 'D', 'E', 'F'].map((n) => failing(`EXP-001/S9${n} fixture`)), ...both]) } });
  add('tests.exit-null', {}, { ctx: { tests: run(null, both) } });
  add('tests.missing-one', {}, { ctx: { tests: run(stage === 'tester' && (data.type === 'bug' || state.evidence === 'delta') ? 1 : 0, [passing(documented + ' fixture')]) } });
  add('tests.missing-all', {}, { ctx: { tests: run(0, []) } });
  add('tests.unknown-name', {}, { ctx: { tests: stage === 'tester' ? run(1, [passing(documented + ' fixture'), failing(undocumented + ' fixture'), passing('EXP-001/S99 fixture')]) : run(0, [...both, passing('EXP-001/S99 fixture')]) } });
  add('tests.skipped', {}, { ctx: { tests: run(0, [{ name: documented + ' fixture', status: 'skipped' }, passing(undocumented + ' fixture')]) } });
  add('tests.exact-name', {}, { ctx: { tests: run(0, [passing(documented), passing(undocumented)]) } });
  add('tests.grouped-name', {}, { ctx: { tests: run(0, [passing('EXP-001 S1 case'), passing('EXP-001 S2')]) } });
  add('tests.selection-extra', {}, { ctx: { selectedTests: run(1, [failing(documented + ' fixture')]) } });
  add('tests.selection-unavailable', {}, { ctx: { selectedTests: run(null, [], { error: 'the selected run broke' }) } });
  add('tests.selection-early', {}, { ctx: { selectedTests: run(null, [], { error: 'the selected run timed out', endedEarly: true }) } });
  add('tests.both-unavailable', {}, { ctx: { selectedTests: run(null, [], { error: 'same' }), tests: run(null, [], { error: 'same' }) } });
  add('tests.retry-problems', {}, { ctx: { testerRetryProblems: ['the rerun still fails'] } });
  add('tests.suite-failed', {}, { ctx: { tests: run(1, both, { suiteExecutionFailed: true, failedFiles: [{ name: 'a.test.ts', message: 'cannot import' }] }) } });
  add('tests.suite-failed-silent', {}, { ctx: { tests: run(1, both, { suiteExecutionFailed: true }) } });
  add('tests.tester-error', {}, { ctx: { tests: run(1, [passing(documented + ' fixture'), { name: undocumented + ' fixture', status: 'failed', failureKind: 'error', firstErrorLine: 'TypeError: x' }]) } });
  add('tests.tester-stub-error', {}, { ctx: { tests: run(1, [passing(documented + ' fixture'), { name: undocumented + ' fixture', status: 'failed', failureKind: 'error', firstErrorLine: 'Error: SPEC-STUB not implemented' }]) } });
  add('tests.tester-all-green', {}, { ctx: { tests: run(0, both) } });
  add('tests.tester-all-red', {}, { ctx: { tests: run(1, [failing(documented + ' fixture'), failing(undocumented + ' fixture')]) } });
  add('tests.bug-green', {}, { ctx: { tests: run(0, both) } });
  add('tests.no-tests-needed', {}, { ctx: { tests: null } });

  // PIP-007: no other stage answers for what the spec lost or changed.
  add('writer-only.removed', {}, { ctx: { removed: ['EXP-001/S3'] } });
  add('writer-only.unretired', {}, { ctx: { unretired: ['EXP-001/S4'] } });
  add('writer-only.rule', {}, { ctx: { specChanged: [rule] } });
  add('writer-only.taken', {}, { ctx: { takenNumbers: ['UI-004 is also new on ticket/PROP-9, whose spec stage is recorded; take UI-005'] } });

  // PIP-024/R3, PIP-033/R1, PIP-006/R10: the proof run, the test files on the code before the build.
  const proofRun = (tests: TestCase[], extra: Partial<TestRun> = {}): TestRun => ({ exitCode: 1, error: null, tests, ...extra });
  const errorTest = (name: string, line?: string): TestCase => ({ name, status: 'failed', failureKind: 'error', ...(line === undefined ? {} : { firstErrorLine: line }) });
  const kindless = (name: string): TestCase => ({ name, status: 'failed' });
  const s1 = documented + ' fixture';
  const s2 = undocumented + ' fixture';
  const files = { failedFiles: [{ name: 'a.test.ts', message: 'boom' }, { name: 'b.test.ts', message: 'bang' }] };
  const lotsOfFiles = { failedFiles: Array.from({ length: 7 }, (_, i) => ({ name: `f${i}.test.ts`, message: `m${i}` })) };
  const delta = state.evidence === 'delta' && data.type === 'proposal';
  if (stage === 'tester' && delta && !data.history.some((h) => h.role === 'implementer')) {
    const claim = { documents: [documented], mutations: base.fields.mutations };
    add('proof.claim-ok', claim, { proof: proofRun([passing(s1), failing(s2)]) });
    add('proof.claim-fails', claim, { proof: proofRun([failing(s1), failing(s2)]) });
    add('proof.claim-fails-twice', claim, { proof: proofRun([failing(s1), failing(s1 + ' again'), passing(s1 + ' third')]) });
    add('proof.claim-skipped', claim, { proof: proofRun([{ name: s1, status: 'skipped' }, failing(s2)]) });
    add('proof.claim-absent', claim, { proof: proofRun([failing(s2)]) });
    add('proof.claim-absent-files', claim, { proof: proofRun([failing(s2)], files) });
    add('proof.claim-absent-many-files', claim, { proof: proofRun([failing(s2)], lotsOfFiles) });
    add('proof.claim-skipped-files', claim, { proof: proofRun([{ name: s1, status: 'skipped' }, failing(s2)], files) });
    add('proof.claim-changed', claim, { proof: proofRun([passing(s1), failing(s2)]), ctx: { changedScenarios: [documented] } });
    add('proof.claim-changed-ok', claim, { proof: proofRun([passing(s1), passing(s1 + ' changed'), failing(s2)]), ctx: { changedScenarios: [documented] } });
    add('proof.claim-fails-changed', claim, { proof: proofRun([failing(s1), failing(s2)]), ctx: { changedScenarios: [documented] } });
    add('proof.claim-unchanged', claim, { proof: proofRun([passing(s1), failing(s2)]), ctx: { changedScenarios: [undocumented] } });
    for (const [name, proofSource] of Object.entries(proofSourceCases)) {
      add('proof-source.' + name, claim, {
        ctx: { changedScenarios: [documented] },
        proof: proofRun([{ ...passing(documented), identity: proofSource.identity }], { exitCode: 0 }),
        proofSource,
      });
    }
  }
  if (stage === 'implementer' && delta && isBuildStage(data, stage)) {
    add('proof.build-ok', {}, { proof: proofRun([failing(s1), failing(s2)]) });
    add('proof.build-none', {}, { proof: proofRun([]) });
    add('proof.build-none-files', {}, { proof: proofRun([], files) });
    add('proof.build-passes', {}, { proof: proofRun([passing(s1), passing(s2)]) });
    add('proof.build-error', {}, { proof: proofRun([failing(s1), errorTest(s2, 'TypeError: x')]) });
    add('proof.build-error-bare', {}, { proof: proofRun([failing(s1), errorTest(s2)]) });
    add('proof.build-kindless', {}, { proof: proofRun([failing(s1), kindless(s2)]) });
    add('proof.build-error-twice', {}, { proof: proofRun([errorTest(s1, 'one'), errorTest(s2, 'two')]) });
    add('proof.build-claim-fails', {}, { proof: proofRun([failing(s1), failing(s2)]) });
    add('proof.build-claim-skipped', {}, { proof: proofRun([{ name: s1, status: 'skipped' }, failing(s2)]) });
    add('proof.build-claim-changed', {}, { proof: proofRun([passing(s1), failing(s2)]), ctx: { changedScenarios: [documented] } });
    add('proof.build-covers-both', {}, { proof: proofRun([failing(s1), failing(s2), failing('EXP-001/S1 other')]) });
    add('proof.build-gives-up', { lane: 'full' }, { proof: proofRun([]) });
  }

  // PIP-006/R10, R11: whose claims a tester's proof run holds to account.
  const claim = (name: string, fields: Partial<Report>, ctx: Partial<StageContext> = {}) => add('claims.' + name, fields, { ctx, claims: true });
  claim('none', {});
  claim('documented', { documents: [documented] });
  claim('both', { documents: [documented, undocumented] });
  claim('unadded', { documents: [documented] }, { newScenarios: [] });
  claim('blocked', { ...blocked, documents: [documented] });
  claim('added', { documents: [documented] }, { newScenarios: [documented] });
  claim('other-added', { documents: [documented] }, { newScenarios: [undocumented] });
  claim('twice', { documents: [documented, documented] }, { newScenarios: [documented] });

  // PIP-008/R13: which blocked reports are hand-offs to the tester, and what stops one.
  const tests: Partial<Report> = { ...blocked, blockers: [testBlocker] };
  const hand = (name: string, fields: Partial<Report>, ctx: Partial<StageContext> = {}) => add('handoff.' + name, fields, { ctx, handoff: true });
  hand('plain', tests);
  hand('two-blockers', { ...tests, blockers: [testBlocker, { ...testBlocker, text: 'The other test is wrong.' }] });
  hand('mixed-blockers', { ...tests, blockers: [testBlocker, blocker] });
  hand('plain-blocker', blocked);
  hand('no-blockers', { ...tests, blockers: [] });
  hand('done', { ...tests, result: 'done', blockers: [] });
  hand('done-with-blockers', { ...tests, result: 'done' });
  hand('spec-path', tests, { changedPaths: [specPath] });
  hand('test-path', tests, { changedPaths: [testPath] });
  hand('protected-path', tests, { changedPaths: [protectedPath] });
  hand('ticket-protected', tests, { changedPaths: [ticketPath], protectedGlobs: ['tickets/**'] });
  hand('ticket-path', tests, { changedPaths: [ticketPath] });
  hand('stubs', tests, { stubsLeft: [stubPath] });
  hand('checks', tests, { checkProblems: ['npm run lint failed'] });
  hand('checks-two', tests, { checkProblems: ['npm run lint failed', 'npm run types failed'] });
  hand('all', tests, { changedPaths: [specPath, testPath, protectedPath], stubsLeft: [stubPath], checkProblems: ['npm run lint failed'] });

  // PIP-007: a done spec-writer's checklist, what it removed and the rules it changed.
  if (stage === 'spec-writer') {
    const items = checklist ?? [];
    const without = (...gone: string[]) => items.filter((entry) => !gone.includes(entry.item));
    const replace = (item: string, entry: object) => items.map((e) => e.item === item ? { ...e, ...entry } : e) as Report['checklist'];
    const closed: Question = { ...open, kind: 'external', default: null, answer: 'Verified.' };
    const asked = withQuestion(closed);
    add('writer.checklist-missing', { checklist: without('C3', 'C8') });
    add('writer.checklist-none', { checklist: [] });
    add('writer.checklist-duplicate', { checklist: [...items, items[0], items[1], items[1]] as Report['checklist'] });
    add('writer.checklist-na-blank', { checklist: replace('C2', { reason: '   ' }) });
    add('writer.checklist-na-absent', { checklist: replace('C2', { reason: undefined }) });
    add('writer.checklist-no-ids', { checklist: replace('C1', { outcome: 'scenarios', ids: [] }) });
    add('writer.checklist-no-ids-invariant', { checklist: replace('C4', { outcome: 'invariant', ids: [] }) });
    add('writer.checklist-no-ids-question', { checklist: replace('C5', { outcome: 'question', ids: [] }) });
    add('writer.checklist-unknown-id', { checklist: replace('C1', { outcome: 'scenarios', ids: [absent] }) });
    add('writer.checklist-two-ids', { checklist: replace('C1', { outcome: 'scenarios', ids: [documented, absent, feature] }) });
    add('writer.checklist-scenario', { checklist: replace('C1', { outcome: 'scenarios', ids: [documented, undocumented] }) });
    add('writer.checklist-invariant', { checklist: replace('C4', { outcome: 'invariant', ids: [invariant] }) });
    add('writer.checklist-not-scenario', { checklist: replace('C1', { outcome: 'scenarios', ids: [invariant] }) });
    add('writer.checklist-feature-not-scenario', { checklist: replace('C1', { outcome: 'scenarios', ids: [feature, rule] }) });
    add('writer.checklist-not-invariant', { checklist: replace('C4', { outcome: 'invariant', ids: [documented] }) });
    add('writer.checklist-rule-not-invariant', { checklist: replace('C4', { outcome: 'invariant', ids: [rule] }) });
    add('writer.checklist-not-question', { checklist: replace('C8', { outcome: 'question', ids: [documented] }) });
    add('writer.checklist-question', { checklist: replace('C2', { outcome: 'question', ids: [data.id + '#Q9'] }) }, asked);
    add('writer.checklist-question-open-other', { checklist: replace('C2', { outcome: 'question', ids: [data.id + '#Q9'] }) }, withQuestion(open));
    add('writer.checklist-question-missing', { checklist: replace('C8', { outcome: 'question', ids: [data.id + '#Q99'] }) });
    add('writer.checklist-c8-answered', { checklist: replace('C8', { outcome: 'question', ids: [data.id + '#Q9'] }) }, asked);
    add('writer.checklist-c8-open', { checklist: replace('C8', { outcome: 'question', ids: [data.id + '#Q9'] }) }, withQuestion({ ...closed, answer: null }));
    add('writer.checklist-c8-open-preference', { checklist: replace('C8', { outcome: 'question', ids: [data.id + '#Q9'] }) }, withQuestion(open));
    add('writer.checklist-c8-scenario', { checklist: replace('C8', { outcome: 'scenarios', ids: [documented] }) });
    add('writer.checklist-blocked', { ...blocked, checklist: replace('C1', { outcome: 'scenarios', ids: [absent] }) });
    add('writer.removed-scenario', {}, { ctx: { removed: ['EXP-001/S3'] } });
    add('writer.removed-rule', {}, { ctx: { removed: ['EXP-001/R7'] } });
    add('writer.removed-feature', {}, { ctx: { removed: ['EXP-009', 'EXP-009/S1'] } });
    add('writer.removed-invariant', {}, { ctx: { removed: ['INV-009'] } });
    add('writer.removed-field', {}, { ctx: { removed: ['example.Gone.field'] } });
    add('writer.removed-field-with-contract', {}, { ctx: { removed: ['example.Gone', 'example.Gone.field'] } });
    add('writer.removed-in-spec', {}, { ctx: { removed: [undocumented] } });
    add('writer.unretired-scenario', {}, { ctx: { unretired: ['EXP-001/S4'] } });
    add('writer.unretired-rule', {}, { ctx: { unretired: ['EXP-001/R4'] } });
    add('writer.unretired-live', {}, { ctx: { unretired: [feature] } });
    add('writer.rule-unshown', {}, { ctx: { specChanged: [rule] } });
    add('writer.rule-shown', {}, { ctx: { specChanged: [rule, documented] } });
    add('writer.rule-other-scenario', {}, { ctx: { specChanged: [rule, undocumented] } });
    add('writer.invariant-changed', {}, { ctx: { specChanged: [invariant] } });
    add('writer.scenario-changed', {}, { ctx: { specChanged: [documented] } });
    add('writer.taken', {}, { ctx: { takenNumbers: ['UI-004 is also new on ticket/PROP-9, whose spec stage is recorded; take UI-005'] } });
    add('writer.taken-two', {}, { ctx: { takenNumbers: ['one', 'two'] } });
    add('writer.removed-and-rule', {}, { ctx: { removed: ['EXP-001/S3'], specChanged: [rule] } });
  }
  return out;
}

/** Raw final messages and the problems PIP-003 gives for each. */
export function* messages(state: State): Iterable<Action<Input>> {
  const id = state.data.id;
  const role = 'task' === state.data.type ? 'implementer' : state.data.type === 'bug' ? 'tester' : 'spec-writer';
  const head = `role: ${role}\nticket: ${id}\nresult: done\n`;
  const msg = (name: string, text: string) => ({ label: 'message ' + name, input: { kind: 'message', case: name, text } as const });
  yield msg('none', 'Done, nothing to report.');
  yield msg('other-block', '```ts\nconst x = 1;\n```\n');
  yield msg('ok', fence(`${head}summary: ok`));
  yield msg('tilde', fence(`${head}summary: ok`, '~~~'));
  yield msg('indented', '   ' + fence(`${head}summary: ok`).replaceAll('\n', '\n   '));
  yield msg('after-other', '```ts\nx\n```\n\nText.\n' + fence(`${head}summary: ok`));
  yield msg('two', fence(`${head}summary: one`) + '\n\n' + fence(`${head}summary: two`));
  yield msg('three', [1, 2, 3].map((n) => fence(`${head}summary: n${n}`)).join('\n\n'));
  yield msg('info-string', fence(`${head}summary: ok`).replace('```report', '``` report '));
  yield msg('other-info', fence(`${head}summary: ok`).replace('```report', '```reports'));
  yield msg('colon-summary', fence(`${head}summary: fixed: the parser`));
  yield msg('colon-summary-tail', fence(`${head}summary: fixed: the parser   \nchanged: []`));
  yield msg('quoted-colon', fence(`${head}summary: "fixed: the parser`));
  yield msg('single-quote', fence(`${head}summary: 'fixed: the parser`));
  yield msg('block-summary', fence(`${head}summary: |\n  one: two`));
  yield msg('folded-summary', fence(`${head}summary: > x: y`));
  yield msg('flow-summary', fence(`${head}summary: [a: b`));
  yield msg('map-summary', fence(`${head}summary: {a: b`));
  yield msg('anchor-summary', fence(`${head}summary: &a x: y`));
  yield msg('alias-summary', fence(`${head}summary: *a x: y`));
  yield msg('tag-summary', fence(`${head}summary: !t x: y`));
  yield msg('continued-summary', fence(`${head}summary: fixed: the parser\n  and more`));
  yield msg('tab-continued', fence(`${head}summary: fixed: the parser\n\tand more`));
  yield msg('summary-first', fence(`summary: fixed: the parser\nrole: ${role}\nticket: ${id}\nresult: done`));
  yield msg('summary-in-middle', fence(`role: ${role}\nsummary: fixed: it\nticket: ${id}\nresult: done`));
  yield msg('summary-tab', fence(`${head}summary:\tfixed: the parser`));
  yield msg('not-yaml', fence('role: [\n'));
  yield msg('empty', '```report\n```');
  yield msg('scalar', fence('just text'));
  yield msg('list', fence('- a\n- b'));
  yield msg('missing-keys', fence(`role: ${role}`));
  yield msg('unknown-key', fence(`${head}summary: ok\nextra: 1`));
  yield msg('bad-result', fence(`role: ${role}\nticket: ${id}\nresult: maybe\nsummary: ok`));
  yield msg('long-summary', fence(`${head}summary: ${'x'.repeat(501)}`));
  yield msg('max-summary', fence(`${head}summary: ${'x'.repeat(500)}`));
  yield msg('bad-ticket', fence(`role: ${role}\nticket: nope\nresult: done\nsummary: ok`));
  yield msg('bad-changed', fence(`${head}summary: ok\nchanged: [nope]`));
  yield msg('bad-assumed', fence(`${head}summary: ok\nassumed:\n  - value: x`));
  yield msg('finding-unknown-key', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [${undocumented}]\n    text: x\n    note: y`));
  yield msg('finding-bad-class', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [${undocumented}]\n    text: x\n    class: C0`));
  yield msg('finding-bad-spec', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [${undocumented}]\n    text: x\n    spec: maybe`));
  yield msg('finding-no-text', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [${undocumented}]`));
  yield msg('finding-bad-cite', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [EXP-001 S1]\n    text: x`));
  yield msg('finding-second', fence(`role: reviewer\nticket: ${id}\nresult: done\nsummary: ok\nverdict: changes\nfindings:\n  - cites: [${undocumented}]\n    text: x\n    class: C1\n  - cites: [${undocumented}]\n    text: y\n    tests: 1`));
  yield msg('blocker-no-text', fence(`role: ${role}\nticket: ${id}\nresult: blocked\nsummary: ok\nblockers:\n  - cites: []`));
  yield msg('blocker-bad-external', fence(`role: ${role}\nticket: ${id}\nresult: blocked\nsummary: ok\nblockers:\n  - text: x\n    external: 3`));
  yield msg('blocker-second', fence(`role: ${role}\nticket: ${id}\nresult: blocked\nsummary: ok\nblockers:\n  - text: x\n  - text: y\n    tests: nope`));
  yield msg('checklist-bad-item', fence(`${head}summary: ok\nchecklist:\n  - item: C7\n    outcome: na`));
  yield msg('checklist-bad-outcome', fence(`${head}summary: ok\nchecklist:\n  - item: C1\n    outcome: maybe`));
  yield msg('checklist-second', fence(`${head}summary: ok\nchecklist:\n  - item: C1\n    outcome: na\n  - item: C2\n    outcome: nope`));
  yield msg('mutation-no-wrong', fence(`${head}summary: ok\nmutations:\n  - scenario: ${undocumented}`));
  yield msg('mutation-multiline', fence(`${head}summary: ok\nmutations:\n  - scenario: ${undocumented}\n    wrong: "a\\nb"`));
  yield msg('mutation-extra', fence(`${head}summary: ok\nmutations:\n  - scenario: ${undocumented}\n    wrong: a\n    more: b`));
  yield msg('mutation-second', fence(`${head}summary: ok\nmutations:\n  - scenario: ${undocumented}\n    wrong: a\n  - scenario: ${undocumented}\n    wrong: ""`));
  yield msg('documents-bad', fence(`${head}summary: ok\ndocuments: [nope]`));
  yield msg('lane-bad', fence(`${head}summary: ok\nlane: docs`));
  yield msg('two-problems', fence(`role: nope\nticket: nope\nresult: done\nsummary: ok`));
  yield msg('bare-values', fence(`${head}summary: ok\nverdict: maybe\nchanged: x`));
}

/** Reports recorded with what the CLI knows besides the report (planAdvance's arguments), and odd summaries. */
export function recordsOf(state: State, stage: Role): Action<Input>[] {
  const base = clean(state, stage);
  const out: Action<Input>[] = [];
  const add = (name: string, fields: Partial<Report>, record: Recording = {}, evidence?: Evidence) => out.push({
    label: stage + ' record ' + name,
    input: { kind: 'report', case: name, evidence: evidence ?? base.evidence, record, report: statedReport(state, stage, { ...base.fields, ...fields }) },
  });
  const blocked: Partial<Report> = { result: 'blocked', verdict: null, findings: [], checklist: [], blockers: [blocker] };
  const second = { text: 'Second blocker', cites: [documented], external: true };
  const prefix = `${state.data.id} ${stage}: `.length;
  const pad = (length: number, gap?: number) => gap === undefined ? 'x'.repeat(length) : 'a'.repeat(gap) + ' ' + 'b'.repeat(length - gap - 1);
  const retired = stage === 'spec-writer' ? ['EXP-001/S3', 'EXP-001/R2'] : [];
  add('record.changed', { changed: [undocumented, feature, documented, undocumented] }, {
    specChanged: [rule, documented, ...retired],
    prior: [undocumented, rule, ...retired],
    retired,
  });
  add('record.changed-blocked', { ...blocked, changed: [feature] }, { specChanged: [rule], prior: [documented, feature] });
  add('record.flaky', { }, { flakyTests: ['a flaky test', 'another flaky test'] });
  add('record.flaky-none', {}, { flakyTests: [] });
  add('record.flaky-blocked', blocked, { flakyTests: ['a flaky test'] });
  add('record.model', {}, { model: 'claude-test' });
  if (stage === 'implementer') add('record.brief-blocked', blocked, { brief: { tokens: 900, budget: 700 } });
  add('record.blockers', { ...blocked, blockers: [blocker, second, { text: 'Third blocker', cites: [], tests: false }] });
  add('record.stash', { ...blocked, blockers: [blocker, second] }, { stash: `${state.data.id} ${stage}: blocked` });
  add('record.stash-unpunctuated', { ...blocked, blockers: [{ text: 'Needs a meta field', cites: [documented] }] }, { stash: 'kept' });
  add('record.stash-question', { ...blocked, blockers: [{ text: 'Does it work?', cites: [] }] }, { stash: 'kept' });
  add('record.stash-padded-stop', { ...blocked, blockers: [{ text: '  Stop!  ', cites: [] }] }, { stash: 'kept' });
  add('record.stash-exclaim', { ...blocked, blockers: [{ text: 'Stop!', cites: [] }] }, { stash: 'kept' });
  add('record.stash-padded', { ...blocked, blockers: [{ text: '  Needs a meta field  ', cites: [] }] }, { stash: 'kept' });
  add('record.stash-full', { ...blocked, lane: 'full' }, { stash: 'kept' });
  add('record.stash-done', {}, { stash: 'kept' });
  for (const length of [119, 120, 121, 122]) add('record.subject-' + String(length), { summary: pad(length - prefix) });
  add('record.subject-trim', { summary: pad(150 - prefix, 118 - prefix) });
  add('record.subject-spaces', { summary: 'a b  c\n\td ' + 'e'.repeat(130) });
  add('record.summary-multiline', { summary: 'First line\n  second\tline  ' });
  if (stage === 'spec-writer') add('record.blocked-with-checklist', { ...blocked, checklist });
  if (stage === 'tester') add('record.blocked-with-mutations', { ...blocked, mutations: [mutation(undocumented)] });
  add('record.assumed', { assumed: [{ new: 'A default the stage chose', value: 'alphabetical' }] });
  return out;
}

/** Intake cases: every way a message meets the run it arrives in. */
export function* intakes(state: State): Iterable<Action<Input>> {
  const id = state.data.id;
  const role: Role = state.data.type === 'task' ? 'implementer' : state.data.type === 'bug' ? 'tester' : 'spec-writer';
  const block = fence(`role: ${role}\nticket: ${id}\nresult: done\nsummary: ok`);
  const noResults = 'the test command gave no results: the run timed out';
  const make = (name: string, over: Partial<Intake>) => ({
    label: 'intake ' + name,
    input: { kind: 'intake', case: name, role, message: block, bound: id, running: null, problems: [], attempt: 1, terminal: false, couldNotRun: false, ...over } as const,
  });
  yield make('accepted', {});
  yield make('accepted-terminal', { terminal: true });
  yield make('other-ticket', { bound: 'TASK-9' });
  yield make('other-ticket-third', { bound: 'TASK-9', attempt: 3 });
  yield make('other-ticket-third-terminal', { bound: 'TASK-9', attempt: 3, terminal: true });
  yield make('no-run-here', { bound: null, running: role });
  yield make('no-run-here-other-role', { bound: null, running: role === 'tester' ? 'implementer' : 'tester', problems: [] });
  yield make('no-run-nothing-running', { bound: null, running: null });
  yield make('no-run-nothing-running-refused', { bound: null, running: null, problems: ['a problem'] });
  yield make('no-block', { message: 'All done!', problems: [] });
  yield make('no-block-bound-null', { message: 'All done!', bound: null });
  yield make('refused-1', { problems: ['a problem'], attempt: 1 });
  yield make('refused-2', { problems: ['a problem'], attempt: 2 });
  yield make('refused-3', { problems: ['a problem'], attempt: 3 });
  yield make('refused-3-terminal', { problems: ['a problem'], attempt: 3, terminal: true });
  yield make('refused-4', { problems: ['a problem'], attempt: 4 });
  yield make('refused-4-terminal', { problems: ['a problem'], attempt: 4, terminal: true });
  yield make('refused-3-unbound', { problems: ['a problem'], attempt: 3, terminal: true, bound: null });
  yield make('refused-4-unbound', { problems: ['a problem'], attempt: 4, bound: null });
  yield make('could-not-run', { problems: [noResults], couldNotRun: 'real' });
  yield make('could-not-run-no-command', { problems: [noResults], couldNotRun: 'real', hasTestCommand: false });
  yield make('could-not-run-base-policy', {
    problems: ['cannot read stage policy from committed config spec/config.json on main'],
    couldNotRun: 'real', hasTestCommand: false, unavailablePolicy: true,
  });
  yield make('could-not-run-hook', { problems: [noResults], couldNotRun: 'none' });
  yield make('could-not-run-all-of-them', { problems: [noResults, noResults + ' again'], couldNotRun: 'real' });
  yield make('could-not-run-the-other-way', { problems: ['a problem', noResults], couldNotRun: 'real' });
  yield make('refused-unsaid', { unsaid: true, couldNotRun: 'real' });
  yield make('no-block-bound-null-running', { message: 'All done!', bound: null, running: role });
  yield make('no-block-blind', { message: 'All done!', couldNotRun: true });
  yield make('refused-3-default', { problems: ['a problem'], attempt: 3, terminal: 'default' });
  yield make('refused-4-default', { problems: ['a problem'], attempt: 4, terminal: 'default' });
  yield make('could-not-run-with-other-problem', { problems: [noResults, 'a problem'], couldNotRun: 'real' });
  yield make('could-not-run-no-block', { message: 'All done!', problems: [noResults], couldNotRun: 'real' });
  yield make('could-not-run-unbound', { problems: [noResults], couldNotRun: 'real', bound: null, running: null });
  yield make('could-not-run-wrong-ticket', { problems: [noResults], couldNotRun: 'real', bound: 'TASK-9' });
}

/** Reports refused for good: planInvalid's own arguments, apart from the three-attempt path of the explorer. */
export function* invalids(role: Role): Iterable<Action<Input>> {
  const make = (name: string, problems: readonly string[], stash: string | null) => ({
    label: role + ' invalid ' + name, input: { kind: 'invalid', case: name, role, problems, stash } as const,
  });
  yield make('one', ['a problem'], null);
  yield make('two', ['a problem', 'another problem'], null);
  yield make('stash', ['a problem'], 'kept');
  yield make('stash-two', ['a problem', 'another'], 'TASK-1 implementer: blocked');
}

/** A spec-writer report on a ticket that has no spec stage (PIP-005/R2, S8, S9). */
export function offstageWriter(state: State): Action<Input>[] {
  const stage: Role = 'spec-writer';
  const base = clean(state, stage);
  const out: Action<Input>[] = [];
  const baseline = { report: statedReport(state, stage, { ...base.fields, checklist: [] }), evidence: base.evidence };
  const add = (name: string, ctx: Partial<StageContext>, fields: Partial<Report> = {}) => out.push({
    label: 'spec-writer check ' + name,
    input: { kind: 'check', case: name, stage, evidence: base.evidence, baseline, ctx, report: statedReport(state, stage, { ...base.fields, ...fields }) },
  });
  add('offstage.clean', {});
  add('offstage.spec-path', { changedPaths: [specPath] });
  add('offstage.code-path', { changedPaths: [codePath] });
  add('offstage.no-checklist', {}, { checklist: [] });
  return out;
}
