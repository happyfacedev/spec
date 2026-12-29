// `spec check-report <role> <TICKET>`: validates a finished stage. Pure: git state, lint findings
// and test results arrive as data, gathered by the caller.
import { parse as parseYaml } from 'yaml';
import { type Finding, countErrors } from './findings';
import { scopeQuestions } from './gate';
import { isSpecPath, matchesAny, coversPath } from './glob';
import type { Spec, Ticket } from './model';
import { parseMarkdown } from './markdown';
import { DEFAULT_MAX_HANDOFFS, fixReview, fixableSpec, hasImplementerRecord, implementerRan, isBuildRecord, isBuildStage, isHandoff, isMergeStage, isOpenFinding, laneOf, mergeOfFinished, ordinaryHistory, pipelineOf, testerOwnsTests, writerDocuments } from './pipeline';
import { type FileHunks, STUB_MARKER, unmarkedChanges } from './stubs';
import { CASE_ITEMS, CHECKLIST_LABELS, type ChecklistItem, type HistoryEntry, type Mutation, type Report, ReportSchema, type Role, type TestEdit } from './schemas';
import { classifyId, sortIds } from './ids';
import { owningFeature, ticketScope } from './scope';
import { type TestCase, type TestIdentity, type TestRun, claimedScenario, coversScenario, failedFileDiagnostic, terminalLine, testRunPassed } from './test-report';
import { scenariosShowing } from './impact';
import { ledgerProblem, neighbourProblem, reachedFeatures, unbackedChanges } from './stage-claims';
import { isWholeText } from './unit-text';
import { type UnitIndex, statusOf } from './units';

export const SPEC_FINDING_FOLLOW_UP = 'a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal';
export const BLOCKED_REVIEW_JUDGES = 'a blocked review sets no verdict and no findings: the stage did not finish, so nothing is judged; drop them, or report done with a verdict';

const NEW_TEXT_SHAPE = "newText needs verdict approve, one cited unit no other finding gives a text for, and that unit's whole text";

export interface ReportCheck {
  ok: boolean;
  problems: string[];
  /** The same problems, each with its kind and class (PIP-037/R1); `problems` holds their texts in the same order. */
  found?: readonly Problem[];
  report: Report | null;
  /** Set by `ticket advance` for a done tester stage that follows a hand-off (PIP-008/R14). */
  passed?: boolean;
  flakyTests?: string[];
  reviewRequired?: boolean;
  uncoveredScenarios?: readonly string[];
  widensLane?: boolean;
}

/**
 * The report body with its one-line unquoted `summary:` quoted, or null when there is nothing to
 * recover: no such line, a value that starts a quote, block, flow, anchor, alias or tag, or a line
 * that continues on the next one.
 */
