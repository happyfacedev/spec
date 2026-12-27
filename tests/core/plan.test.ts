import { describe, expect, it } from 'vitest';
import { dependencies, gateTicket } from '../../src/core/gate';
import { lintSpec } from '../../src/core/lint';
import type { TicketSet } from '../../src/core/model';
import { buildPlan, conflict, footprint, renderPlan } from '../../src/core/plan';
import { buildQueue } from '../../src/core/queue';
import { loadFixture, syntheticTicket, ticketOf } from '../helpers';
import { expectedChatMiniPlan } from './expected-chat-mini-plan';
import { fixtureStartOf } from './plan-start-evidence';

const fx = loadFixture();
const none = dependencies(fx.tickets.tickets, new Set(), new Set());
const print = (id: string) => footprint(fx.spec, fx.index, ticketOf(fx.tickets, id));
/** The proposals with a recorded spec-writer stage: their reach is then what their touches say (TKT-011/R9). */
const specced = (set: TicketSet, ...ids: string[]): TicketSet => ({
  ...set,
  tickets: set.tickets.map((x) => (ids.includes(x.id) ? { ...x, data: { ...x.data, history: [{ at: '2026-10-27T12:00:00.000Z', role: 'spec-writer' as const, result: 'done' as const, summary: 'spec', verdict: null, assumed: [] }] } } : x)),
});
const printAfterSpec = (id: string) => footprint(fx.spec, fx.index, ticketOf(specced(fx.tickets, id), id));
const withTouches = (set: TicketSet, touches: Record<string, string[]>): TicketSet => ({
  ...set,
  tickets: set.tickets.map((ticket) => ({
    ...ticket, data: { ...ticket.data, touches: touches[ticket.id] ?? ticket.data.touches },
  })),
});

describe('ticket conflicts', () => {
  it('TKT-011/S1 The whole plan: reach does not establish a conflict', () => {
    expect.soft(conflict(print('PROP-201'), print('BUG-301'))).toBeNull();
    expect.soft(conflict(print('PROP-202'), print('PROP-201'))).toBeNull();
  });

  it('bugs and tasks change no spec, so two of them on the same feature may run together', () => {
    expect(conflict(print('BUG-301'), print('TASK-103'))).toBeNull();
    expect(conflict(print('TASK-101'), print('TASK-103'))).toBeNull();
  });

  it('a proposal that changes no shared unit reaches no other feature, once its spec stage is recorded', () => {
    expect(conflict(printAfterSpec('PROP-205'), print('BUG-301'))).toBeNull();
    // Before it, its footprint is what it touches (TKT-011/R9): the contracts its features read or write widen nothing.
    expect(conflict(print('PROP-205'), print('BUG-301'))).toBeNull();
    expect(conflict(print('BUG-301'), print('PROP-205'))).toBeNull();
  });

  it('explicit depends_on always conflicts', () => {
    const a = syntheticTicket('id: TASK-901\ntype: task\ntitle: A\nstatus: open\ntouches: [CNV-003]\ndepends_on: [TASK-902]');
    const b = syntheticTicket('id: TASK-902\ntype: task\ntitle: B\nstatus: open\ntouches: [SET-002]');
    expect(conflict(footprint(fx.spec, fx.index, a), footprint(fx.spec, fx.index, b))).toBe('TASK-901 depends on TASK-902');
  });
});

describe('plan', () => {
  it('TKT-011/S1 The whole plan: waves and waits', () => {
    const p = buildPlan(fx.spec, fx.index, fx.tickets, none);
    expect(p.now.map((e) => e.id)).toEqual(['BUG-301', 'PROP-201', 'PROP-202', 'PROP-205', 'TASK-101', 'TASK-102', 'TASK-103']);
    for (const entry of p.now) expect(entry).toMatchObject({ wave: 1, after: [] });
    expect(p.later).toEqual([]);
    expect(p.blocked.map((b) => b.id)).toEqual(['BUG-302', 'PROP-206']);
    expect(renderPlan(p)).toBe(expectedChatMiniPlan);
  });

  it('TKT-011/S8 The order asked decides which unstarted ticket gets the note', () => {
    expect(buildPlan(fx.spec, fx.index, specced(fx.tickets, 'PROP-205'), none, ['BUG-301', 'PROP-205', 'TASK-103']).now.map((e) => e.id)).toEqual(['BUG-301', 'PROP-205', 'TASK-103']);
    const set = withTouches(fx.tickets, { 'PROP-201': ['INV-001'], 'BUG-301': ['INV-001'] });
    const p = buildPlan(fx.spec, fx.index, set, none, ['PROP-201', 'BUG-301']);
    expect(p.later).toEqual([]);
    expect(p.now.map(({ id, wave, after }) => [id, wave, after])).toEqual([['BUG-301', 1, []], ['PROP-201', 1, []]]);
    expect(p.now.find(({ id }) => id === 'PROP-201')).not.toHaveProperty('notes');
    expect(p.now.find(({ id }) => id === 'BUG-301')).toHaveProperty('notes', [{ id: 'PROP-201', reason: 'both name INV-001' }]);
  });

  const runningSet = (id: string, ...recorded: string[]): TicketSet => ({
    ...fx.tickets,
    tickets: specced(fx.tickets, ...recorded).tickets.map((x) => {
      // A recorded proposal has passed spec review and is at tester, a file-changing stage.
      const data = recorded.includes(x.id) ? {
        ...x.data,
        history: [...x.data.history, {
          at: '2026-10-27T13:00:00.000Z', role: 'spec-review' as const, result: 'done' as const,
          summary: 'reviewed', verdict: 'approve' as const, assumed: [],
        }],
      } : x.data;
      return { ...x, data: x.id === id ? { ...data, status: 'in_progress', stage: 'tester' } : data };
    }),
  });

  it('TKT-011/S10 A running ticket gives notes and holds nothing', () => {
    const set = runningSet('PROP-201', 'PROP-201');
    const p = buildPlan(fx.spec, fx.index, set, none, ['BUG-301', 'PROP-205'], fixtureStartOf,
      ({ id }) => (id === 'PROP-201' ? { units: ['PRV-002', 'CNV-001'], added: new Set() } : null),
    );
    expect(p.running.map((e) => [e.id, e.stage])).toEqual([['PROP-201', 'tester']]);
    expect(p.later).toEqual([]);
    expect(p.now).toMatchObject([
      { id: 'BUG-301', wave: 1, after: [], notes: [{ id: 'PROP-201', reason: 'both change PRV-002' }] },
      { id: 'PROP-205', wave: 1, after: [], notes: [{ id: 'PROP-201', reason: 'both change CNV-001' }] },
    ]);
  });
});

