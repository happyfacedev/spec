import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { report } from '../helpers';
import {
  advance, approval, build, type Built, implementation, lanesOf, nextOf, ordersOf, proposal, rec, records,
  reviewerApproval, start, swReport, testerReport,
} from './ticket-lanes-fixture';

describe('PIP-001/S34 A proposal with no lane takes the same route as the full lane', () => {
  it('PIP-001/S34 A proposal with no lane, or the full lane, runs every stage', async () => {
    for (const [id, lane] of [['PROP-213', null], ['PROP-214', 'full']] as const) {
      const fx = build(`lane-s34-${id}`, { [id]: proposal(id, lane).replace('touches: [PRV-002]', 'touches: [PRV-001, PRV-002]') });
      const nexts: (string | null)[] = [];
      await start(fx, id, 'spec-writer');
      nexts.push((await advance(fx, id, swReport(id))).next);
      await start(fx, id, 'spec-review');
      nexts.push((await advance(fx, id, approval(id))).next);
      await start(fx, id, 'tester');
      nexts.push((await advance(fx, id, testerReport(id))).next);
      await start(fx, id, 'implementer');
      appendFileSync(join(fx.repo, 'src/app.ts'), '// the code\n');
      nexts.push((await advance(fx, id, report(`role: implementer\nticket: ${id}\nresult: done\nsummary: The code`))).next);
      expect(nexts, id).toEqual(['spec-review', 'tester', 'implementer', 'reviewer']);
      await start(fx, id, 'reviewer');
      const last = await advance(fx, id, reviewerApproval(id));
      expect(last).toMatchObject({ next: null, status: 'done' });
      expect(records(fx, id).map((r) => r.role), id).toEqual(['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']);
      expect(lanesOf(fx, id).every((l) => l === undefined), `${id} records no lane`).toBe(true);
    }
  }, 300_000);
});

