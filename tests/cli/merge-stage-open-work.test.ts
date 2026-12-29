// PIP-060: work a merge stage meets besides the clash. It mends the tests the base broke, and its approved review sends a
// ticket that had no stage left on for the findings still open.
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { nextStage } from '../../src/core/pipeline';
import type { HistoryEntry } from '../../src/core/schemas';
import { testEdits, unlistedMergeTests, unlistedTests } from '../helpers';
import {
  DONE, EXPORT, PROP, SET_TWO, accepted, advance, briefOf, clash, conflictsOf, doneClash, expectMergeStage, groupNames, implemented,
  propTicket, records, refusal, resolve, reviewed, reviewedClash, startStage, unmerged, work, BOTH_LINES, ONE, type Clash,
} from './merge-stage-fixture';
import { config, invoke, read, replace, ticket, ticketPath, write } from './next-waits-fixture';
import { finishedHistory, overlapTicket } from './overlap-fixture';
import { group } from './reviewer-diff-helpers';

const TIMEOUT = 300_000;
const KEYS = 'src/keys.ts';
const KEYS_TEST = 'tests/keys.test.ts';
const SCENARIO = 'SET-002/S1';
const REASON = 'main renamed readKey to loadKey';
const FINDINGS = 'Review findings';

/** Fails while the test file uses the name main gave up. */
const testCommand = (title: string) => `s=passed; if grep -q readKey ${KEYS_TEST}; then s=failed; fi; `
  + `printf '{"testResults":[{"assertionResults":[{"title":"${title}","status":"%s"}]}]}' $s > "{report}"; [ $s = passed ]`;
/** The problems of a merge stage's report, checked without using up an attempt. */
async function reportProblems(wt: string, listing = ''): Promise<string[]> {
  const out = await invoke(wt, ['check-report', 'implementer', PROP, '--format', 'json'], { stdin: implemented(PROP, `Resolved the clash${listing}`) });
  return (JSON.parse(out.stdout) as { problems: string[] }).problems;
}

