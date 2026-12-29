// PIP-060: work a merge stage meets besides the clash. It mends the tests the base broke, and its approved review sends a
// ticket that had no stage left on for the findings still open.
import { expect, it } from 'vitest';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry } from '../../src/core/schemas';
import { testEdits,unlistedMergeTests } from '../helpers';
import {
  DONE, EXPORT, PROP, accepted, advance, briefOf, clash, conflictsOf, doneClash, expectMergeStage, groupNames, implemented,
  propTicket, records, refusal, resolve, reviewed, reviewedClash, startStage, BOTH_LINES, ONE,
} from './merge-stage-fixture';
import { invoke,read, ticket, ticketPath, write } from './next-waits-fixture';
import { finishedHistory, overlapTicket } from './overlap-fixture';
import { group } from './reviewer-diff-helpers';

const TIMEOUT = 300_000;
const KEYS = 'src/keys.ts';
const KEYS_TEST = 'tests/keys.test.ts';
const SCENARIO = 'SET-002/S1';
const REASON = 'main renamed readKey to loadKey';
const FINDINGS = 'Review findings';

/** Fails while the test file uses the name main gave up. */
const TEST_COMMAND = `s=passed; if grep -q readKey ${KEYS_TEST}; then s=failed; fi; `
  + `printf '{"testResults":[{"assertionResults":[{"title":"${SCENARIO} Add a key","status":"%s"}]}]}' $s > "{report}"; [ $s = passed ]`;

/** PROP-201 finished, clashing with main in src/keys.ts, where main renamed the helper the ticket's test uses. */
async function renamedHelper(prefix: string, config: Record<string, unknown> = {}) {
  const s = clash(prefix, {
    id: PROP, tickets: { [PROP]: propTicket({ status: 'done', history: finishedHistory(PROP) }) },
    config: { testCommand: TEST_COMMAND, testGlobs: ['tests/**'], ...config },
    files: { [KEYS]: "export const readKey = 'original';\n", [KEYS_TEST]: "readKey('a');\n" },
    branch: { [KEYS]: "export const readKey = 'ticket';\n" },
    base: { [KEYS]: "export const loadKey = 'base';\n" },
  });
  const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expectMergeStage(s, PROP, [KEYS]);
  resolve(s.wt, KEYS, "export const loadKey = 'ticket and base';\n");
  /** The problems of a report, checked without using up an attempt. */
  const problems = async (listing = ''): Promise<string[]> => {
    const out = await invoke(s.wt, ['check-report', 'implementer', PROP, '--format', 'json'], { stdin: implemented(PROP, `Resolved the clash${listing}`) });
    return (JSON.parse(out.stdout) as { problems: string[] }).problems;
  };
  return { ...s, brief, problems };
}

it('PIP-060/S25 A merge stage mends a test the base broke', async () => {
  const s = await renamedHelper('merge-s25');
  const told = conflictsOf(s.brief);
  expect(told).toMatch(/may change a test file that is not listed when what the base changed broke it/);
  expect(told).toMatch(/testEdits:.*path:.*scenario:.*reason:/);
  expect((await s.problems()).join('\n')).toContain(SCENARIO);

  write(s.wt, KEYS_TEST, "loadKey('a');\n");
  const own = read(s.wt, ticketPath(PROP));
  write(s.wt, ticketPath(PROP), own.replace(/conflicts"?:\s*\[/, `$&${KEYS_TEST}, `).replace(/(conflicts"?:)(\n\s*- )/, `$1$2${KEYS_TEST}$2`));
  expect(records(s.wt, PROP).at(-1)).toMatchObject({ conflicts: expect.arrayContaining([KEYS_TEST]) as unknown });
  for (const listing of ['', `\n${testEdits([KEYS_TEST, SCENARIO])}`]) expect(await s.problems(listing)).toEqual([unlistedMergeTests(KEYS_TEST)]);
  write(s.wt, ticketPath(PROP), own);

  const blank = await s.problems(`\n${testEdits([KEYS_TEST, SCENARIO, ' '])}`);
  expect(blank).toHaveLength(1);
  expect(blank[0]).toContain('testEdits');

  const listing = `\n${testEdits([KEYS_TEST, SCENARIO, REASON])}`;
  expect(await accepted(s.fx, PROP, implemented(PROP, `Resolved the clash${listing}`))).toMatchObject({ next: 'reviewer' });
  expect(records(s.wt, PROP).at(-1)?.testEdits).toEqual([{ path: KEYS_TEST, scenario: SCENARIO, reason: REASON }]);

  const review = briefOf(await startStage(s.fx, PROP, 'reviewer'));
  expect(conflictsOf(review)).toMatch(/each test edit .*only follows what the base changed and weakens no test/);
  const diff = group(review, 'Diff');
  const [before = '', shown = ''] = diff.split('### Tests the implementer changed\n');
  expect(before).not.toContain('diff --git');
  expect(shown.split('\n')[0]).toBe(`- ${KEYS_TEST}: ${SCENARIO}: ${REASON}`);
  const [mended = '', rest = ''] = shown.split(`diff --git a/${KEYS} `);
  expect(mended).toContain("-readKey('a');\n+loadKey('a');");
  expect(mended).not.toContain(KEYS);
  expect(rest).toContain('ticket and base');
}, TIMEOUT);

