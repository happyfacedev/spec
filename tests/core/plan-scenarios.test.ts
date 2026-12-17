// TKT-011: one test per scenario of spec plan.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { dependencies } from '../../src/core/gate';
import type { TicketSet } from '../../src/core/model';
import { parseSpec } from '../../src/core/parse/spec';
import { computeImpact } from '../../src/core/impact';
import { buildPlan, renderPlan } from '../../src/core/plan';
import { buildIndex } from '../../src/core/units';
import { loadDir } from '../../src/io/fs';
import { LINT_BASE, fixtureWith, gitFixture, loadFixture, syntheticTicket, tempDir } from '../helpers';
import { feature, scenario } from '../cli/member-overlap-fixture';
import { DONE, EARLIER, admittedAfter, reachPair, releasedBy } from '../cli/merge-order-fixture';
import { commit, g, invoke, replace, ticketPath, tree } from '../cli/next-waits-fixture';
import { history, plan as cliPlan } from '../cli/overlap-fixture';
import { expectedChatMiniPlan } from './expected-chat-mini-plan';
import { fixtureStartOf } from './plan-start-evidence';

const fx = loadFixture();
const withTickets = (...extra: ReturnType<typeof syntheticTicket>[]): TicketSet => ({ tickets: [...fx.tickets.tickets, ...extra], findings: [] });
const noDeps = (set: TicketSet) => dependencies(set.tickets, new Set(), new Set());
const plan = (set: TicketSet, ...ids: string[]) => buildPlan(fx.spec, fx.index, set, noDeps(set), ids.length > 0 ? ids : null, fixtureStartOf);
const setStatus = (set: TicketSet, id: string, status: 'done' | 'in_progress', stage: 'tester' | null = null): TicketSet => ({
  ...set,
  tickets: set.tickets.map((x) => (x.id === id ? { ...x, data: { ...x.data, status, stage } } : x)),
});
const waits = (e: { after: readonly { id: string; reason: string }[] } | undefined) => e?.after.map((a) => [a.id, a.reason]);
/** The proposals with a recorded spec-writer stage, so their reach is what their touches say (R9). */
const specced = (set: TicketSet, ...ids: string[]): TicketSet => ({
  ...set,
  tickets: set.tickets.map((x) => (ids.includes(x.id) ? { ...x, data: { ...x.data, history: [{ at: '2026-10-27T12:00:00.000Z', role: 'spec-writer' as const, result: 'done' as const, summary: 'spec', verdict: null, assumed: [] }] } } : x)),
});

/** Recorded approvals move these proposals to tester rather than spec-review. */
const testerReady = (set: TicketSet, ...ids: string[]): TicketSet => ({
  ...set,
  tickets: specced(set, ...ids).tickets.map((x) => ids.includes(x.id)
    ? { ...x, data: { ...x.data, history: [...x.data.history, {
      at: '2026-10-27T13:00:00.000Z', role: 'spec-review', result: 'done', summary: 'Reviewed', verdict: 'approve', assumed: [],
    }] } }
    : x),
});

type PlanRow = { id: string; after: { id: string }[] };
type PlanGroup = { ids: string[]; type: string; module: string; contract: string; reach: number; command: string };