describe('a ticket that waits for a person is listed once (TKT-011/R7)', () => {
  const bug = syntheticTicket('id: BUG-950\ntype: bug\ntitle: Waits\nstatus: open\ntouches: [INV-001]\nviolates: [PRV-002/S3]\ndepends_on: [PROP-206]');
  const task = syntheticTicket('id: TASK-961\ntype: task\ntitle: After PROP-201\nstatus: open\ntouches: [CNV-003]\ndepends_on: [PROP-201]');
  const set = withTouches({ tickets: [bug, task, ...fx.tickets.tickets], findings: [] }, { 'PROP-201': ['INV-001'] });
  const p = buildPlan(fx.spec, fx.index, set, dependencies(set.tickets, new Set(), new Set()));
  it('TKT-011/S19 A ticket in conflict with one that waits for a person', () => {
    expect(p.blocked.find((b) => b.id === 'BUG-950')?.reason).toBe('waits for PROP-206, which needs a person');
    const ready = p.now.find(({ id }) => id === 'PROP-201');
    expect(ready).toMatchObject({ wave: 1, after: [] });
    expect(ready).not.toHaveProperty('notes');
    expect(p.later.find(({ id }) => id === 'TASK-961')).toMatchObject({
      wave: 2, after: [{ id: 'PROP-201', reason: 'TASK-961 depends on PROP-201' }],
    });
  });
});

describe('depends_on', () => {
  const dep = syntheticTicket('id: TASK-901\ntype: task\ntitle: After BUG-301\nstatus: open\ntouches: [CNV-003]\ndepends_on: [BUG-301]');
  const set: TicketSet = { tickets: [...fx.tickets.tickets, dep], findings: [] };

  it('the gate waits until the dependency is done and its branch merged', () => {
    const gate = (d: ReturnType<typeof dependencies>) => gateTicket(fx.spec, fx.index, dep.id, dep, [], d).blockers;
    expect(gate(dependencies(set.tickets, new Set(), new Set()))).toEqual([{ kind: 'dependency', id: 'BUG-301', text: 'waits for BUG-301, which is open' }]);
    const done = set.tickets.map((t) => (t.id === 'BUG-301' ? { ...t, data: { ...t.data, status: 'done' as const } } : t));
    expect(gate(dependencies(done, new Set(['BUG-301']), new Set()))[0]?.text).toMatch(/done, but ticket\/BUG-301 is not merged/);
    expect(gate(dependencies(done, new Set(['BUG-301']), new Set(['BUG-301'])))).toEqual([]);
  });

  it('the queue shows a ticket that only waits as Waiting, not Blocked', () => {
    const q = buildQueue(fx.spec, fx.index, set, dependencies(set.tickets, new Set(), new Set()));
    expect(q.waiting.map((e) => e.id)).toEqual(['TASK-901']);
    expect(q.blocked.map((e) => e.id)).not.toContain('TASK-901');
  });

  it('lint: unknown tickets, itself, and cycles', () => {
    const a = syntheticTicket('id: TASK-911\ntype: task\ntitle: A\nstatus: open\ntouches: [CNV-003]\ndepends_on: [TASK-912, TASK-999]');
    const b = syntheticTicket('id: TASK-912\ntype: task\ntitle: B\nstatus: open\ntouches: [CNV-003]\ndepends_on: [TASK-911]');
    const findings = lintSpec(fx.spec, { tickets: { tickets: [a, b], findings: [] } }).filter((f) => f.rule === 'L020');
    expect(findings.map((f) => f.message)).toEqual(
      expect.arrayContaining(['depends_on TASK-999, which is not a ticket', 'TASK-911 depends on itself through depends_on', 'TASK-912 depends on itself through depends_on']),
    );
  });
});
