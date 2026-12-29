// PIP-060: the short review that follows a merge stage reads only the resolution.
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { report, validTesterMutations } from '../helpers';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry } from '../../src/core/schemas';
import { g, invoke, mergeHead, read, ticket, write } from './next-waits-fixture';
import {
  BOTH_LINES, INDEX, NAMES, ONE, OTHER, PROP, SET_TWO,
  accepted, advance, answer, briefOf, clash, conflictsOf, groupNames, implemented, propClash, propTicket, records, refusal,
  resolve, reviewed, reviewedClash, startStage, stopped, type Clash,
} from './merge-stage-fixture';
import { history } from './overlap-fixture';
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

it("PIP-060/S16 Changes run the merge stage again, whatever the ticket's own rounds are", async () => {
  const own = ['implementer', 'reviewer', 'implementer', 'reviewer'].map((role, i) => ({
    at: `2026-10-28T1${i + 2}:00:00.000Z`, role: role as HistoryEntry['role'], result: 'done' as const, summary: 'Own round',
    verdict: role === 'reviewer' ? 'changes' as const : null, assumed: [],
    ...(role === 'reviewer' ? { findings: [{ cites: ['SET-002/S1'], text: 'Fix this', class: 'C9' as const }] } : {}),
  }));
  const s = propClash('merge-s16-own', { tickets: { [PROP]: propTicket({ history: [
    ...history(PROP, 'spec-writer', 'spec-review', 'tester'), ...own,
  ] }) } });
  await resolved(s);
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'changes'))).toMatchObject({ status: 'open', next: 'implementer' });
  await startStage(s.fx, PROP, 'implementer');
  write(s.wt, ONE, BOTH_LINES + 'corrected\n');
  await accepted(s.fx, PROP, implemented(PROP, 'Corrected the resolution'));
  await startStage(s.fx, PROP, 'reviewer');
  expect(await accepted(s.fx, PROP, reviewed(PROP, 'approve'))).toMatchObject({ status: 'open', next: 'implementer' });
  // The two of its own still count once it goes on: one more is the third.
  const more = [...records(s.wt, PROP), ...own.slice(0, 2)];
  expect(nextStage('proposal', more)).toMatchObject({ blocked: expect.stringContaining('asked for changes 3 times') as string });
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

  // Neither the "changes" above nor that approval alters the ticket's own count: only its own third round stops it.
  const recorded = records(s.wt, PROP);
  const later = (role: HistoryEntry['role'], verdict: 'changes' | null = null): HistoryEntry => ({
    at: '2026-12-23T10:00:00.000Z', role, result: 'done', summary: '', verdict, assumed: [],
  });
  const round = [later('implementer'), later('reviewer', 'changes')];
  const twice = [...recorded, later('tester'), ...round, ...round];
  expect(nextStage('proposal', twice)).toEqual({ stage: 'implementer' });
  expect(nextStage('proposal', [...twice, ...round])).toMatchObject({ blocked: expect.stringContaining('asked for changes 3 times') as string });
  // Two rounds of the ticket's own before the clash still count after the merge review's approval.
  const own = recorded.findIndex((h) => h.role === 'implementer' && h.result === 'reopened');
  const before = [...recorded.slice(0, own), later('tester'), ...round, ...round, ...recorded.slice(own)];
  expect(nextStage('proposal', before)).toEqual({ stage: 'implementer' });
  expect(nextStage('proposal', [...before, ...round])).toMatchObject({ blocked: expect.stringContaining('asked for changes 3 times') as string });
}, TIMEOUT);

it('PIP-001/S13 One fix stage takes findings of every kind, also those of a merge review', async () => {
  const s = propClash('merge-pip001-s13');
  await resolved(s);
  await startStage(s.fx, PROP, 'reviewer');
  const findings = [
    { cites: ['SET-001/S1'], text: 'Name the provider', spec: true, class: 'C9' },
    { cites: ['SET-002/S1'], text: 'Check the masked key', tests: true, class: 'C7' },
    { cites: ['SET-002/S2'], text: 'Keep the base line', class: 'C6' },
  ];
  const review = reviewed(PROP, 'changes').replace(/^findings: .*$/m, () => `findings: ${JSON.stringify(findings)}`);
  expect(await accepted(s.fx, PROP, review)).toMatchObject({ status: 'open', next: 'implementer' });

  const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expect(conflictsOf(brief)).toContain(ONE);
  for (const { text } of findings) expect(group(brief, 'Review findings')).toContain(text);
  const open = /may change the spec text of ([^.\n]*)/.exec(brief)?.[1];
  expect(open).toContain('SET-001/S1');
  expect(open).not.toContain('SET-002');
}, TIMEOUT);

it('PIP-060/S21 A review that did not finish runs again',async () => {
  const expectReviewAgain = async (s: Clash) => {
    expect(ticket(s.wt, PROP)).toMatchObject({ status: 'blocked' });
    await answer(s.wt, PROP);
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
