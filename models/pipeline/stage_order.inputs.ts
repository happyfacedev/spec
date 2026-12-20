import { parseSpec } from '../../src/core/parse/spec';
import { CASE_ITEMS, type Lane, type Report, type Role, type TicketFrontmatter, type TicketType } from '../../src/core/schemas';
import { sourceFromText } from '../../src/core/source';
import type { Ticket } from '../../src/core/model';
import type { StageContext } from '../../src/core/report';
import type { TestRun } from '../../src/core/test-report';
import { buildIndex } from '../../src/core/units';
import { isBuildStage, isHandoff } from '../../src/core/pipeline';
import type { Action } from '../explore';
import type { Check, Intake, Invalid, Message } from './stage_order.faults';

export const feature = 'EXP-001';
export const documented = 'EXP-001/S1';
export const undocumented = 'EXP-001/S2';
export const absent = 'EXP-001/S99';
export const rule = 'EXP-001/R1';
export const invariant = 'INV-001';
export const at = '2026-12-15T00:00:00.000Z';

const spec = parseSpec([
  sourceFromText('modules/example/_module.md', '---\nid: example\nprefix: EXP\ndomain: example\nstatus: active\n---\n# Example\n'),
  sourceFromText('core/invariants.md', '# Invariants\n\n### INV-001: Nothing leaks\nApplies to: example.Thing.secret\nA secret never leaves.\n'),
  sourceFromText('modules/example/features/EXP-001-example.md', `---
id: ${feature}
title: Example
module: example
status: active
---

## Intent
Expose independent scenario names to admissions.

## Behaviour
### S1: Existing behaviour
Given an example
When it is read
Then it can be seen (R1)

### S2: Changed behaviour
Given a second example
When it is read
Then it can be seen

## Rules
- R1: The example can be seen.
`),
]);
const index = buildIndex(spec);
for (const id of [feature, documented, undocumented]) {
  if (!index.byId.has(id)) throw new Error(`Missing fixture unit ${id}`);
}

export interface State {
  readonly data: TicketFrontmatter;
  readonly evidence: 'existing' | 'delta';
  readonly refusals: number;
}

export type Evidence = 'green' | 'red' | 'missing' | 'bad-proof' | 'stub';
export type Input =
  | { kind: 'report'; report: Report; evidence: Evidence; record?: Recording; case?: string; maxHandoffs?: number }
  | Check
  | Message
  | Intake
  | Invalid
  | { kind: 'answer'; question: string; back?: Role }
  | { kind: 'merge-refused' }
  | { kind: 'edit-lane'; lane: Lane };

/** What the CLI knows about a recorded stage that the report alone does not say (planAdvance's inputs). */
export interface Recording {
  /** Units the ticket already lists as changed when the stage is recorded. */
  readonly prior?: readonly string[];
  readonly specChanged?: readonly string[];
  readonly retired?: readonly string[];
  readonly stash?: string | null;
  readonly flakyTests?: readonly string[];
  readonly model?: string;
  readonly brief?: { readonly tokens: number; readonly budget: number };
}

export function initial(type: TicketType, lane?: Lane, evidence: State['evidence'] = 'existing'): State {
  const id = { proposal: 'PROP-001', bug: 'BUG-001', task: 'TASK-001' }[type];
  return { evidence, refusals: 0, data: {
    id, type, title: 'Stage-order exploration', status: 'open', stage: null,
    ...(lane === undefined ? {} : { lane }),
    touches: type === 'bug' ? [] : [feature], violates: type === 'bug' ? [undocumented] : [],
    changed: [], depends_on: [], questions: [], history: [],
  } };
}

export function asTicket(data: TicketFrontmatter): Ticket {
  const file = 'tickets/' + data.id + '.md';
  return { id: data.id, data, file, line: 1, body: '', text: '', lineOf: () => 1,
    questions: data.questions.map((question) => ({ ...question, owner: data.id, file, line: 1 })) };
}

