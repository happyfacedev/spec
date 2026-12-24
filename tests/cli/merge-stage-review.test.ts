// PIP-060: the short review that follows a merge stage reads only the resolution.
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { report, validTesterMutations } from '../helpers';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry } from '../../src/core/schemas';
import { entry, g, invoke, mergeHead, read, ticket, write } from './next-waits-fixture';
import {
  BOTH_LINES, INDEX, NAMES, ONE, OTHER, PROP, SET_TWO,
  accepted, advance, answer, briefOf, clash, conflictsOf, groupNames, implemented, propClash, propTicket, records, refusal,
  resolve, reviewed, reviewedClash, start, startStage, stopped, type Clash,
} from './merge-stage-fixture';
import { commands, group, replay } from './reviewer-diff-helpers';

const TIMEOUT = 300_000;
const GROUPS = ['Ticket', 'Merge conflicts', 'Diff', 'Expand'];
/** A conflict marker line the resolution took out, as a diff against Git's automatic merge shows it. */
const REMOVED_MARKER = /^-<<<<<<< /m;

/** Resolves the one conflict of PROP-201's clash and records the merge stage. */
async function resolved(s: Clash): Promise<void> {
  await startStage(s.fx, PROP, 'implementer');
  resolve(s.wt, ONE, BOTH_LINES);
  write(s.wt, NAMES, 'both names\n');
  expect(await accepted(s.fx, PROP, implemented(PROP))).toMatchObject({ next: 'reviewer' });
}

it('PIP-060/S15 The review reads only the resolution', async () => {
  const s = reviewedClash('merge-s15');
  await resolved(s);
  const brief = briefOf(await startStage(s.fx, PROP, 'reviewer'));
  expect(groupNames(brief)).toEqual(GROUPS);
  const conflicts = conflictsOf(brief);
  expect(conflicts).toContain(ONE);
  for (const saying of [/intent/i, /both sides/i, /finding/i, /not (yet )?done|not done yet/i]) expect(conflicts).toMatch(saying);
  const diff = group(brief, 'Diff');
  expect(diff).toContain(ONE);
  expect(diff).toContain(NAMES);
  expect(diff).toMatch(REMOVED_MARKER);
  expect(diff).toContain('+both names');
  for (const elsewhere of [OTHER, INDEX, 'src/ticket-work.ts', 'SET-002-manage-api-keys']) expect(diff).not.toContain(elsewhere);
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'approve'))).toMatchObject({ status: 'open', next: 'tester' });

  // The reviewer ran no implementer work on the ticket: a tester whose tests all pass is still refused.
  await startStage(s.fx, PROP, 'tester');
  write(s.wt, 'tests/title.txt', 'SET-002/S3 Export a key\n');
  write(s.wt, 'tests/keys.test.ts', '// SET-002/S3 Export a key\n');
  const passing = report(`role: tester\nticket: ${PROP}\nresult: done\nsummary: Added the test\nchanged: [SET-002/S3]\n`
    + validTesterMutations('SET-002/S3'));
  expect(refusal(await advance(s.fx, PROP, passing)).text).toMatch(/at least one must fail/);
}, TIMEOUT);

it('PIP-060/S15 The review reads only the resolution of every conflicting file, within the diff budget', async () => {
  const plain = ['tests/keys.test.ts', 'docs/notes.md', 'src/keys.ts'];
  const files = [SET_TWO, ...plain];
  const spec = read(join(import.meta.dirname, '../../fixtures/chat-mini'), SET_TWO);
  expect(spec).toContain('without ever showing the secret again.');
  // The spec file differs in one sentence of its Intent, so it stays a readable feature file.
  const sides = (side: string) => Object.fromEntries(files.map((path) => [path, path === SET_TWO
    ? spec.replace('without ever showing the secret again.', `for ${side} reasons.`) : `${side} line of ${path}\n`]));
  const begin = async (prefix: string, config: Record<string, unknown>) => {
    const s = clash(prefix, {
      id: PROP, tickets: { [PROP]: propTicket() }, config, files: sides('original'), branch: sides('ticket'), base: sides('base'),
    });
    await startStage(s.fx, PROP, 'implementer');
    for (const [path, text] of Object.entries(sides('ticket and base'))) resolve(s.wt, path, text);
    expect(await accepted(s.fx, PROP, implemented(PROP))).toMatchObject({ next: 'reviewer' });
    return s;
  };

  const full = await begin('merge-s15-files', {});
  const diff = group(briefOf(await startStage(full.fx, PROP, 'reviewer')), 'Diff');
  for (const path of plain) expect(diff).toContain('+ticket and base line of ' + path);
  expect(diff).toContain('for ticket and base reasons.');
  expect(diff).toMatch(REMOVED_MARKER);

  const small = await begin('merge-s15-budget', { budgets: { 'brief.reviewer.diff': 1 } });
  const listing = group(briefOf(await startStage(small.fx, PROP, 'reviewer')), 'Diff');
  expect(listing).toContain('Files over the diff budget');
  const command = commands(listing).find((line) => line.includes('tests/keys.test.ts'));
  expect(command, listing).toBeDefined();
  const patch = replay(command ?? '', small.wt);
  expect(patch).toContain('+ticket and base line of tests/keys.test.ts');
  expect(patch).toMatch(REMOVED_MARKER);
  expect(patch).not.toContain('src/keys.ts');
}, TIMEOUT);