describe('PIP-021/S4 A tests-lane spec-writer that changes the spec sends the proposal to the spec review', () => {
  it('PIP-021/S4 A tests-lane spec-writer that changes the spec sends the proposal to the spec review', async () => {
    const fx = build('lane-s4', { 'PROP-211': proposal('PROP-211', 'tests') });
    await start(fx, 'PROP-211', 'spec-writer');
    appendFileSync(join(fx.repo, 'spec/core/overview.md'), '\nA sentence the spec-writer added.\n');
    const out = await advance(fx, 'PROP-211', swReport('PROP-211'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-211')).toEqual(['full']);
    expect(out.next).toBe('spec-review');
    await start(fx, 'PROP-211', 'spec-review');
    expect((await advance(fx, 'PROP-211', approval('PROP-211'))).next).toBe('tester');
    await start(fx, 'PROP-211', 'tester');
    expect((await advance(fx, 'PROP-211', testerReport('PROP-211'))).next).toBe('implementer');
    await start(fx, 'PROP-211', 'implementer');
    appendFileSync(join(fx.repo, 'src/app.ts'), '// A single-feature fallback change\n');
    expect(await advance(fx, 'PROP-211', implementation('PROP-211'))).toMatchObject({ next: null, status: 'done' });
  }, 180_000);
});

describe('PIP-021/S6 Any stage can move its ticket to the full lane, and none can make it lighter', () => {
  const docsSw = rec('spec-writer', { extra: ', lane: docs' });

  it('PIP-021/S6 a spec review that approves with lane full moves a docs ticket to the full lane', async () => {
    const fx = build('lane-s6', { 'PROP-210': proposal('PROP-210', 'docs', [docsSw]) });
    await start(fx, 'PROP-210', 'spec-review');
    const out = await advance(fx, 'PROP-210', approval('PROP-210', '\nlane: full'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-210')).toEqual(['docs', 'full']);
    expect(out.next).toBe('tester');
  }, 120_000);

  it('PIP-021/S6 a report with lane docs is refused with a problem starting "report lane: "', async () => {
    const fx = build('lane-s6-lighter', { 'PROP-210': proposal('PROP-210', 'docs', [docsSw]) });
    await start(fx, 'PROP-210', 'spec-review');
    const out = await fx.spec(approval('PROP-210', '\nlane: docs'), 'check-report', 'spec-review', 'PROP-210', '--format', 'json');
    const check = JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
    expect(check.ok).toBe(false);
    expect(check.problems.some((p) => p.startsWith('report lane: '))).toBe(true);
  }, 120_000);

  it('PIP-021/S6 on a proposal in the full lane, a report with lane full changes no stage', async () => {
    const fx = build('lane-s6-full', { 'PROP-213': proposal('PROP-213', null, [rec('spec-writer')]) });
    await start(fx, 'PROP-213', 'spec-review');
    const out = await advance(fx, 'PROP-213', approval('PROP-213', '\nlane: full'));
    expect(out.problems).toEqual([]);
    expect(out.next).toBe('tester');
    expect(lanesOf(fx, 'PROP-213')).toEqual([undefined, undefined]);
  }, 120_000);
});

describe('PIP-021/S8 The lane is fixed once the first stage is recorded', () => {
  it('PIP-021/S8 The lane is fixed once the first stage is recorded', async () => {
    const fx = build('lane-s8', { 'PROP-212': proposal('PROP-212', null) });
    const file = join(fx.repo, 'tickets/PROP-212.md');
    const refuse = async (role: string) => {
      const out = await fx.spec('', 'ticket', 'start', 'PROP-212', role);
      expect(out.code).toBe(1);
      return out.stderr;
    };
    // A done spec-writer that changed the spec has no lane on its record; the ticket's lane is then set to "tests".
    writeFileSync(file, proposal('PROP-212', 'tests', [rec('spec-writer')]));
    expect(await refuse('tester')).toContain('the next stage of PROP-212 is spec-review, not tester');
    // With the lane set to "docs" after the spec review approved, the next stage is the tester, not the reviewer.
    writeFileSync(file, proposal('PROP-212', 'docs', [rec('spec-writer'), rec('spec-review')]));
    expect(await refuse('reviewer')).toContain('the next stage of PROP-212 is tester, not reviewer');
    // A history recorded before lanes existed, in a ticket with no lane key, runs the full order.
    writeFileSync(file, proposal('PROP-212', null, [rec('spec-writer'), rec('spec-review')]));
    expect(await refuse('reviewer')).toContain('the next stage of PROP-212 is tester, not reviewer');
    // A first record with lane docs runs the docs lane though the ticket's lane is later set to "full" or "tests".
    const docs = [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { extra: ', uncoveredScenarios: [PRV-002/S2]' })];
    const later = await ordersOf('lane-s8-later', {
      'PROP-401': { lane: 'full', history: docs },
      'PROP-402': { lane: 'tests', history: docs },
      'PROP-403': { lane: null, history: docs },
    });
    expect(later).toEqual({ 'PROP-401': 'tester', 'PROP-402': 'tester', 'PROP-403': 'tester' });
  }, 180_000);

  it('PIP-021/S8 an edit of the lane while the first stage is running is the lane the first record keeps, and the guards use it', async () => {
    /** A docs-lane PROP-210 whose spec-writer stage is running, its lane edited to `edited`; `change` is made to the tree before the report. */
    async function firstStage(prefix: string, edited: string, change?: (fx: Built) => void) {
      const fx = build(prefix, { 'PROP-210': proposal('PROP-210', 'docs') });
      await start(fx, 'PROP-210', 'spec-writer');
      const file = join(fx.repo, 'tickets/PROP-210.md');
      const text = readFileSync(file, 'utf8');
      expect(text).toContain('lane: docs');
      writeFileSync(file, text.replace('lane: docs', `lane: ${edited}`));
      change?.(fx);
      const out = await advance(fx, 'PROP-210', swReport('PROP-210'));
      expect(out.problems).toEqual([]);
      return { fx, out };
    }
    // Edited to tests, with no spec file changed: the first record keeps tests and the tester runs next.
    const toTests = await firstStage('lane-s8-edit-tests', 'tests');
    expect(lanesOf(toTests.fx, 'PROP-210')).toEqual(['tests']);
    expect(toTests.out.next).toBe('tester');
    // Edited to tests, with a spec file changed: the tests-lane guard of the lane the record keeps moves it to the full lane.
    const changed = await firstStage('lane-s8-edit-guard', 'tests', (fx) => { appendFileSync(join(fx.repo, 'spec/core/overview.md'), '\nA sentence the spec-writer added.\n'); });
    expect(lanesOf(changed.fx, 'PROP-210')).toEqual(['full']);
    expect(changed.out.next).toBe('spec-review');
    // Edited to full: no light lane is kept, and the first record has no lane.
    const toFull = await firstStage('lane-s8-edit-full', 'full');
    expect(lanesOf(toFull.fx, 'PROP-210')).toEqual([undefined]);
    expect(toFull.out.next).toBe('spec-review');
    // Once recorded, the lane is the record's: a later edit changes nothing.
    const file = join(toTests.fx.repo, 'tickets/PROP-210.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('lane: tests', 'lane: docs'));
    expect((await nextOf(toTests.fx, ['PROP-210']))['PROP-210']).toBe('tester');
  }, 300_000);
});

describe('PIP-020/S7 A proposal in a light lane', () => {
  it('PIP-020/S7 A proposal that finished on a legacy light route', async () => {
    const fx = build('lane-stats', {
      'PROP-210': proposal('PROP-210', 'docs', [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review'), rec('reviewer', { verdict: 'approve' })]),
      'PROP-211': proposal('PROP-211', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester'), rec('reviewer', { verdict: 'approve' })]),
      'PROP-212': proposal('PROP-212', 'docs', [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { verdict: 'changes' }), rec('spec-writer', { extra: ', lane: full' })]),
    });
    const json = await fx.spec('', 'stats', 'PROP-210', 'PROP-211', 'PROP-212', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; minimum: number }[] };
    expect(stats.tickets.map((t) => [t.id, t.minimum])).toEqual([['PROP-210', 3], ['PROP-211', 3], ['PROP-212', 5]]);
    const text = await fx.spec('', 'stats', 'PROP-210', 'PROP-211', 'PROP-212');
    const row = (id: string) => (text.stdout.split('\n').find((l) => l.startsWith(id)) ?? '').trim().split(/\s{2,}/).slice(0, 2);
    expect(row('PROP-210')).toEqual(['PROP-210', '3/3']);
    expect(row('PROP-211')).toEqual(['PROP-211', '3/3']);
  }, 120_000);

  it('PIP-020/S7 a tests-lane proposal that left its lane at the tester has the minimum 5, not the legacy 4', async () => {
    const fx = build('lane-stats-widened', {
      'PROP-219': proposal('PROP-219', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester', { extra: ', lane: full' })]),
    });
    const json = await fx.spec('', 'stats', 'PROP-219', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; stages: number; minimum: number }[] };
    expect(stats.tickets.map((t) => [t.id, t.stages, t.minimum])).toEqual([['PROP-219', 2, 5]]);
    const text = await fx.spec('', 'stats', 'PROP-219');
    const row = (text.stdout.split('\n').find((l) => l.startsWith('PROP-219')) ?? '').trim().split(/\s{2,}/).slice(0, 2);
    expect(row).toEqual(['PROP-219', '2/5']);
  }, 120_000);

  it('PIP-020/S19 A completed short route measures only the stages it needed', async () => {
    const task = proposal('TASK-120', null, [rec('implementer', { extra: ', reviewRequired: false' })]).replace('type: proposal', 'type: task');
    const done = (source: string) => source.replace('status: open', 'status: done');
    const fx = build('lane-stats-short', {
      'PROP-220': done(proposal('PROP-220', 'docs', [
        rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { extra: ', uncoveredScenarios: []' }),
      ])),
      'PROP-221': done(proposal('PROP-221', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester')])),
      'TASK-120': done(task),
    });
    const ids = ['PROP-220', 'PROP-221', 'TASK-120'];
    const json = await fx.spec('', 'stats', ...ids, '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; minimum: number }[] };
    expect.soft(stats.tickets.map(({ id, minimum }) => [id, minimum])).toEqual([['PROP-220', 2], ['PROP-221', 2], ['TASK-120', 1]]);
    const text = await fx.spec('', 'stats', ...ids);
    expect.soft(text.stdout).toMatch(/^PROP-220\s+2\/2\b/m);
    expect.soft(text.stdout).toMatch(/^PROP-221\s+2\/2\b/m);
    expect.soft(text.stdout).toMatch(/^TASK-120\s+1\/1\b/m);
  }, 120_000);
});
