// More intent checks, append-only (the guard treats a removed or edited check as a weakening): what admission must say about each
// fault input of stage_order.faults.ts. Every expected problem is the text a rule or scenario gives,
// not read from src/core. A fault is judged as a difference: the problems of the clean report on the
// same ticket plus the ones the rule gives for the one change. Where a case changes the run of tests
// (tests.*), the expectation is absolute and judged only when the clean report is accepted.
import { isDeepStrictEqual as equal } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { compareIds } from '../../src/core/ids';
import type { HistoryEntry, Lane, Role, TicketType } from '../../src/core/schemas';
import type { Invariant, Probe, Witness } from '../explore';
import { lane, last, next, ready, type Output } from './stage_order.explore';
import { handoffLimit } from './stage_order.invariants';
import {
  codePath, docPath, longText, protectedPath, specPath, testPath, ticketPath, type Check,
} from './stage_order.faults';
import { absent, at, documented, feature, initial, invariant, rule, scenarios, undocumented, type Input, type Recording, type State } from './stage_order.inputs';

type Delta = readonly string[] | null;
interface Facts {
  readonly input: Check;
  readonly state: State;
  readonly stage: Role;
  readonly type: TicketType;
  readonly id: string;
  readonly lane: Lane;
  readonly build: boolean;
  readonly review: boolean;
}
type Expect = (f: Facts, name: string) => Delta;
interface Group {
  readonly prefix: string;
  readonly expect: Expect;
  /** Judge the whole list, not the difference from the clean report, and only when the clean one is accepted. */
  readonly absolute?: boolean;
  /** Judge the whole list whatever the clean report gives (the case names no clean report of its own). */
  readonly exact?: boolean;
  readonly ordered?: boolean;
}

const sorted = (list: readonly string[]) => [...list].sort();
const only = (...problems: string[]): Delta => problems;
const asReview = (stage: Role) => stage === 'reviewer' || stage === 'spec-review';
const listed = (items: readonly string[]) => items.join(', ');

const facts = (state: State, input: Check): Facts => ({
  input, state, stage: input.stage, type: state.data.type, id: state.data.id, lane: lane(state),
  build: input.stage === 'implementer' && lane(state) === 'build', review: asReview(input.stage),
});

// ---------------------------------------------------------------- PIP-004 frame, blockers, cites
const NO_BLOCKER = 'result blocked needs at least one blocker: { text, cites }';
const DONE_BLOCKERS = 'result done cannot list blockers; report blocked, or move them to assumed if they have a safe default';
const BLOCKED_REVIEW = 'a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict';
const STRAY = 'only the reviewer and the spec review set verdict and findings';
const mutationsOnly = (stage: Role) => `only the tester lists mutations; leave them out of the ${stage}'s report`;

function testsBlockers(f: Facts, count: number, external: boolean): string[] {
  const problem = f.stage !== 'implementer' ? 'only the implementer marks a blocker tests: true'
    : f.type === 'task' ? 'a task has no tester stage: fix the test in this stage, and drop tests: true from the blocker'
    : f.build ? 'the build lane has no tester stage: fix the test in this stage, and drop tests: true from the blocker'
    : external ? 'a blocker is marked tests or external, not both' : null;
  return problem === null ? [] : Array.from({ length: count }, () => problem);
}

const frame: Expect = (f, name) => {
  const { input, id, stage } = f;
  switch (name) {
    case 'frame.clean': return [];
    case 'frame.role': return only(`the report says role ${input.report.role}, but this stage is ${stage}`);
    case 'frame.ticket': return only(`the report is for TASK-103, but this stage is for ${id}`);
    case 'frame.open': return only(`${id} is not in stage ${stage} (status open, stage none); stages begin with spec ticket start`);
    case 'frame.blocked': return only(`${id} is not in stage ${stage} (status blocked, stage ${stage}); stages begin with spec ticket start`);
    case 'frame.other-stage': return only(`${id} is not in stage ${stage} (status in_progress, stage ${input.stage === 'tester' ? 'implementer' : 'tester'}); stages begin with spec ticket start`);
    default: return null;
  }
};

const blockers: Expect = (f, name) => {
  switch (name) {
    case 'blockers.none': return only(NO_BLOCKER);
    case 'blockers.listed-on-done': return only(DONE_BLOCKERS);
    case 'blockers.blocked-ok': case 'blockers.blocked-lint-ignored': case 'blockers.blocked-no-tests': return [];
    case 'blockers.blocked-keeps-changes': return asReview(f.stage) ? only(`the ${f.stage} edits no files; revert ${codePath}`) : []; // PIP-004/R15
    default: return null;
  }
};

const blockedReview: Expect = (f, name) => {
  if (name === 'blocked-review.findings' || name === 'blocked-review.verdict' || name === 'blocked-review.both') return f.review ? only(BLOCKED_REVIEW) : only(STRAY);
  return null;
};

const strays: Expect = (f, name) => {
  if (!name.startsWith('verdict.stray')) return null;
  // PIP-004/R8: the class rule is the review roles'; any other role's finding is refused once, for being there.
  if (name === 'verdict.stray-no-class') return f.review ? only(noClass('Correct the example.')) : only(STRAY);
  return f.review ? [] : only(STRAY);
};

const testsBlocker: Expect = (f, name) => {
  switch (name) {
    case 'tests-blocker.one': case 'tests-blocker.mixed': return testsBlockers(f, 1, false);
    case 'tests-blocker.external': return testsBlockers(f, 1, true);
    case 'tests-blocker.two': return testsBlockers(f, 2, false);
    case 'tests-blocker.external-only': case 'tests-blocker.false-mark': return [];
    default: return null;
  }
};

const cites: Expect = (f, name) => {
  const { id } = f;
  const missing = (...ids: string[]) => ids.map((x) => `a blocker cites ${x}, which does not exist`);
  switch (name) {
    case 'cites.changed-missing': return only(`changed lists ${absent}, which does not exist`);
    case 'cites.changed-known': case 'cites.blocker-ticket': case 'cites.assumed-open-preference': case 'cites.assumed-new': return [];
    case 'cites.blocker-missing': return missing(absent);
    case 'cites.blocker-two-missing': return missing(absent, 'EXP-001/S98');
    case 'cites.blocker-foreign-question': return missing('PROP-202#Q1');
    case 'cites.assumed-foreign': return only(`assumed PROP-202#Q1 is not an open preference of ${id}`);
    case 'cites.assumed-answered': case 'cites.assumed-blocker': return only(`assumed ${id}#Q9 is not an open preference of ${id}`);
    case 'cites.assumed-two': return only(`assumed PROP-202#Q1 is not an open preference of ${id}`, `assumed PROP-202#Q2 is not an open preference of ${id}`);
    default: return null;
  }
};

const checklistOther: Expect = (f, name) => {
  if (f.stage === 'spec-writer') return null;
  if (name === 'checklist-other.empty') return [];
  if (name === 'checklist-other.done' || name === 'checklist-other.blocked') return only(`only the spec-writer gives a checklist; leave it out of the ${f.stage}'s report`);
  return null;
};

// ---------------------------------------------------------------- PIP-019 mutations
/** The scenarios a done report of this stage owes a mutation for: R1 and R5, from the history. */
function owed(f: Facts, changed: readonly string[]): string[] {
  const { history } = f.state.data;
  const proposal = f.type === 'proposal';
  const reset = proposal ? history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done') : -1;
  const earlier = new Set(history.filter((h, i) => i > reset && h.result === 'done' && h.mutations?.length).flatMap((h) => h.mutations?.map((m) => m.scenario) ?? []));
  return [...new Set(changed)].sort().filter((s) => !earlier.has(s));
}
const askedFor = (s: string) => `the report names no wrong implementation for ${s}; add { scenario: ${s}, wrong: "<a plausible wrong implementation its test fails against>" } under mutations`;
const unknownMutation = (s: string) => `mutations names ${s}, which is not in the spec; name a scenario your tests cover`;

const mutations: Expect = (f, name) => {
  if (!name.startsWith('mutations')) return null;
  const reported = f.input.report.mutations ?? [];
  const keeps = f.stage === 'tester' || f.build;
  if (name.startsWith('mutations-other')) return keeps ? null : only(mutationsOnly(f.stage));
  if (!keeps) return reported.length > 0 ? only(mutationsOnly(f.stage)) : [];
  // A done report that stays in its lane is checked; a blocked one, or a build stage giving up, is not.
  if (f.input.report.result !== 'done' || (f.build && f.input.report.lane === 'full')) return [];
  const addedHere = f.input.ctx?.newScenarios ?? (f.state.evidence === 'delta' ? scenarios : []);
  const changed = f.type === 'bug' ? [undocumented] : f.type === 'proposal' ? addedHere : [];
  const names = reported.map((m) => m.scenario);
  const known = [...scenarios, ...(f.input.ctx?.newScenarios ?? [])];
  const missing = owed(f, changed).filter((s) => !names.includes(s)).map(askedFor);
  const unknown = [...new Set(names)].filter((s) => !known.includes(s)).map(unknownMutation);
  if (name === 'mutations.new-scenario' || name === 'mutations.unlisted-new-scenario') return f.stage === 'tester' ? [...missing, ...unknown] : null;
  return [...missing, ...unknown];
};

// ---------------------------------------------------------------- PIP-006/R11 documents
const NO_DOCS = (stage: Role) => `only a done spec-writer or tester on a proposal can list documents; leave it out of this ${stage} report`;
const documents: Expect = (f, name) => {
  if (!name.startsWith('documents.')) return null;
  const given = f.input.report.documents ?? [];
  if (given.length === 0) return [];
  const eligible = f.input.report.result === 'done' && f.type === 'proposal' && (f.stage === 'spec-writer' || f.stage === 'tester');
  if (!eligible) return only(NO_DOCS(f.stage));
  if (f.stage === 'tester' && f.state.data.history.some((h) => h.role === 'implementer')) {
    // The refused claim then leaves the new scenarios without a red test, which the in-scope case also owes.
    return name === 'documents.in-scope' ? null : only('the tester cannot list documents after an implementer stage');
  }
  const fallback = f.state.evidence === 'delta' ? scenarios : [];
  const scope = (f.stage === 'spec-writer' ? f.input.ctx?.specChanged : f.input.ctx?.newScenarios) ?? fallback;
  return [...new Set(given)].filter((id) => !scope.includes(id)).map((id) =>
    `documents lists ${id}, which this branch did not add or change; list only added or changed scenarios whose behaviour the current build already has`);
};