export const scenarios = [documented, undocumented];

export function testRun(red: boolean): TestRun {
  return { exitCode: red ? 1 : 0, error: null, tests: scenarios.map((scenario) => ({
    name: scenario + ' fixture',
    ...(red && scenario === undocumented
      ? { status: 'failed' as const, failureKind: 'assertion' as const }
      : { status: 'passed' as const }),
  })) };
}

export function context(state: State, ticket: Ticket, role: Role, evidence: Evidence): StageContext {
  const delta = state.evidence === 'delta' ? scenarios : [];
  return {
    spec, index, ticket, role, changedPaths: [], specPrefix: 'spec', ticketsPrefix: 'tickets',
    codeGlobs: ['src/**'], testGlobs: ['tests/**'], protectedGlobs: ['protected/**'], lint: [],
    tests: evidence === 'missing' ? { exitCode: null, tests: [], error: 'no fixture results' } : testRun(evidence === 'red'),
    newScenarios: delta, changedScenarios: [], removed: [], unretired: [], specChanged: delta,
    codeChanges: [], stubsLeft: evidence === 'stub' ? ['src/fixture.ts'] : [],
  };
}

export const proofRun = (evidence: Evidence): TestRun => testRun(evidence !== 'bad-proof');

export const checklist: Report['checklist'] = CASE_ITEMS.map((item) => ({
  item, outcome: 'na', ids: [], reason: 'Unrelated to this example.',
}));
export const mutation = (scenario: string) => ({ scenario, wrong: 'Ignore the changed input.' });
export const finding = (citation = undocumented, marks: { spec?: true; tests?: true } = {}): Report['findings'][number] => ({
  cites: [citation], text: 'Correct the example.', class: 'C7', ...marks,
});
export const blocker = { text: 'A person must resolve this blocker.', cites: [undocumented] };
export const testBlocker = { text: 'The test expects the wrong result.', cites: [undocumented], tests: true };

