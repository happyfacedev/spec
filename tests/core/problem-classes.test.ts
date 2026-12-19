// PIP-037/R1: every problem a stage report check can give is structural (about the report's own fields,
// so no command can change it) or about the stage's work. Only a structural problem stops the check before
// the project's commands run; the table in src/core/report.ts is the one place that says which is which.
import { describe, expect, it } from 'vitest';
import { type Problem, type ProblemKind, PROBLEM_CLASSES, type StageContext, checkReport, checkReportEvidence, checkReportStructure, extractReport, hasStructuralProblem, refuseWith } from '../../src/core/report';
import type { HistoryEntry, Role } from '../../src/core/schemas';
import { loadFixture, report, ticketOf, validSpecWriterChecklist } from '../helpers';

const fx = loadFixture();
const stage = (role: Role, extra: object = {}): HistoryEntry => ({ at: 't', role, result: 'done', summary: '', verdict: null, assumed: [], ...extra });

function context(id: string, role: Role, over: Partial<StageContext> = {}, history: HistoryEntry[] = []): StageContext {
  const t = ticketOf(fx.tickets, id);
  return {
    spec: fx.spec,
    index: fx.index,
    ticket: { ...t, data: { ...t.data, status: 'in_progress', stage: role, history } },
    role,
    changedPaths: [],
    specPrefix: 'spec',
    ticketsPrefix: 'tickets',
    codeGlobs: ['src/**'],
    testGlobs: ['tests/**'],
    protectedGlobs: [],
    lint: [],
    tests: null,
    newScenarios: [],
    removed: [],
    unretired: [],
    specChanged: [],
    codeChanges: [],
    stubsLeft: [],
    ...over,
  };
}

const head = (role: string, ticket: string, result = 'done') => `role: ${role}\nticket: ${ticket}\nresult: ${result}\nsummary: ok\n`;
const passed = { exitCode: 0, tests: [{ name: 'PRV-001/S1 Streams tokens', status: 'passed' as const }], error: null };
const prior = [stage('spec-writer'), stage('tester')];
const lintError = { rule: 'L001', severity: 'error', file: 'spec/x.md', line: 1, id: null, message: 'broken', fix: 'fix it' } as const;

interface Case {
  readonly kind: ProblemKind;
  readonly says: string;
  readonly ctx: StageContext;
  /** The report block's fields; unset for a message without one. */
  readonly message?: string;
  /** Evidence from the commands, applied after the pure check. */
  readonly evidence?: Partial<StageContext>;
}

