// PIP-061/S2, S4, S5 and S7: the test a finding asked for is proved on the code before the implementation, by the first
// implementer stage that ends done after the review and by no other.
import { expect, it } from 'vitest';
import { eventPath } from '../../src/core/ticket-events';
import { git } from '../../src/io/git';
import { testEdits, validTesterMutations } from '../helpers';
import {
  BUG, CODE, DELAY, FALLBACK, LISTED, NOT_PROVED, PROOF, PROP, R1, S4, SET, STOPPED, TEST, TESTER_DONE, TIMEOUT,
  fixStage, reviewRound, S4_TITLE, testFile, testOf, type Round,
} from './fix-stage-fixture';
import { ONE, briefOf, refusal, resolve, reviewed, work } from './merge-stage-fixture';
import { g, read, replace, ticketPath, write } from './next-waits-fixture';
import { group } from './reviewer-diff-helpers';

/** What a test reads that passes with and without the implementation. */
const ALWAYS = ['src/app.ts', ''] as const;
const BLOCKED = { result: 'blocked', blockers: [{ text: 'The test is wrong', cites: [S4], tests: true }], testEdits: [{ path: TEST, scenario: S4 }] };
const STRONGER = testFile(testOf(S4_TITLE, [CODE, DELAY], [CODE, STOPPED]));
const WORKS = `export const ${DELAY};\nexport const ${STOPPED};\n`;

async function refusedThenProved(s: Round): Promise<void> {
  s.strengthen(ALWAYS);
  const refused = await s.check(s.done(LISTED));
  expect(refused.problems, refused.stderr).toEqual([NOT_PROVED(S4)]);
  expect(refused.stderr).toContain(PROOF);
  s.strengthen();
  const accepted = await s.check(s.done(LISTED));
  expect(accepted, accepted.stderr).toMatchObject({ ok: true, problems: [] });
  expect(accepted.stderr).toContain(PROOF);
}

it('PIP-061/S4 A test written for a tests finding must fail without the implementation', async () => {
  await refusedThenProved(await fixStage('proof-s4'));
}, TIMEOUT);

it('PIP-061/S4 A test no stage changed since the review does not serve', async () => {
  const s = await fixStage('proof-s4-second', { secondTest: true });
  await refusedThenProved(s);
}, TIMEOUT);

it('PIP-061/S4 A bug is held to the same proof, over only the files with the tests of its scenario', async () => {
  const s = reviewRound('proof-s4-bug', { id: BUG, findings: [{ cites: [SET], tests: true }], scenarioCommand: true });
  await s.start();
  s.code();
  s.strengthen(ALWAYS);
  const { problems, stderr } = await s.check(s.done(testEdits([TEST, SET])));
  expect(problems, stderr).toEqual([NOT_PROVED(SET)]);
  expect(s.runs().filter(({ tree }) => tree === 'proof')).toEqual([{ tree: 'proof', files: [TEST] }]);
}, TIMEOUT);

it('PIP-061/S4 The failing test an earlier hand-off committed serves the next fix stage', async () => {
  for (const change of ['the code', 'nothing']) {
    const s = reviewRound('proof-s4-handoff');
    s.record('implementer', BLOCKED, { [CODE]: WORKS, [TEST]: STRONGER });
    s.record('tester', { passed: false });
    await s.start();
    if (change === 'the code') write(s.wt, CODE, `${WORKS}// Reads the delay once.\n`);
    const checked = await s.check(s.done());
    expect(checked, `${change}: ${checked.stderr}`).toMatchObject({ ok: true, problems: [] });
    expect(checked.stderr, change).toContain(PROOF);
  }
}, TIMEOUT);

it('PIP-061/S4 A failure of the tester\'s stub counts as the test failing', async () => {
  const s = await fixStage('proof-s4-stub', { stub: true });
  const checked = await s.check(s.done(LISTED));
  expect(checked, checked.stderr).toMatchObject({ ok: true, problems: [] });
  expect(checked.stderr).toContain(PROOF);
}, TIMEOUT);

it('PIP-061/S4 The committed finding still asks for the proof when the stage unmarks it in the ticket file', async () => {
  const s = await fixStage('proof-s4-unmarked');
  replace(s.wt, ticketPath(PROP), ',"tests":true', '');
  await refusedThenProved(s);
}, TIMEOUT);

it('PIP-061/S4 A test written for a tests finding must fail without the implementation even when the working event log is empty', async () => {
  const s = reviewRound('proof-s4-empty-events', { splitHistory: true });
  await s.start();
  s.code();
  write(s.wt, eventPath(ticketPath(PROP)), '');
  await refusedThenProved(s);
}, TIMEOUT);

