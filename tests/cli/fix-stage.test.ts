// PIP-061/S1 to S3 and PIP-001/S14: what one fix stage may change, and the stage its record leads to.
import { appendFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { eventPath, stageLines } from '../../src/core/ticket-events';
import { report, testEdits, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import {
  BUG, CHAIN_TEST, CODE, DELAY, FALLBACK, FINDINGS, LISTED, NOTES, PROP, R1, R2, S3_DELAY, S4, STOPPED, TEST, TIMEOUT, PROOF,
  fixStage, reviewRound, testFile, testOf, type Options, type Round,
} from './fix-stage-fixture';
import { BOTH_LINES, ONE, refusal, resolve, work } from './merge-stage-fixture';
import { commit, config, g, read,replace, ticketPath, write } from './next-waits-fixture';
import { CONTRACTS } from './short-route-fixture';

const S5 = 'PRV-002/S5';
const S5_TEST = 'tests/fallback-name.test.ts';
const REOPENED = [{ role: 'implementer', result: 'done' }, { role: 'spec-writer', result: 'reopened' }];
const commits = (s: Round) => Number(g(s.wt, 'rev-list', '--count', 'HEAD'));

function addScenario(s: Round): void {
  s.spec('## Rules\n', '### S5: The reply names its fallback\nGiven "gpt" is the enabled fallback\nWhen "claude" rate-limits\nThen the reply names "gpt" (R1)\n\n## Rules\n');
  write(s.wt, S5_TEST, testFile(testOf(`${S5} The reply names its fallback`, [CODE, DELAY])));
}
const WITH_S5 = testEdits([TEST, S4], [S5_TEST, S5]);

it('PIP-061/S1 One fix stage changes code, a test and the cited spec text', async () => {
  const s = await fixStage('fix-s1');
  const before = commits(s);
  expect(await s.accept(s.done(LISTED))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(commits(s)).toBe(before + 1);
  expect(s.committed()).toEqual(expect.arrayContaining([CODE, FALLBACK, TEST]));
  expect(s.history().at(-1)).toMatchObject({ role: 'implementer', result: 'done', testEdits: [{ path: TEST, scenario: S4 }] });
}, TIMEOUT);

it('PIP-061/S1 One fix stage changes code, a test and the steps an unmarked finding cites as documented', async () => {
  const s = await fixStage('fix-s1-documented', { findings: [...FINDINGS, { cites: ['PRV-002/S3'] }] });
  s.spec(S3_DELAY, 'And the delay is the longer of the two\n');
  expect(await s.accept(s.done(LISTED))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(s.history().at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
}, TIMEOUT);

it('PIP-005/S17 a spec file is refused, but not in the fix stage of PIP-061/S1', async () => {
  const fix = await fixStage('fix-s17');
  expect(await fix.check(fix.done(LISTED))).toMatchObject({ ok: true, problems: [] });
  const first = reviewRound('fix-s17-first', { until: 'tester' });
  await first.start();
  first.code();
  first.spec(R1, `${R1} at all`);
  expect((await first.check(first.done())).problems).toEqual([`the implementer never changes spec files; revert ${FALLBACK}`]);
}, TIMEOUT);

interface Other { name: string; change: (s: Round) => void; extra?: string; path: string; noProof?: boolean }
const editR2 = (s: Round) => { s.spec(R2, '- R2: One fallback per reply, never a chain.'); };
const OTHERS: Other[] = [
  { name: 'it added a scenario', change: addScenario, extra: WITH_S5, path: FALLBACK },
  { name: 'it edited a rule no spec finding cites', change: editR2, path: FALLBACK },
  { name: 'it edited the config', change: (s) => { config(s.wt, { maxHandoffs: 3 }); }, path: 'spec/config.json' },
  { name: 'it edited a file only specGlobs names', change: (s) => { write(s.wt, NOTES, 'Other notes.\n'); }, path: NOTES },
  { name: 'it removed the scenario and its test', path: TEST, noProof: true, change(s) {
    s.spec(/### S4: [\s\S]*?(?=## Rules\n)/, '');
    rmSync(join(s.wt, TEST));
  } },
  { name: 'its report lists the uncited rule under changed', change: editR2, extra: `${LISTED}\nchanged: [PRV-002/R2]`, path: FALLBACK },
  { name: 'it added the uncited rule to the finding in the ticket file', path: FALLBACK, change(s) {
    editR2(s);
    replace(s.wt, ticketPath(PROP), '"cites":["PRV-002/R1"]', '"cites":["PRV-002/R1","PRV-002/R2"]');
  } },
];

it.each(OTHERS)('PIP-061/S2 Any other spec change goes to the spec-writer: $name', async ({ change, extra = LISTED, path, noProof }) => {
  const s = await fixStage('fix-s2');
  change(s);
  const before = commits(s);
  const out = await s.advance(s.done(extra));
  expect(JSON.parse(out.stdout), out.stderr).toMatchObject({ status: 'open', next: 'spec-writer', problems: [] });
  expect(commits(s)).toBe(before + 1);
  expect(s.committed()).toEqual(expect.arrayContaining([CODE, FALLBACK, TEST, path]));
  expect(g(s.wt, 'status', '--porcelain')).toBe('');
  expect(s.history().slice(-2)).toMatchObject(REOPENED);
  if (noProof) expect(out.stderr).not.toContain(PROOF);
}, TIMEOUT);

it('PIP-061/S2 Any other spec change goes to the spec-writer: it ended as a hand-off', async () => {
  const s = await fixStage('fix-s2-handoff');
  addScenario(s);
  expect(await s.accept(s.handoff(WITH_S5))).toMatchObject({ status: 'open', next: 'spec-writer' });
  expect(s.committed()).toEqual(expect.arrayContaining([CODE, FALLBACK, TEST, S5_TEST]));
  expect(s.history().slice(-2)).toMatchObject([{ role: 'implementer', result: 'blocked' }, { role: 'spec-writer', result: 'reopened' }]);
}, TIMEOUT);

it('PIP-061/S2 Any other spec change goes to the spec-writer, but is refused in a merge stage that answers a review of its merge', async () => {
  const s = reviewRound('fix-s2-merge', { files: { [ONE]: 'original\n' }, branch: { [ONE]: 'ticket\n' } });
  work(s.fx.repo, 'Main moves on', { [ONE]: 'base\n' });
  await s.start();
  resolve(s.wt, ONE, BOTH_LINES);
  expect(await s.accept(s.done())).toMatchObject({ next: 'reviewer' });
  await s.start('reviewer');
  const finding = '[{ cites: [PRV-002/R1], text: "Name the workspace", spec: true, class: C9 }]';
  expect(await s.accept(s.done(`verdict: changes\nfindings: ${finding}`, 'reviewer'))).toMatchObject({ next: 'implementer' });
  await s.start();
  // The cited text alone is allowed, so the refusal is about the added scenario.
  s.spec(R1, `${R1}, and never otherwise`);
  expect((await s.check(s.done())).problems).toEqual([]);
  addScenario(s);
  const refused = refusal(await s.advance(s.done(testEdits([S5_TEST, S5]))));
  expect(refused.text).toContain(FALLBACK);
  expect(refused.text).not.toContain(S5_TEST);
  expect(s.history()).not.toContainEqual(expect.objectContaining({ role: 'spec-writer', result: 'reopened' }));
}, TIMEOUT);

const INVARIANTS = 'spec/core/invariants.md';
const KEYS = '### INV-002: API keys never appear in logs\nThe secret part of an API key is used only to call its provider.';
/** INV-001, which no finding cites, quotes the cited INV-002 beside its ID, above the definition itself. */
const QUOTED = `# Invariants

### INV-001: A conversation goes only to enabled providers
A provider that is not enabled never receives any part of a conversation. An entry looks like this:

\`\`\`text
${KEYS}
INV-002
\`\`\`

${KEYS}
`;
const GROUPED = `${QUOTED}\n## Later rules\n\nMore rules follow here.\n`;
/** The fix of S1 with a spec finding for INV-002 and one change to the invariants. */
async function invariantFix(prefix: string, invariants: string, from: string, to: string): Promise<Round> {
  const s = reviewRound(prefix, { findings: [{ cites: ['INV-002'], spec: true }, { cites: [S4], tests: true }], files: { [INVARIANTS]: invariants } });
  await s.start();
  s.code();
  s.strengthen();
  replace(s.wt, INVARIANTS, from, to);
  return s;
}

it.each([
  { name: 'it reordered an uncited example that quotes the cited invariant', invariants: QUOTED, from: `${KEYS}\nINV-002\n`, to: `INV-002\n${KEYS}\n` },
  { name: 'it edited the group heading after the cited invariant', invariants: GROUPED, from: '## Later rules', to: '## Other rules' },
])('PIP-061/S2 Any other spec change goes to the spec-writer: $name', async ({ invariants, from, to }) => {
  const s = await invariantFix('fix-s2-invariants', invariants, from, to);
  expect(await s.accept(s.done(LISTED))).toMatchObject({ status: 'open', next: 'spec-writer' });
  expect(s.committed()).toContain(INVARIANTS);
  expect(s.history().slice(-2)).toMatchObject(REOPENED);
}, TIMEOUT);

it('PIP-061/S1 One fix stage changes the text of a cited invariant whose old text an uncited example quotes', async () => {
  const s = await invariantFix('fix-s1-invariant', QUOTED, `\`\`\`\n\n${KEYS}`, `\`\`\`\n\n${KEYS.replace('used only', 'read only')}`);
  expect(await s.accept(s.done(LISTED))).toMatchObject({ status: 'open', next: 'reviewer' });
  expect(s.committed()).toContain(INVARIANTS);
}, TIMEOUT);

it('PIP-061/S2 Any other spec change goes to the spec-writer: not checked while the committed findings cannot be read', async () => {
  const s = await fixStage('fix-s2-unreadable');
  const live = read(s.wt, ticketPath(PROP));
  write(s.wt, ticketPath(PROP), 'No frontmatter.\n');
  commit(s.wt, 'Break the committed ticket', ticketPath(PROP));
  write(s.wt, ticketPath(PROP), live);
  expect(await s.check(s.done(LISTED))).toMatchObject({ ok: false, found: [{ kind: 'unavailableEvidence' }] });
  expect((await s.advance(s.done(LISTED))).code).toBe(3);
}, TIMEOUT);

it('PIP-061/S3 Without a spec finding the spec stays closed, also when the stage marks its finding in the ticket file', async () => {
  const s = reviewRound('fix-s3-marked', { findings: [{ cites: ['PRV-002/R1'] }] });
  await s.start();
  s.code();
  replace(s.wt, ticketPath(PROP), '"cites":["PRV-002/R1"]', '"cites":["PRV-002/R1"],"spec":true');
  replace(s.wt, CONTRACTS, 'Names one fake provider.', 'Names a fake provider.');
  expect((await s.check(s.done())).problems).toEqual([`the implementer never changes spec files; revert ${CONTRACTS}`]);
}, TIMEOUT);

it('PIP-061/S3 Without a spec finding the spec stays closed when the working log alone has a spec finding', async () => {
  const s = reviewRound('fix-s3-appended-review', { splitHistory: true, findings: [{ cites: ['PRV-002/R1'] }] });
  await s.start();
  s.code();
  appendFileSync(join(s.wt, eventPath(ticketPath(PROP))), stageLines([{
    at: '2026-10-28T10:10:00.000Z', role: 'reviewer', result: 'done', summary: 'Change the fallback rule',
    verdict: 'changes', assumed: [], findings: [{ cites: ['PRV-002/R1'], spec: true, class: 'C9', text: 'Change the rule' }],
  }]));
  replace(s.wt, CONTRACTS, 'Names one fake provider.', 'Names a fake provider.');
  expect((await s.check(s.done())).problems).toEqual([`the implementer never changes spec files; revert ${CONTRACTS}`]);
}, TIMEOUT);

it('PIP-061/S3 Without a spec finding the spec stays closed', async () => {
  for (const id of [PROP, BUG] as const) {
    const cites = [id === PROP ? S4 : 'SET-001/S4'];
    const findings: Options['findings'] = [{ cites, tests: true }, { cites }];
    const s = reviewRound('fix-s3', { id, findings });
    await s.start();
    replace(s.wt, CONTRACTS, 'Names one fake provider.', 'Names a fake provider.');
    expect((await s.check(s.done())).problems, id).toEqual([`the implementer never changes spec files; revert ${CONTRACTS}`]);
  }
}, TIMEOUT);

it('PIP-001/S14 A fix that adds to the spec goes on from the spec-writer', async () => {
  const s = await fixStage('fix-order');
  addScenario(s);
  expect(await s.accept(s.done(WITH_S5))).toMatchObject({ next: 'spec-writer' });
  await s.start('spec-writer');
  s.spec('Then the reply names "gpt" (R1)', 'Then the reply names "gpt" once (R1)');
  expect(await s.accept(s.done(`changed: [${S5}]\n${validSpecWriterChecklist(S5, 'PRV-002/S1')}`, 'spec-writer'))).toMatchObject({ next: 'spec-review' });
  await s.start('spec-review');
  expect(await s.accept(s.done('verdict: approve', 'spec-review'))).toMatchObject({ next: 'tester' });
  await s.start('tester');
  write(s.wt, S5_TEST, testFile(testOf(`${S5} The reply names its fallback`, [CODE, DELAY], [CODE, STOPPED])));
  write(s.wt, CHAIN_TEST, testFile(testOf('PRV-002/S3 Fallback provider also rate-limits', [CODE, DELAY])));
  expect(await s.accept(s.done(validTesterMutations('PRV-002/S3', S4, S5), 'tester'))).toMatchObject({ next: 'implementer' });
  await s.start();
  write(s.wt, CODE, `export const ${DELAY};\nexport const ${STOPPED};\nexport const named = 'gpt';\n`);
  expect(await s.accept(s.done())).toMatchObject({ next: 'reviewer' });

  // With the changes before the fix, two more rounds are over the limit of two.
  const changes = report(`role: reviewer\nticket: ${PROP}\nresult: done\nsummary: Not yet\nverdict: changes\nfindings: [{ cites: [${S5}], class: C9, text: "Name it once" }]`);
  await s.start('reviewer');
  expect(await s.accept(changes)).toMatchObject({ status: 'open', next: 'implementer' });
  await s.start();
  write(s.wt, CODE, `export const ${DELAY};\nexport const ${STOPPED};\nexport const named = ['gpt'];\n`);
  expect(await s.accept(s.done())).toMatchObject({ next: 'reviewer' });
  await s.start('reviewer');
  expect(await s.accept(changes)).toMatchObject({ status: 'blocked', next: null });
}, TIMEOUT);