// ---------------------------------------------------------------- PIP-004/R4 lint
const lint: Expect = (f, name) => {
  if (!name.startsWith('lint.')) return null;
  const errors = (f.input.ctx?.lint ?? []).filter((x) => x.severity === 'error');
  if (errors.length === 0) return [];
  if (f.build && f.input.report.lane === 'full') return [];
  const shown = errors.slice(0, 5).map((x) => `${x.file}:${x.line} ${x.rule} ${x.message}`).join('; ');
  return only(`lint is not clean: ${shown}${errors.length > 5 ? `; and ${errors.length - 5} more` : ''}`);
};

// ---------------------------------------------------------------- PIP-005 paths
const pathSets: Record<string, readonly string[]> = {
  spec: [specPath], test: [testPath], code: [codePath], ticket: [ticketPath], protected: [protectedPath], doc: [docPath],
  'spec-and-test': [specPath, testPath], 'code-and-doc': [codePath, docPath], 'two-code': [codePath, 'src/b.ts'],
  'ticket-and-code': [ticketPath, codePath], 'ticket-only': [ticketPath, 'tickets/TASK-002.md'],
};
const isSpec = (p: string) => p === 'spec' || p.startsWith('spec/');
const isTest = (p: string) => p.startsWith('tests/');
const isCode = (p: string) => p.startsWith('src/');
const isProtected = (p: string) => p.startsWith('protected/');

const paths: Expect = (f, name) => {
  if (!name.startsWith('paths.')) return null;
  const input = f.input;
  const given = input.ctx?.changedPaths ?? (name.startsWith('paths.') && name.slice(6) in pathSets ? pathSets[name.slice(6)] ?? [] : []);
  const changed = given.filter((p) => p !== 'tickets' && !p.startsWith('tickets/'));
  const stubs = input.ctx?.stubsLeft ?? [];
  const out: string[] = [];
  const spec = changed.filter(isSpec);
  const tests = changed.filter(isTest);
  switch (f.stage) {
    case 'implementer':
      if (spec.length > 0) out.push(`the implementer never changes spec files; revert ${listed(spec)}`);
      if (f.type !== 'task' && !f.build && tests.length > 0) {
        out.push(`on a ${f.type} the tests are the tester's and the implementer changes code only; revert ${listed(tests)}, or report a blocker that cites the scenario whose test is wrong`);
      }
      if (stubs.length > 0) out.push(`SPEC-STUB is still in ${listed(stubs)}; replace every stub with the real code`);
      break;
    case 'spec-writer': {
      const other = changed.filter((p) => !isSpec(p));
      if (other.length > 0) out.push(`the spec-writer changes spec files only; revert ${listed(other)}`);
      break;
    }
    case 'tester': {
      const stubbable = f.type === 'proposal';
      const code = stubbable ? changed.filter((p) => !isTest(p) && isCode(p)) : [];
      const other = changed.filter((p) => !isTest(p) && !code.includes(p));
      if (other.length > 0) out.push(`the tester changes test files only${stubbable ? ', and code only to add stubs marked SPEC-STUB' : ''}; revert ${listed(other)}`);
      for (const file of input.ctx?.codeChanges ?? []) {
        if (!code.includes(file.path)) continue;
        for (const hunk of file.hunks) {
          if (hunk.added.some((l) => l.includes('SPEC-STUB'))) continue;
          if (hunk.removed.length === 0 && hunk.added.every((l) => l.trim() === '')) continue;
          const first = hunk.added.find((l) => l.trim() !== '') ?? `(removed) ${hunk.removed[0] ?? ''}`;
          out.push(`${file.path} changes code without the SPEC-STUB marker ("${first.trim().slice(0, 80)}"); the tester adds only stubs that throw, each marked SPEC-STUB — revert anything else`);
        }
      }
      break;
    }
    case 'reviewer':
      if (changed.length > 0) out.push(`the reviewer edits no files; revert ${listed(changed)}`);
      break;
    case 'spec-review':
      if (changed.length > 0) out.push(`the spec-review edits no files; revert ${listed(changed)}`);
      break;
  }
  if (f.type === 'task' && spec.length > 0 && f.stage !== 'implementer') out.push(`a task changes no spec file in any stage; revert ${listed(spec)}`);
  const guarded = changed.filter(isProtected);
  if (guarded.length > 0) out.push(`protected files may not change: revert ${listed(guarded)}`);
  // PIP-005/S1 says the implementer changes code only, but its rules refuse only spec and test files.
  // A path outside spec, tests and code is not asserted for the implementer (FINDINGS: Mutation survivors).
  if (f.stage === 'implementer' && changed.some((p) => !isSpec(p) && !isTest(p) && !isCode(p) && !isProtected(p))) return null;
  return out;
};

// ---------------------------------------------------------------- PIP-004 review rules
const noClass = (text: string) => `finding "${text.slice(0, 60)}" has no class; add class: one of C1 to C9, or other`;
const NEEDS_SPEC = 'a finding marked spec: true needs verdict changes';
const NEEDS_TESTS = 'a finding marked tests: true needs verdict changes';
const FOLLOW_UP = 'a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal';
const GAP = 'an approval names a gap; give changes, or reword if it is not one';
const GAP_WORDS = ['does not', "doesn't", 'not implemented', 'missing', 'todo'];

