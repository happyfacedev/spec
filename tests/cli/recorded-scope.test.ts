// PIP-031: once a proposal's spec diff is readable, only what it changed counts in a direct overlap.
import { expect, it } from 'vitest';
import { dependencies } from '../../src/core/gate';
import type { Ticket } from '../../src/core/model';
import { parseTicket } from '../../src/core/parse/tickets';
import { buildPlan } from '../../src/core/plan';
import { fixtureStartOf } from '../core/plan-start-evidence';
import { loadFixture } from '../helpers';
import { commit, fixture, replace, ticketPath, tree, write } from './next-waits-fixture';
import { history, overlapTicket, plan as cliPlan } from './overlap-fixture';

const fx = loadFixture();
type State = NonNullable<Parameters<typeof overlapTicket>[1]>;
/** The units each recorded proposal's diff changed; null is a diff that cannot be read. */
type Diffs = Record<string, readonly string[] | null>;

const approved = (id: string) => history(id, 'spec-writer', 'spec-review');
const blockedWriter = (id: string) => history(id, 'spec-writer').map((record) => ({
  ...record, at: '2026-10-28T13:00:00.000Z', result: 'blocked' as const,
}));
const answered = (text: string) => text.replace('questions: []',
  'questions: [{ id: Q1, kind: blocker, text: Choose a behavior, default: null, cites: [], answer: selected, raised_by: spec-writer }]');

function ticketOf(id: string, state: State, edit: (text: string) => string = (text) => text): Ticket {
  const { ticket, findings } = parseTicket(ticketPath(id), edit(overlapTicket(id, state)));
  if (!ticket) throw new Error(JSON.stringify(findings));
  return ticket;
}

function planned(tickets: Ticket[], diffs: Diffs) {
  const set = { tickets, findings: [] };
  const plan = buildPlan(fx.spec, fx.index, set, dependencies(tickets, new Set(), new Set()), tickets.map((t) => t.id), fixtureStartOf,
    ({ id }) => {
      const units = diffs[id];
      return units ? { units, added: new Set<string>() } : null;
    });
  const rows = (entries: typeof plan.now) => entries.map(row);
  return { now: rows(plan.now), later: rows(plan.later), blocked: plan.blocked };
}

const free = (id: string, stage: string) => ({ id, stage, wave: 1, after: [] });
const noted = (id: string, stage: string, earlier: string, reason: string) => ({ ...free(id, stage), notes: [{ id: earlier, reason }] });
const row = ({ id, stage, wave, after, notes }: Pick<ReturnType<typeof buildPlan>['now'][number], 'id' | 'wave' | 'after'> & { stage: string | null; notes?: unknown }) =>
  ({ id, stage, wave, after, ...(notes === undefined ? {} : { notes }) });

it('PIP-031/S24 A unit the recorded diff left alone gives no note', async () => {
  const named = 'PROP-946';
  const task = 'TASK-946';
  const editor = 'PROP-947';
  // A ticket that names a member must also name the feature that writes it, or it has a scope gap.
  const touched: [kind: string, unit: string, ...writers: string[]][] = [
    ['invariant', 'INV-001'], ['contract', 'providers.ProviderId'], ['member', 'conversation.Message.usage', 'PRV-003'],
    ['decision', 'ADR-001'], ['feature', 'CNV-003'], ['scenario', 'PRV-002/S3'], ['rule', 'PRV-002/R1'],
  ];
  for (const [kind, unit, ...writers] of touched) {
    const names = [unit, ...writers];
    const proposal = ticketOf(named, { touches: names, history: approved(named) });
    expect.soft(planned([proposal, ticketOf(task, { touches: names })], { [named]: ['INV-002'] }), kind + ' / task').toEqual({
      now: [free(named, 'tester'), free(task, 'implementer')], later: [], blocked: [],
    });
    const other = ticketOf(editor, { touches: names, history: approved(editor) });
    expect.soft(planned([proposal, other], { [named]: ['INV-002'], [editor]: [unit] }), kind + ' / proposal that edits it').toEqual({
      now: [free(named, 'tester'), free(editor, 'tester')], later: [], blocked: [],
    });
  }

  const onInvariant = ticketOf(task, { touches: ['INV-001'] });
  const rerun = ticketOf(named, { touches: ['INV-001'], history: [...history(named, 'spec-writer'), ...blockedWriter(named)] }, answered);
  expect.soft(planned([rerun, onInvariant], { [named]: ['INV-002'] }), 'a blocked rerun after the done record').toEqual({
    now: [free(named, 'spec-writer'), free(task, 'implementer')], later: [], blocked: [],
  });

  const taskNote = noted(task, 'implementer', named, 'both name INV-001');
  const unrecorded = ticketOf(named, { touches: ['INV-001'] });
  expect.soft(planned([unrecorded, onInvariant], {}), 'no recorded spec stage').toEqual({
    now: [free(named, 'spec-writer'), taskNote], later: [], blocked: [],
  });
  const unreadable = ticketOf(named, { touches: ['INV-001'], history: approved(named) });
  expect.soft(planned([unreadable, onInvariant], { [named]: null }), 'an unreadable diff').toEqual({
    now: [free(named, 'tester'), taskNote], later: [], blocked: [],
  });

  // The only spec-writer record is blocked, and the branch's committed spec diff is readable and empty.
  const repo = fixture('recorded-scope-blocked-only', [], (dir) => {
    for (const id of [named, task]) write(dir, ticketPath(id), overlapTicket(id, { touches: ['INV-001'] }));
  });
  const dir = tree(repo, named);
  write(dir, ticketPath(named), answered(overlapTicket(named, { touches: ['INV-001'], history: blockedWriter(named) })));
  commit(dir, named + ': record the blocked spec stage', ticketPath(named));
  const { out, result } = await cliPlan(repo.repo, named, task);
  expect(out.code, out.stderr).toBe(0);
  expect(result.now.map(row)).toEqual([free(named, 'spec-writer'), taskNote]);
  expect(result.later).toEqual([]);
}, 60_000);

