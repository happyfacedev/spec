import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { report } from '../helpers';
import {
  advance, build, type Built, changes, type Fx, implementation, lanesOf, nextOf, ordersOf, proposal, rec,
  records, results, start, swReport, testerReport,
} from './ticket-lanes-fixture';

describe('PIP-021 A proposal in a light lane', () => {
  it('PIP-021/S2 A tests-only proposal finishes after its tester (flaky: false)', () => checkTestsLane(false), 180_000);
  it('PIP-021/S2 A tests-only proposal finishes after its tester (flaky: true)', () => checkTestsLane(true), 180_000);

  async function checkTestsLane(flakyOnce: boolean) {
    const fx = build('lane-s2', { 'PROP-211': proposal('PROP-211', 'tests'), 'PROP-216': proposal('PROP-216', 'tests') }, { checkCommands: ['echo checked'], flakyOnce });
    const refused = await fx.spec('', 'ticket', 'start', 'PROP-216', 'spec-review');
    expect(refused.code).toBe(1);
    expect.soft(refused.stderr).toContain('spec-review is not a stage of a proposal in the tests lane: spec-writer → tester');
    // The spec-writer changes no file in the spec folder.
    await start(fx, 'PROP-211', 'spec-writer');
    const afterWriter = await advance(fx, 'PROP-211', swReport('PROP-211'));
    expect(afterWriter.problems).toEqual([]);
    expect(afterWriter.next).toBe('tester');
    // The tester's tests pass, the check command exits 0 and no SPEC-STUB line is left.
    await start(fx, 'PROP-211', 'tester');
    appendFileSync(join(fx.repo, 'tests/PRV-002.test.ts'), '// a stronger test\n');
    if (flakyOnce) writeFileSync(fx.failFlag, '');
    const afterTester = await advance(fx, 'PROP-211', testerReport('PROP-211'));
    expect(afterTester.problems).toEqual([]);
    expect.soft(afterTester).toMatchObject({ next: null, status: 'done' });
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', undefined]);
    if (flakyOnce) {
      expect(readFileSync(fx.calls, 'utf8')).toBe('xx');
      expect(records(fx, 'PROP-211').at(-1)?.flakyTests).toEqual(['PRV-002/S1 Fallback enabled']);
    } else expect(records(fx, 'PROP-211').at(-1)).not.toHaveProperty('flakyTests');
  }
});