/** PROP-201 finished, clashing with main in src/keys.ts, where main renamed the helper the ticket's test uses. */
async function renamedHelper(prefix: string, config: Record<string, unknown> = {}) {
  const s = clash(prefix, {
    id: PROP, tickets: { [PROP]: propTicket({ status: 'done', history: finishedHistory(PROP) }) },
    config: { testCommand: testCommand(`${SCENARIO} Add a key`), testGlobs: ['tests/**'], ...config },
    files: { [KEYS]: "export const readKey = 'original';\n", [KEYS_TEST]: "readKey('a');\n" },
    branch: { [KEYS]: "export const readKey = 'ticket';\n" },
    base: { [KEYS]: "export const loadKey = 'base';\n" },
  });
  const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expectMergeStage(s, PROP, [KEYS]);
  resolve(s.wt, KEYS, "export const loadKey = 'ticket and base';\n");
  return { ...s, brief, problems: (listing = '') => reportProblems(s.wt, listing) };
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

const S4 = 'SET-002/S4';
const S4_TITLE = 'Show a saved key';
const [R1, R2, R3] = ['- R1: A saved key is shown masked.', '- R2: One key per provider.', '- R3: A deleted key is gone at once.'];
const ADDED = `### S4: ${S4_TITLE}\nGiven settings.ApiKey holds "sk-gpt-1234" for "gpt"\nWhen the user opens the settings\nThen the key is shown masked as "****1234" (R1)\n\n`;
const LISTED = `\n${testEdits([KEYS_TEST, S4])}`;
const CLOSED = `the implementer never changes spec files; revert ${SET_TWO}`;
const SPEC_FINDING = { cites: ['SET-002/R1'], text: 'Say how many characters stay visible', spec: true, class: 'C9' };
const TEST_FINDING = { cites: [S4], text: 'The test checks no masked key', tests: true, class: 'C7' };

/** PROP-201 of S28, finished: its branch added SET-002/S4, and it clashes with main in src/keys.ts only. The merge stage has resolved that. */
async function joining(prefix: string, config: Record<string, unknown> = {}) {
  const chat = read(join(import.meta.dirname, '../../fixtures/chat-mini'), SET_TWO);
  const spec = chat.replace('## Rules\nNone\n', `## Rules\n${R1}\n${R2}\n${R3}\n`);
  expect(spec).not.toBe(chat);
  const s = clash(prefix, {
    id: PROP, tickets: { [PROP]: propTicket({ status: 'done', changed: [S4], history: finishedHistory(PROP) }) },
    config: { testCommand: testCommand(`${S4} ${S4_TITLE}`), testGlobs: ['tests/**'], ...config },
    files: { [KEYS]: 'original\n', [KEYS_TEST]: "showKey('a');\n", [SET_TWO]: spec },
    branch: { [KEYS]: 'ticket\n', [SET_TWO]: spec.replace('## Rules\n', `${ADDED}## Rules\n`) },
    base: { [KEYS]: 'base\n' },
  });
  await startStage(s.fx, PROP, 'implementer');
  expectMergeStage(s, PROP, [KEYS]);
  resolve(s.wt, KEYS, BOTH_LINES);
  return s;
}

/** Records the merge stage and a review of it that asks for changes. */
async function askChanges(s: Clash, ...findings: object[]): Promise<void> {
  expect(await accepted(s.fx, PROP, implemented(PROP))).toMatchObject({ next: 'reviewer' });
  await startStage(s.fx, PROP, 'reviewer');
  const review = reviewed(PROP, 'changes').replace(/^findings: .*$/m, () => `findings: ${JSON.stringify(findings)}`);
  expect(await accepted(s.fx, PROP, review)).toMatchObject({ status: 'open', next: 'implementer' });
}

const NEW_R1 = '- R1: A saved key is shown masked, but for its last four characters.';
/** The two edits the review of S28 asks for. */
function correct(wt: string): void {
  replace(wt, SET_TWO, R1, NEW_R1);
  write(wt, KEYS_TEST, "showKey('****1234');\n");
}

it('PIP-060/S28 A correction may change what the review of the merge asks for', async () => {
  const s = await joining('merge-s28');
  // The stage that makes the join keeps its limits: no spec text, and a reason for each test.
  const joined = [SET_TWO, KEYS_TEST].map((path) => [path, read(s.wt, path)] as const);
  correct(s.wt);
  expect(await reportProblems(s.wt, LISTED)).toEqual([CLOSED, unlistedMergeTests(KEYS_TEST)]);
  for (const [path, text] of joined) write(s.wt, path, text);
  await askChanges(s, SPEC_FINDING, TEST_FINDING);

  const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expect(conflictsOf(brief)).toContain(KEYS);
  for (const { text } of [SPEC_FINDING, TEST_FINDING]) expect(group(brief, FINDINGS)).toContain(text);
  expect(brief).toMatch(/\banswer\b[^.\n]*\bfindings?\b/i);
  expect(brief).toMatch(/may change the spec text of `?SET-002\/R1\b/);
  expect(brief).toMatch(/other spec change[^.\n]*outside[^.\n]*conflict[^.\n]*\brefused\b/i);
  expect(brief).toMatch(/\bneeds? no `?reason\b/);
  expect(brief).not.toMatch(/back to the spec-writer|Spec paths are excluded/);

  // A test that fails still refuses the report.
  replace(s.wt, SET_TWO, R1, NEW_R1);
  write(s.wt, KEYS_TEST, "readKey('a');\n");
  expect((await reportProblems(s.wt, LISTED)).join('\n')).toContain(S4_TITLE);
  write(s.wt, KEYS_TEST, "showKey('****1234');\n");
  expect(await reportProblems(s.wt)).toEqual([unlistedTests(KEYS_TEST)]);

  const out = await advance(s.fx, PROP, implemented(PROP, `Answered the review${LISTED}`));
  expect(JSON.parse(out.stdout), out.stderr).toMatchObject({ status: 'open', next: 'reviewer', problems: [] });
  expect(out.stderr).not.toContain('proof run');
  expect(records(s.wt, PROP).at(-1)).toMatchObject({ role: 'implementer', result: 'done', testEdits: [{ path: KEYS_TEST, scenario: S4 }] });

  const review = briefOf(await startStage(s.fx, PROP, 'reviewer'));
  expect(conflictsOf(review)).toMatch(/(without a|no|names no|gives no) `?reason\b[^.\n]*\bscenario\b/i);
  const [before = '', shown = ''] = group(review, 'Diff').split('### Tests the implementer changed\n');
  expect(before).not.toContain('diff --git');
  expect(shown.split('\n')[0]).toBe(`- ${KEYS_TEST}: ${S4}`);
  const patches = shown.split(/^diff --git /m).slice(1);
  expect(patches[0]).toContain("-showKey('a');\n+showKey('****1234');");
  const others = patches.slice(1).join('');
  expect(others).toContain(`-${R1}\n+${NEW_R1}`);
  expect(others).toMatch(/^-<<<<<<< /m);
  expect(others).not.toContain(KEYS_TEST);
}, TIMEOUT);

it('PIP-060/S28 A correction may change what the review of the merge asks for, also when main clashed anew', async () => {
  const s = await joining('merge-s28-anew');
  await askChanges(s, SPEC_FINDING, TEST_FINDING);
  const newR3 = `${R3.slice(0, -1)}, in every window.`;
  work(s.fx.repo, 'Main moves on again', { [KEYS]: 'base again\n', [SET_TWO]: read(s.fx.repo, SET_TWO).replace(R3, newR3) });
  await startStage(s.fx, PROP, 'implementer');
  expect(unmerged(s.wt)).toEqual([KEYS]);
  expect(read(s.wt, SET_TWO)).toContain(newR3);
  resolve(s.wt, KEYS, `${BOTH_LINES}base again\n`);
  correct(s.wt);
  expect(await accepted(s.fx, PROP, implemented(PROP, `Answered the review${LISTED}`))).toMatchObject({ next: 'reviewer' });
  expect(read(s.wt, SET_TWO)).toContain(`${NEW_R1}\n${R2}\n${newR3}`);
}, TIMEOUT);

it('PIP-060/S28 A correction may change what the review of the merge asks for, and no other spec text', async () => {
  const s = await joining('merge-s28-other');
  await askChanges(s, SPEC_FINDING, TEST_FINDING);
  await startStage(s.fx, PROP, 'implementer');
  correct(s.wt);
  const others: [name: string, path: string, change: () => void][] = [
    ['an uncited rule', SET_TWO, () => { replace(s.wt, SET_TWO, R2, '- R2: One key for each provider.'); }],
    ['a new scenario', SET_TWO, () => { replace(s.wt, SET_TWO, '## Rules\n', `${ADDED.replace('S4: Show', 'S5: Show again')}## Rules\n`); }],
    ['the config', 'spec/config.json', () => { config(s.wt, { maxHandoffs: 3 }); }],
  ];
  for (const [name, path, change] of others) {
    const kept = read(s.wt, path);
    change();
    expect((await reportProblems(s.wt, LISTED)).join('\n'), name).toContain(path);
    if (name === 'an uncited rule') {
      expect(refusal(await advance(s.fx, PROP, implemented(PROP, `Answered the review${LISTED}`))).text).toContain(path);
      expect(ticket(s.wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
      expect(records(s.wt, PROP)).not.toContainEqual(expect.objectContaining({ role: 'spec-writer', result: 'reopened' }));
    }
    write(s.wt, path, kept);
  }
  // Without the other change the report is right, so each refusal above is about it.
  expect(await reportProblems(s.wt, LISTED)).toEqual([]);
}, TIMEOUT);

it('PIP-060/S28 A correction may change what the review of the merge asks for, so no spec text without a spec finding', async () => {
  const s = await joining('merge-s28-closed');
  await askChanges(s, { ...SPEC_FINDING, spec: undefined }, TEST_FINDING);
  await startStage(s.fx, PROP, 'implementer');
  correct(s.wt);
  expect(await reportProblems(s.wt, LISTED)).toEqual([CLOSED]);
}, TIMEOUT);

it('PIP-060/S28 A correction may change what the review of the merge asks for, but never a protected file', async () => {
  const s = await joining('merge-s28-protected', { protectedGlobs: [KEYS_TEST, SET_TWO] });
  await askChanges(s, SPEC_FINDING, TEST_FINDING);
  await startStage(s.fx, PROP, 'implementer');
  correct(s.wt);
  const guarded = `protected files may not change: revert ${SET_TWO}, ${KEYS_TEST}`;
  expect(await reportProblems(s.wt)).toEqual([unlistedTests(KEYS_TEST), guarded]);
  expect(await reportProblems(s.wt, LISTED)).toEqual([guarded]);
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