it('PIP-060/S25 A merge stage mends a test the base broke, but never a protected one', async () => {
  const s = await renamedHelper('merge-s25-protected', { protectedGlobs: [KEYS_TEST] });
  write(s.wt, KEYS_TEST, "loadKey('a');\n");
  const guarded = `protected files may not change: revert ${KEYS_TEST}`;
  expect(await s.problems()).toEqual([unlistedMergeTests(KEYS_TEST), guarded]);
  expect(await s.problems(`\n${testEdits([KEYS_TEST, SCENARIO, REASON])}`)).toEqual([guarded]);
}, TIMEOUT);

const MISSING = 'The test of the empty export is missing';
const OPEN = `{ cites: [PRV-001/S1], text: "${MISSING}", tests: true, class: C7 }`;
const approved = (id: string, finding: string) => reviewed(id, 'approve').replace(/\n```\s*$/, `\nfindings: [${finding}]$&`);

/** TASK-103, which had finished, with its clash resolved and the review of that running. */
async function reviewingDone(prefix: string) {
  const s = doneClash(prefix);
  await startStage(s.fx, DONE, 'implementer');
  resolve(s.wt, EXPORT, read(s.fx.repo, EXPORT));
  await accepted(s.fx, DONE, implemented(DONE));
  return { ...s, brief: briefOf(await startStage(s.fx, DONE, 'reviewer')) };
}

it('PIP-060/S26 An approved merge with open findings goes on with the ticket\'s work', async () => {
  const s = await reviewingDone('merge-s26');
  const told = conflictsOf(s.brief);
  expect(told).toMatch(/fault in the ticket's own work is a finding on an approval, not a reason for "changes"/);
  expect(told).not.toMatch(/not done yet/);
  expect(await accepted(s.fx, DONE, approved(DONE, OPEN))).toMatchObject({ status: 'open', next: 'implementer' });
  const recorded = records(s.wt, DONE);
  expect(recorded.at(-1)).toMatchObject({ role: 'reviewer', verdict: 'approve' });

  const fix = briefOf(await startStage(s.fx, DONE, 'implementer'));
  expect(groupNames(fix)).not.toContain('Merge conflicts');
  expect(group(fix, FINDINGS)).toContain(MISSING);
  write(s.wt, 'src/empty-export.ts', 'the fix\n');
  expect(await accepted(s.fx, DONE, implemented(DONE, 'Added the test'))).toMatchObject({ next: 'reviewer' });
  const review = briefOf(await startStage(s.fx, DONE, 'reviewer'));
  expect(groupNames(review)).not.toContain('Merge conflicts');
  expect(group(review, 'Diff')).toContain('src/empty-export.ts');
  expect(group(review, 'Diff')).not.toContain(EXPORT);
  expect(await accepted(s.fx, DONE, reviewed(DONE, 'approve'))).toMatchObject({ status: 'done' });

  // The approval is no round: two "changes" may still follow it, and only the third stops the ticket.
  const entry = (role: HistoryEntry['role'], verdict: 'changes' | null = null): HistoryEntry => (
    { at: '2026-12-23T10:00:00.000Z', role, result: 'done', summary: '', verdict, assumed: [] });
  const round = [entry('implementer'), entry('reviewer', 'changes')];
  expect(nextStage('task', [...recorded, ...round, ...round])).toEqual({ stage: 'implementer' });
  expect(nextStage('task', [...recorded, ...round, ...round, ...round])).toHaveProperty('blocked');
}, TIMEOUT);

it('PIP-060/S26 An approved merge whose findings are all follow-ups leaves the ticket done', async () => {
  const s = await reviewingDone('merge-s26-follow-up');
  const optional = '{ cites: [PRV-001/S1], text: "Follow-up: the empty export is missing", class: C7 }';
  expect(await accepted(s.fx, DONE, approved(DONE, optional))).toMatchObject({ status: 'done', next: null });
  // An open finding beside it goes on alone.
  const [last] = records(s.wt, DONE).slice(-1);
  const mixed = [...records(s.wt, DONE).slice(0, -1), { ...last, findings: [...last?.findings ?? [], { cites: ['PRV-001/S1'], text: MISSING }] } as HistoryEntry];
  expect(nextStage('task', mixed)).toEqual({ stage: 'implementer' });
}, TIMEOUT);

it('PIP-060/S26 An approved merge with a stage left is refused with an open finding', async () => {
  const s = reviewedClash('merge-s26-left');
  await startStage(s.fx, PROP, 'implementer');
  resolve(s.wt, ONE, BOTH_LINES);
  await accepted(s.fx, PROP, implemented(PROP));
  expect(conflictsOf(briefOf(await startStage(s.fx, PROP, 'reviewer')))).not.toContain('a finding on an approval');
  expect(refusal(await advance(s.fx, PROP, approved(PROP, OPEN))).problems).toEqual([
    'a finding marked tests: true needs verdict changes', 'an approval names a gap; give changes, or reword if it is not one',
  ]);
}, TIMEOUT);

it('PIP-001/S39 Where a merge review left findings open, the implementer runs although the ticket had finished', async () => {
  const s = await reviewingDone('merge-pip001-s39');
  expect(await accepted(s.fx, DONE, approved(DONE, OPEN))).toMatchObject({ status: 'open' });
  const refused = await invoke(s.wt, ['ticket', 'start', DONE, 'reviewer']);
  expect(refused.stderr).toContain(`the next stage of ${DONE} is implementer, not reviewer`);
  const out = await invoke(s.wt, ['ticket', 'start', DONE, 'implementer']);
  expect(out.code, out.stderr).toBe(0);
  expect(ticket(s.wt, DONE)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
}, TIMEOUT);

const DOCS = 'PROP-210';

it('PIP-060/S27 An open finding sends a docs ticket back to its spec-writer', async () => {
  for (const uncovered of [[], ['PRV-002/S2']]) {
    const label = uncovered.length === 0 ? 'untested' : 'tested';
    const at = (hour: number) => `2026-10-28T${String(hour)}:00:00.000Z`;
    const entry = (role: HistoryEntry['role'], hour: number, extra: Partial<HistoryEntry> = {}): HistoryEntry => (
      { at: at(hour), role, result: 'done', summary: 'Recorded stage', verdict: null, assumed: [], ...extra });
    const approval = (hour: number, scenarios: string[]) => entry('spec-review', hour, { verdict: 'approve', uncoveredScenarios: scenarios });
    const history = [entry('spec-writer', 10, { lane: 'docs' }), approval(11, uncovered), ...(uncovered.length === 0 ? [] : [entry('tester', 12)])];
    const text = overlapTicket(DOCS, { status: 'done', touches: ['PRV-002'], history }).replace('lane: full', 'lane: docs');
    const s = clash(`merge-s27-${label}`, {
      id: DOCS, tickets: { [DOCS]: text }, files: { [KEYS]: 'original\n' }, branch: { [KEYS]: 'ticket\n' }, base: { [KEYS]: 'base\n' },
    });
    await startStage(s.fx, DOCS, 'implementer');
    resolve(s.wt, KEYS, BOTH_LINES);
    expect(await accepted(s.fx, DOCS, implemented(DOCS)), label).toMatchObject({ next: 'reviewer' });
    await startStage(s.fx, DOCS, 'reviewer');
    const gap = '{ cites: [PRV-002/S2], text: "The step does not name the error", spec: true, class: C9 }';
    expect(await accepted(s.fx, DOCS, approved(DOCS, gap)), label).toMatchObject({ status: 'open', next: 'spec-writer' });
    expect(group(briefOf(await startStage(s.fx, DOCS, 'spec-writer')), FINDINGS)).toContain('The step does not name the error');

    const rewritten = [...records(s.wt, DOCS), entry('spec-writer', 20)];
    expect(nextStage('proposal', rewritten), label).toEqual({ stage: 'spec-review' });
    expect(nextStage('proposal', [...rewritten, approval(21, [])]), label).toEqual({ done: true });
    const tested = [...rewritten, approval(21, ['PRV-002/S2'])];
    expect(nextStage('proposal', tested), label).toEqual({ stage: 'tester' });
    expect(nextStage('proposal', [...tested, entry('tester', 22)]), label).toEqual({ done: true });
  }
}, TIMEOUT);
