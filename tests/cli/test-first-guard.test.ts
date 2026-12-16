// PIP-001/R12 (S37 to S40) and PIP-021/S18: where the pipeline has a tester stage, the implementer waits for one to finish,
// and only a finished review is a round. Core transitions through planAdvance and nextStage, the refusal through the CLI.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { planAdvance } from '../../src/core/advance';
import type { Ticket } from '../../src/core/model';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry, Lane, Report, Role } from '../../src/core/schemas';
import { gitFixture, loadFixture, SPEC_REVIEW, ticketOf } from '../helpers';

const fx = gitFixture('spec-test-first');
const loaded = loadFixture();
afterAll(() => {
  fx.cleanup();
});

const NOW = '2026-12-16T12:00:00.000Z';
const FINDING = { cites: ['PRV-001/S1'], text: 'The retry path needs work.', class: 'C7' as const };
const BLOCKER = { text: 'Which retry policy applies?', cites: ['PRV-001/S1'] };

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
const entry = (e: HistoryEntry) => `  - { at: "2026-12-16T10:00:00.000Z", role: ${e.role}, result: ${e.result}, summary: x, verdict: ${e.verdict ?? 'null'}, assumed: []${e.lane ? `, lane: ${e.lane}` : ''} }`;

const docs = [h('spec-writer', 'done', null, 'docs'), h(SPEC_REVIEW, 'done', 'approve')];
const planned = [...docs, h('reviewer', 'done', 'changes')];
const changes = { verdict: 'changes' as const, findings: [FINDING] };

describe('PIP-001/R12 the implementer waits for a finished tester', () => {
  it('PIP-001/S37 A reviewer that widens the lane sends the tester before the implementer', async () => {
    const widened = record(docs, 'reviewer', { ...changes, lane: 'full' });
    expect(widened.plan.next).toBe('tester');
    expect(widened.history.at(-1)).toMatchObject({ role: 'reviewer', verdict: 'changes', lane: 'full' });
    const file = join(fx.repo, 'tickets/PROP-201.md');
    const original = readFileSync(file, 'utf8');
    writeFileSync(file, original.replace(/^history: \[\]$/m, `history:\n${widened.history.map(entry).join('\n')}`).replace(/^status: .*$/m, 'status: open'));
    const refused = await fx.spec('', 'ticket', 'start', 'PROP-201', 'implementer');
    fx.git('checkout', '--', 'tickets/PROP-201.md');
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('the next stage of PROP-201 is tester, not implementer');
    const tested = [...widened.history, h('tester')];
    expect(nextStage('proposal', tested)).toEqual({ stage: 'implementer' });
    expect(nextStage('proposal', [...tested, h('implementer')])).toEqual({ stage: 'reviewer' });
    // A blocked report that widens sets no verdict (PIP-004/R14); once answered, the reviewer's plain "changes" runs the tester.
    const blocked = record(docs, 'reviewer', { result: 'blocked', blockers: [BLOCKER], lane: 'full' });
    expect(blocked.plan.status).toBe('blocked');
    expect(blocked.history.at(-1)).toMatchObject({ role: 'reviewer', result: 'blocked', lane: 'full' });
    expect(nextStage('proposal', blocked.history)).toEqual({ stage: 'reviewer' });
    const again = record(blocked.history, 'reviewer', changes);
    expect(again.plan.next).toBe('tester');
  });

  it('PIP-001/S38 A light-lane implementer that widens the lane is followed by the tester', () => {
    expect(nextStage('proposal', planned)).toEqual({ stage: 'implementer' });
    const blocked = record(planned, 'implementer', { result: 'blocked', blockers: [BLOCKER], lane: 'full' });
    expect(blocked.plan.status).toBe('blocked');
    expect(blocked.history.at(-1)).toMatchObject({ role: 'implementer', result: 'blocked', lane: 'full' });
    expect(blocked.history.at(-1)?.blockers).toBeUndefined();
    expect(nextStage('proposal', blocked.history)).toEqual({ stage: 'tester' });
    const done = record(planned, 'implementer', { lane: 'full' });
    expect(done.plan.next).toBe('reviewer');
    const second = record(done.history, 'reviewer', changes);
    expect(second.plan.next).toBe('tester');
    expect(nextStage('proposal', [...second.history, h('tester')])).toEqual({ stage: 'implementer' });
    expect(nextStage('proposal', [...second.history, h('tester'), h('implementer')])).toEqual({ stage: 'reviewer' });
  });

  it('PIP-001/S39 Where no tester stage is due, or a merge reopens the implementer, it runs as before', () => {
    expect(nextStage('task', [h('implementer'), h('reviewer', 'done', 'changes')])).toEqual({ stage: 'implementer' });
    const build = [h('spec-writer', 'done', null, 'build'), h(SPEC_REVIEW, 'done', 'approve'), h('implementer'), h('reviewer', 'done', 'changes')];
    expect(nextStage('proposal', build)).toEqual({ stage: 'implementer' });
    expect(nextStage('proposal', planned)).toEqual({ stage: 'implementer' });
    const reopened: HistoryEntry = { ...h('implementer', 'reopened', null, 'full'), mergeFailures: ['PRV-001/S1 fixture'] };
    const merge = [...docs, h('reviewer', 'done', 'approve'), reopened];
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

describe('PIP-021/S18 a ticket that leaves a light lane runs the tester first', () => {
  it('PIP-021/S18 A ticket that leaves a light lane runs the tester before the implementer', () => {
    const fixed = record(planned, 'implementer', { lane: 'full' });
    expect(fixed.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done', lane: 'full' });
    const review = record(fixed.history, 'reviewer', changes);
    expect(review.plan.next).toBe('tester');
    expect(nextStage('proposal', [...review.history, h('tester')])).toEqual({ stage: 'implementer' });
    expect(nextStage('proposal', [...review.history, h('tester'), h('implementer')])).toEqual({ stage: 'reviewer' });
  });
});
