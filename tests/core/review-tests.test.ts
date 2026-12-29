// PROP-058: a reviewer finding may ask only for tests (pipeline.ReviewFinding.tests).
// PIP-003 reads it, PIP-004 and PIP-061 check it, PIP-012 marks it in the briefs.
import { describe, expect, it } from 'vitest';
import { buildBrief } from '../../src/core/brief';
import type { Ticket } from '../../src/core/model';
import { type StageContext, checkReport, extractReport } from '../../src/core/report';
import type { HistoryEntry, Role } from '../../src/core/schemas';
import { loadFixture, report, testEdits, ticketOf, unlistedMergeTests, unlistedTests } from '../helpers';

const fx = loadFixture();
const NEEDS = 'no test checks the second rate limit';
const CODE = 'select.ts ignores the rule';
const tests = { cites: ['PRV-001/S3'], text: NEEDS, tests: true };
const code = { cites: ['PRV-001/R1'], text: CODE };

const h = (role: Role, verdict: 'approve' | 'changes' | null = null, extra: object = {}): HistoryEntry => ({ at: 't', role, result: 'done', summary: '', verdict, assumed: [], ...extra });
const prop = [h('spec-writer'), h('tester'), h('implementer')];
const changes = (findings: unknown[]) => h('reviewer', 'changes', { findings });

const reviewerMsg = (fields: string) => report(`role: reviewer\nticket: PROP-201\nresult: done\nsummary: ok\n${fields}`);

describe('PIP-003 reading a finding that asks for tests', () => {
  it('PIP-003/S14 A finding may ask only for tests', () => {
    const r = extractReport(reviewerMsg(`verdict: changes\nfindings: [{ cites: [PRV-001/S3], text: "${NEEDS}", tests: true }, { cites: [PRV-001/R1], text: "${CODE}", tests: false }]`));
    expect(r.problems).toEqual([]);
    expect(r.report?.findings[0]).toEqual({ cites: ['PRV-001/S3'], text: NEEDS, tests: true });
    expect(r.report?.findings[1]).toMatchObject({ cites: ['PRV-001/R1'], text: CODE });
    expect(r.report?.findings[1]).not.toMatchObject({ tests: true });
    const bad = extractReport(reviewerMsg('verdict: changes\nfindings: [{ cites: [PRV-001/S3], text: x, tests: "yes" }]'));
    expect(bad.problems).toHaveLength(1);
    expect(bad.problems[0]).toMatch(/^report findings[.\d]*: /);
    expect(bad.problems[0]).toContain('tests');
    // One finding may carry both marks.
    const both = extractReport(reviewerMsg('verdict: changes\nfindings: [{ cites: [PRV-001/S3], text: x, spec: true, tests: true }]'));
    expect(both.problems).toEqual([]);
    expect(both.report?.findings[0]).toMatchObject({ spec: true, tests: true });
  });
});

function check(role: Role, message: string, { id = 'PROP-201', history, ...rest }: Partial<StageContext> & { id?: string; history?: HistoryEntry[] } = {}) {
  const t = ticketOf(fx.tickets, id);
  const ctx: StageContext = {
    spec: fx.spec,
    index: fx.index,
    ticket: { ...t, data: { ...t.data, status: 'in_progress', stage: role, ...(history ? { history } : {}) } },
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
    ...rest,
  };
  return checkReport(message, ctx);
}

const clash = h('implementer', null, { result: 'reopened', conflicts: ['src/keys.ts'] });
/** The review of a merge stage: `finished` when the ticket had no stage left before it. */
const merged = (finished: boolean) => [...prop, ...(finished ? [h('reviewer', 'approve')] : []), clash, h('implementer')];
const GAP = 'an approval names a gap; give changes, or reword if it is not one';

it('PIP-004/S18 An approval that names a gap is refused, a finished ticket\'s merge review with an open finding aside', () => {
  const approve = (finished: boolean, findings: string) =>
    check('reviewer', reviewerMsg(`verdict: approve\nfindings: ${findings}`).replace('summary: ok', 'summary: A test is missing'), { history: merged(finished) }).problems;
  const open = '[{ cites: [PRV-001/S3], text: "The code does not do it", class: C7 }]';
  expect(approve(true, open)).toEqual([]);
  expect(approve(false, open)).toEqual([GAP]);
  // Without an open finding the ticket would be done, so the summary is still read.
  expect(approve(true, '[]')).toEqual([GAP]);
  expect(approve(true, '[{ cites: [PRV-001/S3], text: "Follow-up: later", class: C7 }]')).toEqual([GAP]);
});

it('PIP-005/S5 On a proposal or a bug a merge stage lists the tests it changes that did not conflict, with a reason', () => {
  for (const id of ['PROP-201', 'BUG-301']) {
    const problems = (listing = '') => check('implementer', report(`role: implementer\nticket: ${id}\nresult: done\nsummary: ok${listing}`), {
      id, history: [clash], changedPaths: ['tests/old.test.ts', 'tests/keys.test.ts'], merge: { conflicts: ['tests/keys.test.ts'], finished: false },
    }).problems;
    expect(problems(), id).toEqual([unlistedMergeTests('tests/old.test.ts')]);
    expect(problems(`\n${testEdits(['tests/old.test.ts', 'PRV-001/S1'])}`), id).toEqual([unlistedMergeTests('tests/old.test.ts')]);
    expect(problems(`\n${testEdits(['tests/old.test.ts', 'PRV-001/S1', 'main renamed a helper'])}`), id).toEqual([]);
  }
});