const review: Expect = (f, name) => {
  if (!name.startsWith('review.') || !f.review) return null;
  const { stage, type } = f;
  const reviewer = stage === 'reviewer';
  const proposal = type === 'proposal';
  switch (name) {
    case 'review.no-class': return only(noClass('Correct the example.'));
    case 'review.no-class-long': return only(noClass(longText));
    case 'review.no-class-approve': return only(noClass('Follow-up: tidy the wording.'));
    case 'review.no-class-two': return only(noClass('First.'), noClass('Third.'));
    case 'review.class-other': return [];
    case 'review.verdict-null': return only(`the ${stage} sets verdict: approve or changes`);
    case 'review.changes-no-findings': return only('verdict changes needs at least one finding: { cites, text }');
    case 'review.finding-no-cites': return only(reviewer ? 'finding "Correct the example." cites no ID' : 'each spec-review finding cites at least one ID');
    case 'review.finding-no-cites-long': return only(reviewer ? `finding "${longText.slice(0, 60)}" cites no ID` : 'each spec-review finding cites at least one ID');
    case 'review.finding-cites-missing': return only(reviewer ? `a finding cites ${absent}, which does not exist` : `spec-review finding cites ${absent}, which does not exist`);
    case 'review.finding-cites-two-missing': return reviewer
      ? only(`a finding cites ${absent}, which does not exist`, 'a finding cites EXP-001/S98, which does not exist', `a finding cites ${absent}, which does not exist`)
      : only(`spec-review finding cites ${absent}, which does not exist`, 'spec-review finding cites EXP-001/S98, which does not exist', `spec-review finding cites ${absent}, which does not exist`);
    case 'review.finding-cites-question': case 'review.finding-cites-ticket': case 'review.finding-cites-invariant': {
      // A spec review cites a unit or a question that exists; the ticket itself is not among them (PIP-007/R9).
      if (name === 'review.finding-cites-ticket' && !reviewer) return only(`spec-review finding cites ${f.id}, which does not exist`);
      return [];
    }
    case 'review.spec-approve': case 'review.spec-follow-up-approve':
      if (!reviewer) return only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
      return proposal ? only(NEEDS_SPEC) : only(NEEDS_SPEC, FOLLOW_UP);
    case 'review.spec-changes':
      if (!reviewer) return only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
      return proposal ? [] : only(FOLLOW_UP);
    case 'review.tests-approve': return reviewer ? only(NEEDS_TESTS) : only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
    case 'review.tests-changes': return reviewer ? [] : only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
    case 'review.both-marks-approve':
      if (!reviewer) return only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
      return proposal ? only(NEEDS_SPEC, NEEDS_TESTS) : only(NEEDS_SPEC, FOLLOW_UP, NEEDS_TESTS);
    case 'review.both-marks-changes':
      if (!reviewer) return only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
      return proposal ? [] : only(FOLLOW_UP);
    case 'review.two-marked-approve':
      if (!reviewer) return only('spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
      return proposal ? only(NEEDS_SPEC, NEEDS_TESTS) : only(NEEDS_SPEC, FOLLOW_UP, NEEDS_TESTS);
    case 'review.spec-mark-false': return [];
    case 'review.paths': return only(`the ${stage} edits no files; revert ${codePath}`);
    case 'review.paths-blocked': return only(`the ${stage} edits no files; revert ${codePath}`); // PIP-004/R15: a blocked reviewer is refused as the spec review is
    case 'review.paths-with-lint': return only(`the ${stage} edits no files; revert ${codePath}`, ...(reviewer ? ['lint is not clean: modules/f1.md:1 L008 broken 1'] : []));
    case 'review.paths-ticket-only': return only('lint is not clean: modules/f1.md:1 L008 broken 1');
    default: return null;
  }
};

const gap: Expect = (f, name) => {
  if (!name.startsWith('gap.') || !f.review) return null;
  const reviewer = f.stage === 'reviewer';
  const word = name.split(' ').slice(1).join(' ');
  const flagged = reviewer && GAP_WORDS.includes(word.toLowerCase());
  switch (name.split(' ')[0]) {
    case 'gap.summary': case 'gap.finding': return flagged ? only(GAP) : [];
    case 'gap.follow-up': return [];
    default: break;
  }
  switch (name) {
    case 'gap.padded-follow-up': case 'gap.changes': case 'gap.clean-finding': case 'gap.words-apart': case 'gap.none': case 'gap.across-fields': return [];
    case 'gap.lower-follow-up': case 'gap.inner-follow-up': case 'gap.one-of-two': return reviewer ? only(GAP) : [];
    default: return null;
  }
};

// ---------------------------------------------------------------- PIP-006, PIP-022, PIP-023 tests
/** The lane a proposal ran in before its record `i` (PIP-021/R2, R3): the first record's, until a record holds "full". */
const laneBefore = (type: TicketType, history: State['data']['history'], i: number): Lane => {
  const prefix = history.slice(0, i);
  const started = prefix[0]?.lane;
  if (type !== 'proposal' || started === undefined || started === 'full') return 'full';
  return prefix.some((h) => h.lane === 'full') ? 'full' : started;
};
/** Whether the implementer has run, so test first no longer binds a tester stage (PIP-006/R9, PIP-021/R10). */
const implementerRan = (type: TicketType, history: State['data']['history']) => history.some((h, i) =>
  h.role === 'implementer' && h.result !== 'reopened' && !(i > 0 && laneBefore(type, history, i) === 'build' && !(h.result === 'done' && h.lane !== 'full')));
const writerDocs = (history: State['data']['history']) => history.findLast((h) => h.role === 'spec-writer' && h.result === 'done')?.documents ?? [];

/** The tester's red-test rules on a run of passing tests: PIP-006/R3 (proposal), R9, and a bug's test (R2). */
function testerFirst(f: Facts): readonly string[] {
  const history = f.state.data.history;
  if (implementerRan(f.type, history)) return [];
  if (f.type === 'bug') return [`the test for ${undocumented} passes on the current code; a bug's test must fail before the fix`];
  if (f.type !== 'proposal' || f.state.evidence !== 'delta') return [];
  const claimed = writerDocs(history);
  const red = scenarios.filter((s) => !claimed.includes(s));
  return red.length === 0 ? [] : [`every test of the new or changed scenarios (${red.join(', ')}) passes on the current code; tests come before the code, so at least one must fail until the implementer's change`];
}

const NOT_RUN = 'the test command was not run';
const noCover = (s: string) => `no test covers ${s}; name it "${s} <scenario title>"`;
const noResults = (why: string) => `the test command gave no results: ${why}`;
const failed = (detail: string, exit = '1') => `tests fail (exit ${exit}): ${detail}`;
const SILENT = 'the test report names no failed test or file, and the test command printed nothing';

const tests: Expect = (f, name) => {
  if (!name.startsWith('tests.')) return null;
  if (f.input.report.result !== 'done') return null;
  // PIP-006/R13 (commit f53467b1, which added format.StageCheckCommand): an all-stage check command runs for every done role,
  // observing the build give-up exception (PIP-021/R10), and a nonzero exit refuses the report. The string commands of R7 stay
  // the tester's and the implementer's, but the commands this input stands for are the all-stage ones the project configures.
  if (name === 'tests.check-problems' || name === 'tests.check-problems-two') {
    if (f.build && f.input.report.lane === 'full') return [];
    return name === 'tests.check-problems' ? only('npm run lint failed') : only('npm run lint failed', 'npm run types failed');
  }
  if (f.stage !== 'implementer' && f.stage !== 'tester') return [];
  if (f.build) return null;
  const owedNames = f.stage === 'implementer'
    ? (f.type === 'task' ? [] : [...new Set([...(f.state.data.type === 'bug' ? [undocumented] : []), ...(f.state.evidence === 'delta' ? scenarios : [])])].sort())
    : [documented, undocumented];
  const covers = (names: string[]) => owedNames.filter((s) => !names.some((t) => t === s || t.startsWith(s + ' ')));
  switch (name) {
    case 'tests.not-run': return only(NOT_RUN);
    case 'tests.unavailable': return only(noResults('the test command failed to start'));
    case 'tests.ended-early': return only(noResults('the run timed out'));
    case 'tests.selection-problem': return only('the selected tests could not be configured');
    case 'tests.retry-problems': return f.stage === 'tester' ? null : [];
    case 'tests.missing-all': return f.stage === 'implementer' ? only(...covers([]).map(noCover)) : only(noCover(documented), noCover(undocumented));
    case 'tests.missing-one': return f.stage === 'implementer' ? only(...covers([documented + ' fixture']).map(noCover)) : f.state.evidence === 'delta' ? null : only(noCover(undocumented));
    case 'tests.unknown-name': return f.stage === 'tester' ? only(`test "EXP-001/S99 fixture" names EXP-001/S99, which is not in the spec; delete or rename it`) : null;
    case 'tests.failing': return f.stage === 'implementer' ? only(failed(documented + ' fixture')) : null;
    case 'tests.failing-silent': return f.stage === 'implementer' ? only(failed(SILENT)) : null;
    case 'tests.failing-tail': return f.stage === 'implementer' ? only(failed('the test report names no failed test or file; the test output ends: first line | second\\nline')) : null;
    case 'tests.failing-files': return f.stage === 'implementer' ? only(failed('a.test.ts: boom')) : null;
    case 'tests.exit-null': return f.stage === 'implementer' ? only(failed(SILENT, '?')) : null;
    case 'tests.tester-all-green': case 'tests.bug-green': return f.stage === 'tester' ? testerFirst(f) : null;
    case 'tests.tester-error': case 'tests.tester-stub-error': case 'tests.tester-all-red': {
      if (f.stage !== 'tester') return null;
      const claimed = f.type === 'proposal' && !implementerRan(f.type, f.state.data.history) ? writerDocs(f.state.data.history) : [];
      const out: string[] = [];
      if (name === 'tests.tester-all-red' && claimed.includes(documented)) {
        out.push(`the test "${documented} fixture" fails, but the spec-writer listed ${documented} under documents as behaviour the code already has; make the test check what the code does, or report a blocker that cites ${documented}`);
      }
      if (name === 'tests.tester-error' && f.type === 'proposal' && f.state.evidence === 'delta') {
        out.push(`the test "${undocumented} fixture" fails with an error, not an assertion: TypeError: x; make it fail on what it asserts`);
      }
      return out;
    }
    case 'tests.skipped': return f.stage === 'implementer' ? [] : null;
    case 'tests.exact-name': return f.stage === 'implementer' ? [] : null;
    case 'tests.grouped-name': return f.stage === 'implementer' ? [] : null;
    default: return null;
  }
};

// ---------------------------------------------------------------- PIP-007 the spec-writer's checks
const LABELS: Record<string, string> = {
  C1: 'neighbours', C2: 'environment axes', C3: 'concurrency and ordering', C4: 'trust boundaries',
  C5: 'fail closed', C6: 'preserved behaviour', C8: 'external facts',
};
const noEntry = (item: string) => `the checklist has no entry for ${item} (${LABELS[item] ?? ''}); add one: scenarios, invariant or question with the IDs that cover it, or na with the reason it does not apply`;
const notTombstone = (id: string) => `${id} was removed; keep it as a tombstone with status: removed instead`;
const tombstoned = (id: string) => `${id} was taken off retired; a retired number stays retired`;
const stillOpen = (id: string) => `checklist C8 cites ${id}, which is still open; an external fact nobody verified holds the ticket: report blocked with a blocker marked external: true`;

const writer: Expect = (f, name) => {
  // PIP-007/R3, R1, R2, S10: only the spec-writer's stage is held to what the branch removed and changed in the spec.
  if (name.startsWith('writer-only.')) return f.stage === 'spec-writer' ? null : [];
  if (!name.startsWith('writer.') || f.stage !== 'spec-writer') return null;
  const { id } = f;
  const unshown = `${rule} changed, but no scenario that shows it did (${documented}); change them to show the new rule, or add one`;
  switch (name) {
    case 'writer.checklist-missing': return only(noEntry('C3'), noEntry('C8'));
    case 'writer.checklist-none': return only(...['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C8'].map(noEntry));
    case 'writer.checklist-duplicate': return only('the checklist has 2 entries for C1; give one', 'the checklist has 3 entries for C2; give one');
    case 'writer.checklist-na-blank': case 'writer.checklist-na-absent': return only('checklist C2 is na without a reason; say why it does not apply');
    case 'writer.checklist-no-ids': return only('checklist C1 is scenarios but cites no ID; cite what covers it');
    case 'writer.checklist-no-ids-invariant': return only('checklist C4 is invariant but cites no ID; cite what covers it');
    case 'writer.checklist-no-ids-question': return only('checklist C5 is question but cites no ID; cite what covers it');
    case 'writer.checklist-unknown-id': return only(`checklist C1 cites ${absent}, which does not exist`);
    case 'writer.checklist-two-ids': return only(`checklist C1 cites ${absent}, which does not exist`, `checklist C1 cites ${feature}, which is not a scenario`);
    case 'writer.checklist-not-scenario': return only(`checklist C1 cites ${invariant}, which is not a scenario`);
    case 'writer.checklist-feature-not-scenario': return only(`checklist C1 cites ${feature}, which is not a scenario`, `checklist C1 cites ${rule}, which is not a scenario`);
    case 'writer.checklist-not-invariant': return only(`checklist C4 cites ${documented}, which is not an invariant`);
    case 'writer.checklist-rule-not-invariant': return only(`checklist C4 cites ${rule}, which is not an invariant`);
    case 'writer.checklist-not-question': return only(`checklist C8 cites ${documented}, which is not a question`);
    case 'writer.checklist-question-missing': return only(`checklist C8 cites ${id}#Q99, which does not exist`);
    case 'writer.checklist-c8-open': case 'writer.checklist-c8-open-preference': return only(stillOpen(`${id}#Q9`));
    case 'writer.checklist-scenario': case 'writer.checklist-invariant': case 'writer.checklist-question': case 'writer.checklist-question-open-other':
    case 'writer.checklist-c8-answered': case 'writer.checklist-c8-scenario': case 'writer.checklist-blocked': return [];
    case 'writer.removed-scenario': case 'writer.removed-in-spec': return only(`${f.input.ctx?.removed?.[0] ?? ''} was removed; add S${f.input.ctx?.removed?.[0]?.slice(-1) ?? ''} to retired in EXP-001, so its number is never reused`);
    case 'writer.removed-rule': return only('EXP-001/R7 was removed; add R7 to retired in EXP-001, so its number is never reused');
    case 'writer.removed-feature': return only(notTombstone('EXP-009'));
    case 'writer.removed-invariant': return only(notTombstone('INV-009'));
    case 'writer.removed-field': return only(notTombstone('example.Gone.field'));
    case 'writer.removed-field-with-contract': return only(notTombstone('example.Gone'));
    case 'writer.unretired-scenario': return only(tombstoned('EXP-001/S4'));
    case 'writer.unretired-rule': return only(tombstoned('EXP-001/R4'));
    case 'writer.unretired-live': return only(`${feature} was removed and is active again; a removed ID is never reused, so give the new unit a new ID`);
    case 'writer.rule-unshown': case 'writer.rule-other-scenario': return only(unshown);
    case 'writer.rule-shown': case 'writer.invariant-changed': case 'writer.scenario-changed': return [];
    case 'writer.taken': return only('UI-004 is also new on ticket/PROP-9, whose spec stage is recorded; take UI-005');
    case 'writer.taken-two': return only('one', 'two');
    case 'writer.removed-and-rule': return only(`EXP-001/S3 was removed; add S3 to retired in EXP-001, so its number is never reused`, unshown);
    default: return null;
  }
};

const offstage: Expect = (f, name) => {
  if (!name.startsWith('offstage.') || f.stage !== 'spec-writer' || f.type === 'proposal') return null;
  const stage = `only proposals change the spec; ${f.id} is a ${f.type}`;
  const checklist = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C8'].map(noEntry);
  switch (name) {
    case 'offstage.clean': return only(stage);
    case 'offstage.spec-path': return f.type === 'task' ? only(`a task changes no spec file in any stage; revert ${specPath}`, stage) : only(stage);
    case 'offstage.code-path': return only(`the spec-writer changes spec files only; revert ${codePath}`, stage);
    // PIP-007/R5 asks every done spec-writer report for its checklist; a task's is not asked for by the code (FINDINGS: Mutation survivors).
    case 'offstage.no-checklist': return f.type === 'bug' ? only(stage, ...checklist) : null;
    default: return null;
  }
};

// ---------------------------------------------------------------- PIP-024/R3, PIP-033/R1 the proof run
interface ProofTest { readonly name: string; readonly status: string; readonly failureKind?: string; readonly firstErrorLine?: string }
/** What a proof run shows about the scenarios a branch added and the claims of documents (PIP-024/R3, PIP-006/R10). */
function proofShows(added: readonly string[], claims: ReadonlyMap<string, string>, changed: readonly string[], run: { tests: readonly ProofTest[]; failedFiles?: readonly { name: string; message: string }[] }): string[] {
  const out: string[] = [];
  const where = (run.failedFiles ?? []).length === 0 ? '' : ` (${(run.failedFiles ?? []).slice(0, 5).map((x) => `${x.name}: ${x.message}`).join('; ')})`;
  for (const s of [...new Set([...added, ...claims.keys()])].sort()) {
    const own = run.tests.filter((t) => t.name === s || t.name.startsWith(s + ' '));
    const failed = own.filter((t) => t.status === 'failed');
    const claimant = claims.get(s);
    if (claimant !== undefined) {
      const passed = own.filter((t) => t.status === 'passed');
      for (const t of failed) out.push(`the test "${t.name}" fails on the code before the build, but the ${claimant} listed ${s} under documents as behaviour the code already has; make the test check what the code does, or report a blocker that cites ${s}`);
      // PIP-033/R1: only a failed file linked to the claim is named, and the model's runs report none, so no file is named here.
      if (failed.length === 0 && passed.length === 0) out.push(`no test of ${s} passes on the code before the build, but the ${claimant} listed it under documents as behaviour the code already has; a skipped test does not count, so make one run and pass`);
      // The model marks a test the branch added or changed by a name ending in " changed".
      else if (failed.length === 0 && changed.includes(s) && !passed.some((t) => t.name.endsWith(' changed'))) out.push(`the documentation claim for ${s} needs a passing test on the code before the build that the branch added or changed`);
      continue;
    }
    if (own.length === 0) out.push(`no test of ${s} ran on the code before the build${where}; write one that fails there on what it asserts, or report with lane: full`);
    else if (failed.length === 0) out.push(`no test of ${s} fails on the code before the build; write one that fails there on what it asserts`);
    for (const t of failed) {
      if (t.failureKind === 'error') out.push(`on the code before the build, the test "${t.name}" fails with an error, not an assertion: ${t.firstErrorLine ?? ''}; make it fail on what it asserts, or report with lane: full`);
      else if (t.failureKind === undefined) out.push(`on the code before the build, the test report does not say whether the test "${t.name}" failed on an assertion; make the report tell them apart, or report with lane: full`);
    }
  }
  return [...new Set(out)];
}

const proof: Expect = (f, name) => {
  if (!name.startsWith('proof.') || f.input.proof === undefined) return null;
  const history = f.state.data.history;
  const writer = history.findLast((h) => h.role === 'spec-writer' && h.result === 'done')?.documents ?? [];
  const claims = new Map<string, string>(writer.map((id) => [id, 'spec-writer']));
  const build = name.startsWith('proof.build-');
  if (!build) for (const id of f.input.report.documents ?? []) if (scenarios.includes(id) && !claims.has(id)) claims.set(id, 'tester');
  if (build && f.input.report.lane === 'full') return [];
  return proofShows(build ? scenarios : [], claims, f.input.ctx?.changedScenarios ?? [], f.input.proof);
};

// ---------------------------------------------------------------- groups
const frameGroup: Group = { prefix: 'frame.', expect: frame };
const blockersGroup: Group = { prefix: 'blockers.', expect: blockers };
const blockedReviewGroup: Group = { prefix: 'blocked-review.', expect: blockedReview };
const straysGroup: Group = { prefix: 'verdict.', expect: strays };
const testsBlockerGroup: Group = { prefix: 'tests-blocker.', expect: testsBlocker };
const citesGroup: Group = { prefix: 'cites.', expect: cites };
const checklistOtherGroup: Group = { prefix: 'checklist-other.', expect: checklistOther };
const mutationsGroup: Group = { prefix: 'mutations', expect: mutations };
const documentsGroup: Group = { prefix: 'documents.', expect: documents };
const lintGroup: Group = { prefix: 'lint.', expect: lint };
const pathsGroup: Group = { prefix: 'paths.', expect: paths, ordered: true };
const modelPathsGroup: Group = {
  prefix: 'model-paths.',
  expect(f, name) {
    if (f.type !== 'proposal' || f.lane !== 'full') return null;
    const intent = 'models/workspace/turns.qnt';
    const manifest = 'models/workspace/turns.gate.json';
    const runner = 'models/run.ts';
    if (f.stage === 'spec-writer') {
      if (name === 'model-paths.intent') return [];
      if (name === 'model-paths.manifest') return only(`the spec-writer changes spec files only; revert ${manifest}`);
      if (name === 'model-paths.runner') return only(`the spec-writer changes spec files only; revert ${runner}`);
    }
    if (f.stage === 'tester') {
      if (name === 'model-paths.intent') return only(`the tester changes test files only, and code only to add stubs marked SPEC-STUB; revert ${intent}`);
      if (name === 'model-paths.manifest') return [];
      if (name === 'model-paths.runner') {
        return only(`${runner} changes code without the SPEC-STUB marker ("return 1;"); the tester adds only stubs that throw, each marked SPEC-STUB — revert anything else`);
      }
    }
    if (f.stage === 'implementer') {
      if (name === 'model-paths.intent') return only(`the implementer never changes spec files; revert ${intent}`);
      if (name === 'model-paths.manifest') {
        return only(`on a proposal the tests are the tester's and the implementer changes code only; revert ${manifest}, or report a blocker that cites the scenario whose test is wrong`);
      }
      if (name === 'model-paths.runner') return [];
    }
    return null;
  },
};
const reviewGroup: Group = { prefix: 'review.', expect: review };
const gapGroup: Group = { prefix: 'gap.', expect: gap };
const offstageGroup: Group = { prefix: 'offstage.', expect: offstage, absolute: true, exact: true };
const proofGroup: Group = { prefix: 'proof.', expect: proof, absolute: true };
// Source variants use a single passing result for a changed scenario. The source verdict must come
// from fixture contents, including whether an uncertain base file can contain a retitled copy.
const proofSource: Expect = (f, name) => {
  const scenario = f.input.ctx?.changedScenarios?.find((id) => f.input.report.documents?.includes(id));
  if (scenario === undefined || f.input.proof === undefined) return null;
  const needsChange = `the documentation claim for ${scenario} needs a passing test on the code before the build that the branch added or changed`;
  switch (name) {
    case 'proof-source.regex-or-division':
    case 'proof-source.unrelated-base':
      return [];
    case 'proof-source.regex-title':
    case 'proof-source.unchanged-moved-test':
      return [needsChange];
    case 'proof-source.same-path':
    case 'proof-source.possible-title':
    case 'proof-source.possible-retitled-copy':
      return [`${needsChange}; the source comparison is unverifiable`];
    default:
      return null;
  }
};
const proofSourceGroup: Group = { prefix: 'proof-source.', expect: proofSource, absolute: true };
const namesUnreadableBase = (output: Output): boolean => output.kind === 'checked' && !output.ok &&
  output.issues.some((issue) => issue.includes(documented) && issue.includes('base') &&
    issue.includes('unverifiable') && issue.includes('tests/unreadable.test.ts'));
const writerGroup: Group = { prefix: 'writer', expect: writer };
const testsGroup: Group = { prefix: 'tests.', expect: tests, absolute: true };

// ---------------------------------------------------------------- PIP-003 reading a report block
type Want = string | { readonly starts: string; readonly has?: string; readonly pattern?: RegExp; readonly yaml?: true };
interface Read { readonly ok: boolean; readonly issues: readonly Want[]; readonly summary?: string }
const NO_BLOCK = 'the final message has no ```report block; end with exactly one';
const yamlError: Want = { starts: 'the report is not valid YAML: ', yaml: true };
const rootless = (starts: string, has?: string): Want => has === undefined ? { starts } : { starts, has };
/** PIP-003/R2: an unreadable report gives one problem; the rule does not say which of several faults it names, so any one of these keys. */
const oneOf = (...keys: string[]): Want => ({ starts: 'report ', pattern: new RegExp(`^report (?:${keys.join('|')}): `) });
const reads = (summary: string): Read => ({ ok: true, issues: [], summary });
const refused = (...issues: Want[]): Read => ({ ok: false, issues });

/** What each raw final message of stage_order.faults.ts reads as, from PIP-003's scenarios and rules. */
const readings: Record<string, Read> = {
  none: refused(NO_BLOCK), 'other-block': refused(NO_BLOCK), 'other-info': refused(NO_BLOCK),
  ok: reads('ok'), tilde: reads('ok'), indented: reads('ok'), 'after-other': reads('ok'), 'info-string': reads('ok'),
  two: refused('the final message has 2 report blocks; end with exactly one'),
  three: refused('the final message has 3 report blocks; end with exactly one'),
  'colon-summary': reads('fixed: the parser'), 'colon-summary-tail': reads('fixed: the parser'),
  'summary-in-middle': reads('fixed: it'), 'summary-first': reads('fixed: the parser'), 'summary-tab': reads('fixed: the parser'),
  'quoted-colon': refused(yamlError), 'single-quote': refused(yamlError), 'folded-summary': refused(yamlError),
  'flow-summary': refused(yamlError), 'map-summary': refused(yamlError), 'anchor-summary': refused(yamlError),
  'alias-summary': refused(yamlError), 'tag-summary': refused(yamlError), 'continued-summary': refused(yamlError),
  'tab-continued': refused(yamlError), 'not-yaml': refused(yamlError),
  'block-summary': { ok: true, issues: [], summary: 'one: two\n' },
  empty: refused(rootless('report (root): ')), scalar: refused(rootless('report (root): ')), list: refused(rootless('report (root): ')),
  'missing-keys': refused(oneOf('ticket', 'result', 'summary')),
  'unknown-key': refused(rootless('report (root): ', 'extra')),
  'bad-result': refused(rootless('report result: ')),
  'long-summary': refused(rootless('report summary: ')), 'max-summary': reads('x'.repeat(500)),
  'bad-ticket': refused(rootless('report ticket: not a valid ')),
  'bad-changed': refused(rootless('report changed.0: ')),
  'bad-assumed': refused(rootless('report assumed.0')),
  'finding-unknown-key': refused(rootless('report findings.0: ', 'note')),
  'finding-bad-class': refused(rootless('report findings: class: ')),
  'finding-bad-spec': refused(rootless('report findings: spec: ')),
  'finding-no-text': refused(rootless('report findings: text: ')),
  'finding-bad-cite': refused(rootless('report findings: cites.0: ')),
  'finding-second': refused(rootless('report findings: tests: ')),
  'blocker-no-text': refused(rootless('report blockers.0: ')),
  'blocker-bad-external': refused(rootless('report blockers.0: ')),
  'blocker-second': refused(rootless('report blockers.1: ')),
  'checklist-bad-item': refused(rootless('report checklist.0: ')),
  'checklist-bad-outcome': refused(rootless('report checklist.0: ')),
  'checklist-second': refused(rootless('report checklist.1: ')),
  'mutation-no-wrong': refused(rootless('report mutations.0: wrong: ')),
  'mutation-multiline': refused(rootless('report mutations.0: wrong: ', 'one line')),
  'mutation-extra': refused({ starts: 'report mutations.0: ', has: 'more', pattern: /^report mutations\.0: Unrecognized key/ }),
  'mutation-second': refused(rootless('report mutations.1: wrong: ')),
  'documents-bad': refused(rootless('report documents.0: ')),
  'lane-bad': refused(rootless('report lane: ')),
  'two-problems': refused(oneOf('role', 'ticket')),
  'bare-values': refused(oneOf('changed', 'verdict')),
};
/** The parser's own first line of message for the block of a raw final message (PIP-003/S5). */
const parserLine = (text: string): string => {
  const body = text.split('\n').slice(1, -1).join('\n');
  const warn = process.emitWarning.bind(process);
  process.emitWarning = () => {};
  try {
    parseYaml(body);
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';
  } finally {
    process.emitWarning = warn;
  }
  return '';
};
const matches = (issue: string, want: Want, text: string) => typeof want === 'string' ? issue === want
  : issue.startsWith(want.starts) && (want.has === undefined || issue.includes(want.has)) && (want.pattern === undefined || want.pattern.test(issue))
    && (want.yaml !== true || issue === want.starts + parserLine(text));

// ---------------------------------------------------------------- PIP-008 what a stage records
function recordedChanged(before: State, report: Extract<Input, { kind: 'report' }>['report'],
  record: Recording & { readonly retired?: readonly string[] }): readonly string[] {
  const prior = record.prior ?? before.data.changed;
  if (report.result !== 'done') return prior;
  if (report.role !== 'spec-writer') return [...new Set([...prior, ...report.changed])].sort(compareIds);
  // The model's spec evidence contains the diff and the required provider IDs.
  const retained = prior.filter((id) => before.data.touches.includes(id));
  const retired = new Set(record.retired);
  return [...new Set([...(record.specChanged ?? []), ...retained])].filter((id) => !retired.has(id)).sort(compareIds);
}

/** What advance records as changed or as questions (PIP-008/R2, R3, R7, R9, PIP-021/R11). */
function recordProblems(edge: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { before, after, action, output } = edge;
  const { input } = action;
  if (input.kind !== 'report' || output.kind !== 'admitted') return [];
  const report = input.report;
  const record = input.record ?? {};
  const entry = last(after);
  if (entry === undefined) return ['nothing recorded'];
  const out: string[] = [];
  if (!equal(after.data.changed, recordedChanged(before, report, record))) out.push('changed units disagree with the stage scope');
  if (!equal(entry.flakyTests, report.result === 'done' && record.flakyTests?.length ? record.flakyTests : undefined)) out.push('flaky tests are not kept');
  if (entry.model !== record.model) out.push('the model is not kept');
  const handedOff = entry.blockers !== undefined;
  // A refused hand-off adds the problems that stopped it to the last question (PIP-008/R13); here, the stub the evidence leaves.
  const candidate = report.role === 'implementer' && order(before.data.type, lane(before)).includes('tester')
    && before.data.history.filter(isHandOff).length < handoffLimit(input)
    && report.blockers.length > 0 && report.blockers.every((b) => b.tests === true);
  if (report.result !== 'blocked' || handedOff) return out;
  if (candidate && input.evidence !== 'stub') return out;
  const refusal = candidate ? ' Not handed to the tester: SPEC-STUB is still in src/fixture.ts; replace every stub with the real code' : '';
  const build = report.role === 'implementer' && lane(before) === 'build';
  const first = before.data.questions.reduce((most, q) => Math.max(most, Number(q.id.slice(1))), 0) + 1;
  const ending = /[.!?]$/;
  const stated = (text: string) => ending.test(text.trim()) ? text.trim() : text.trim() + '.';
  const kept = (text: string) => {
    const stashed = record.stash === undefined || record.stash === null ? text
      : `${stated(text)} Its changes are kept in git stash "${record.stash}"; ${build && entry.lane === 'full' ? 'no later stage gets them back' : `the next ${build ? 'build' : report.role} stage gets them back`}.`;
    return refusal === '' ? stashed : stated(stashed) + refusal;
  };
  const asked = report.blockers.map((b, i) => ({
    id: `Q${first + i}`, kind: b.external === true ? 'external' : 'blocker', text: i === report.blockers.length - 1 ? kept(b.text) : b.text,
    default: null, cites: b.cites, answer: null, raised_by: report.role,
  }));
  if (!equal(after.data.questions, [...before.data.questions, ...asked])) out.push('blockers are not the questions');
  return out;
}

// ---------------------------------------------------------------- PIP-008/R13 which blocked reports are hand-offs
function handoffJudged({ before, action, output }: { before: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'check' || !input.case.startsWith('handoff.') || output.kind !== 'checked' || output.handoff === undefined) return [];
  const report = input.report;
  const history = before.data.history;
  const candidate = report.role === 'implementer' && report.result === 'blocked' && order(before.data.type, lane(before)).includes('tester')
    && report.blockers.length > 0 && report.blockers.every((b) => b.tests === true) && history.filter(isHandOff).length < handoffLimit(input);
  // Check problems are already classified under PIP-057/R1. They include protocol and
  // intent failures and diagnostics in protected files. Only qualifying, fully attributed
  // failures in editable tester files are omitted. The path and stub checks still apply.
  const changed = (input.ctx?.changedPaths ?? []).filter((p) => p !== 'tickets' && !p.startsWith('tickets/'));
  const guarded = (input.ctx?.protectedGlobs?.length ?? 0) > 0 ? [] : changed.filter(isProtected);
  const problems: string[] = [];
  const spec = changed.filter(isSpec);
  const tests = changed.filter(isTest);
  if (spec.length > 0) problems.push(`the implementer never changes spec files; revert ${listed(spec)}`);
  if (before.data.type !== 'task' && lane(before) !== 'build' && tests.length > 0) {
    problems.push(`on a ${before.data.type} the tests are the tester's and the implementer changes code only; revert ${listed(tests)}, or report a blocker that cites the scenario whose test is wrong`);
  }
  const stubs = input.ctx?.stubsLeft ?? [];
  if (stubs.length > 0) problems.push(`SPEC-STUB is still in ${listed(stubs)}; replace every stub with the real code`);
  if (guarded.length > 0) problems.push(`protected files may not change: revert ${listed(guarded)}`);
  problems.push(...(input.ctx?.checkProblems ?? []));
  return output.handoff.candidate === candidate && equal(output.handoff.problems, problems) ? [] : [`${input.case} | ${input.stage} ${before.data.type} ${lane(before)}`];
}

// ---------------------------------------------------------------- PIP-006/R10, R11 whose claims are verified
function claimsJudged({ before, action, output }: { before: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'check' || !input.case.startsWith('claims.') || output.kind !== 'checked' || output.claims === undefined) return [];
  const history = before.data.history;
  const type = before.data.type;
  const claims = new Map<string, string>();
  if (type === 'proposal' && !implementerRan(type, history)) {
    for (const id of writerDocs(history)) claims.set(id, 'spec-writer');
    const added = input.ctx?.newScenarios ?? (before.evidence === 'delta' ? scenarios : []);
    if (input.report.role === 'tester' && input.report.result === 'done' && !history.some((h) => h.role === 'implementer')) {
      for (const id of input.report.documents ?? []) if (added.includes(id) && !claims.has(id)) claims.set(id, 'tester');
    }
  }
  return equal([...claims], output.claims) ? [] : [`${input.case} | ${input.stage} ${type} ${lane(before)}`];
}

// ---------------------------------------------------------------- PIP-018 intake
interface Taken {
  readonly unchecked?: boolean; readonly ok?: boolean; readonly issues: readonly string[]; readonly attempt: number | null;
  readonly kept?: boolean; readonly bounced: number; readonly keptCalls?: number; readonly checked: number;
}
const refusedAt = (issues: readonly string[], attempt: number, terminal: boolean, bound: string | null, checked = 0): Taken => {
  const kept = terminal ? attempt >= 3 : attempt > 3;
  return { unchecked: false, ok: false, issues, attempt, kept, bounced: 1, keptCalls: kept && bound !== null ? 1 : 0, checked };
};
/** What intake does with a message, from PIP-018/R2 and R3 and PIP-022/R1. */
function intaken(input: Extract<Input, { kind: 'intake' }>, id: string): Taken | null {
  const named = input.message.includes('```report') ? id : null;
  const terminal = input.terminal === true;
  if (input.bound !== null && named !== null && named !== input.bound) return refusedAt([`this run is ${input.bound}, the report names ${named}`], input.attempt, terminal, input.bound);
  if (input.bound === null && named !== null && input.running === input.role) {
    return refusedAt([`no ${input.role} stage runs in this tree, the report names ${named}`], input.attempt, terminal, null);
  }
  if (named === null) return refusedAt(['the final message has no ```report block; end with exactly one'], input.attempt, terminal, input.bound);
  if (input.problems.length === 0 && input.unsaid !== true) return { unchecked: false, ok: true, issues: [], attempt: null, kept: false, bounced: 0, keptCalls: 0, checked: 1 };
  // PIP-022/R1: unavailable base policy can leave the stage unchecked even before a test command
  // is known. A checked-tree config lint error is an independent refusal (PIP-022/S4).
  const unavailableBasePolicy = input.case === 'could-not-run-base-policy';
  const noResults = input.problems.length > 0 && input.problems.every((problem) => problem.startsWith('the test command gave no results: '));
  const could = input.couldNotRun === 'none' ? false : input.couldNotRun === true ? true : input.couldNotRun === 'real'
    && (unavailableBasePolicy || ((input.hasTestCommand ?? true) && noResults));
  if (could) return { unchecked: true, ok: false, issues: input.problems, attempt: null, kept: false, bounced: 0, keptCalls: 0, checked: 1 };
  return refusedAt(input.problems, input.attempt, terminal, input.bound, 1);
}
function intakeProblems({ action, before, output }: { action: { input: Input }; before: State; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'intake' || output.kind !== 'intaken') return [];
  const want = intaken(input, before.data.id);
  if (want === null) return [];
  const fits = output.unchecked === (want.unchecked ?? false) && output.ok === want.ok && equal(output.issues, want.issues)
    && output.attempt === want.attempt && output.bounced === want.bounced && output.checked === want.checked
    // The hook's own retry rule is out of PIP-018's text: only the terminal rule (R3) is pinned.
    && (input.terminal === true || want.attempt === null ? output.kept === want.kept && output.keptCalls === want.keptCalls : true)
    && output.bound === input.bound;
  return fits ? [] : [input.case];
}

// ---------------------------------------------------------------- PIP-001 routing, as postconditions
const order = (type: TicketType, current: Lane): readonly Role[] => {
  if (current === 'full') return type === 'proposal' ? ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'] : type === 'bug' ? ['tester', 'implementer', 'reviewer'] : ['implementer', 'reviewer'];
  return current === 'docs' ? ['spec-writer', 'spec-review', 'reviewer'] : current === 'tests' ? ['spec-writer', 'tester', 'reviewer'] : ['spec-writer', 'spec-review', 'implementer', 'reviewer'];
};
const routesTo = (state: State, role: Role) => {
  const route = next(state);
  return 'stage' in route && route.stage === role;
};
const isHandOff = (h: { role: Role; result: string; blockers?: unknown[] | undefined } | undefined) => h?.role === 'implementer' && h.result === 'blocked' && (h.blockers?.length ?? 0) > 0;
/** The scenarios the latest eligible tester stage documented: after the latest done spec-writer, before any implementer (PIP-014/R6). */
function testerDocumented(history: State['data']['history']): readonly string[] {
  if (!history.length) return [];
  const writer = history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done');
  const implementer = history.findIndex((h) => h.role === 'implementer');
  if (implementer !== -1 && implementer <= writer) return [];
  return history.slice(writer + 1, implementer === -1 ? undefined : implementer).findLast((h) => h.role === 'tester' && h.result === 'done')?.documents ?? [];
}

/** A merge reopening no later implementer or reviewer has finished (WSP-010/R4, R5). */
const liveReopening = (history: State['data']['history']) => {
  const reopened = history.findLastIndex((h) => h.role === 'implementer' && h.result === 'reopened' && (h.mergeFailures?.length ?? 0) > 0);
  return reopened >= 0 && !history.slice(reopened + 1).some((h) => h.result === 'done' && (h.role === 'implementer' || h.role === 'reviewer'));
};

/** Where a finished review of changes sends the ticket (PIP-001/R3, R5, R6, R7, R12). */
function reviewRouting({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'report' || output.kind !== 'admitted') return [];
  const report = input.report;
  const entry = last(after);
  if (report.result !== 'done' || report.verdict !== 'changes' || entry?.result !== 'done') return [];
  if (report.role !== 'reviewer' && report.role !== 'spec-review') return [];
  const role = report.role;
  const rounds = after.data.history.filter((h) => h.role === role && h.result === 'done' && h.verdict === 'changes').length;
  const answered = after.data.questions.filter((q) => q.kind === 'blocker' && q.raised_by === 'overseer' && q.answer !== null && q.text.startsWith(`the ${role} asked for changes `)).length;
  if (rounds > 2 + answered) return [];
  const stages = order(after.data.type, lane(after));
  if (role === 'spec-review') return routesTo(after, 'spec-writer') ? [] : ['spec-review changes do not return to the spec-writer'];
  const documents = testerDocumented(before.data.history);
  const spec = report.findings.some((f) => f.spec === true || f.cites.some((id) => documents.includes(id)));
  const back = stages.find((r) => r === 'spec-writer' || r === 'tester');
  let want: Role = 'implementer';
  if (spec && back !== undefined) want = back;
  else if (report.findings.some((f) => f.tests === true) && stages.includes('tester')) want = 'tester';
  // Test first: the implementer waits for a finished tester where the lane runs one (PIP-001/R12).
  else if (stages.includes('tester') && !after.data.history.some((h) => h.role === 'tester' && h.result === 'done')) want = 'tester';
  return routesTo(after, want) ? [] : [`a reviewer's changes (${spec ? 'spec' : report.findings.some((f) => f.tests === true) ? 'tests' : 'plain'}) go to ${want}`];
}

/** After a finished stage, the next stage of the lane (PIP-001/R1, R2, R7, R9, PIP-021/R1). */
function handOver({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'report' || output.kind !== 'admitted') return [];
  const report = input.report;
  const role = report.role;
  if (report.result !== 'done' || report.lane === 'full' || lane(before) !== lane(after)) return [];
  if (role === 'reviewer' || (role === 'spec-review' && report.verdict !== 'approve')) return [];
  const prior = before.data.history;
  if (role === 'tester' && isHandOff(prior.findLast((h) => h.result !== 'reopened' && (h.role === 'implementer' || h.role === 'reviewer')))) return [];
  if (role === 'implementer' && prior.some((h) => h.role === 'reviewer' && h.result === 'done' && h.verdict === 'changes')) return [];
  // A review's changes send the ticket back to the writer, tester or implementer; what that stage does is the same.
  const stages = order(after.data.type, lane(after));
  const following = stages[stages.indexOf(role) + 1];
  if (!stages.includes(role) || following === undefined) return [];
  return routesTo(after, following) ? [] : [`${role} done is not followed by ${following}`];
}

/** A blocked stage resumes where it stopped once its question is answered (PIP-001/R2). */
function resumes({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  const blocked = last(before);
  if (input.kind !== 'answer' || input.back !== undefined || output.kind !== 'answered' || blocked?.result !== 'blocked') return [];
  if (isHandOff(blocked) || blocked.lane === 'full' || after.data.status !== 'open') return [];
  // A tester that has not finished holds the implementer back (PIP-001/R12).
  const stages = order(after.data.type, lane(after));
  const held = blocked.role === 'implementer' && stages.includes('tester') && !liveReopening(after.data.history) && !after.data.history.some((h) => h.role === 'tester' && h.result === 'done');
  return routesTo(after, held ? 'tester' : blocked.role) || !ready(after) ? [] : [`${blocked.role} does not resume after its blocker is answered`];
}

// ---------------------------------------------------------------- PIP-008/R4, R9, PIP-021/R11 an invalid report
function invalidProblems({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'invalid' || output.kind !== 'invalidated') return [];
  const out: string[] = [];
  const entry = last(after);
  const build = input.role === 'implementer' && lane(before) === 'build';
  const first = before.data.questions.reduce((most, q) => Math.max(most, Number(q.id.slice(1))), 0) + 1;
  const note = input.stash === null ? '' : ` Its changes are kept in git stash "${input.stash}"; the next ${build ? 'build' : input.role} stage gets them back.`;
  const text = `The ${input.role} stage ended with an invalid report: ${input.problems.join('; ')}.${note} Answer to resume.`;
  const asked = { id: `Q${first}`, kind: 'blocker', text, default: null, cites: [], answer: null, raised_by: input.role };
  if (!equal(after.data.questions, [...before.data.questions, asked])) out.push('the question does not list the problems');
  const started = before.data.history.length === 0 && lane(before) !== 'full' ? lane(before) : undefined;
  // An invalid report is read as no report: it holds no verdict, no findings and no assumption of its own (PIP-008/R4).
  if (entry?.role !== input.role || entry.result !== 'blocked' || entry.summary !== 'invalid report' || entry.verdict !== null || entry.lane !== started
    || !equal(entry.assumed, []) || entry.findings !== undefined) out.push('the record is not a blocked invalid report');
  if (after.data.status !== 'blocked' || after.data.stage !== null || output.plan.next !== null || output.plan.commitMessage !== '' || output.plan.status !== 'blocked') out.push('the ticket is not blocked');
  return out;
}

// ---------------------------------------------------------------- PIP-021 the lane a record holds, PIP-001/R3 the fix
/** The first record keeps the light lane the ticket started in, a record that leaves a lane holds "full", the rest hold none (PIP-021/R2–R4). */
function recordedLane({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'report' || (output.kind !== 'admitted' && output.kind !== 'invalid')) return [];
  const entry = last(after);
  if (entry === undefined) return ['nothing recorded'];
  const wasLight = lane(before) !== 'full';
  if (!wasLight) return entry.lane === undefined ? [] : ['a record of a full ticket holds a lane'];
  if (entry.lane === 'full') return [];
  if (before.data.history.length === 0) return entry.lane === lane(before) ? [] : ['the first record does not keep the light lane'];
  return entry.lane === undefined ? [] : ['a later record holds a light lane'];
}

/** After a review round the fix goes straight back to the review (PIP-001/R3, PIP-021/R8). */
function fixGoesToReview({ before, after, action, output }: { before: State; after: State; action: { input: Input }; output: Output }): string[] {
  const { input } = action;
  if (input.kind !== 'report' || output.kind !== 'admitted' || input.report.role !== 'implementer' || input.report.result !== 'done' || input.report.lane === 'full') return [];
  if (!before.data.history.some((h) => h.role === 'reviewer' && h.result === 'done' && h.verdict === 'changes')) return [];
  return routesTo(after, 'reviewer') ? [] : ['the fix after a review round does not return to the reviewer'];
}

const accepted = (problems: readonly string[]) => problems.length === 0;

function judge(group: Group, state: State, input: Check, output: Extract<Output, { kind: 'checked' }>): string[] {
  const f = facts(state, input);
  const want = group.expect(f, input.case);
  const shape = `${input.case} | ${input.stage} ${state.data.type} ${f.lane}`;
  if (want === null) return [];
  if (group.absolute && group.exact !== true && !accepted(output.base)) return [];
  const expected = group.absolute ? want : [...output.base, ...want];
  const same = group.ordered ? equal(output.issues, expected) : equal(sorted(output.issues), sorted(expected));
  return same ? [] : [shape];
}

const groupViolations = (group: Group) => ({ before, action, output }: { before: State; action: { input: Input }; output: Output }) => {
  const { input } = action;
  if (input.kind !== 'check' || !input.case.startsWith(group.prefix) || output.kind !== 'checked') return [];
  return judge(group, before, input, output);
};
const groupReached = (group: Group) => ({ before, action, output }: { before: State; action: { input: Input }; output: Output }) => {
  const { input } = action;
  if (input.kind !== 'check' || !input.case.startsWith(group.prefix) || output.kind !== 'checked') return false;
  const want = group.expect(facts(before, input), input.case);
  return want !== null && want.length > 0 && judge(group, before, input, output).length === 0;
};

export const invariants: readonly Invariant<State, Input, Output>[] = [
  { name: 'a report names its stage and its ticket', rule: 'PIP-004/R1, S4–S6', violations: groupViolations(frameGroup) },
  { name: 'a blocked stage has a blocker and a done one has none', rule: 'PIP-004/R2, S7–S9', violations: groupViolations(blockersGroup) },
  { name: 'a blocked review sets no verdict and no findings, by report', rule: 'PIP-004/R14, S13, S31', violations: groupViolations(blockedReviewGroup) },
  { name: 'only a review role sets a verdict or findings', rule: 'PIP-004/S13', violations: groupViolations(straysGroup) },
  { name: 'only the implementer on a proposal or bug marks a blocker tests', rule: 'PIP-004/R9, S23, PIP-021/R12', violations: groupViolations(testsBlockerGroup) },
  { name: 'every ID a report names exists and an assumption is an open preference', rule: 'PIP-004/R3, S10–S12', violations: groupViolations(citesGroup) },
  { name: 'only the spec-writer gives a checklist', rule: 'PIP-004/R7, S21', violations: groupViolations(checklistOtherGroup) },
  { name: 'mutations are the tester and build stage\'s, one for each scenario changed', rule: 'PIP-019/R1, R5, S1, S3, S5, S6', violations: groupViolations(mutationsGroup) },
  { name: 'only a done spec-writer or tester on a proposal lists documents in scope', rule: 'PIP-006/R11', violations: groupViolations(documentsGroup) },
  { name: 'lint errors refuse a done stage', rule: 'PIP-004/R4, S14', violations: groupViolations(lintGroup) },
  { name: 'changed paths fit the role', rule: 'PIP-005/R1–R4, S1–S14, INV-003', violations: groupViolations(pathsGroup) },
  { name: 'model intent, manifests and runners follow the configured role split', rule: 'PIP-005/S21, R9', violations: groupViolations(modelPathsGroup) },
  { name: 'findings name their class, marks need changes, spec reviews cite what exists', rule: 'PIP-004/R6, R8, R13, S19–S22, PIP-007/R9', violations: groupViolations(reviewGroup) },
  { name: 'an approval names no gap', rule: 'PIP-004/R5, S18, S29', violations: groupViolations(gapGroup) },
  { name: 'a spec-writer on a ticket with no spec stage is refused for it', rule: 'PIP-005/R2, S8, S9', violations: groupViolations(offstageGroup) },
  { name: 'a proof run shows what the build must change and what documents claim', rule: 'PIP-024/R3, PIP-033/R1, PIP-006/R10, R11', violations: groupViolations(proofGroup) },
  { name: 'a done spec-writer reports its checklist, removals and changed rules', rule: 'PIP-007/R1–R8, S1–S17', violations: groupViolations(writerGroup) },
  { name: 'a done stage has the test results it is owed', rule: 'PIP-006/R1, R4, R5, PIP-022/R1, PIP-023/R1', violations: groupViolations(testsGroup) },
  {
    name: 'a recorded stage sets changed scope and turns blockers into questions', rule: 'PIP-008/R2, R3, R7, R9, R11, S8, PIP-021/R11, PIP-032/R5, PIP-025',
    violations: recordProblems,
  },
  {
    name: 'a recorded stage keeps the brief measurement attributed to its start', rule: 'PIP-047/R2–R3',
    violations: ({ after, action: { input }, output }) => {
      if (input.kind !== 'report' || output.kind !== 'admitted') return [];
      const entry = last(after);
      const startedBrief = input.record && 'brief' in input.record ? input.record.brief : undefined;
      const recordedBrief = entry && 'brief' in entry ? entry.brief : undefined;
      return equal(recordedBrief, startedBrief) ? [] : ['the start brief measurement is not kept'];
    },
  },
  {
    name: 'intake binds a report to its run, counts refusals and keeps the third', rule: 'PIP-018/R2, R3, PIP-022/R1, S2–S4, PIP-046/R3',
    violations: intakeProblems,
  },
  { name: 'a report refused for good blocks the ticket on a question listing the problems', rule: 'PIP-008/R4, R9, PIP-021/R2, R11', violations: invalidProblems },
  { name: 'a tester report is held to the documents claims of the spec-writer and of its own eligible list', rule: 'PIP-006/R10, R11, PIP-033/R1', violations: claimsJudged },
  { name: 'a blocked report is a hand-off only on the terms of PIP-008/R13', rule: 'PIP-008/R13, S28, S31, PIP-005/R3, PIP-057/R1', violations: handoffJudged },
  { name: 'a recorded stage holds the lane PIP-021 says', rule: 'PIP-021/R2–R4, R8', violations: recordedLane },
  { name: 'the fix after a review round returns to review', rule: 'PIP-001/R3, PIP-021/R8', violations: fixGoesToReview },
  { name: 'a reviewer\'s changes go where the findings send them', rule: 'PIP-001/R3, R5–R7, R12, PIP-014/R6', violations: reviewRouting },
  { name: 'a finished stage hands over to the next stage of its lane', rule: 'PIP-001/R1, R7, R9, PIP-021/R1', violations: handOver },
  { name: 'a blocked stage resumes after its blocker is answered', rule: 'PIP-001/R2, R12', violations: resumes },
  {
    name: 'a refused --back implementer says why', rule: 'TKT-006/R4, S22',
    violations: ({ before, action, output }) => action.input.kind === 'answer' && action.input.back === 'implementer' && output.kind === 'back-refused'
      && output.refusal !== `${before.data.id} runs a tester stage and none has finished: tests come first, so go back to tester, not implementer`
      ? ['the refusal does not say to go back to the tester'] : [],
  },
  {
    name: 'a merge reopening excuses test first only until an implementer or reviewer finishes', rule: 'WSP-010/R4, R5, PIP-001/R12',
    violations: ({ after }) => {
      const { type, history, status } = after.data;
      const route = next(after);
      const hasTester = order(type, lane(after)).includes('tester');
      if (status !== 'open' || !hasTester || history.some((h) => h.role === 'tester' && h.result === 'done') || !('stage' in route) || route.stage !== 'implementer') return [];
      return liveReopening(history) || last(after)?.result === 'reopened' ? [] : ['implementer next with no finished tester and no live reopening'];
    },
  },
  {
    name: 'a final message is read as PIP-003 says', rule: 'PIP-003/R1–R7, S1–S21',
    violations: ({ action, output }) => {
      const { input } = action;
      if (input.kind !== 'message' || output.kind !== 'messaged') return [];
      const read = readings[input.case];
      if (read === undefined) return ['no reading is stated for ' + input.case];
      const fits = output.ok === read.ok && output.issues.length === read.issues.length
        && read.issues.every((want, i) => matches(output.issues[i] ?? '', want, input.text))
        && (read.summary === undefined || output.summary === read.summary)
        && output.block === (input.case !== 'none' && input.case !== 'other-block' && input.case !== 'other-info');
      return fits ? [] : [input.case];
    },
  },
  {
    name: 'a check says ok exactly when it gives no problem', rule: 'PIP-004/S1–S3',
    violations: ({ output }) => output.kind === 'checked' && output.ok !== (output.issues.length === 0) ? ['ok disagrees with the problems'] : [],
  },
  { name: 'proof source decides whether a passing test establishes a change', rule: 'PIP-033/R1, S19, S21, S22', violations: groupViolations(proofSourceGroup) },
  {
    name: 'the same case-insensitive extension rule governs proof search and base comparison', rule: 'PIP-033/R1, S23–S25',
    violations: ({ action: { input }, output }) => {
      if (input.kind !== 'check' || output.kind !== 'checked') return [];
      switch (input.case) {
        case 'proof-source.non-source-fixtures':
        case 'proof-source.non-source-fixtures-suite-only':
          return output.ok ? [] : ['non-source fixtures blocked the claim'];
        case 'proof-source.unreadable-source':
          return !output.ok && output.issues.some((issue) => issue.includes('the source comparison is unverifiable'))
            ? [] : ['an unreadable source file did not make the comparison unverifiable'];
        case 'proof-source.unlisted-base-copy':
          return output.ok ? [] : ['a test call in a file with an unlisted extension blocked the change'];
        case 'proof-source.unlisted-proof-path':
          return !output.ok ? [] : ['a proof path with an unlisted extension proved the claim'];
        case 'proof-source.listed-extension-changed':
          return output.ok ? [] : ['a listed extension did not supply proof of change'];
        case 'proof-source.listed-extension-unchanged':
          return !output.ok && output.issues.some((issue) => issue.includes('a passing test on the code before the build that the branch added or changed'))
            ? [] : ['an unchanged test in a file with a listed extension proved the claim'];
        default:
          return [];
      }
    },
  },
  {
    name: 'an unreadable base source file is named in the claim refusal',
    rule: 'PIP-048/R2, S3',
    violations: ({ action: { input }, output }) => input.kind === 'check' &&
      input.case === 'proof-source.unreadable-source' && !namesUnreadableBase(output)
      ? ['the claim refusal did not identify the unreadable base file'] : [],
  },
];

export const witnesses: readonly Witness<State, Input, Output>[] = [{
  name: 'a message with two report blocks is refused', rule: 'PIP-003/S4',
  reached: ({ action, output }) => action.input.kind === 'message' && action.input.case === 'two' && output.kind === 'messaged' && !output.ok,
}, {
  name: 'a done writer drops an unedited ID even when its report claims it', rule: 'PIP-008/R3, S8',
  reached: ({ action: { input }, after, output }) => input.kind === 'report' && input.case === 'record.changed'
    && input.report.role === 'spec-writer' && output.kind === 'admitted' && equal(after.data.changed, [rule, documented]),
}, {
  name: 'a colon in a one-line summary is recovered', rule: 'PIP-003/R7, S19',
  reached: ({ action, output }) => action.input.kind === 'message' && action.input.case === 'colon-summary' && output.kind === 'messaged' && output.ok,
},
  {
    name: 'unavailable base policy leaves the report unchecked', rule: 'PIP-005/S22, PIP-022/S4, PIP-046/R3',
    reached: ({ action, output }) => action.input.kind === 'intake' && action.input.case === 'could-not-run-base-policy'
      && output.kind === 'intaken' && output.unchecked && output.attempt === null && output.bounced === 0,
  },
  { name: 'refusal reached: ' + 'a report names its stage and its ticket', rule: 'PIP-004/R1, S4–S6', reached: groupReached(frameGroup) },
  { name: 'refusal reached: ' + 'a blocked stage has a blocker and a done one has none', rule: 'PIP-004/R2, S7–S9', reached: groupReached(blockersGroup) },
  { name: 'refusal reached: ' + 'a blocked review sets no verdict and no findings, by report', rule: 'PIP-004/R14, S13, S31', reached: groupReached(blockedReviewGroup) },
  { name: 'refusal reached: ' + 'only a review role sets a verdict or findings', rule: 'PIP-004/S13', reached: groupReached(straysGroup) },
  { name: 'refusal reached: ' + 'only the implementer on a proposal or bug marks a blocker tests', rule: 'PIP-004/R9, S23, PIP-021/R12', reached: groupReached(testsBlockerGroup) },
  { name: 'refusal reached: ' + 'every ID a report names exists and an assumption is an open preference', rule: 'PIP-004/R3, S10–S12', reached: groupReached(citesGroup) },
  { name: 'refusal reached: ' + 'only the spec-writer gives a checklist', rule: 'PIP-004/R7, S21', reached: groupReached(checklistOtherGroup) },
  { name: 'refusal reached: ' + 'mutations are the tester and build stage\'s, one for each scenario changed', rule: 'PIP-019/R1, R5, S1, S3, S5, S6', reached: groupReached(mutationsGroup) },
  { name: 'refusal reached: ' + 'only a done spec-writer or tester on a proposal lists documents in scope', rule: 'PIP-006/R11', reached: groupReached(documentsGroup) },
  { name: 'refusal reached: ' + 'lint errors refuse a done stage', rule: 'PIP-004/R4, S14', reached: groupReached(lintGroup) },
  { name: 'refusal reached: ' + 'changed paths fit the role', rule: 'PIP-005/R1–R4, S1–S14, INV-003', reached: groupReached(pathsGroup) },
  { name: 'refusal reached: ' + 'model intent, manifests and runners follow the configured role split', rule: 'PIP-005/S21, R9', reached: groupReached(modelPathsGroup) },
  { name: 'refusal reached: ' + 'findings name their class, marks need changes, spec reviews cite what exists', rule: 'PIP-004/R6, R8, R13, S19–S22, PIP-007/R9', reached: groupReached(reviewGroup) },
  { name: 'refusal reached: ' + 'an approval names no gap', rule: 'PIP-004/R5, S18, S29', reached: groupReached(gapGroup) },
  { name: 'refusal reached: ' + 'a spec-writer on a ticket with no spec stage is refused for it', rule: 'PIP-005/R2, S8, S9', reached: groupReached(offstageGroup) },
  { name: 'refusal reached: ' + 'a proof run shows what the build must change and what documents claim', rule: 'PIP-024/R3, PIP-033/R1, PIP-006/R10, R11', reached: groupReached(proofGroup) },
  { name: 'refusal reached: ' + 'a done spec-writer reports its checklist, removals and changed rules', rule: 'PIP-007/R1–R8, S1–S17', reached: groupReached(writerGroup) },
  { name: 'refusal reached: ' + 'a done stage has the test results it is owed', rule: 'PIP-006/R1, R4, R5, PIP-022/R1, PIP-023/R1', reached: groupReached(testsGroup) },
  {
    name: 'an unattributed check failure prevents an eligible hand-off',
    rule: 'PIP-057/S2',
    reached: ({ action: { input }, output }) => input.kind === 'check' && input.case === 'handoff.checks'
      && output.kind === 'checked' && output.handoff?.candidate === true
      && equal(output.handoff.problems, input.ctx?.checkProblems)
      && output.handoff.problems.length > 0,
  },
  {
    name: 'a blocked stage records its measured brief', rule: 'PIP-047/S6',
    reached: ({ after, action: { input }, output }) => {
      if (input.kind !== 'report' || output.kind !== 'admitted' || input.report.result !== 'blocked') return false;
      const entry = last(after);
      const measure = input.record && 'brief' in input.record ? input.record.brief : undefined;
      return measure !== undefined && entry !== undefined && 'brief' in entry && equal(entry.brief, measure);
    },
  },
  {
    name: 'a passing proof test with qualifying changed evidence admits a claim', rule: 'PIP-033/R1',
    reached: ({ action: { input }, output }) => input.kind === 'check' && input.case === 'proof.claim-changed-ok'
      && output.kind === 'checked' && output.ok,
  },
  {
    name: 'the claim refusal names the unreadable base file',
    rule: 'PIP-048/R2, S3',
    reached: ({ action: { input }, output }) => input.kind === 'check' &&
      input.case === 'proof-source.unreadable-source' && namesUnreadableBase(output),
  },
  // PIP-033/S23 witnesses require tester inputs: non-source-fixtures admits the claim,
  // and unreadable-source refuses it because the source comparison is unverifiable.
];

// Longer specified traces: a merge reopening and what ends its excuse (WSP-010/R4, R5).
const entry = (role: Role, result: 'done' | 'blocked' | 'reopened', more: Partial<HistoryEntry> = {}): HistoryEntry =>
  ({ at, role, result, summary: 'legacy', verdict: null, assumed: [], ...more });
const legacy = (type: TicketType, history: HistoryEntry[]): State => {
  const state = initial(type);
  return { ...state, data: { ...state.data, history } };
};
export const moreProbes: readonly Probe<State>[] = [
  // A hand-off record on a pipeline with no tester is read as an ordinary block (PIP-001/R2, R8).
  { initial: legacy('task', [entry('implementer', 'blocked', { blockers: [{ text: 'A test is wrong', cites: [], tests: true }] })]), actions: ['implementer done', 'reviewer approve'] },
  // A reopened implementer from before test first held the implementer back keeps its next stage (PIP-001/R4).
  { initial: legacy('proposal', [entry('spec-writer', 'done'), entry('spec-review', 'done', { verdict: 'approve' }), entry('implementer', 'reopened')]), actions: ['implementer done', 'reviewer approve'] },
  // A reviewer limit answered grants rounds to that reviewer alone, not to the spec review (PIP-002/R8, PIP-001/R7).
  { initial: initial('proposal'), actions: ['spec-writer done', 'spec-review approve', 'tester done', 'implementer done', 'reviewer changes', 'implementer done', 'reviewer changes', 'implementer done', 'reviewer changes spec', 'answer Q1', 'spec-writer done', 'spec-review changes', 'spec-writer done', 'spec-review changes', 'spec-writer done', 'spec-review changes'] },
  // A scenario the tester documented is spec-side only until the spec-writer runs again (PIP-014/R6).
  { initial: initial('proposal', 'full', 'delta'), actions: ['spec-writer done documents', 'spec-review approve', 'tester done documents', 'implementer done', 'reviewer changes spec', 'spec-writer done', 'spec-review approve', 'tester done', 'implementer done', 'reviewer changes cites document'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer approve', 'refused merge', 'implementer done', 'reviewer changes', 'tester done', 'implementer done', 'reviewer approve'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer approve', 'refused merge', 'implementer done', 'reviewer approve'] },
  { initial: initial('proposal', 'docs'), actions: ['spec-writer done', 'spec-review approve', 'reviewer approve', 'refused merge', 'implementer blocked', 'answer Q1', 'implementer done', 'reviewer changes', 'tester done'] },
  { initial: initial('proposal'), actions: ['spec-writer done', 'spec-review approve', 'tester done', 'implementer done', 'reviewer approve', 'refused merge', 'implementer done', 'reviewer changes', 'implementer done', 'reviewer approve'] },
  { initial: initial('bug'), actions: ['tester done', 'implementer done', 'reviewer approve', 'refused merge', 'implementer done', 'reviewer approve'] },
];