describe('PIP-021/S5 A tests-lane tester is checked as any tester first, then against the implementer\'s checks', () => {
  const OUTSIDE = "echo 'src/app.ts:3 no-unused-vars'; exit 1";
  const ON_TESTS = "echo 'tests/PRV-002.test.ts:12 no-unused-vars'; exit 1";
  /** A tests-lane PROP-211 whose spec-writer is recorded and whose tester stage is running with a test change. */
  async function atTester(prefix: string, checkCommands?: string[]): Promise<Built> {
    const fx = build(prefix, { 'PROP-211': proposal('PROP-211', 'tests') }, { checkCommands });
    await start(fx, 'PROP-211', 'spec-writer');
    await advance(fx, 'PROP-211', swReport('PROP-211'));
    await start(fx, 'PROP-211', 'tester');
    appendFileSync(join(fx.repo, 'tests/PRV-002.test.ts'), '// a stronger test\n');
    return fx;
  }
  const afterTester = async (fx: Fx) => {
    const out = await advance(fx, 'PROP-211', testerReport('PROP-211'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', 'full']);
    expect(out.next).toBe('implementer');
  };

  it('PIP-021/S5 a failing test widens to full and a low-risk implementer finishes the ticket', async () => {
    const fx = await atTester('lane-s5-test');
    writeFileSync(fx.reportFile, results({ failing: ['PRV-002/S1'] }));
    await afterTester(fx);
    writeFileSync(fx.reportFile, results());
    await start(fx, 'PROP-211', 'implementer');
    appendFileSync(join(fx.repo, 'src/app.ts'), '// Fix fallback behaviour\n');
    expect(await advance(fx, 'PROP-211', implementation('PROP-211'))).toMatchObject({ next: null, status: 'done' });
  }, 180_000);

  it('PIP-021/S5 a check command failing on a file outside testGlobs moves the ticket to the full lane', async () => {
    const fx = await atTester('lane-s5-command', [OUTSIDE]);
    await afterTester(fx);
  }, 180_000);

  it('PIP-021/S5 a SPEC-STUB line the branch added moves the ticket to the full lane', async () => {
    const fx = await atTester('lane-s5-stub');
    appendFileSync(join(fx.repo, 'src/app.ts'), "// SPEC-STUB PROP-211: throw new Error('not yet')\n");
    await afterTester(fx);
  }, 180_000);

  it('PIP-021/S5 a lint error in the tester\'s own test file refuses the report as on any tester stage, and records no lane', async () => {
    const fx = await atTester('lane-s5-lint', [ON_TESTS]);
    const out = await fx.spec(testerReport('PROP-211'), 'ticket', 'advance', 'PROP-211', '--format', 'json');
    expect(out.stdout + out.stderr).toContain('tests/PRV-002.test.ts');
    const last = records(fx, 'PROP-211').at(-1);
    expect(last).toMatchObject({ role: 'tester', result: 'blocked' });
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', undefined]);
    // The tester runs again once the question is answered.
    expect((await fx.spec('', 'ticket', 'answer', 'PROP-211', 'Q1', 'fixed')).code).toBe(0);
    expect((await nextOf(fx, ['PROP-211']))['PROP-211']).toBe('tester');
  }, 180_000);
});

describe('PIP-021/S7 A build review finding that needs an earlier stage takes the proposal to the full order', () => {
  const light = [rec('spec-writer', { extra: ', lane: build' }), rec('spec-review'), rec('implementer', { extra: ', reviewRequired: true' })];
  const findingYaml = (flag: 'tests' | 'spec' | null) => `[{ cites: [PRV-002/S1], text: "a finding", class: C9${flag === null ? '' : `, ${flag}: true`} }]`;
  async function review(prefix: string, flag: 'tests' | 'spec' | null) {
    const fx = build(prefix, { 'PROP-215': proposal('PROP-215', 'build', light) });
    await start(fx, 'PROP-215', 'reviewer');
    const message = report(`role: reviewer\nticket: PROP-215\nresult: done\nsummary: One thing to fix\nverdict: changes\nfindings: ${findingYaml(flag)}`);
    return { fx, out: await advance(fx, 'PROP-215', message) };
  }

  it('PIP-021/S7 a finding marked tests moves the ticket to the full lane: tester, implementer, reviewer', async () => {
    const { fx, out } = await review('lane-s7-tests', 'tests');
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, 'full']);
    expect(out.next).toBe('tester');
    const rest = [...light, changes('tests', 'full')];
    const orders = await ordersOf('lane-s7-tests-orders', {
      'PROP-401': { lane: 'build', history: [...rest, rec('tester')] },
      'PROP-402': { lane: 'build', history: [...rest, rec('tester'), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'implementer', 'PROP-402': 'reviewer' });
  }, 180_000);

  it('PIP-021/S7 a finding marked spec moves the ticket to the full lane: spec-writer, then the full order', async () => {
    const { fx, out } = await review('lane-s7-spec', 'spec');
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, 'full']);
    expect(out.next).toBe('spec-writer');
    const rest = [...light, changes('spec', 'full'), rec('spec-writer')];
    const orders = await ordersOf('lane-s7-spec-orders', {
      'PROP-401': { lane: 'build', history: rest },
      'PROP-402': { lane: 'build', history: [...rest, rec('spec-review')] },
      'PROP-403': { lane: 'build', history: [...rest, rec('spec-review'), rec('tester')] },
      'PROP-404': { lane: 'build', history: [...rest, rec('spec-review'), rec('tester'), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'spec-review', 'PROP-402': 'tester', 'PROP-403': 'implementer', 'PROP-404': 'reviewer' });
  }, 180_000);

  it('PIP-021/S7 findings marked neither way: the implementer, then the reviewer, and the record has no lane', async () => {
    const { fx, out } = await review('lane-s7-neither', null);
    expect(out.problems).toEqual([]);
    expect(out.next).toBe('implementer');
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, undefined]);
    const orders = await ordersOf('lane-s7-neither-orders', {
      'PROP-401': { lane: 'build', history: [...light, changes(null, null), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'reviewer' });
  }, 180_000);
});

describe('PIP-012/S30 The rule for a proposal in a light lane', () => {
  const DOCS = 'Type proposal, docs lane: the spec changes to describe existing behaviour and always gets spec review. The tester adds passing tests only for scenarios without coverage. There is no implementer or final reviewer in this lane. If code must change, put lane: full in your report.';
  const TESTS = 'Type proposal, tests lane: only tests change. A successful tester stage finishes the ticket. If the spec or code must change, put lane: full in your report.';
  const FULL = 'Type proposal: the spec changes first; then tests are written against the new spec, and fail; then the code changes until they pass.';

  it('PIP-012/S30 The rule for a proposal in a light lane', async () => {
    const fx = build('lane-s30', {
      'PROP-210': proposal('PROP-210', 'docs'),
      'PROP-211': proposal('PROP-211', 'tests'),
      'PROP-217': proposal('PROP-217', 'docs', [rec('spec-writer', { extra: ', lane: full' })]),
      'PROP-218': proposal('PROP-218', 'tests', [rec('spec-writer', { extra: ', lane: full' })]),
    });
    const brief = async (role: string, id: string) => (await fx.spec('', 'brief', role, id)).stdout;
    for (const role of ['spec-writer', 'tester', 'reviewer']) {
      const docs = await brief(role, 'PROP-210');
      expect.soft(docs, `${role} docs`).toContain(DOCS);
      expect(docs, `${role} docs`).not.toContain(FULL);
      const tests = await brief(role, 'PROP-211');
      expect.soft(tests, `${role} tests`).toContain(TESTS);
      expect(tests, `${role} tests`).not.toContain(FULL);
    }
    // Once a record has moved either to the full lane, its rule is the proposal's rule of S4.
    for (const id of ['PROP-217', 'PROP-218']) {
      const text = await brief('tester', id);
      expect(text, id).toContain(FULL);
      expect(text, id).not.toContain('docs lane');
      expect(text, id).not.toContain('tests lane');
    }
  }, 120_000);
});