it('PIP-060/S16 Changes run the merge stage again', async () => {
  const s = propClash('merge-s16');
  await resolved(s);
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'changes', ', tests: true'))).toMatchObject({ next: 'implementer' });

  const again = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expect(conflictsOf(again)).toContain(ONE);
  expect(group(again, 'Review findings')).toContain('Keep both lines');
  write(s.wt, ONE, BOTH_LINES + 'corrected once\n');
  expect(await accepted(s.fx, PROP, implemented(PROP, 'Corrected the resolution'))).toMatchObject({ next: 'reviewer' });

  const review = briefOf(await startStage(s.fx, PROP, 'reviewer'));
  expect(groupNames(review)).toEqual(GROUPS);
  expect(group(review, 'Diff')).toContain('+corrected once');
  expect(group(review, 'Diff')).toMatch(REMOVED_MARKER);
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'changes', ', spec: true'))).toMatchObject({ next: 'implementer' });

  await startStage(s.fx, PROP, 'implementer');
  write(s.wt, ONE, BOTH_LINES + 'corrected twice\n');
  await accepted(s.fx, PROP, implemented(PROP, 'Corrected it again'));
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'changes'))).toMatchObject({ status: 'blocked' });
  expect(ticket(s.wt, PROP)?.questions.at(-1)?.text).toMatch(/reviewer asked for changes 3 times/);
  expect(mergeHead(s.wt)).toBeNull();
  expect(g(s.wt, 'status', '--porcelain')).toBe('');
}, TIMEOUT);

it('PIP-001/S41 A merge stage and its review leave the order as it was', async () => {
  const s = propClash('merge-pip001-s41');
  await resolved(s);
  const refused = await invoke(s.wt, ['ticket', 'start', PROP, 'tester']);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain('the next stage of PROP-201 is reviewer, not tester');

  // No tester stage has finished, yet the review's changes go back to the implementer.
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'changes'))).toMatchObject({ next: 'implementer' });
  await startStage(s.fx, PROP, 'implementer');
  write(s.wt, ONE, BOTH_LINES + 'corrected\n');
  await accepted(s.fx, PROP, implemented(PROP, 'Corrected the resolution'));
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'approve'))).toMatchObject({ next: 'tester' });

  // The "changes" above still counts: it is one of the three that stop a ticket.
  const recorded = records(s.wt, PROP);
  const later = (role: HistoryEntry['role'], verdict: 'changes' | null = null): HistoryEntry => ({
    at: '2026-12-23T10:00:00.000Z', role, result: 'done', summary: '', verdict, assumed: [],
  });
  const once = [...recorded, later('tester'), later('implementer'), later('reviewer', 'changes')];
  expect(nextStage('proposal', once)).toEqual({ stage: 'implementer' });
  expect(nextStage('proposal', [...once, later('implementer'), later('reviewer', 'changes')])).toHaveProperty('blocked');
}, TIMEOUT);

it('PIP-060/S21 A review that did not finish runs again', async () => {
  const expectReviewAgain = async (s: Clash) => {
    expect(ticket(s.wt, PROP)).toMatchObject({ status: 'blocked' });
    await answer(s.wt, PROP);
    const again = await start(s.fx, PROP);
    expect(entry(again), again.stderr || again.stdout).toMatchObject({ ticket: PROP, action: 'delegate', role: 'reviewer' });
    expect(groupNames(briefOf(await startStage(s.fx, PROP, 'reviewer')))).toEqual(GROUPS);
  };

  const blocked = propClash('merge-s21-blocked');
  await resolved(blocked);
  await startStage(blocked.fx, PROP, 'reviewer');
  expect(await accepted(blocked.fx, PROP, stopped(PROP, 'reviewer'))).toMatchObject({ status: 'blocked' });
  await expectReviewAgain(blocked);

  const refused = propClash('merge-s21-refused');
  await resolved(refused);
  await startStage(refused.fx, PROP, 'reviewer');
  const unfinished = report(`role: reviewer\nticket: ${PROP}\nresult: done\nsummary: No verdict`);
  for (let attempt = 1; attempt <= 3; attempt += 1) refusal(await advance(refused.fx, PROP, unfinished));
  await expectReviewAgain(refused);
}, TIMEOUT);