const CASES: readonly Case[] = [
  { kind: 'unreadable', says: 'has no ```report block', ctx: context('TASK-101', 'implementer'), message: 'No report here.' },
  { kind: 'identity', says: 'the report says role reviewer, but this stage is implementer', ctx: context('TASK-101', 'implementer'), message: report(head('reviewer', 'TASK-101') + 'verdict: approve') },
  { kind: 'result', says: 'result done cannot list blockers', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101') + 'blockers: [{ text: conflict, cites: [TASK-101] }]') },
  { kind: 'blocker', says: 'a task has no tester stage', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101', 'blocked') + 'blockers: [{ text: wrong test, cites: [TASK-101], tests: true }]') },
  { kind: 'cites', says: 'changed lists NOPE-001/S1, which does not exist', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101') + 'changed: [NOPE-001/S1]') },
  { kind: 'verdictOwner', says: 'only the reviewer and the spec review set verdict and findings', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101') + 'verdict: approve') },
  { kind: 'findingShape', says: 'a finding marked tests: true needs verdict changes', ctx: context('PROP-201', 'reviewer', {}, [...prior, stage('implementer')]),
    message: report(head('reviewer', 'PROP-201') + 'verdict: approve\nfindings: [{ cites: [PRV-001/S3], text: Follow-up, class: C1, tests: true }]') },
  { kind: 'findingClass', says: 'has no class', ctx: context('TASK-101', 'reviewer', {}, [stage('implementer')]),
    message: report(head('reviewer', 'TASK-101') + 'verdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Spelling }]') },
  { kind: 'verdict', says: 'the reviewer sets verdict: approve or changes', ctx: context('TASK-101', 'reviewer', {}, [stage('implementer')]), message: report(head('reviewer', 'TASK-101')) },
  { kind: 'fieldOwner', says: "only the tester lists mutations; leave them out of the implementer's report", ctx: context('TASK-101', 'implementer'),
    message: report(head('implementer', 'TASK-101') + 'mutations: [{ scenario: PRV-001/S1, wrong: x }]') },
  { kind: 'checklist', says: 'the checklist has no entry for C1', ctx: context('PROP-201', 'spec-writer'), message: report(head('spec-writer', 'PROP-201') + 'checklist: []') },
  { kind: 'documents', says: 'only a done spec-writer or tester on a proposal can list documents', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101') + 'documents: [PRV-001/S1]') },
  { kind: 'lint', says: 'lint is not clean', ctx: context('TASK-101', 'implementer', { lint: [lintError] }), message: report(head('implementer', 'TASK-101')) },
  { kind: 'paths', says: 'the implementer never changes spec files; revert spec/x.md', ctx: context('TASK-101', 'implementer', { changedPaths: ['spec/x.md'] }), message: report(head('implementer', 'TASK-101')) },
  { kind: 'protected', says: 'protected files may not change: revert src/a.ts', ctx: context('TASK-101', 'implementer', { changedPaths: ['src/a.ts'], protectedGlobs: ['src/**'] }), message: report(head('implementer', 'TASK-101')) },
  { kind: 'stubs', says: 'SPEC-STUB marker', ctx: context('PROP-201', 'tester', { changedPaths: ['src/a.ts'], codeChanges: [{ path: 'src/a.ts', hunks: [{ removed: [], added: ['export const real = 1;'] }] }] }, prior.slice(0, 1)),
    message: report(head('tester', 'PROP-201')) },
  { kind: 'specChange', says: 'only proposals change the spec; BUG-301 is a bug', ctx: context('BUG-301', 'spec-writer'), message: report(head('spec-writer', 'BUG-301') + validSpecWriterChecklist()) },
  { kind: 'removal', says: 'was removed; add S1 to retired', ctx: context('PROP-201', 'spec-writer', { removed: ['PRV-001/S1'] }), message: report(head('spec-writer', 'PROP-201') + validSpecWriterChecklist()) },
  { kind: 'ruleShown', says: 'changed, but no scenario that shows it did', ctx: context('PROP-201', 'spec-writer', { specChanged: ['INV-001'] }), message: report(head('spec-writer', 'PROP-201') + validSpecWriterChecklist()) },
  { kind: 'ledger', says: 'changed lists 1 unit the branch does not edit: PRV-001/S1', ctx: context('PROP-201', 'spec-writer', { specEdited: [] }), message: report(head('spec-writer', 'PROP-201') + 'changed: [PRV-001/S1]\n' + validSpecWriterChecklist()) },
  { kind: 'neighbours', says: 'checklist C1 is na, but spec impact reaches', ctx: context('PROP-201', 'spec-writer', { specEdited: ['PRV-001/S1'] }), message: report(head('spec-writer', 'PROP-201') + 'checklist: ' + JSON.stringify([{ item: 'C1', outcome: 'na', reason: 'none' }, { item: 'C2', outcome: 'na', reason: 'x' }, { item: 'C3', outcome: 'na', reason: 'x' }, { item: 'C4', outcome: 'na', reason: 'x' }, { item: 'C5', outcome: 'na', reason: 'x' }, { item: 'C6', outcome: 'scenarios', ids: ['PRV-001/S1'] }, { item: 'C8', outcome: 'na', reason: 'x' }])) },
  { kind: 'takenNumbers', says: 'S9 is taken by PROP-999', ctx: context('PROP-201', 'spec-writer', { takenNumbers: ['S9 is taken by PROP-999'] }), message: report(head('spec-writer', 'PROP-201') + validSpecWriterChecklist()) },
  { kind: 'mutations', says: 'names no wrong implementation for PRV-001/S4', ctx: context('PROP-201', 'tester', { newScenarios: ['PRV-001/S4'], changedPaths: ['tests/a.test.ts'] }, prior.slice(0, 1)), message: report(head('tester', 'PROP-201')) },
  { kind: 'tests', says: 'the test command was not run', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101')) },
  { kind: 'checkCommands', says: 'npm run lint fails', ctx: context('TASK-101', 'implementer'), message: report(head('implementer', 'TASK-101')), evidence: { tests: passed, checkProblems: ['npm run lint fails'] } },
];

const check = (c: Case) => {
  const pure = checkReportStructure(extractReport(c.message ?? ''), c.ctx);
  return c.evidence ? checkReportEvidence(pure, { ...c.ctx, ...c.evidence }) : checkReportEvidence(pure, c.ctx);
};
const classOf = (found: readonly Problem[] | undefined, says: string) => found?.find((p) => p.text.includes(says));

describe('PIP-037/R1 problem classes', () => {
  it.each(CASES)('$kind: "$says" has the class the table gives it', (c) => {
    const found = check(c).found;
    const problem = classOf(found, c.says);
    expect(problem, JSON.stringify(found)).toBeDefined();
    expect(problem?.kind).toBe(c.kind);
    expect(problem?.class).toBe(PROBLEM_CLASSES[c.kind]);
  });

  it('the cases cover every kind except those reported by the caller from its own evidence', () => {
    const covered = new Set(CASES.map((c) => c.kind));
    expect([...Object.keys(PROBLEM_CLASSES)].filter((k) => !covered.has(k as ProblemKind))).toEqual(['generated', 'proof', 'unavailableEvidence']);
  });

  it('classifies the kinds as pipeline.Problem.kind specifies', () => {
    const structural = Object.entries(PROBLEM_CLASSES).filter(([, c]) => c === 'structural').map(([k]) => k);
    expect.soft(new Set(structural)).toEqual(new Set(['unreadable', 'identity', 'result', 'blocker', 'cites', 'verdictOwner', 'findingShape', 'findingClass', 'verdict', 'fieldOwner', 'checklist', 'ledger', 'neighbours', 'mutations']));
    const work = Object.entries(PROBLEM_CLASSES).filter(([, c]) => c === 'work').map(([k]) => k);
    expect(new Set(work)).toEqual(new Set(['documents', 'lint', 'paths', 'protected', 'stubs', 'specChange', 'removal', 'ruleShown', 'takenNumbers', 'tests', 'checkCommands', 'generated', 'proof', 'unavailableEvidence']));
  });

  it('every problem of every case lists its text in problems, in the same order as found', () => {
    for (const c of CASES) {
      const r = check(c);
      expect(r.problems, c.kind).toEqual((r.found ?? []).map((p) => p.text));
    }
  });

  it('stops before the commands only for a structural problem', () => {
    const structural = CASES.filter((c) => PROBLEM_CLASSES[c.kind] === 'structural').map((c) => hasStructuralProblem(check(c)));
    expect(structural.every(Boolean)).toBe(true);
    // A work problem alone leaves the check to the commands.
    for (const c of CASES.filter((x) => PROBLEM_CLASSES[x.kind] === 'work' && x.kind !== 'documents')) {
      expect(hasStructuralProblem(check(c)), c.kind).toBe(false);
    }
  });

  it('keeps a path problem and a structural problem together, and a path problem and a failing test together', () => {
    const both = checkReportStructure(extractReport(report(head('implementer', 'TASK-101') + 'blockers: [{ text: conflict, cites: [TASK-101] }]')), context('TASK-101', 'implementer', { changedPaths: ['spec/x.md'] }));
    expect(both.found?.map((p) => p.kind)).toEqual(['result', 'paths']);
    expect(hasStructuralProblem(both)).toBe(true);

    const failing = { exitCode: 1, tests: [{ name: 'PRV-001/S1 Streams tokens', status: 'failed' as const }], error: null };
    const work = checkReport(report(head('implementer', 'TASK-101')), context('TASK-101', 'implementer', { changedPaths: ['spec/x.md'], tests: failing }));
    expect(work.found?.map((p) => p.kind)).toEqual(['paths', 'tests']);
    expect(hasStructuralProblem(work)).toBe(false);
  });

  it('a caller that refuses on its own evidence names the kind and keeps or drops the earlier problems', () => {
    const pure = checkReport(report(head('implementer', 'TASK-101')), context('TASK-101', 'implementer', { changedPaths: ['spec/x.md'], tests: passed }));
    const kept = refuseWith(pure, 'generated', ['run npm run build'], true);
    expect(kept.found?.map((p) => `${p.kind}:${p.class}`)).toEqual(['paths:work', 'generated:work']);
    expect(kept.problems.at(-1)).toBe('run npm run build');
    const replaced = refuseWith(pure, 'proof', ['no test of PRV-001/S1 fails before the build']);
    expect(replaced).toMatchObject({ ok: false, problems: ['no test of PRV-001/S1 fails before the build'] });
  });
});