it('PIP-061/S4 No proof is judged on code that Git could not merge with the base', async () => {
  for (const [path, clean] of [[CODE, false], [TEST, true]] as const) {
    const s = reviewRound('proof-s4-clash', { stub: true });
    const resolved = read(s.wt, path);
    work(s.fx.repo, 'Main adds the same file', { [path]: '// from main\n' });
    expect(git(s.wt, ['merge', '-q', 'main']).code, path).toBe(1);
    resolve(s.wt, path, resolved);
    g(s.wt, 'commit', '-qm', 'Merge main');
    await s.start();
    s.code();
    s.strengthen();
    const checked = await s.check(s.done(LISTED));
    if (clean) expect(checked, checked.stderr).toMatchObject({ ok: true, problems: [] });
    else {
      expect(checked, checked.stderr).toMatchObject({ ok: false, problems: [expect.stringContaining('the test command gave no results: on the code before the implementation: ')] });
      expect(checked.problems[0]).toContain(path);
    }
  }
}, TIMEOUT);

it('PIP-061/S4 A scenario the ticket neither changes nor violates needs no proof run', async () => {
  const s = reviewRound('proof-s4-other', { findings: [{ cites: ['PRV-001/S1'], tests: true }] });
  await s.start();
  s.code();
  const checked = await s.check(s.done());
  expect(checked, checked.stderr).toMatchObject({ ok: true, problems: [] });
  expect(checked.stderr).not.toContain(PROOF);
}, TIMEOUT);

it('PIP-061/S2 After a hand-off that went to the spec-writer, the next implementer stage owes the proof', async () => {
  const routed = async (prefix: string) => {
    const s = reviewRound(prefix);
    s.record('implementer', BLOCKED, { [CODE]: WORKS, [TEST]: testFile(testOf(S4_TITLE, ALWAYS)) });
    s.record('spec-writer', { result: 'reopened' });
    s.spec(R1, `${R1}, and never otherwise`);
    s.record('spec-writer', {}, { [FALLBACK]: read(s.wt, FALLBACK) });
    s.record('spec-review', { verdict: 'approve' });
    s.record('tester', { passed: false, mutations: ['PRV-002/S3', S4].map((scenario) => ({ scenario, wrong: 'calls gpt' })) });
    await s.start();
    write(s.wt, CODE, `${WORKS}// Reads the delay once.\n`);
    return s;
  };
  await refusedThenProved(await routed('proof-s2-done'));

  const again = await routed('proof-s2-again');
  expect(await again.accept(again.handoff())).toMatchObject({ next: 'tester' });
  await again.start('tester');
  write(again.wt, TEST, STRONGER);
  expect(await again.accept(TESTER_DONE)).toMatchObject({ next: 'implementer' });
  expect(again.history().at(-1)).toMatchObject({ role: 'tester', result: 'done', passed: false });
}, TIMEOUT);

it('PIP-061/S5 An implementer repairs a wrong test in its first stage', async () => {
  const s = reviewRound('proof-s5', { until: 'tester' });
  await s.start();
  s.code();
  s.strengthen();
  const checked = await s.check(s.done(LISTED));
  expect(checked, checked.stderr).toMatchObject({ ok: true, problems: [] });
  expect(checked.stderr).not.toContain(PROOF);
  expect((await s.check(s.done(testEdits([TEST, 'PRV-002/S99'])))).problems).toEqual(['testEdits names PRV-002/S99, which is not in the spec']);

  const tester = reviewRound('proof-s5-tester', { until: 'spec-review' });
  await tester.start('tester');
  tester.strengthen();
  expect((await tester.check(tester.done(`${validTesterMutations('PRV-002/S3', S4)}\n${LISTED}`, 'tester'), 'tester')).problems).toContain('only the implementer lists testEdits');
}, TIMEOUT);

const OTHER_TEST = 'tests/other.test.ts';

it('PIP-061/S7 A merge stage is not a fix stage', async () => {
  const s = reviewRound('proof-s7', { files: { [ONE]: 'original\n', [OTHER_TEST]: '// other\n' }, branch: { [ONE]: 'ticket\n' } });
  work(s.fx.repo, 'Main moves on', { [ONE]: 'base\n' });
  await s.start();
  resolve(s.wt, ONE, 'ticket\nbase\n');
  write(s.wt, OTHER_TEST, '// edited by the stage\n');
  const refused = refusal(await s.advance(s.done(testEdits([OTHER_TEST, S4]))));
  expect(refused.problems).toEqual([`a merge stage changes only the tests that conflict; revert ${OTHER_TEST}`]);
  write(s.wt, OTHER_TEST, '// other\n');
  const merged = await s.advance(s.done());
  expect(JSON.parse(merged.stdout), merged.stderr).toMatchObject({ next: 'reviewer', problems: [] });
  expect(merged.stderr).not.toContain(PROOF);

  const diff = group(briefOf(await s.start('reviewer')), 'Diff');
  expect(diff).toContain(ONE);
  expect(diff).not.toContain(CODE);
  expect(await s.accept(reviewed(PROP, 'approve'))).toMatchObject({ status: 'open', next: 'implementer' });

  // The next implementer stage is the fix stage: it changes the cited spec text, and owes the proof.
  await s.start();
  s.code();
  s.spec(R1, `${R1}, and never otherwise`);
  await refusedThenProved(s);
  expect(await s.accept(s.done(LISTED))).toMatchObject({ next: 'reviewer' });
  expect(s.committed()).toEqual(expect.arrayContaining([CODE, FALLBACK, TEST]));
}, TIMEOUT);