const cli = gitFixture('spec-plan-scenarios');
const scratch: string[] = [];
afterAll(() => {
  cli.cleanup();
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

const moduleFiles = (dir: string, id: string, prefix: string) => {
  mkdirSync(join(dir, `spec/modules/${id}/features`), { recursive: true });
  writeFileSync(join(dir, `spec/modules/${id}/_module.md`), `---\nid: ${id}\nprefix: ${prefix}\ndomain: make\nstatus: active\n---\nThe ${id} module.\n\n## Owns\n- Things\n\n## Non-goals\nNone\n`);
};
const featureFile = (dir: string, module: string, id: string, reads: string[], scenarios = 1) => {
  const body = Array.from({ length: scenarios }, (_, i) => `### S${i + 1}: Case ${i + 1}\nGiven a thing\nWhen it runs\nThen it is done\n`).join('\n');
  writeFileSync(
    join(dir, `spec/modules/${module}/features/${id}-feature.md`),
    `---\nid: ${id}\ntitle: Feature ${id}\nmodule: ${module}\nstatus: active\nreads: [${reads.join(', ')}]\n---\n## Intent\nDo a thing.\n\n## Behaviour\n${body}\n## Rules\nNone\n\n## Out of scope\nNone\n`,
  );
};
const loadScratch = (dir: string) => {
  const spec = parseSpec(loadDir(join(dir, 'spec')));
  return { spec, index: buildIndex(spec) };
};

/**
 * A mkdtemp spec of `features` active features: AAA-001 and AAA-002, both in the module app, read
 * only out.Result.code, and `codeReaders` features in all read it (AAA-001, AAA-002, then OUT-xxx);
 * the rest read nothing.
 */
function wideSpec(codeReaders: number, features: number) {
  const dir = tempDir('spec-plan-wide-');
  scratch.push(dir);
  cpSync(join(LINT_BASE, 'spec'), join(dir, 'spec'), { recursive: true });
  for (const [id, prefix] of [['app', 'AAA'], ['out', 'OUT'], ['fill', 'FIL']] as const) moduleFiles(dir, id, prefix);
  writeFileSync(join(dir, 'spec/modules/out/contracts.md'), '# out contracts\n\n### out.Result\nKind: entity · Status: active\nA result.\n\n#### out.Result.code\nThe code. Type: number\n');
  featureFile(dir, 'app', 'AAA-001', ['out.Result.code']);
  featureFile(dir, 'app', 'AAA-002', ['out.Result.code']);
  const pad = (n: number) => String(n).padStart(3, '0');
  for (let i = 1; i <= codeReaders - 2; i++) featureFile(dir, 'out', `OUT-${pad(i)}`, ['out.Result.code']);
  for (let i = 1; i <= features - codeReaders; i++) featureFile(dir, 'fill', `FIL-${pad(i)}`, []);
  return loadScratch(dir);
}

/** Two features of `scenarios` scenarios each, both reading the whole contract big.Thing. */
function bigSpec(scenarios: number) {
  const dir = tempDir('spec-plan-big-');
  scratch.push(dir);
  cpSync(join(LINT_BASE, 'spec'), join(dir, 'spec'), { recursive: true });
  moduleFiles(dir, 'big', 'BIG');
  writeFileSync(join(dir, 'spec/modules/big/contracts.md'), '# big contracts\n\n### big.Thing\nKind: entity · Status: active\nA thing.\n\n#### big.Thing.x\nThe x. Type: number\n');
  featureFile(dir, 'big', 'BIG-001', ['big.Thing'], scenarios);
  featureFile(dir, 'big', 'BIG-002', ['big.Thing'], scenarios);
  return loadScratch(dir);
}

describe('spec plan scenarios', () => {
  it('TKT-011/S1 The whole plan', async () => {
    const out = await cli.spec('', 'plan');
    expect(out.stdout).toBe(expectedChatMiniPlan);
    expect(out.code).toBe(0);
    // No proposal has had its spec stage, so PROP-202 and PROP-205 conflict only with PROP-201; PROP-201 waits in wave 2, so they fit wave 1 by first fit although they come after it by ID (R5, R9).
    const now = out.stdout.slice(out.stdout.indexOf('## Start now'), out.stdout.indexOf('## Later'));
    expect(now).toBe(
      [
        '## Start now, in parallel (6)',
        '- BUG-301 bug · next tester · Fallback moves on to a third provider',
        '- PROP-202 proposal · next spec-writer · List enabled providers in the model picker',
        '- PROP-205 proposal · next spec-writer · Add a copy-message action',
        '- TASK-101 task · next implementer · Extract provider selection into its own module',
        '- TASK-102 task · next implementer · Record which provider produced each message',
        '- TASK-103 task · next implementer · Simplify the fallback code',
        '',
        '',
      ].join('\n'),
    );
    // PROP-201 is the only ticket in Later, in wave 2 after the six (R2, R3, R5).
    const later = out.stdout.slice(out.stdout.indexOf('## Later'), out.stdout.indexOf('## Could run together'));
    expect(later).toBe(
      [
        '## Later (1)',
        '- PROP-201 proposal · wave 2, next spec-writer · Add a "gemini" fake provider',
        '  after BUG-301: BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)',
        '  after PROP-202: PROP-202 works on SET-001, which PROP-201 reaches (reads providers.ProviderConfig (whole) (uses providers.ProviderId) ← providers.ProviderId)',
        '  after PROP-205: PROP-205 works on CNV-001, which PROP-201 reaches (observes settings.ApiKey (whole) (uses providers.ProviderId) ← providers.ProviderId)',
        '  after TASK-101: TASK-101 works on PRV-001, which PROP-201 reaches (emits providers.RateLimited (whole) (uses providers.ProviderId) ← providers.ProviderId)',
        '  after TASK-102: TASK-102 works on CNV-002, which PROP-201 reaches (writes conversation.Message.meta (uses providers.ProviderId) ← providers.ProviderId)',
        '  after TASK-103: TASK-103 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)',
        '',
        '',
      ].join('\n'),
    );
    // R9: no after line in the plan says "may reach".
    expect(out.stdout).not.toContain('may reach');
  }, 30_000);

  it('TKT-011/S2 A proposal reaches what another ticket works on', () => {
    const p = plan(fx.tickets, 'PROP-201', 'BUG-301');
    const e = p.later.find((x) => x.id === 'BUG-301');
    expect(e).toMatchObject({ stage: 'tester', wave: 2 });
    expect(waits(e)).toEqual([['PROP-201', 'BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)']]);
  });

  it('TKT-011/S3 Two proposals sharing a feature or a new invariant ID', () => {
    const proposals = ['PROP-201', 'PROP-202'].map((id) =>
      syntheticTicket('id: ' + id + '\ntype: proposal\ntitle: Add to settings\nstatus: open\ntouches: [SET-001]'));
    const p = plan({ tickets: proposals, findings: [] }, 'PROP-202', 'PROP-201');
    expect(p.now.toSorted((a, b) => a.id.localeCompare(b.id)).map(({ id, wave, after }) => ({ id, wave, after }))).toEqual([
      { id: 'PROP-201', wave: 1, after: [] }, { id: 'PROP-202', wave: 1, after: [] },
    ]);
    expect(p.later).toEqual([]);
  });

  it('PIP-031/S3 Known numbered scope narrows overlap, but unknown scope still waits — keep reach from both edited members', () => {
    const content = 'conversation.Message.content';
    const meta = 'conversation.Message.meta';
    const featureId = 'CNV-003';
    const spec = fixtureWith({
      'modules/conversation/features/CNV-003-export-to-markdown.md': feature(featureId, [
        scenario(1, `it reads ${content}`), scenario(2, `it reads ${meta}`), scenario(3, 'a receipt appears'),
      ], { module: 'conversation' }),
    });
    const proposal = syntheticTicket('id: PROP-901\ntype: proposal\ntitle: Edit two members\nstatus: open\ntouches: [CNV-003]');
    const tasks = ['TASK-901', 'TASK-902', 'TASK-903'].map((id, i) =>
      syntheticTicket(`id: ${id}\ntype: task\ntitle: Work on one scenario\nstatus: open\ntouches: [${featureId}/S${i + 1}]`));
    const set = testerReady({ tickets: [proposal, ...tasks], findings: [] }, proposal.id);
    for (const units of [[content, meta], [meta, content]]) {
      const result = buildPlan(spec.spec, spec.index, set, noDeps(set), [proposal.id, ...tasks.map((task) => task.id)], fixtureStartOf,
        (ticket) => ticket.id === proposal.id ? { units, added: new Set(), texts: new Map(), numbered: new Map() } : null,
      );
      for (const id of ['TASK-901', 'TASK-902']) {
        expect.soft(result.later.find((row) => row.id === id)?.after.map((row) => row.id) ?? [], `${id} with ${units.join(', ')}`)
          .toContain(proposal.id);
      }
      expect(result.now.map((row) => row.id)).toContain('TASK-903');
    }
  });

  it('TKT-011/S4 Bugs and tasks share features freely', () => {
    const p = plan(fx.tickets, 'BUG-301', 'TASK-103');
    expect(p.now.map((e) => e.id)).toEqual(['BUG-301', 'TASK-103']);
    expect(p.later).toEqual([]);
  });

  it('TKT-011/S5 A proposal that changes no shared unit reaches nothing', () => {
    expect(plan(specced(fx.tickets, 'PROP-205'), 'PROP-205', 'BUG-301').now.map((e) => e.id)).toEqual(['BUG-301', 'PROP-205']);
  });

  it('TKT-011/S6 Two tickets name the same shared unit', () => {
    const prop = syntheticTicket('id: PROP-946\ntype: proposal\ntitle: Change the invariant\nstatus: open\ntouches: [INV-001]');
    const task = syntheticTicket('id: TASK-946\ntype: task\ntitle: Work on it\nstatus: open\ntouches: [INV-001, PRV-001]');
    const p = plan(withTickets(prop, task), 'PROP-946', 'TASK-946');
    expect(waits(p.later.find((e) => e.id === 'TASK-946'))).toEqual([['PROP-946', 'both name INV-001']]);
  });

  it('TKT-011/S19 A ticket in conflict with one that waits for a person', () => {
    const bug = syntheticTicket('id: BUG-950\ntype: bug\ntitle: Waits\nstatus: open\nviolates: [PRV-002/S3]\ndepends_on: [PROP-206]');
    const task = syntheticTicket('id: TASK-961\ntype: task\ntitle: After PROP-201\nstatus: open\ntouches: [CNV-003]\ndepends_on: [PROP-201]');
    const p = plan({ tickets: [bug, task, ...fx.tickets.tickets], findings: [] });
    expect(p.blocked).toContainEqual({ id: 'BUG-950', reason: 'waits for PROP-206, which needs a person' });
    expect(p.blocked).toContainEqual({ id: 'PROP-201', reason: 'waits for BUG-950, which waits for a person' });
    expect(p.blocked).toContainEqual({ id: 'TASK-961', reason: 'waits for PROP-201, which waits for a person' });
    const listed = [...p.now, ...p.later].map((e) => e.id);
    for (const id of ['PROP-201', 'TASK-961']) {
      expect(listed).not.toContain(id);
      expect(p.blocked.filter((e) => e.id === id)).toHaveLength(1);
      const sections = renderPlan(p).split(/^## /m).filter((part) => part.includes('- ' + id + ':'));
      expect(sections).toHaveLength(1);
      expect(sections[0]).toMatch(/^Needs a person/);
    }
    // None of these is in flight (no unmerged stage), so R7's in-flight exception (S23) does not apply.
    const named = [...p.running, ...p.now, ...p.later].flatMap((e) => e.after.map((a) => a.id));
    for (const id of ['PROP-201', 'TASK-961', 'BUG-950']) expect(named).not.toContain(id);
  });

  it('TKT-011/S7 depends_on always orders two tickets', () => {
    const a = syntheticTicket('id: TASK-901\ntype: task\ntitle: A\nstatus: open\ntouches: [CNV-003]\ndepends_on: [TASK-902]');
    const b = syntheticTicket('id: TASK-902\ntype: task\ntitle: B\nstatus: open\ntouches: [SET-002]');
    const p = plan(withTickets(a, b), 'TASK-901', 'TASK-902');
    expect(p.now.map((e) => e.id)).toEqual(['TASK-902']);
    const e = p.later.find((x) => x.id === 'TASK-901');
    expect(e?.wave).toBe(2);
    expect(waits(e)).toEqual([['TASK-902', 'TASK-901 depends on TASK-902']]);
  });

  it('TKT-011/S8 The order asked decides who goes first', () => {
    const p = plan(fx.tickets, 'PROP-201', 'BUG-301');
    expect(p.now.map((e) => e.id)).toEqual(['PROP-201']);
    expect(p.later.map((e) => e.id)).toEqual(['BUG-301']);
  });

  it('TKT-011/S9 Independent tickets start together', () => {
    expect(plan(specced(fx.tickets, 'PROP-205'), 'BUG-301', 'PROP-205', 'TASK-103').now.map((e) => e.id)).toEqual(['BUG-301', 'PROP-205', 'TASK-103']);
  });

  it('TKT-011/S10 A running ticket holds its place', () => {
    const p = plan(setStatus(testerReady(fx.tickets, 'PROP-201', 'PROP-205'), 'PROP-201', 'in_progress', 'tester'), 'BUG-301', 'PROP-205');
    expect(p.running.map((e) => [e.id, e.stage, e.wave])).toEqual([['PROP-201', 'tester', 1]]);
    expect(p.now).toEqual([]);
    expect(p.later.map((e) => [e.id, e.stage, e.wave, e.after.map((a) => a.id)])).toEqual([
      ['BUG-301', 'tester', 2, ['PROP-201']],
      ['PROP-205', 'tester', 2, ['PROP-201']],
    ]);
  });

  it('TKT-011/S11 First fit', () => {
    // The proposals' spec reviews have approved and their branches are merged, so neither is in flight.
    const set = setStatus(testerReady(fx.tickets, 'PROP-201', 'PROP-205'), 'BUG-301', 'in_progress', 'tester');
    const merged = new Set(['PROP-201', 'PROP-205']);
    const p = buildPlan(fx.spec, fx.index, set, dependencies(set.tickets, merged, merged), ['PROP-201', 'PROP-205', 'TASK-103'], fixtureStartOf);
    expect(p.now.map((e) => e.id)).toEqual(['PROP-205', 'TASK-103']);
    expect(p.later.find((e) => e.id === 'PROP-201')?.after.map((a) => a.id)).toEqual(['BUG-301', 'PROP-205', 'TASK-103']);
  });

  it('TKT-011/S27 A ticket held in flight keeps its place ahead of tickets with no recorded stage', async () => {
    const repo = gitFixture('plan-held-in-flight');
    const dir = tempDir('plan-held-in-flight-trees-');
    const prop = tree(repo, 'PROP-201', join(dir, 'PROP-201'));
    const bug = tree(repo, 'BUG-301', join(dir, 'BUG-301'));
    replace(prop, ticketPath('PROP-201'), 'history: []', 'history: ' + JSON.stringify(history('PROP-201', 'spec-writer', 'spec-review')));
    commit(prop, 'Record the approved spec', ticketPath('PROP-201'));
    const started = await invoke(bug, ['ticket', 'start', 'BUG-301', 'tester'], { now: '2026-10-28T08:00:00.000Z' });
    expect(started.code, started.stderr).toBe(0);
    const planFlight = () => cliPlan(repo.repo, 'PROP-201', 'TASK-102');
    const initial = await planFlight();
    expect(initial.out.code).toBe(0);
    const p = initial.result;
    expect(p.running.map((e) => [e.id, e.stage, e.wave])).toEqual([['BUG-301', 'tester', 1]]);
    expect(p.now).toEqual([]);
    expect(p.later.map((e) => [e.id, e.wave, e.after.map((a) => a.id)])).toEqual([
      ['PROP-201', 2, ['BUG-301']],
      ['TASK-102', 3, ['PROP-201']],
    ]);
    expect(p.later.find((e) => e.id === 'PROP-201')?.after.map((a) => a.id)).not.toContain('TASK-102');

    g(repo.repo, 'merge', '-q', 'ticket/PROP-201');
    const afterMerge = await planFlight();
    expect(afterMerge.out.code).toBe(0);
    expect(afterMerge.result.now.map((e) => [e.id, e.wave])).toEqual([['TASK-102', 1]]);
    expect(afterMerge.result.later.map((e) => [e.id, e.wave, e.after.map((a) => a.id)])).toEqual([['PROP-201', 2, ['BUG-301', 'TASK-102']]]);
  }, 60_000);

  it('TKT-011/S28 Running tickets, dependencies and other tickets in flight keep their order', () => {
    const dep = syntheticTicket('id: TASK-901\ntype: task\ntitle: Before PROP-201\nstatus: open\ntouches: [CNV-003]');
    const set = testerReady(withTickets(dep), 'PROP-201', 'PROP-202');
    const wired: TicketSet = { ...set, tickets: set.tickets.map((x) => (x.id === 'PROP-201' ? { ...x, data: { ...x.data, depends_on: ['TASK-901'] } } : x)) };
    const p = buildPlan(fx.spec, fx.index, wired, dependencies(wired.tickets, new Set(['PROP-201', 'PROP-202']), new Set()), ['PROP-202', 'PROP-201', 'TASK-901']);
    expect(p.now.map((e) => [e.id, e.wave])).toEqual([
      ['PROP-202', 1],
      ['TASK-901', 1],
    ]);
    const late = p.later.find((e) => e.id === 'PROP-201');
    expect(late?.wave).toBe(2);
    expect(waits(late)).toEqual([
      ['PROP-202', 'both change SET-001'],
      ['TASK-901', 'PROP-201 depends on TASK-901'],
    ]);
  });

  it('TKT-011/S12 A dependency outside the plan', () => {
    const dep = syntheticTicket('id: TASK-901\ntype: task\ntitle: After BUG-301\nstatus: open\ntouches: [CNV-003]\ndepends_on: [BUG-301]');
    const set = setStatus(withTickets(dep), 'BUG-301', 'done');
    const p = buildPlan(fx.spec, fx.index, set, dependencies(set.tickets, new Set(['BUG-301']), new Set()), ['TASK-901']);
    const e = p.later.find((x) => x.id === 'TASK-901');
    expect(e?.wave).toBe(2);
    expect(waits(e)).toEqual([['BUG-301', 'BUG-301 is done; merge ticket/BUG-301 first']]);
  });

  it('TKT-011/S13 A dependency that is open but not in the plan', () => {
    const dep = syntheticTicket('id: TASK-901\ntype: task\ntitle: After BUG-301\nstatus: open\ntouches: [CNV-003]\ndepends_on: [BUG-301]');
    const e = plan(withTickets(dep), 'TASK-901').later.find((x) => x.id === 'TASK-901');
    expect(e?.wave).toBe(2);
    expect(waits(e)).toEqual([['BUG-301', 'TASK-901 depends on BUG-301, which is not in this plan (open)']]);
  });

  it('TKT-011/S14 A dependency that needs a person', () => {
    const dep = syntheticTicket('id: TASK-901\ntype: task\ntitle: After PROP-206\nstatus: open\ntouches: [CNV-003]\ndepends_on: [PROP-206]');
    expect(plan(withTickets(dep)).blocked).toContainEqual({ id: 'TASK-901', reason: 'waits for PROP-206, which needs a person' });
  });

  it('TKT-011/S15 A ticket that is not in the store', async () => {
    expect(plan(fx.tickets, 'PROP-999').blocked).toEqual([{ id: 'PROP-999', reason: 'PROP-999 is not a ticket' }]);
    expect((await cli.spec('', 'plan', 'PROP-999')).code).toBe(0);
  }, 30_000);

  it('TKT-011/S16 An argument that is not a ticket ID', async () => {
    const out = await cli.spec('', 'plan', 'PRV-001');
    expect(out.stderr.startsWith('Unknown PRV-001.')).toBe(true);
    expect(out.code).toBe(2);
  }, 30_000);

  it('TKT-011/S17 A done ticket without a merge hold takes no wave', async () => {
    const repo = gitFixture('plan-done-no-hold');
    const task = tree(repo, 'TASK-101', join(tempDir('plan-done-no-hold-tree-'), 'TASK-101'));
    replace(task, ticketPath('TASK-101'), 'status: open', 'status: done');
    replace(task, ticketPath('TASK-101'), 'history: []', 'history: ' + JSON.stringify(history('TASK-101', 'implementer', 'reviewer')));
    commit(task, 'Finish the task without merging it', ticketPath('TASK-101'));
    const { out, result: p } = await cliPlan(repo.repo);
    expect(out.code).toBe(0);
    const ids = [...p.running, ...p.now, ...p.later, ...p.blocked].map((e) => e.id);
    expect(ids).not.toContain('TASK-101');
    const text = await invoke(repo.repo, ['plan']);
    expect(text.code).toBe(0);
    expect(text.stdout).not.toMatch(/^- TASK-101\b/m);

    const reached = reachPair('done-takes-no-wave');
    const separate = await cliPlan(reached.repo);
    expect(separate.out.code).toBe(0);
    const { running, now, later, blocked, mergeNotes } = separate.result;
    expect([...running, ...now, ...later, ...blocked].map(({ id }) => id)).not.toContain(DONE);
    expect(later.find(({ id }) => id === EARLIER)).toMatchObject({ wave: 2, after: [admittedAfter(DONE)] });
    expect(mergeNotes).toContainEqual(releasedBy(EARLIER, DONE, DONE));
    const separateText = await invoke(reached.repo, ['plan']);
    expect(separateText.code).toBe(0);
    const sections = separateText.stdout.split(/^## /m);
    expect(sections.find((section) => section.startsWith('Later'))).toContain(admittedAfter(DONE).reason);
    expect(sections.find((section) => section.startsWith('Merge order'))).toContain(releasedBy(EARLIER, DONE, DONE).reason);
    expect(sections.filter((section) => !section.startsWith('Merge order')).join('\n')).not.toMatch(/^- PROP-193\b/m);
  }, 60_000);

  it('TKT-011/S18 The JSON result', async () => {
    const out = await cli.spec('', 'plan', '--format', 'json');
    const p = JSON.parse(out.stdout) as {
      now: { id: string; wave: number; after: unknown[] }[];
      later: { id: string; type: string; stage: string; wave: number; after: { id: string; reason: string }[] }[];
    };
    const e = p.later.find((x) => x.id === 'PROP-201');
    expect(e).toMatchObject({ type: 'proposal', stage: 'spec-writer', wave: 2 });
    const after = [...expectedChatMiniPlan.matchAll(/^ {2}after ([^:]+): (.*)$/gm)].map(([, id, reason]) => ({ id, reason }));
    expect(after).toHaveLength(6);
    expect(e?.after).toEqual(after);
    // R5, R9: before their spec stage PROP-202 and PROP-205 conflict only with PROP-201, which asked later, so they take wave 1.
    for (const id of ['PROP-202', 'PROP-205']) expect(p.now.find((x) => x.id === id)).toMatchObject({ wave: 1, after: [] });
  }, 30_000);

  it('TKT-011/S24 Absorbed tickets are left out', async () => {
    const abs = gitFixture('spec-plan-absorbed', {
      setup: (dir) => {
        const file = join(dir, 'tickets/PROP-202.md');
        writeFileSync(file, readFileSync(file, 'utf8').replace('status: open', 'status: absorbed\nabsorbed_into: PROP-201'));
      },
    });
    try {
      for (const argv of [['plan'], ['plan', 'PROP-202', 'PROP-201']]) {
        const out = await abs.spec('', ...argv, '--format', 'json');
        const p = JSON.parse(out.stdout) as { running: PlanRow[]; now: PlanRow[]; later: PlanRow[]; blocked: { id: string }[] };
        const entries = [...p.running, ...p.now, ...p.later];
        expect([...entries, ...p.blocked].map((e) => e.id)).not.toContain('PROP-202');
        expect(entries.flatMap((e) => e.after.map((a) => a.id))).not.toContain('PROP-202');
        if (argv.length > 1) expect(p.now.map((e) => e.id)).toContain('PROP-201');
      }
    } finally {
      abs.cleanup();
    }
  }, 60_000);


  it('TKT-011/S25 A widely used contract neither holds a proposal back nor groups tickets', () => {
    const a = syntheticTicket('id: PROP-960\ntype: proposal\ntitle: Change AAA-001\nstatus: open\ntouches: [AAA-001]');
    const b = syntheticTicket('id: PROP-961\ntype: proposal\ntitle: Change AAA-002\nstatus: open\ntouches: [AAA-002]');
    const set: TicketSet = { tickets: [a, b], findings: [] };
    const run = (codeReaders: number, features: number) => {
      const s = wideSpec(codeReaders, features);
      return buildPlan(s.spec, s.index, set, noDeps(set), ['PROP-960', 'PROP-961']);
    };

    // 40 active features, 12 read out.Result.code (more than a tenth, at least 10): it groups nothing.
    const wide = run(12, 40);
    expect(wide.now.map((e) => e.id)).toEqual(['PROP-960', 'PROP-961']);
    expect(wide.together).toEqual([]);

    // Only 9 read it, or 130 active features (12 is not more than a tenth): it groups the two, and still holds neither back.
    for (const [codeReaders, features] of [[9, 40], [12, 130]] as const) {
      const narrow = run(codeReaders, features);
      expect(narrow.together).toHaveLength(1);
      expect(narrow.together[0]).toMatchObject({ ids: ['PROP-960', 'PROP-961'], type: 'proposal', contract: 'out.Result' });
      expect(narrow.now.map((e) => e.id)).toEqual(['PROP-960', 'PROP-961']);
      expect(narrow.later).toEqual([]);
    }
  });

  it('TKT-011/S26 Tickets that could run together', async () => {
    const out = await cli.spec('', 'plan');
    const text = out.stdout;
    const lines = [
      '- PROP-201 + PROP-202 · proposal · module settings, contract providers.ProviderConfig · re-verify 13 scenarios · spec ticket combine PROP-201 PROP-202',
      '- TASK-101 + TASK-102 + TASK-103 · task · module providers, contract conversation.Message · re-verify 4 scenarios · spec ticket combine TASK-101 TASK-102 TASK-103',
    ];
    const at = text.indexOf('## Could run together (2)\n');
    expect(at).toBeGreaterThan(text.indexOf('## Later (1)'));
    expect(text.slice(at)).toMatch(new RegExp(`^## Could run together \\(2\\)\\n${lines.map((l) => l.replace(/[+·]/g, '\\$&')).join('\\n')}\\n\\n## Needs a person`));

    const json = JSON.parse((await cli.spec('', 'plan', '--format', 'json')).stdout) as { now: PlanRow[]; later: (PlanRow & { wave: number })[]; together: PlanGroup[] };
    expect(json.together).toEqual([
      { ids: ['PROP-201', 'PROP-202'], type: 'proposal', module: 'settings', contract: 'providers.ProviderConfig', reach: 13, command: 'spec ticket combine PROP-201 PROP-202' },
      { ids: ['TASK-101', 'TASK-102', 'TASK-103'], type: 'task', module: 'providers', contract: 'conversation.Message', reach: 4, command: 'spec ticket combine TASK-101 TASK-102 TASK-103' },
    ]);
    // PROP-206 (Needs a person), PROP-205 and BUG-301 are in no group.
    expect(json.together.flatMap((g) => g.ids)).toEqual(['PROP-201', 'PROP-202', 'TASK-101', 'TASK-102', 'TASK-103']);
    // Advice only: waves and after lines are S1's.
    expect(json.now.map((e) => e.id)).toEqual(['BUG-301', 'PROP-202', 'PROP-205', 'TASK-101', 'TASK-102', 'TASK-103']);
    expect(json.later.map((e) => [e.id, e.wave, e.after.map((a) => a.id)])).toEqual([['PROP-201', 2, ['BUG-301', 'PROP-202', 'PROP-205', 'TASK-101', 'TASK-102', 'TASK-103']]]);
  }, 60_000);

  it('TKT-011/S26 A group stays at most 60 scenarios to re-verify; with no group the section says None', () => {
    const together = (scenarios: number) => {
      const s = bigSpec(scenarios);
      const a = syntheticTicket('id: TASK-970\ntype: task\ntitle: Tidy BIG-001\nstatus: open\ntouches: [BIG-001]');
      const b = syntheticTicket('id: TASK-971\ntype: task\ntitle: Tidy BIG-002\nstatus: open\ntouches: [BIG-002]');
      const set: TicketSet = { tickets: [a, b], findings: [] };
      const p = buildPlan(s.spec, s.index, set, noDeps(set), null);
      return { p, groups: (p as unknown as { together?: PlanGroup[] }).together, text: renderPlan(p) };
    };
    // 30 + 30 = 60: still small enough.
    const ok = together(30);
    expect(ok.groups).toEqual([{ ids: ['TASK-970', 'TASK-971'], type: 'task', module: 'big', contract: 'big.Thing', reach: 60, command: 'spec ticket combine TASK-970 TASK-971' }]);
    expect(ok.text).toContain('## Could run together (1)\n- TASK-970 + TASK-971 · task · module big, contract big.Thing · re-verify 60 scenarios · spec ticket combine TASK-970 TASK-971\n');
    // 31 + 31 = 62: joining would take it above 60, so both stay out.
    const over = together(31);
    expect(over.groups).toEqual([]);
    expect(over.text).toContain('## Later (0)\nNone\n\n## Could run together (0)\nNone\n\n## Needs a person');
    expect(over.p.now.map((e) => e.id)).toEqual(['TASK-970', 'TASK-971']);
  });

  it('TKT-011/S26 Two tickets with empty re-verify lists count their own features, 31 + 31 = 62, and are not grouped', () => {
    const s = bigSpec(31);
    const a = syntheticTicket('id: TASK-970\ntype: task\ntitle: Tidy BIG-001\nstatus: open\ntouches: [BIG-001]');
    const b = syntheticTicket('id: TASK-971\ntype: task\ntitle: Tidy BIG-002\nstatus: open\ntouches: [BIG-002]');
    // Each ticket's own spec impact has nothing to re-verify (the features only read the contract).
    for (const t of [a, b]) expect(computeImpact(s.spec, s.index, t.id, t).reverify).toEqual([]);
    const set: TicketSet = { tickets: [a, b], findings: [] };
    const p = buildPlan(s.spec, s.index, set, noDeps(set), null);
    expect(p.now.map((e) => e.id)).toEqual(['TASK-970', 'TASK-971']);
    expect(p.together).toEqual([]);
    expect(renderPlan(p)).toContain('## Could run together (0)\nNone\n');
  });
});
