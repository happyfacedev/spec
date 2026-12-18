// PIP-001/R12 keeps the merge-reopened implementer runnable, and only a finished review is a round.
import { describe, expect, it } from 'vitest';
import { planAdvance } from '../../src/core/advance';
import type { Ticket } from '../../src/core/model';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry, Lane, Report, Role } from '../../src/core/schemas';
import { loadFixture, SPEC_REVIEW, ticketOf } from '../helpers';

const loaded = loadFixture();

const NOW = '2026-12-16T12:00:00.000Z';
const FINDING = { cites: ['PRV-001/S1'], text: 'The retry path needs work.', class: 'C7' as const };

const h = (role: Role, result: HistoryEntry['result'] = 'done', verdict: 'approve' | 'changes' | null = null, lane?: Lane): HistoryEntry => ({
  at: 't', role, result, summary: '', verdict, assumed: [], ...(lane ? { lane } : {}),
});
const report = (r: Partial<Report>): Report => ({ role: 'implementer', ticket: 'PROP-201', result: 'done', summary: 'ok', changed: [], assumed: [], blockers: [], verdict: null, findings: [], ...r });
const running = (id: string, stage: Role, history: HistoryEntry[]): Ticket => {
  const t = ticketOf(loaded.tickets, id);
  return { ...t, data: { ...t.data, status: 'in_progress', stage, history } };
};
/** What the reviewer's report adds to the history, as PIP-008 records it. */
const record = (history: HistoryEntry[], role: Role, fields: Partial<Report>) => {
  const plan = planAdvance(running('PROP-201', role, history), report({ role, ...fields }), NOW);
  return { plan, history: plan.patch.history ?? [] };
};
const changes = { verdict: 'changes' as const, findings: [FINDING] };

describe('PIP-001/R12 the implementer waits for a finished tester', () => {
  it('PIP-001/S39 Where no tester stage is due, or a merge reopens the implementer, it runs as before', () => {
    expect(nextStage('task', [h('implementer'), h('reviewer', 'done', 'changes')])).toEqual({ stage: 'implementer' });
    const build = [h('spec-writer', 'done', null, 'build'), h(SPEC_REVIEW, 'done', 'approve'), h('implementer'), h('reviewer', 'done', 'changes')];
    expect(nextStage('proposal', build)).toEqual({ stage: 'implementer' });
    const reopened: HistoryEntry = { ...h('implementer', 'reopened', null, 'full'), mergeFailures: ['PRV-001/S1 fixture'] };
    const merge = [...build.slice(0, -1), { ...h('reviewer', 'done', 'approve'), lane: 'full' as const }, reopened];
    expect(nextStage('proposal', merge)).toEqual({ stage: 'implementer' });
    // What resumes the reopened stage is held to the same exception, and a later round goes through the tester.
    expect(nextStage('proposal', [...merge, h('implementer', 'blocked')])).toEqual({ stage: 'implementer' });
    const fixed = record(merge, 'implementer', {});
    expect(fixed.plan.next).toBe('reviewer');
    expect(record(fixed.history, 'reviewer', changes).plan.next).toBe('tester');
  });

  it('PIP-001/S40 Only a finished review is a round', () => {
    const older = (role: Role) => ({ ...h(role, 'blocked', 'changes'), findings: [FINDING] });
    const task = [h('implementer'), older('reviewer'), older('reviewer'), older('reviewer'), h('reviewer', 'done', 'changes')];
    expect(nextStage('task', task)).toEqual({ stage: 'implementer' });
    const proposal = [h('spec-writer'), older(SPEC_REVIEW), older(SPEC_REVIEW), older(SPEC_REVIEW), h(SPEC_REVIEW, 'done', 'changes')];
    expect(nextStage('proposal', proposal)).toEqual({ stage: 'spec-writer' });
    // Two more finished "changes" make the third round, which asks a person.
    const third = [...task, h('implementer'), h('reviewer', 'done', 'changes'), h('implementer'), h('reviewer', 'done', 'changes')];
    expect(nextStage('task', third)).toEqual({ blocked: 'the reviewer asked for changes 3 times; a person must decide' });
    const specThird = [...proposal, h('spec-writer'), h(SPEC_REVIEW, 'done', 'changes'), h('spec-writer'), h(SPEC_REVIEW, 'done', 'changes')];
    expect(nextStage('proposal', specThird)).toEqual({ blocked: 'the spec-review asked for changes 3 times; a person must decide' });
  });
});