export function* reports(state: State, role: Role): Iterable<Action<Input>> {
  const { data } = state;
  function action(label: string, fields: Partial<Report>, evidence: Evidence = 'green', maxHandoffs?: number): Action<Input> {
    return { label: role + ' ' + label, input: { kind: 'report', evidence, ...(maxHandoffs === undefined ? {} : { maxHandoffs }), report: {
      role, ticket: data.id, result: 'done', summary: '  Stage   recorded.  ',
      changed: [], assumed: [], blockers: [], verdict: null, findings: [], ...fields,
    } } };
  }
  const done: Partial<Report> = {};
  if (role === 'spec-writer') done.checklist = checklist;
  if (role === 'tester' && data.type === 'bug') done.mutations = [mutation(undocumented)];
  if (role === 'tester' && state.evidence === 'delta') done.mutations = scenarios.map(mutation);
  if (role === 'implementer' && state.evidence === 'delta' && isBuildStage(data, role)) done.mutations = scenarios.map(mutation);

  if (role === 'spec-review' || role === 'reviewer') {
    yield action('approve', { verdict: 'approve' });
    yield action('approve full', { verdict: 'approve', lane: 'full' });
    yield action('changes', { verdict: 'changes', findings: [finding()] });
    yield action('changes full', { verdict: 'changes', findings: [finding()], lane: 'full' });
    yield action('no verdict', {});
    yield action('blocked approve', { result: 'blocked', blockers: [blocker], verdict: 'approve' });
    yield action('blocked approve full', { result: 'blocked', blockers: [blocker], verdict: 'approve', lane: 'full' });
    yield action('blocked changes', { result: 'blocked', blockers: [blocker], verdict: 'changes', findings: [finding()] });
    yield action('blocked changes full', { result: 'blocked', blockers: [blocker], verdict: 'changes', findings: [finding()], lane: 'full' });
    if (role === 'reviewer') {
      yield action('changes spec', { verdict: 'changes', findings: [finding(undocumented, { spec: true })] });
      yield action('changes tests', { verdict: 'changes', findings: [finding(undocumented, { tests: true })] });
      yield action('changes both', { verdict: 'changes', findings: [finding(undocumented, { spec: true, tests: true })] });
      yield action('changes mixed', { verdict: 'changes', findings: [finding(undocumented, { tests: true }), finding(documented, { spec: true })] });
      yield action('changes plain tests', { verdict: 'changes', findings: [finding(), finding(undocumented, { tests: true })] });
      yield action('changes tests plain', { verdict: 'changes', findings: [finding(undocumented, { tests: true }), finding()] });
      yield action('changes plain spec', { verdict: 'changes', findings: [finding(), finding(undocumented, { spec: true })] });
      yield action('changes cites both', { verdict: 'changes', findings: [{ ...finding(), cites: [undocumented, documented] }] });
      yield action('changes cites document', { verdict: 'changes', findings: [finding(documented)] });
      yield action('changes tests cites document', { verdict: 'changes', findings: [finding(documented, { tests: true }), finding()] });
      yield action('changes cites absent', { verdict: 'changes', findings: [finding(absent)] });
      yield action('approve marked', { verdict: 'approve', findings: [finding(undocumented, { tests: true })] });
      yield action('approve gap', { verdict: 'approve', summary: 'A test is Missing.' });
      yield action('approve follow-up', { verdict: 'approve', findings: [{ ...finding(), text: ' Follow-up: Missing wording.' }] });
    }
  } else {
    const normal = role === 'tester' && (data.type === 'bug' || state.evidence === 'delta') ? 'red' : 'green';
    yield action('done', done, normal);
    yield action('done full', { ...done, lane: 'full' }, normal);
    if (role === 'spec-writer' && state.evidence === 'delta') yield action('done documents', { ...done, documents: [documented] });
    if (role === 'tester') {
      if (normal === 'red') yield action('done green', done);
      if (normal === 'green') yield action('done red', done, 'red');
      yield action('done stubs left', done, 'stub');
      if (state.evidence === 'delta') {
        yield action('done documents', { ...done, documents: [documented] }, 'red');
        yield action('done documents bad proof', { ...done, documents: [documented] }, 'bad-proof');
      }
    }
    if (role === 'implementer') {
      const testsOnly: Partial<Report> = { result: 'blocked', blockers: [testBlocker] };
      if (data.history.filter(isHandoff).length === 2) {
        // The existing probe uses the ordinary label for the two-hand-off policy at its boundary.
        yield action('blocked tests', testsOnly, 'green', 2);
        yield action('blocked tests with default limit', testsOnly);
      } else {
        yield action('blocked tests', testsOnly);
      }
      yield action('blocked tests full', { result: 'blocked', blockers: [testBlocker], lane: 'full' });
      yield action('blocked tests stub', { result: 'blocked', blockers: [testBlocker] }, 'stub');
      yield action('blocked tests stub padded', { result: 'blocked', blockers: [{ ...testBlocker, text: '  The test expects the wrong result  ' }] }, 'stub');
      yield action('blocked tests stub padded stop', { result: 'blocked', blockers: [{ ...testBlocker, text: '  The test is wrong!  ' }] }, 'stub');
      yield action('blocked mixed', { result: 'blocked', blockers: [testBlocker, blocker] });
      yield action('blocked tests external', { result: 'blocked', blockers: [{ ...testBlocker, external: true }] });
      yield action('done full missing evidence', { lane: 'full' }, 'missing');
      yield action('done mutation', { mutations: [mutation(undocumented)] });
    }
    if (role === 'tester' || role === 'implementer') yield action('done missing evidence', done, 'missing');
  }
  yield action('blocked', { result: 'blocked', blockers: [blocker] });
  yield action('blocked full', { result: 'blocked', blockers: [blocker], lane: 'full' });
  yield action('blocked without blocker', { result: 'blocked' });
}