it('PIP-005/S5 On a proposal or a bug a merge stage that answers a review of its merge lists them without a reason', () => {
  const path = 'tests/old.test.ts';
  for (const id of ['PROP-201', 'BUG-301']) {
    const asked = [clash, h('implementer'), changes([tests])];
    const problems = (history: HistoryEntry[], listing = '') => check('implementer', report(`role: implementer\nticket: ${id}\nresult: done\nsummary: ok${listing}`), {
      id, history, changedPaths: [path], merge: { conflicts: ['tests/keys.test.ts'], finished: false },
    }).problems;
    const listed = `\n${testEdits([path, 'PRV-001/S1'])}`;
    // The same clash, and one that began anew after that review.
    for (const history of [asked, [...asked, clash]]) {
      expect.soft(problems(history), id).toEqual([unlistedTests(path)]);
      expect.soft(problems(history, listed), id).toEqual([]);
    }
    // A review of the ticket's own work, before the merge stage began, is not a review of its merge.
    expect.soft(problems([h('tester'), h('implementer'), changes([tests]), clash], listed), id).toEqual([unlistedMergeTests(path)]);
  }
});

describe('PIP-004 who may ask for tests', () => {
  it('PIP-004/S20 Only a verdict of changes asks for tests', () => {
    const f = `findings: [{ cites: [PRV-001/S3], text: "${NEEDS}", tests: true, class: C7 }]`;
    const approve = check('reviewer', reviewerMsg(`verdict: approve\n${f}`));
    expect(approve.problems).toContain('a finding marked tests: true needs verdict changes');
    const changesR = check('reviewer', reviewerMsg(`verdict: changes\n${f}`));
    expect(changesR.problems).toEqual([]);
    expect(changesR.ok).toBe(true);
    const both = check('reviewer', reviewerMsg(`verdict: changes\nfindings: [{ cites: [PRV-001/S3], text: "${NEEDS}", tests: true, spec: true, class: C7 }]`));
    expect(both.problems).toEqual([]);
    // The approval of a merge stage sends a ticket with no stage left on for its open findings (PIP-060/R5).
    for (const [mark, id] of [['tests', 'PROP-201'], ['spec', 'PROP-201'], ['tests', 'TASK-101']] as const) {
      const marked = (text: string, finished: boolean) => check('reviewer',
        reviewerMsg(`verdict: approve\nfindings: [{ cites: [PRV-001/S3], text: "${text}", ${mark}: true, class: C7 }]`).replace('PROP-201', id), { id, history: merged(finished) }).problems;
      expect(marked(NEEDS, true), mark).toEqual([]);
      expect(marked(NEEDS, false), mark).toEqual([`a finding marked ${mark}: true needs verdict changes`]);
      expect(marked(`Follow-up: ${NEEDS}`, true), mark).toEqual([`a finding marked ${mark}: true needs verdict changes`]);
    }
    const other = check('implementer', report(`role: implementer\nticket: PROP-201\nresult: done\nsummary: ok\n${f}`));
    expect(other.problems).toContain('only the reviewer and the spec review set verdict and findings');
  });
});

it('PIP-061/S8 A finding that asks for a test names its scenario', () => {
  const asked = (cites: string) => check('reviewer', reviewerMsg(`verdict: changes\nfindings: [{ cites: [${cites}], text: "${NEEDS}", tests: true, class: C7 }]`));
  expect(asked('PRV-002/R1').problems).toEqual(['a finding marked tests: true cites no scenario; cite the scenario whose test is missing or weak']);
  expect(asked('PRV-002/R1, PRV-002/S4').problems).toEqual([]);
});

describe('PIP-012 the tests mark rides in the briefs', () => {
  const withHistory = (history: HistoryEntry[]) => {
    const t = ticketOf(fx.tickets, 'PROP-201');
    const ticket: Ticket = { ...t, data: { ...t.data, status: 'open', stage: null, history } };
    return { ...fx, tickets: { ...fx.tickets, tickets: fx.tickets.tickets.map((x) => (x.id === 'PROP-201' ? ticket : x)) } };
  };
  const groupsOf = (text: string) => text.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));

  it('PIP-012/S19 A finding that asks for tests is marked in the tester\'s brief', () => {
    const asked = withHistory([...prop, changes([tests, code])]);
    const text = buildBrief({ ...asked, role: 'tester', id: 'PROP-201' });
    expect(groupsOf(text)[1]).toBe('Review findings');
    expect(text).toContain(`## Review findings\n- PRV-001/S3 (needs tests): ${NEEDS}\n- PRV-001/R1: ${CODE}`);
    // The implementer's brief holds the same group once the tester's stage is done.
    const after = withHistory([...prop, changes([tests, code]), h('tester')]);
    expect(buildBrief({ ...after, role: 'implementer', id: 'PROP-201' })).toContain(`## Review findings\n- PRV-001/S3 (needs tests): ${NEEDS}\n- PRV-001/R1: ${CODE}`);
    // A finding with both marks.
    const both = withHistory([...prop, changes([{ cites: ['PRV-001/S3'], text: 'both', spec: true, tests: true }])]);
    expect(buildBrief({ ...both, role: 'tester', id: 'PROP-201' })).toContain('- PRV-001/S3 (gap in the spec) (needs tests): both');
  });
});
