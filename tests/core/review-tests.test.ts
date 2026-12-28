// PROP-058: a reviewer finding may ask only for tests (pipeline.ReviewFinding.tests).
// PIP-003 reads it, PIP-004 and PIP-061 check it, PIP-012 marks it in the briefs.
import { describe, expect, it } from 'vitest';
import { buildBrief } from '../../src/core/brief';
import type { Ticket } from '../../src/core/model';
import { type StageContext, checkReport, extractReport } from '../../src/core/report';
import type { HistoryEntry, Role } from '../../src/core/schemas';
import { loadFixture, report, ticketOf } from '../helpers';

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

function check(role: Role, message: string) {
  const t = ticketOf(fx.tickets, 'PROP-201');
  const ctx: StageContext = {
    spec: fx.spec,
    index: fx.index,
    ticket: { ...t, data: { ...t.data, status: 'in_progress', stage: role } },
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
  };
  return checkReport(message, ctx);
}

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