function recoverSummary(body: string): string | null {
  const lines = body.split('\n');
  const at = lines.findIndex((l) => /^summary:[ \t]+\S/.test(l));
  if (at < 0) return null;
  const value = (lines[at] ?? '').replace(/^summary:[ \t]+/, '').trimEnd();
  if (/^["'|>[{&*!]/.test(value)) return null;
  const next = lines[at + 1];
  if (next !== undefined && /^[ \t]+\S/.test(next)) return null;
  return lines.map((l, i) => (i === at ? `summary: ${JSON.stringify(value)}` : l)).join('\n');
}

/** The single fenced block with info string `report`, parsed and schema-checked. */
export function extractReport(message: string): { report: Report | null; problems: string[] } {
  const blocks = parseMarkdown(message).blocks.filter((b) => b.type === 'code' && /^ {0,3}(`{3,}|~{3,})\s*report\s*$/.test(b.raw.split('\n')[0] ?? ''));
  if (blocks.length === 0) return { report: null, problems: ['the final message has no ```report block; end with exactly one'] };
  if (blocks.length > 1) return { report: null, problems: [`the final message has ${blocks.length} report blocks; end with exactly one`] };
  const lines = (blocks[0]?.raw ?? '').split('\n');
  const closed = lines.length > 1 && /^ {0,3}(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1] ?? '');
  const body = lines.slice(1, closed ? -1 : undefined).join('\n');
  let raw: unknown;
  try {
    raw = parseYaml(body);
  } catch (e) {
    // PIP-003/R7: only when the YAML fails, an unquoted one-line summary is read as the text after "summary:".
    const recovered = recoverSummary(body);
    try {
      if (recovered === null) throw e;
      raw = parseYaml(recovered);
    } catch {
      return { report: null, problems: [`the report is not valid YAML: ${(e instanceof Error ? e.message : String(e)).split('\n')[0] ?? ''}`] };
    }
  }
  const r = ReportSchema.safeParse(raw);
  if (!r.success) {
    // A key of a finding is named in the message ("report findings: spec: ..."), not in the path (PIP-003/S12).
    const problem = (i: (typeof r.error.issues)[number]) => {
      const msg = i.message.replace(/^id-format:/, 'not a valid ');
      const [head, ...rest] = i.path.map(String);
      if (head === 'findings' && rest.length > 1) return `report findings: ${rest.slice(1).join('.')}: ${msg}`;
      if ((head === 'blockers' || head === 'checklist') && rest.length > 1) return `report ${head}.${rest[0]}: ${msg}`;
      if (head === 'mutations' && rest.length > 1) return `report mutations.${rest[0]}: ${rest.slice(1).join('.')}: ${msg}`;
      return `report ${i.path.map(String).join('.') || '(root)'}: ${msg}`;
    };
    // PIP-003/R2: an unreadable report gives one problem, the first schema issue in zod's deterministic order.
    const [first] = r.error.issues;
    return { report: null, problems: first === undefined ? [] : [problem(first)] };
  }
  return { report: r.data, problems: [] };
}

/** True when the message holds at least one fenced `report` block, valid or not. */
export function hasReportBlock(message: string): boolean {
  return parseMarkdown(message).blocks.some((b) => b.type === 'code' && /^ {0,3}(`{3,}|~{3,})\s*report\s*$/.test(b.raw.split('\n')[0] ?? ''));
}

export interface StageContext {
  readonly spec: Spec;
  readonly index: UnitIndex;
  /** Whether the spec held the unit when the stage started. */
  readonly wasInSpec?: (id: string) => boolean;
  readonly ticket: Ticket;
  readonly role: Role;
  /** Uncommitted paths against HEAD, project-root-relative. */
  readonly changedPaths: readonly string[];
  /** Spec root relative to the project root, e.g. `spec`. */
  readonly specPrefix: string;
  readonly specGlobs?: readonly string[];
  readonly ticketsPrefix: string;
  readonly codeGlobs: readonly string[];
  readonly testGlobs: readonly string[];
  readonly protectedGlobs: readonly string[];
  /** Implementer stages: the machinery the ticket names at the base tip; its paths are then the only ones the stage may change (PIP-005/R10). */
  readonly machinery?: readonly string[];
  /** The caller could not establish the committed role globs. */
  readonly pathPolicyUnavailable?: boolean;
  /** Lint findings on the working tree (spec and tickets). */
  readonly lint: readonly Finding[];
  /** The test command's results; required for implementer and tester stages that finish. */
  readonly tests: TestRun | null;
  /** When both commands ran, tests is the full evidence and selectedTests is the additional selected run. */
  readonly selectedTests?: TestRun;
  /** The original full result still decides the tester's inventory and test-first checks. */
  readonly testerPassingResult?: TestRun;
  readonly testerRetryProblems?: readonly string[];
  /** A stage test selection that could not be configured before any test started (PIP-026/R5). */
  readonly selectionProblem?: string;
  /** Scenarios the ticket's branch added or changed in the spec (see delta.ts); empty when none. */
  readonly newScenarios: readonly string[];
  /** Changed steps, excluding newly added scenarios, for the per-test proof requirement. */
  readonly changedScenarios?: readonly string[];
  /** Build stages: the spec could not be compared with the merge base, so what the branch added or changed is not known. */
  readonly deltaUnknown?: boolean;
  /** Units the ticket's branch removed from the spec (see delta.ts); empty when none. */
  readonly removed: readonly string[];
  /** Scenarios live at the merge base whose numbers this branch retired (PIP-007/R12). */
  readonly retiredScenarios?: readonly string[];
  /** Retired numbers the ticket's branch took off a feature's `retired` list (see delta.ts). */
  readonly unretired: readonly string[];
  /** Spec-writer stages: units the ticket's branch added or changed (see delta.ts). */
  readonly specChanged: readonly string[];
  /** Spec-writer stages: every unit the branch added, changed, reworded or removed (see delta.ts); absent when the spec could not be compared. */
  readonly specEdited?: readonly string[];
  /** Spec-writer stages: the numbers another ticket in flight also added with different text (PIP-007/R10), one problem each, already worded. */
  readonly takenNumbers?: readonly string[];
  /** Tester stages: this stage's changes to code files, hunk by hunk (see stubs.ts). */
  readonly codeChanges: readonly FileHunks[];
  /** Implementer stages: code files where a SPEC-STUB marker the ticket's branch added is still there. */
  readonly stubsLeft: readonly string[];
  /** Problems from format.Config.checkCommands, already worked out by the caller (PIP-006/R7). */
  readonly checkProblems?: readonly string[];
  /** A refusing check command skipped every otherwise required full run, so only a selected run may hold results (PIP-037/R1). */
  readonly fullTestsSkipped?: boolean;
  /**
   * Merge stages only (PIP-060/R2, R4): the clashing paths as Git reports them now, which this stage may change whoever owns them,
   * and whether the ticket's implementation is finished, so that its tests must pass.
   */
  readonly merge?: { readonly conflicts: readonly string[]; readonly finished: boolean };
  /**
   * The changed spec files where the stage only put texts its approving spec review gave in place (PIP-072/R2) or, for a merge stage,
   * only edited the units its review's spec findings cite (PIP-060/R10); null when Git could not tell.
   */
  readonly givenPaths?: readonly string[] | null;
}

/**
 * Words that, in an approving reviewer's summary or findings, name something not delivered (I31).
 * A cheap tripwire, matched without regard to case: an approval that holds every item names no gap.
 */
export const APPROVAL_GAP_WORDS: readonly string[] = ['does not', "doesn't", 'not implemented', 'missing', 'TODO'];

/**
 * The first gap word in an approving report's summary or findings, or null.
 * A finding whose text starts with "Follow-up:" (leading whitespace ignored) is optional by definition and is not checked (PIP-004/R5).
 * The words match as whole words: "does nothing" is not "does not", "dismissing" is not "missing" (PIP-004/R5).
 */
export function approvalGap(report: Pick<Report, 'summary' | 'findings'>): string | null {
  const findings = report.findings.filter(isOpenFinding).map((f) => f.text);
  const text = [report.summary, ...findings].join('\n').toLowerCase();
  return APPROVAL_GAP_WORDS.find((w) => holdsWord(text, w.toLowerCase())) ?? null;
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** True when `word` occurs in `text` as whole words: not inside a longer word ("does nothing", "dismissing"). */
function holdsWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + 1)) {
    const before = text.slice(0, at).at(-1);
    const after = text.at(at + word.length);
    if ((before === undefined || !WORD_CHAR.test(before)) && (after === undefined || !WORD_CHAR.test(after))) return true;
  }
  return false;
}

const under = (path: string, prefix: string) => prefix !== '' && (path === prefix || path.startsWith(`${prefix}/`));

/** The stages whose `done` needs a test run, so the caller knows when to run the test command. */
export const needsTests = (role: Role): boolean => role === 'implementer' || role === 'tester';

/** PIP-021/R10: a build stage's report that asks for the full lane gives up the stage, done or blocked: no test or check command runs. */
export const givesUpBuild = (ticket: Ticket, role: Role, report: Pick<Report, 'lane'>): boolean => report.lane === 'full' && isBuildStage(ticket.data, role);

/** A done review that asks for changes: it changed no file, so neither lint nor a check command holds it back (PIP-004/R4, PIP-006/R13). */
export const asksForChanges = ({ role, result, verdict }: Pick<Report, 'role' | 'result' | 'verdict'>): boolean =>
  (role === 'reviewer' || role === 'spec-review') && result === 'done' && verdict === 'changes';

/**
 * PIP-037/R1: how a problem found in a stage report is classed. A structural problem is about the
 * report's own fields, so running the stage's commands would only repeat it: the check stops before
 * any command. Every other problem is about the stage's work and is reported together with the
 * results of the commands, so one refusal holds everything wrong with the stage.
 * An unlisted kind cannot be added: `Problem.kind` is checked against this table.
 */
export const PROBLEM_CLASSES = {
  // Structural: the report cannot be read, or its own fields are wrong for the role and ticket.
  unreadable: 'structural',
  identity: 'structural', // role, ticket and the ticket's current stage
  result: 'structural', // blockers against done and blocked; a blocked review that judges
  blocker: 'structural', // a blocker's tests mark
  cites: 'structural', // changed, blockers, findings and assumed name something that exists and is in scope
  verdictOwner: 'structural', // verdict and findings on a role that sets none
  findingShape: 'structural', // a spec-review finding's cites and marks; a reviewer finding's spec and tests marks
  findingClass: 'structural', // a review finding without its class
  verdict: 'structural', // a review's verdict, its findings and the approval gap words
  fieldOwner: 'structural', // a checklist or mutations list on a role that gives none
  checklist: 'structural', // the spec-writer's checklist is complete and cites what fits
  ledger: 'structural', // PIP-038: the report's changed list against the branch's edits
  neighbours: 'structural', // PIP-038: a C1 na against the features spec impact reaches
  mutations: 'structural',
  // Work: about what the stage did, so the commands still run.
  documents: 'work',
  lint: 'work',
  paths: 'work', // changed paths against the role's ownership, including the tester's test files and stubs
  protected: 'work',
  stubs: 'work',
  specChange: 'work', // a spec change on a ticket that may not make one
  removal: 'work',
  ruleShown: 'work',
  takenNumbers: 'work',
  tests: 'work', // the test run's results and coverage
  checkCommands: 'work',
  generated: 'work',
  proof: 'work',
  unavailableEvidence: 'work',
} as const satisfies Record<string, 'structural' | 'work'>;

export type ProblemKind = keyof typeof PROBLEM_CLASSES;
export type ProblemClass = (typeof PROBLEM_CLASSES)[ProblemKind];

export interface Problem {
  readonly kind: ProblemKind;
  readonly class: ProblemClass;
  readonly text: string;
}

const problem = (kind: ProblemKind, text: string): Problem => ({ kind, class: PROBLEM_CLASSES[kind], text });

/** True when the check found a structural problem: no command of the stage's work can change the verdict. */
export const hasStructuralProblem = (check: Pick<ReportCheck, 'found'>): boolean => (check.found ?? []).some((p) => p.class === 'structural');

/** The check with its problems replaced by `texts` of one kind, for a caller that refuses on its own evidence. */
export function refuseWith(check: ReportCheck, kind: ProblemKind, texts: readonly string[], keep = false): ReportCheck {
  const found = [...(keep ? check.found ?? [] : []), ...texts.map((text) => problem(kind, text))];
  return { ...check, ok: false, problems: found.map((p) => p.text), found };
}

export function checkReport(message: string, ctx: StageContext): ReportCheck {
  return checkReportEvidence(checkReportStructure(extractReport(message), ctx), ctx);
}

/**
 * Everything decidable from the report and the working tree, before any project command runs (PIP-037/R1).
 * Its problems are structural or work (PROBLEM_CLASSES); the caller stops here only for a structural one.
 */
export function checkReportStructure({ report, problems }: ReturnType<typeof extractReport>, ctx: StageContext): ReportCheck {
  if (!report) {
    const found = problems.map((text) => problem('unreadable', text));
    return { ok: false, problems, found, report: null };
  }
  const found: Problem[] = [];
  const add = (kind: ProblemKind, ...texts: readonly string[]) => { for (const text of texts) found.push(problem(kind, text)); };
  const { ticket, role } = ctx;
  const build = isBuildStage(ticket.data, role);

  // 1. Role and ticket match the ticket's current stage.
  if (report.role !== role) add('identity', `the report says role ${report.role}, but this stage is ${role}`);
  if (report.ticket !== ticket.id) add('identity', `the report is for ${report.ticket}, but this stage is for ${ticket.id}`);
  if (ticket.data.stage !== role || ticket.data.status !== 'in_progress') {
    add('identity', `${ticket.id} is not in stage ${role} (status ${ticket.data.status}, stage ${ticket.data.stage ?? 'none'}); stages begin with spec ticket start`);
  }
  if (report.expectedModelFailures?.length && (role !== 'tester' || report.result !== 'done' || implementerRan(ticket.data.type, ticket.data.history))) {
    add('fieldOwner', 'only a done tester before the first implementer may list expectedModelFailures');
  }

  // Ticket files are written by ticket start and advance, so path checks ignore them.
  const paths = stagePaths(ctx);

  // 2. blocked has a blocker; done has none. A blocked stage's changes are ticket advance's to keep.
  if (report.result === 'blocked') {
    if (report.blockers.length === 0) add('result', 'result blocked needs at least one blocker: { text, cites }');
  } else if (report.blockers.length > 0) {
    add('result', 'result done cannot list blockers; report blocked, or move them to assumed if they have a safe default');
  }

  // PIP-004/R14: a blocked review did not judge anything, so it sets no verdict and no findings.
  if (report.result === 'blocked' && (role === 'reviewer' || role === 'spec-review') && (report.verdict !== null || report.findings.length > 0)) add('result', BLOCKED_REVIEW_JUDGES);

  // PIP-004/R9: only an implementer on a proposal or a bug marks a blocker tests, and never with external.
  for (const b of report.blockers) {
    if (b.tests !== true) continue;
    if (role !== 'implementer') add('blocker', 'only the implementer marks a blocker tests: true');
    else if (isMergeStage(ticket.data, role)) continue; // A question like any other: a merge stage hands nothing over (PIP-060/R7).
    else if (ticket.data.type === 'task') add('blocker', 'a task has no tester stage: fix the test in this stage, and drop tests: true from the blocker');
    else if (build) add('blocker', 'the build lane has no tester stage: fix the test in this stage, and drop tests: true from the blocker');
    else if (b.external === true) add('blocker', 'a blocker is marked tests or external, not both');
  }

  // 3. Every ID resolves; every assumed question is an open preference in scope.
  // The ticket itself and its questions are fair to cite (a live trial was bounced for citing TASK-102).
  // A question of its own ticket resolves when the ticket has it, or when it is one this report's blockers will raise
  // (PIP-004/S11: a blocker may cite the question it becomes), numbered after the highest existing one.
  const highestQuestion = Math.max(0, ...ctx.ticket.questions.map((q) => Number(q.id.slice(1))));
  const raisedByThisReport = (id: string) => {
    const n = /^[^#\s]+#Q(\d+)$/.exec(id)?.[1];
    return n !== undefined && Number(n) > highestQuestion && Number(n) <= highestQuestion + report.blockers.length;
  };
  const resolves = (id: string) => ctx.index.byId.has(id) || ctx.spec.terms.some((t) => t.term === id) || id === ticket.id
    || (id.startsWith(`${ticket.id}#`) && (findQuestion(id, ctx) !== null || raisedByThisReport(id)));
  const retired = new Set(role === 'spec-writer' && ticket.data.type === 'proposal' && report.result === 'done' ? ctx.retiredScenarios : []);
  for (const id of report.changed) if (!resolves(id) && !retired.has(id)) add('cites', `changed lists ${id}, which does not exist`);
  for (const b of report.blockers) for (const id of b.cites) if (!resolves(id)) add('cites', `a blocker cites ${id}, which does not exist`);
  if (role !== 'spec-review') for (const f of report.findings) for (const id of f.cites) if (!resolves(id)) add('cites', `a finding cites ${id}, which does not exist`);
  const prefs = new Set(scopeQuestions(ctx.index, ticket).filter((q) => q.kind === 'preference').map((q) => `${q.owner}#${q.id}`));
  for (const a of report.assumed) if ('question' in a && !prefs.has(a.question)) add('cites', `assumed ${a.question} is not an open preference of ${ticket.id}`);

  if (role !== 'reviewer' && role !== 'spec-review' && (report.verdict !== null || report.findings.length > 0)) add('verdictOwner', 'only the reviewer and the spec review set verdict and findings');
  if (role === 'spec-review') {
    // PIP-007/R9: every finding goes back to the spec-writer, so each cites a unit or question that exists and carries no mark.
    if (report.findings.some((f) => f.cites.length === 0)) add('findingShape', 'each spec-review finding cites at least one ID');
    for (const f of report.findings) for (const id of f.cites) if (!unitOrQuestionExists(id, ctx)) add('findingShape', `spec-review finding cites ${id}, which does not exist`);
    if (report.findings.some((f) => f.spec === true || f.tests === true)) add('findingShape', 'spec-review findings take no spec or tests mark: every one goes back to the spec-writer');
    // INV-003: the spec review changes nothing, whether it finishes or blocks.
    if (paths.length > 0) add('paths', `the spec-review edits no files; revert ${paths.join(', ')}`);
  }
  // PIP-004/R15: a blocked reviewer, like a blocked spec review, leaves nothing to keep (a done one is refused with the path rules below).
  if (role === 'reviewer' && report.result === 'blocked' && paths.length > 0) add('paths', `the reviewer edits no files; revert ${paths.join(', ')}`);
  // PIP-060/R5: this approval sends the ticket on for its open findings, so they may name a gap and carry either mark.
  const sendsOn = role === 'reviewer' && report.verdict === 'approve' && report.findings.some(isOpenFinding) && mergeOfFinished(ticket.data.history);
  const needsChanges = (f: Report['findings'][number]) => report.verdict !== 'changes' && !(sendsOn && isOpenFinding(f));
  const specFindings = role === 'reviewer' ? report.findings.filter((f) => f.spec === true) : [];
  if (specFindings.length > 0) {
    // PIP-004/R6, R13: only proposals can send a spec finding back, and only with verdict changes.
    if (specFindings.some(needsChanges)) add('findingShape', 'a finding marked spec: true needs verdict changes');
    if (ticket.data.type !== 'proposal') add('findingShape', SPEC_FINDING_FOLLOW_UP);
  }
  const testFindings = role === 'reviewer' ? report.findings.filter((f) => f.tests === true) : [];
  if (testFindings.some(needsChanges)) add('findingShape', 'a finding marked tests: true needs verdict changes');
  // PIP-061/R5: the scenario is what the fix stage has to prove.
  if (testFindings.some((f) => !f.cites.some((id) => classifyId(id) === 'scenario'))) {
    add('findingShape', 'a finding marked tests: true cites no scenario; cite the scenario whose test is missing or weak');
  }
  // PIP-004/R8: every finding of a review names its class, whatever the verdict.
  if (role === 'reviewer' || role === 'spec-review') {
    for (const f of report.findings) if (f.class === undefined) add('findingClass', `finding "${f.text.slice(0, 60)}" has no class; add class: one of C1 to C9, or other`);
    // A blocked review is refused for the finding itself.
    if (report.result === 'done' && !newTextsFit(report, ctx)) add('findingShape', NEW_TEXT_SHAPE);
  }
  add('documents', ...documentProblems(report, ctx));
  if (role !== 'spec-writer' && (report.checklist?.length ?? 0) > 0) add('fieldOwner', `only the spec-writer gives a checklist; leave it out of the ${role}'s report`);
  // PIP-019/R1, R5: only the tester, and a build stage, lists mutations, whatever the result.
  const mutations = report.mutations ?? [];
  if (role !== 'tester' && !build && mutations.length > 0) add('fieldOwner', `only the tester lists mutations; leave them out of the ${role}'s report`);
  // PIP-061/R3.
  const testEdits = report.testEdits ?? [];
  if (role !== 'implementer' && testEdits.length > 0) add('fieldOwner', 'only the implementer lists testEdits');
  const unknown = role !== 'implementer' ? [] : testEdits.map((e) => e.scenario).filter((id) => !ctx.index.byId.has(id) && ctx.wasInSpec?.(id) !== true);
  for (const id of new Set(unknown)) add('cites', `testEdits names ${id}, which is not in the spec`);

  if (report.result === 'done' && !givesUpBuild(ticket, role, report)) {
    // 4. Lint is clean, and the changed paths fit the role.
    // A spec review that left files changed is refused for them alone (PIP-007/S21); on a clean tree lint must be clean for an approval (PIP-004/R4).
    const errors = asksForChanges(report) || (role === 'spec-review' && paths.length > 0) ? [] : ctx.lint.filter((f) => f.severity === 'error');
    if (countErrors(errors) > 0) add('lint', `lint is not clean: ${errors.slice(0, 5).map((f) => `${f.file}:${f.line} ${f.rule} ${f.message}`).join('; ')}${errors.length > 5 ? `; and ${errors.length - 5} more` : ''}`);
    const spec = paths.filter((path) => isStageSpecPath(ctx, path));
    if (ctx.givenPaths === null) add('unavailableEvidence', "could not read the stage's spec changes and the texts its approving spec review gave");
    if (role === 'implementer') add('paths', ...implementerPathProblems(ctx, paths, testEdits));
    if (role === 'spec-writer' && !ctx.pathPolicyUnavailable) {
      const other = paths.filter((x) => !spec.includes(x));
      if (other.length > 0) add('paths', `the spec-writer changes spec files only; revert ${other.join(', ')}`);
    }
    if (role === 'tester' && !ctx.pathPolicyUnavailable) {
      // On a proposal, code may change only by stubs, so tests against new code can compile.
      const stubbable = ticket.data.type === 'proposal';
      const tests = paths.filter((x) => !spec.includes(x) && matchesStageGlobs(x, ctx.testGlobs));
      const code = stubbable ? paths.filter((x) => !spec.includes(x) && !tests.includes(x) && matchesStageGlobs(x, ctx.codeGlobs)) : [];
      const other = paths.filter((x) => !tests.includes(x) && !code.includes(x) && !(spec.includes(x) && maySpec(ctx, x)));
      if (other.length > 0) add('paths', `the tester changes test files only${stubbable ? `, and code only to add stubs marked ${STUB_MARKER}` : ''}; revert ${other.join(', ')}`);
      for (const u of unmarkedChanges(ctx.codeChanges.filter((f) => code.includes(f.path)))) {
        add('stubs', `${u.path} changes code without the ${STUB_MARKER} marker ("${u.line.slice(0, 80)}"); the tester adds only stubs that throw, each marked ${STUB_MARKER} — revert anything else`);
      }
    }
    if (role === 'reviewer' && paths.length > 0) add('paths', `the reviewer edits no files; revert ${paths.join(', ')}`);
    if (ticket.data.type === 'task' && spec.length > 0 && role !== 'implementer') add('paths', `a task changes no spec file in any stage; revert ${spec.join(', ')}`);
    add('protected', ...protectedProblems(ctx, paths));
    if (role === 'spec-writer' && ticket.data.type !== 'proposal') add('specChange', `only proposals change the spec; ${ticket.id} is a ${ticket.data.type}`);
    if (role === 'spec-writer') {
      add('removal', ...removalProblems(ctx));
      add('ruleShown', ...ruleProblems(ctx));
      add('takenNumbers', ...(ctx.takenNumbers ?? []));
    }
    if (role === 'spec-writer' && ticket.data.type !== 'task') add('checklist', ...checklistProblems(report.checklist ?? [], ctx, retired));
    if (role === 'spec-writer' && ticket.data.type === 'proposal' && ctx.specEdited !== undefined) {
      add('ledger', ...ledgerProblem(unbackedChanges(report.changed, ctx.specEdited, ctx.index)));
      add('neighbours', ...neighbourProblem((report.checklist ?? []).find((c) => c.item === 'C1')?.outcome, reachedFeatures(ctx.spec, ctx.index, ticket, ctx.specEdited)));
    }

    if (role === 'tester' || build) add('mutations', ...mutationProblems(mutations, ctx));

    // 5. Reviewer verdict.
    if (role === 'reviewer') {
      if (report.verdict === null) add('verdict', 'the reviewer sets verdict: approve or changes');
      if (report.verdict === 'changes' && report.findings.length === 0) add('verdict', 'verdict changes needs at least one finding: { cites, text }');
      for (const f of report.findings) if (f.cites.length === 0) add('verdict', `finding "${f.text.slice(0, 60)}" cites no ID`);
      if (report.verdict === 'approve' && !sendsOn && approvalGap(report) !== null) add('verdict', 'an approval names a gap; give changes, or reword if it is not one');
    }
    // Spec review verdict: no gap-word check, that stays the reviewer's (PIP-004/R5).
    if (role === 'spec-review') {
      if (report.verdict === null) add('verdict', 'the spec-review sets verdict: approve or changes');
      if (report.verdict === 'changes' && report.findings.length === 0) add('verdict', 'verdict changes needs at least one finding: { cites, text }');
    }
  }
  return { ok: found.length === 0, problems: found.map((x) => x.text), found, report };
}

/** Applies the evidence from the required commands to the already parsed report. */
export function checkReportEvidence(check: ReportCheck, ctx: StageContext): ReportCheck {
  const { report } = check;
  const { ticket, role } = ctx;
  if (report?.result !== 'done' || givesUpBuild(ticket, role, report)) return check;
  const found = [...(check.found ?? [])];
  found.push(...(ctx.checkProblems ?? []).map((text) => problem('checkCommands', text)));
  if (needsTests(role) && ctx.merge?.finished !== false) {
    found.unshift(...earlyEndProblems(ctx).map((text) => problem('tests', text)));
    found.push(...testProblems(ctx, role, role === 'tester' ? testerClaims(ticket, report, ctx.newScenarios) : new Map()).map((text) => problem('tests', text)));
  }
  return { ok: found.length === 0, problems: found.map((x) => x.text), found, report };
}

/** The paths of a done implementer stage that break PIP-005's rules, and a SPEC-STUB left in code. */
function implementerPathProblems(ctx: StageContext, changed: readonly string[], testEdits: readonly TestEdit[]): string[] {
  const paths = changed.filter((x) => !ctx.merge?.conflicts.includes(x));
  const out = ctx.machinery?.length ? beyondMachinery(ctx.ticket.id, ctx.machinery, paths) : ownershipProblems(ctx, paths, testEdits);
  if (ctx.stubsLeft.length > 0) out.push(`${STUB_MARKER} is still in ${ctx.stubsLeft.join(', ')}; replace every stub with the real code`);
  return out;
}

function beyondMachinery(id: string, named: readonly string[], paths: readonly string[]): string[] {
  const beyond = paths.filter((path) => !coversPath(named, path)).sort();
  return beyond.length === 0 ? [] : [`${id} changes only the machinery it names (${named.join(', ')}); revert ${beyond.join(', ')}`];
}

/** Whether the spec change is one PIP-072/R2 or PIP-060/R10 allows; with no answer from Git the check could not run, so the path is no problem of its own. */
const maySpec = ({ givenPaths = [] }: StageContext, path: string): boolean => givenPaths === null || givenPaths.includes(path);

/** PIP-072/R1: only an approving spec review gives texts, each the whole text of the one unit its finding cites, and one text for a unit. */
function newTextsFit(report: Report, ctx: StageContext): boolean {
  const given = report.findings.filter((f) => f.newText !== undefined);
  const ids = given.flatMap((f) => f.cites);
  return given.length === 0 || (ctx.role === 'spec-review' && report.verdict === 'approve' && new Set(ids).size === ids.length
    && given.every(({ cites: [id, ...more], newText = '' }) => id !== undefined && more.length === 0 && isWholeText({ index: ctx.index, files: ctx.spec.files }, id, newText)));
}

/** Spec files are not the implementer's, a fix of a spec finding (PIP-061/R1) and a given text (PIP-072/R2) aside; on a ticket with a tester it lists the tests it changes (PIP-005/R1). */
function ownershipProblems(ctx: StageContext, paths: readonly string[], testEdits: readonly TestEdit[]): string[] {
  const out: string[] = [];
  const { type, lane, history } = ctx.ticket.data;
  const spec = paths.filter((path) => isStageSpecPath(ctx, path));
  const tests = paths.filter((x) => !spec.includes(x) && matchesStageGlobs(x, ctx.testGlobs));
  const fixable = fixableSpec(ctx.ticket.data);
  // Any other spec change of an ordinary fix goes to the spec-writer; a merge stage's is refused (PIP-060/R10).
  const closed = fixable.length > 0 && !ctx.merge ? [] : spec.filter((path) => !maySpec(ctx, path));
  if (closed.length > 0) {
    out.push(fixable.length === 0 ? `the implementer never changes spec files; revert ${closed.join(', ')}`
      : `outside the conflicting files this stage may change only the spec text of ${fixable.join(', ')}; revert every other spec change in ${closed.join(', ')}`);
  }
  if (testerOwnsTests(type) && laneOf(type, lane, history) !== 'build') {
    // A merge stage also says why each one had to change (PIP-060/R2), unless it answers a review of its merge (PIP-060/R10).
    const needsReason = ctx.merge !== undefined && fixReview(ctx.ticket.data) === undefined;
    const unlisted = tests.filter((path) => !testEdits.some((edit) => edit.path === path && (!needsReason || edit.reason !== undefined)));
    if (unlisted.length > 0) out.push(`test files changed but not listed under testEdits: ${unlisted.join(', ')}; list each as { path, scenario${needsReason ? ', reason' : ''} }, or revert it`);
  }
  return out;
}

function protectedProblems(ctx: StageContext, paths: readonly string[]): string[] {
  const guarded = paths.filter((x) => matchesStageGlobs(x, ctx.protectedGlobs));
  return guarded.length > 0 ? [`protected files may not change: revert ${guarded.join(', ')}`] : [];
}

function matchesStageGlobs(path: string, globs: readonly string[]): boolean {
  return path !== '..' && !path.startsWith('../') && matchesAny(path, globs);
}

function isStageSpecPath(ctx: StageContext, path: string): boolean {
  return isSpecPath(path, ctx.specPrefix) || matchesStageGlobs(path, ctx.specGlobs ?? []);
}

/** Ticket files are written by the CLI, so path checks ignore them. */
export const stagePaths = (ctx: StageContext): string[] => ctx.changedPaths.filter((x) => !under(x, ctx.ticketsPrefix));

/**
 * PIP-008/R13: a blocked implementer report on a proposal or bug is a candidate for a hand-off to the tester
 * when every blocker is marked tests and the history is below the limit. A null limit checks eligibility
 * before the CLI reads the base policy.
 */
export function handoffCandidate(ticket: Ticket, report: Report, limit: number | null = DEFAULT_MAX_HANDOFFS): boolean {
  if (report.role !== 'implementer' || report.result !== 'blocked' || isMergeStage(ticket.data, report.role) || !pipelineOf(ticket.data.type, ticket.data.lane, ticket.data.history).includes('tester')) return false;
  if (report.blockers.length === 0 || !report.blockers.every((b) => b.tests === true)) return false;
  return limit === null || ticket.data.history.filter(isHandoff).length < limit;
}

/**
 * What stops a hand-off (PIP-008/R13): the checks a done implementer stage gets except the tests, which are
 * known to be wrong: the path rules, the SPEC-STUB check and the project's check commands.
 */
export function handoffProblems(ctx: StageContext, testEdits: readonly TestEdit[] = []): string[] {
  const paths = stagePaths(ctx);
  return [...implementerPathProblems(ctx, paths, testEdits), ...protectedProblems(ctx, paths), ...(ctx.checkProblems ?? [])];
}

/** PIP-008/R14: the last implementer or reviewer stage of the history (a reopened entry is not a stage) is a hand-off. */
export function followsHandoff(history: readonly HistoryEntry[]): boolean {
  const stage = ordinaryHistory(history).findLast((h) => (h.role === 'implementer' || h.role === 'reviewer') && h.result !== 'reopened');
  return stage !== undefined && isHandoff(stage);
}

/**
 * PIP-008/R14: whether the combined tree, the implementer's committed code with the tester's tests, passes every
 * check a done implementer stage gets: the test run, the check commands and no SPEC-STUB left. The path rules do not
 * apply: the tester's own changes are tests.
 */
export function treePasses(run: TestRun | null, stubsLeft: readonly string[], checkProblems: readonly string[]): boolean {
  return testRunPassed(run) && stubsLeft.length === 0 && checkProblems.length === 0;
}

/** A question of the ticket or of a spec unit, by its `<owner>#Q<n>` ID. */
function findQuestion(id: string, ctx: StageContext) {
  const match = /^([^#\s]+)#(Q\d+)$/.exec(id);
  if (!match) return null;
  const [, owner, questionId] = match;
  if (owner === ctx.ticket.id) return ctx.ticket.questions.find((q) => q.id === questionId) ?? null;
  return ctx.index.questions.find((q) => q.owner === owner && q.id === questionId) ?? null;
}

const unitOrQuestionExists = (id: string, ctx: StageContext): boolean => ctx.index.byId.has(id) || findQuestion(id, ctx) !== null;

function checklistProblems(checklist: readonly ChecklistItem[], ctx: StageContext, retired: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const counts = new Map<string, number>();
  for (const entry of checklist) counts.set(entry.item, (counts.get(entry.item) ?? 0) + 1);
  for (const item of CASE_ITEMS) {
    const count = counts.get(item) ?? 0;
    if (count === 0) out.push(`the checklist has no entry for ${item} (${CHECKLIST_LABELS[item]}); add one: scenarios, invariant or question with the IDs that cover it, or na with the reason it does not apply`);
    else if (count > 1) out.push(`the checklist has ${count} entries for ${item}; give one`);
  }

  for (const entry of checklist) {
    if (entry.outcome === 'na') {
      if (!entry.reason?.trim()) out.push(`checklist ${entry.item} is na without a reason; say why it does not apply`);
      continue;
    }
    if (entry.ids.length === 0) {
      out.push(`checklist ${entry.item} is ${entry.outcome} but cites no ID; cite what covers it`);
      continue;
    }
    for (const id of entry.ids) {
      if (entry.item === 'C1' && entry.outcome === 'scenarios' && retired.has(id)) continue;
      const question = findQuestion(id, ctx);
      const unit = ctx.index.byId.get(id);
      if (!unit && !question) {
        out.push(`checklist ${entry.item} cites ${id}, which does not exist`);
        continue;
      }
      const fits = entry.outcome === 'question'
        ? question !== null
        : unit !== undefined && classifyId(id) === (entry.outcome === 'scenarios' ? 'scenario' : 'invariant');
      if (!fits) {
        const kind = entry.outcome === 'scenarios' ? 'a scenario' : entry.outcome === 'invariant' ? 'an invariant' : 'a question';
        out.push(`checklist ${entry.item} cites ${id}, which is not ${kind}`);
        continue;
      }
      if (entry.item === 'C8' && entry.outcome === 'question' && question?.answer === null) {
        out.push(`checklist C8 cites ${id}, which is still open; an external fact nobody verified holds the ticket: report blocked with a blocker marked external: true`);
      }
    }
  }
  return out;
}

/**
 * IDs are never reused, so nothing leaves the spec silently. A scenario or rule leaves its feature
 * by being listed in `retired`; every other unit stays as a tombstone (`status: removed`).
 */
function removalProblems(ctx: StageContext): string[] {
  const out: string[] = ctx.unretired.map((id) => {
    const k = classifyId(id);
    if (k === 'scenario' || k === 'rule') return `${id} was taken off retired; a retired number stays retired`;
    const now = ctx.index.byId.get(id);
    return `${id} was removed and is ${now ? statusOf(now, ctx.index.byId) : 'back'} again; a removed ID is never reused, so give the new unit a new ID`;
  });
  for (const id of ctx.removed) {
    const k = classifyId(id);
    if (k === 'scenario' || k === 'rule') {
      const owner = owningFeature(id) ?? '';
      const f = ctx.spec.features.find((x) => x.id === owner);
      const no = id.slice(id.indexOf('/') + 1);
      if (f && !f.retired.some((r) => r.id === no)) out.push(`${id} was removed; add ${no} to retired in ${owner}, so its number is never reused`);
      // A scenario of a removed feature is reported with its feature, below.
    } else if (!(k === 'field' && ctx.removed.includes(id.split('.').slice(0, 2).join('.')))) {
      out.push(`${id} was removed; keep it as a tombstone with status: removed instead`);
    }
  }
  return out;
}

/**
 * A rule is shown by the scenarios that cite it. A rule that changes while none of them does
 * leaves them showing the old rule, and no test goes red for the new one.
 */
function ruleProblems(ctx: StageContext): string[] {
  const out: string[] = [];
  const changed = new Set(ctx.specChanged);
  for (const id of ctx.specChanged) {
    const k = classifyId(id);
    if (k !== 'rule' && k !== 'invariant' && k !== 'screen') continue;
    // An invariant is shown through the rules that cite it as well (X116). A screen is shown by
    // the scenarios that cite it; only a change to its states or copy gets here (X133).
    const showing = k === 'rule' ? (ctx.spec.features.find((x) => x.id === owningFeature(id))?.scenarios ?? []).filter((s) => s.cites.some((c) => c.id === id)).map((s) => s.id) : scenariosShowing(ctx.spec, id);
    if (showing.length > 0 && !showing.some((s) => changed.has(s))) {
      out.push(`${id} changed, but no scenario that shows it did (${showing.join(', ')}); change them to show the new ${k}, or add one`);
    }
  }
  return out;
}

/** Scenarios a stage answers for: every scenario of every feature in the ticket's scope. */
export function inScopeScenarios(spec: Spec, ticket: Ticket): string[] {
  const features = new Set(ticketScope(ticket.data).units.map(owningFeature).filter((f): f is string => f !== null));
  return spec.features.filter((f) => features.has(f.id)).flatMap((f) => f.scenarios.map((s) => s.id));
}

const NO_RESULTS = 'the test command gave no results: ';

/**
 * PIP-022/R1: no required run can give results in place of another. The stage stays unchecked
 * only if no other problem would refuse it and the project set a test command.
 */
export function couldNotRun(check: ReportCheck, hasTestCommand: boolean): boolean {
  return !check.ok && check.problems.length > 0 && check.problems.every((text, index) =>
    check.found?.[index]?.kind === 'unavailableEvidence' || (hasTestCommand && text.startsWith(NO_RESULTS)));
}

export const uncheckedDiagnostic = (problems: readonly string[]): string =>
  problems.map((problem) => `the check could not run: ${problem}`).join('\n');

type Claims = ReadonlyMap<string, 'spec-writer' | 'tester'>;

/** PIP-006/R11: check eligibility before any claim can be verified. */
function documentProblems(report: Report, ctx: StageContext): string[] {
  const documents = report.documents ?? [];
  if (documents.length === 0) return [];
  const { type, history } = ctx.ticket.data;
  if (report.result !== 'done' || type !== 'proposal' || (ctx.role !== 'spec-writer' && ctx.role !== 'tester')) {
    return [`only a done spec-writer or tester on a proposal can list documents; leave it out of this ${ctx.role} report`];
  }
  if (ctx.role === 'tester' && hasImplementerRecord(history)) return ['the tester cannot list documents after an implementer stage'];
  const scope = ctx.role === 'spec-writer' ? ctx.specChanged : ctx.newScenarios;
  return [...new Set(documents)].filter((id) => !scope.includes(id)).map((id) =>
    `documents lists ${id}, which this branch did not add or change; list only added or changed scenarios whose behaviour the current build already has`);
}

export const writerClaims = (ticket: Ticket): Claims =>
  new Map(writerDocuments(ticket.data.history).map((id) => [id, 'spec-writer']));

/** Keep the source of each claim for diagnostics. Earlier tester reports never count here. */
export function testerClaims(ticket: Ticket, report: Report, newScenarios: readonly string[]): Claims {
  const { type, history } = ticket.data;
  if (type !== 'proposal' || implementerRan(type, history)) return new Map();
  const claims = new Map(writerClaims(ticket));
  if (report.role === 'tester' && report.result === 'done' && !hasImplementerRecord(history)) {
    for (const id of report.documents ?? []) if (newScenarios.includes(id) && !claims.has(id)) claims.set(id, 'tester');
  }
  return claims;
}

/** PIP-006/R1, R4: a test for every scenario in scope, and none named after a scenario the spec does not have. */
function testNameProblems(ctx: StageContext, run: TestRun): string[] {
  const out: string[] = [];
  const required = [...new Set([...inScopeScenarios(ctx.spec, ctx.ticket), ...ctx.newScenarios])];
  for (const s of required) {
    if (!run.tests.some((t) => coversScenario(t.name, s))) out.push(`no test covers ${s}; name it "${s} <scenario title>"`);
  }
  // A test named after a scenario the spec does not have (removed, or mistyped) checks nothing the
  // spec says; whoever owns the tests removes it.
  const prefixes = new Set(ctx.spec.modules.map((m) => m.prefix));
  for (const t of run.tests) {
    const s = claimedScenario(t.name, prefixes);
    if (s !== null && !ctx.index.byId.has(s) && !ctx.newScenarios.includes(s)) out.push(`test "${t.name}" names ${s}, which is not in the spec; delete or rename it`);
  }
  return out;
}

/** The problem of a check that has no test results: a check that could not run (PIP-022/R1) when it is the only one. */
export const noResults = (reason: string): string => `${NO_RESULTS}${reason}`;

export type ProofMatch =
  | { kind: 'qualified' | 'unchanged' | 'ambiguous-proof' | 'ambiguous-base' | 'unverifiable-proof' }
  | { kind: 'unmatched'; shim?: string }
  | { kind: 'identifier'; name: string }
  | { kind: 'expected-failure'; name: string }
  | { kind: 'unverifiable-base'; paths: readonly string[]; unreadable: boolean };

export interface ProofTests {
  match(test: TestCase, changed: boolean, unloaded: ReadonlySet<string>): ProofMatch | ProofMatch['kind'];
  isExpectedFailure(test: TestCase): boolean;
  fileCovers(identity: TestIdentity, scenario: string): boolean;
}

/** PIP-048/R2: describe why none of a claim's source candidates can supply proof. */
export function documentationSourceProblem(scenario: string, changed: boolean, matches: readonly ProofMatch[]): string | null {
  if (matches.some(({ kind }) => kind === 'qualified')) return null;
  const expected = matches.find((match) => match.kind === 'expected-failure');
  const identifier = matches.find((match) => match.kind === 'identifier');
  const simple = expected ?? identifier;
  if (simple && matches.every(({ kind }) =>
    kind === 'expected-failure' || kind === 'identifier' || kind === 'unchanged' || kind === 'unmatched')) {
    return namedSourceProblem(simple);
  }
  const causes = new Set<string>();
  const basePaths = new Set<string>();
  const evidence: readonly ProofMatch[] = matches.length ? matches : [{ kind: 'unmatched' }];
  for (const match of evidence) {
    switch (match.kind) {
      case 'unchanged': causes.add('the test definition is unchanged from the base'); break;
      case 'unmatched': causes.add(match.shim === undefined ? 'no matching complete literal test title was found'
        : `no matching definition was found in "${terminalLine(match.shim)}" or its directly imported eligible suites`); break;
      case 'ambiguous-proof': causes.add('the matching literal test title is ambiguous in the proof source'); break;
      case 'ambiguous-base': causes.add('the matching literal test title is ambiguous in the base'); break;
      case 'unverifiable-proof': causes.add('the source comparison is unverifiable in the proof source'); break;
      case 'unverifiable-base':
        for (const path of match.paths) basePaths.add(path);
        break;
      case 'identifier': case 'expected-failure': causes.add(namedSourceProblem(match)); break;
    }
  }
  if (basePaths.size) {
    const paths = [...basePaths].sort().map(terminalLine).join(', ');
    causes.add(`the source comparison is unverifiable because of the base ${basePaths.size === 1 ? 'file' : 'files'} ${paths}`);
  } else if (matches.some(({ kind }) => kind === 'unverifiable-base')) {
    causes.add('the source comparison is unverifiable in the base source');
  }
  return `${needsDocumentationTest(scenario, changed)}; ${[...causes].join('; ')}`;
}

function namedSourceProblem(match: { kind: 'identifier' | 'expected-failure'; name: string }): string {
  const test = `the test "${terminalLine(match.name)}"`;
  return match.kind === 'identifier' ? `${test} needs a literal title to document an existing behaviour claim`
    : `${test} is declared to fail and cannot prove an existing behaviour claim`;
}

function needsDocumentationTest(scenario: string, changed: boolean): string {
  const required = changed ? 'a passing test on the code before the build that the branch added or changed'
    : 'a passing test with a unique literal title on the code before the build';
  return `the documentation claim for ${scenario} needs ${required}`;
}

/** The existing proof-only checks keep their wording for matches the tester's early check did not consider. */
function proofSourceProblem(scenario: string, changed: boolean, matches: readonly ProofMatch[], prechecked: boolean): string | null {
  if (prechecked || matches.some((match) => (match.kind === 'unverifiable-base' && match.unreadable) ||
    (match.kind === 'unmatched' && match.shim !== undefined))) {
    return documentationSourceProblem(scenario, changed, matches);
  }
  if (matches.some(({ kind }) => kind === 'qualified')) return null;
  const named = matches.find((match) => match.kind === 'expected-failure') ?? (matches.length === 1 ? matches.find((match) => match.kind === 'identifier') : undefined);
  if (named) return namedSourceProblem(named);
  const uncertain = matches.some(({ kind }) => kind === 'unverifiable-proof' || kind === 'unverifiable-base');
  return needsDocumentationTest(scenario, changed) + (uncertain ? '; the source comparison is unverifiable' : '');
}

/**
 * PIP-024/R3: what a build stage's proof run, its test files on the code before the build, does not show: each scenario the
 * branch added or changed fails there, on an assertion alone, and each documented one passes. No other test's result counts.
 * `fix` is the proof PIP-061/R2 asks of a fix: for its scenarios the failing test is one its `tests` finds added or changed since the
 * review. Outside a build stage "build" is then the implementation, and the error of a tester's stub counts as an assertion.
 */
export function proofProblems(newScenarios: readonly string[], claims: Claims, changedScenarios: readonly string[], run: TestRun, proof: ProofTests, build: boolean, prechecked = false, fix?: { readonly scenarios: readonly string[]; readonly tests: ProofTests }): string[] {
  const out: string[] = [];
  const implementation = fix !== undefined && !build;
  const before = implementation ? 'the code before the implementation' : 'the code before the build';
  const orWiden = implementation ? '' : ', or report with lane: full';
  const loadFailures = (run.entries ?? []).flatMap(({ identity, independent, messages }) =>
    identity?.kind === 'file' && independent ? [{ identity, messages: messages ?? [] }] : []);
  const unloaded = new Set(loadFailures.flatMap(({ identity }) => identity.path ? [identity.path] : []));
  const loadName = (identity: TestIdentity) => terminalLine(identity.path ?? identity.name);
  const missingBuildTest = (scenario: string, where: string) =>
    `no test of ${scenario} ran on ${before}${where}; write one that fails there on what it asserts${orWiden}`;
  const files = (run.failedFiles ?? []).slice(0, 5).map((f) => `${f.name}: ${f.message}`).join('; ');
  const where = files === '' ? '' : ` (${files})`;
  for (const s of sortIds(new Set([...newScenarios, ...claims.keys()]))) {
    const own = run.tests.filter((t) => coversScenario(t.name, s));
    const failed = own.filter((t) => t.status === 'failed');
    const claimant = claims.get(s);
    const outside = (claimant ? own : failed).find((t) => t.identity?.outside)?.identity;
    if (outside) {
      out.push(`the proof test path "${terminalLine(outside.name)}" is outside the proof tree`);
      continue;
    }
    if (claimant) {
      const passing = own.filter((t) => t.status === 'passed');
      for (const t of failed) {
        out.push(`the test "${t.name}" fails on the code before the build, but the ${claimant} listed ${s} under documents as behaviour the code already has; make the test check what the code does, or report a blocker that cites ${s}`);
      }
      if (failed.length > 0) continue;
      if (passing.length === 0) {
        const loads = own.length === 0 ? loadFailures.filter(({ identity }) => proof.fileCovers(identity, s)) : [];
        const diagnostics = loads.flatMap(({ identity, messages }) => {
          const name = loadName(identity);
          return messages.length ? messages.map((message) => failedFileDiagnostic({ name, message: terminalLine(message) })) : [name];
        });
        const loadWhere = diagnostics.length ? ` (${diagnostics.join('; ')})` : '';
        if (build && loads.length > 0) out.push(missingBuildTest(s, loadWhere));
        else {
          const advice = loads.some(({ messages }) => messages.some((message) => message.includes(STUB_MARKER)))
            ? `; make the file load without the ${STUB_MARKER}, which is absent on the proof tree` : '';
          out.push(`no test of ${s} passes on the code before the build${loadWhere}, but the ${claimant} listed it under documents as behaviour the code already has; a skipped test does not count, so make one run and pass${advice}`);
        }
        continue;
      }
      const changed = changedScenarios.includes(s);
      const matches = passing.map((test): ProofMatch => {
        const match = proof.match(test, changed, unloaded);
        if (typeof match !== 'string') return match;
        if (match === 'identifier' || match === 'expected-failure') return { kind: match, name: test.name };
        if (match === 'unverifiable-base') return { kind: match, paths: [], unreadable: false };
        return { kind: match };
      });
      const problem = proofSourceProblem(s, changed, matches, prechecked);
      if (problem !== null) out.push(problem);
      continue;
    }
    if (own.length === 0) out.push(missingBuildTest(s, where));
    else {
      const since = fix?.scenarios.includes(s) ? fix.tests : undefined;
      if (!failed.some((test) => !proof.isExpectedFailure(test) && (!since || changedSince(test, since, unloaded)))) {
        out.push(`no test of ${s}${since ? ' added or changed since the review' : ''} fails on ${before}; write one that fails there on what it asserts${implementation ? ', or hand the test to the tester' : ''}`);
      }
    }
    for (const t of failed) {
      if (implementation && t.failureKind === 'error' && (t.firstErrorLine ?? '').includes(STUB_MARKER)) continue;
      if (t.failureKind === 'error') {
        out.push(`on ${before}, the test "${t.name}" fails with an error, not an assertion: ${t.firstErrorLine ?? ''}; make it fail on what it asserts${orWiden}`);
      } else if (t.failureKind === undefined) {
        out.push(`on ${before}, the test report does not say whether the test "${t.name}" failed on an assertion; make the report tell them apart${orWiden}`);
      }
    }
  }
  // One problem per test, also when a test covers several scenarios.
  return [...new Set(out)];
}

function changedSince(test: TestCase, proof: ProofTests, unloaded: ReadonlySet<string>): boolean {
  const match = proof.match(test, true, unloaded);
  return (typeof match === 'string' ? match : match.kind) === 'qualified';
}

export function failedRunProblem(run: TestRun): string[] {
  if (testRunPassed(run)) return [];
  const names = [...(run.failedFiles ?? []).map(failedFileDiagnostic), ...run.tests.filter((t) => t.status === 'failed').map((t) => t.name),
    ...(run.newFailures ?? []).map((t) => t.name)].slice(0, 5).map(terminalLine);
  const tail = (run.outputTail ?? []).map(terminalLine);
  const detail = names.length > 0 ? names.join('; ')
    : tail.length > 0 ? 'the test report names no failed test or file; the test output ends: ' + tail.join(' | ')
    : 'the test report names no failed test or file, and the test command printed nothing';
  return [`tests fail (exit ${run.exitCode ?? '?'}): ${detail}`];
}

function earlyEndProblems(ctx: StageContext): string[] {
  return [ctx.selectedTests, ctx.tests].flatMap((run) => run?.endedEarly && run.error !== null ? [noResults(run.error)] : []);
}

function testProblems(ctx: StageContext, role: Role, documented: Claims): string[] {
  if (ctx.selectionProblem !== undefined) return [ctx.selectionProblem];
  if (ctx.fullTestsSkipped === true) {
    // PIP-037/R1: the refusing check is the refusal; a selected run still reports what it found.
    const selected = ctx.selectedTests;
    if (!selected) return [];
    if (selected.error !== null) return selected.endedEarly ? [] : [noResults(selected.error)];
    return role === 'implementer' ? failedRunProblem(selected) : [];
  }
  const run = ctx.tests;
  if (!run) return ['the test command was not run'];
  const selected = ctx.selectedTests;
  const unavailable = [...new Set([selected, run].flatMap((r) => r && !r.endedEarly && r.error !== null ? [r.error] : []))];
  const extra = unavailable.length === 0 ? [] : [noResults(unavailable.join('; '))];
  if (role === 'implementer' && selected?.error === null) extra.push(...failedRunProblem(selected));
  if (run.error !== null) return extra;
  if (role === 'implementer') {
    const out = [...extra, ...failedRunProblem(run)];
    if (ctx.merge) return out; // The ticket's own stages answer for coverage (PIP-060/R4).
    // PIP-024/R1: a build stage wrote the tests, so they are held as a tester's are; its scenarios include PIP-023's.
    if (isBuildStage(ctx.ticket.data, role)) return [...out, ...testNameProblems(ctx, run)];
    // PIP-023/R1: a proposal or a bug needs a test, of any status, for each scenario it violates, adds or changes.
    // A task names none.
    if (ctx.ticket.data.type !== 'task') {
      for (const s of sortIds(new Set([...ctx.ticket.data.violates, ...ctx.newScenarios]))) {
        if (!run.tests.some((t) => coversScenario(t.name, s))) out.push(`no test covers ${s}; name it "${s} <scenario title>"`);
      }
    }
    return out;
  }
  // Tester: one test per in-scope scenario, written before the code. On a bug, each violated
  // scenario's test fails now. On a proposal, the new behaviour as a whole is red: at least one
  // test of the scenarios it adds or changes fails. (Per scenario would be too strict: a scenario
  // can already hold at runtime, as PROP-201's SET-001/S4 does.)
  const out = testNameProblems(ctx, run);
  // PIP-006/R9: test-first applies only before the implementer's first stage, whatever its result; a build stage's counts only done in its lane.
  const testFirst = !implementerRan(ctx.ticket.data.type, ctx.ticket.data.history);
  if (ctx.ticket.data.type === 'bug' && testFirst) {
    for (const s of ctx.ticket.data.violates) {
      const covering = run.tests.filter((t) => coversScenario(t.name, s));
      if (covering.length > 0 && !covering.some((t) => t.status === 'failed')) out.push(`the test for ${s} passes on the current code; a bug's test must fail before the fix`);
    }
  }
  // PIP-006/R10: before the implementer, tests of scenarios documented as today's behaviour must pass.
  let documentedFailure = false;
  for (const [s, claimant] of documented) {
    const own = (ctx.testerPassingResult ?? run).tests.filter((x) => coversScenario(x.name, s));
    for (const t of own.filter((x) => x.status === 'failed')) {
      documentedFailure = true;
      out.push(`the test "${t.name}" fails, but the ${claimant} listed ${s} under documents as behaviour the code already has; make the test check what the code does, or report a blocker that cites ${s}`);
    }
    // A documented scenario with tests needs one that ran and passed; a failure is reported above.
    if (own.length > 0 && !own.some((x) => x.status === 'passed' || x.status === 'failed')) {
      out.push(`no test of ${s} passes, but the ${claimant} listed it under documents as behaviour the code already has; a skipped test does not count, so make one run and pass`);
    }
  }
  if (ctx.ticket.data.type === 'proposal' && ctx.newScenarios.length > 0) {
    const covering = run.tests.filter((t) => ctx.newScenarios.some((s) => coversScenario(t.name, s)));
    // PIP-006/R3: documented scenarios are left out of those that must start red.
    const undocumented = ctx.newScenarios.filter((s) => !documented.has(s));
    const redCovering = run.tests.filter((t) => undocumented.some((s) => coversScenario(t.name, s)));
    // S32 reports the unresolved documented failure first, without a redundant missing-red problem.
    if (testFirst && !documentedFailure && redCovering.length > 0 && !redCovering.some((t) => t.status === 'failed')) {
      out.push(`every test of the new or changed scenarios (${undocumented.join(', ')}) passes on the current code; tests come before the code, so at least one must fail until the implementer's change`);
    }
    // PIP-006/R8: a new test fails on what it asserts; a stub's error is the stub's.
    for (const t of covering) {
      if (t.status === 'failed' && t.failureKind === 'error' && !(t.firstErrorLine ?? '').includes(STUB_MARKER)) {
        out.push(`the test "${t.name}" fails with an error, not an assertion: ${t.firstErrorLine ?? ''}; make it fail on what it asserts`);
      }
    }
  }
  out.push(...(ctx.testerRetryProblems ?? []));
  const fileResult = run.suiteExecutionFailed ? run : ctx.testerPassingResult ?? run;
  const fileProblems = (fileResult.failedFiles ?? []).map((file) => terminalLine(failedFileDiagnostic(file)));
  if (run.suiteExecutionFailed && fileProblems.length === 0) fileProblems.push(...failedRunProblem(run));
  // An assertion summary is diagnostic, but does not by itself refuse a tester's red run.
  return [...extra, ...(run.suiteExecutionFailed || out.length > 0 ? fileProblems : []), ...out];
}

/** The scenarios for which this round must supply a mutation (PIP-019/R1). */
export function requiredMutations(ticket: Ticket, newScenarios: readonly string[]): string[] {
  const { type, violates, history } = ticket.data;
  if (type === 'task') return [];
  const changed = type === 'bug' ? violates : newScenarios;
  // An earlier round counts until another spec-writer round changes what the tests should prove.
  const reset = type === 'proposal' ? history.findLastIndex((h) => h.role === 'spec-writer' && h.result === 'done') : -1;
  const earlier = new Set(history.filter((h, i) => i > reset && h.result === 'done' && (h.role === 'tester' || (isBuildRecord(type, history, i) && h.lane !== 'full'))).flatMap((h) => (h.mutations ?? []).map((m) => m.scenario)));
  return sortIds(new Set(changed.filter((id) => !earlier.has(id))));
}

function mutationProblems(mutations: readonly Mutation[], ctx: StageContext): string[] {
  const out: string[] = [];
  for (const id of requiredMutations(ctx.ticket, ctx.newScenarios)) {
    if (!mutations.some((m) => m.scenario === id)) {
      out.push(`the report names no wrong implementation for ${id}; add { scenario: ${id}, wrong: "<a plausible wrong implementation its test fails against>" } under mutations`);
    }
  }
  for (const id of new Set(mutations.map((m) => m.scenario))) {
    if (!(classifyId(id) === 'scenario' && (ctx.index.byId.has(id) || ctx.newScenarios.includes(id)))) {
      out.push(`mutations names ${id}, which is not in the spec; name a scenario your tests cover`);
    }
  }
  return out;
}

export function renderReportCheck(c: ReportCheck): string {
  if (c.ok) return 'report ok\n';
  return `report rejected:\n${c.problems.map((x) => `- ${x}`).join('\n')}\n`;
}