it('PIP-031/S25 A screen gives a note only when both branches edited it', async () => {
  const screen = 'UI-001';
  const [first, second, task] = ['PROP-947', 'PROP-948', 'TASK-947'] as const;
  const tickets = (recorded: boolean) => [
    ...[first, second].map((id) => ticketOf(id, { touches: [screen], history: recorded ? approved(id) : [] })),
    ticketOf(task, { touches: [screen] }),
  ];
  const allFree = (stage: string) => ({
    now: [free(first, stage), free(second, stage), free(task, 'implementer')], later: [], blocked: [],
  });
  expect.soft(planned(tickets(false), {}), 'before any of them starts').toEqual(allFree('spec-writer'));
  expect.soft(planned(tickets(true), { [first]: [screen], [second]: ['INV-002'] }), 'only PROP-947 edits the screen').toEqual(allFree('tester'));

  const withNote = () => ({
    now: [free(first, 'tester'), noted(second, 'tester', first, 'both change ' + screen), free(task, 'implementer')],
    later: [],
    blocked: [],
  });
  expect.soft(planned(tickets(true), { [first]: [screen], [second]: null }), 'the diff of PROP-948 is unreadable').toEqual(withNote());

  // Both diffs edit the screen: its trial merge decides, so these are real branches.
  const repo = fixture('recorded-scope-screen', [], (dir) => {
    for (const id of [first, second, task]) write(dir, ticketPath(id), overlapTicket(id, { touches: [screen] }));
  });
  const file = 'spec/ui/UI-001-fallback-notice.md';
  const [, younger] = [[first, 'directly above', 'just above'], [second, 'Switched to', 'Moved to']].map(([id = '', from = '', to = '']) => {
    const dir = tree(repo, id);
    replace(dir, file, from, to);
    write(dir, ticketPath(id), overlapTicket(id, { touches: [screen], history: approved(id) }));
    commit(dir, id + ': edit the screen', ticketPath(id), file);
    return dir;
  });
  const listed = async () => {
    const { out, result } = await cliPlan(repo.repo, first, second, task);
    expect(out.code, out.stderr).toBe(0);
    const rows = (entries: typeof result.now) => entries.map(row);
    return { now: rows(result.now), later: rows(result.later), blocked: result.blocked };
  };
  expect.soft(await listed(), 'separate parts of the screen').toEqual(allFree('tester'));
  replace(younger ?? '', file, 'directly above', 'below');
  commit(younger ?? '', second + ': change the same line', file);
  expect.soft(await listed(), 'the same line of the screen').toEqual({
    now: [
      noted(first, 'tester', second, 'both change ' + screen),
      noted(second, 'tester', first, 'both change ' + screen),
      free(task, 'implementer'),
    ],
    later: [],
    blocked: [],
  });
}, 60_000);
