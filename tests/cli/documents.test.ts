import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { gitFixture, report, tempDir, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { check, commit, config, entry, failed, gitOk, names, passed, quote, selectionFixture, start } from './stage-selection-fixture';
import { documentationStage, insertScenario, PRV, PRV_TITLE, readCheck, redRequired, SET, SET_TITLE, TICKET } from './documents-fixture';

const TIMEOUT = 120_000;

async function writerStage() {
  const calls = join(tempDir('documents-writer-'), 'calls');
  const fx = gitFixture('documents-writer', {
    setup(dir) { config(dir, (cfg) => { cfg.testCommand = `printf x >> ${quote(calls)}`; }); },
  });
  const start = await fx.spec('', 'ticket', 'start', TICKET, 'spec-writer');
  expect(start.code, start.stderr).toBe(0);
  fx.apply('reference/PROP-201.spec-writer.patch');
  const message = (documents: string[]) => report(`role: spec-writer\nticket: ${TICKET}\nresult: done\nsummary: Added gemini\nchanged: [PRV-001]\ndocuments: ${JSON.stringify(documents)}\n${validSpecWriterChecklist('PRV-001/S4', 'PRV-001/S1')}`);
  return { fx, message, ranTests: () => existsSync(calls) };
}

function expectIneligible(problems: string[]) {
  expect(problems).toHaveLength(2);
  for (const id of ['PRV-001/S2', 'PRV-001/S9']) {
    const problem = problems.find((item) => item.includes(id));
    expect(problem ?? '', id).toMatch(/(?:did not|neither).*add.*chang/i);
  }
}

it('PIP-006/S27 A proposal that only documents today\'s behaviour passes its tester stage', async () => {
  const stage = await documentationStage({ writer: [PRV, SET] });
  const out = await stage.check();
  expect.soft(readCheck(out), out.stderr).toMatchObject({ ok: true, problems: [] });
  expect.soft(out.code).toBe(0);
  expect(stage.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);
}, TIMEOUT);

it('PIP-006/S28 An undocumented changed scenario still starts red', async () => {
  const stage = await documentationStage({
    writer: [SET],
    history: [entry('tester', { documents: [PRV] }), entry('tester', { result: 'reopened' })],
  });
  const green = await stage.check();
  expect(green.code).toBe(1);
  expect(readCheck(green).problems).toEqual([redRequired(PRV)]);
  stage.results('stage', stage.rowsWithFailure(PRV_TITLE));
  stage.results('proof', stage.rowsWithFailure(PRV_TITLE));
  const red = await stage.fx.spec(stage.message(), 'check-report', 'tester', TICKET, '--fresh', '--format', 'json');
  expect(red.code, red.stderr).toBe(0);
  expect.soft(readCheck(red), red.stderr).toMatchObject({ ok: true, problems: [] });
  expect(stage.calls().filter(({ tree }) => tree === 'proof').length).toBeGreaterThan(0);
}, TIMEOUT);

it('PIP-006/S29 Before the implementer, a documented scenario still needs a passing test', async () => {
  const stage = await documentationStage({ writer: [PRV, SET], flakyRerun: true });
  stage.results('stage', stage.rowsWithFailure(PRV_TITLE).filter(({ title }) => title !== SET_TITLE));
  const out = await stage.check();
  expect(readCheck(out).problems).toEqual([
    'no test covers SET-001/S4; name it "SET-001/S4 <scenario title>"',
    `the test "${PRV_TITLE}" fails, but the spec-writer listed ${PRV} under documents as behaviour the code already has; make the test check what the code does, or report a blocker that cites ${PRV}`,
  ]);
  expect(stage.calls().filter(({ tree }) => tree === 'stage')).toHaveLength(2);
}, TIMEOUT);

it('PIP-006/S30 A spec-writer may list only added or changed scenarios', async () => {
  const { fx, message, ranTests } = await writerStage();
  const file = join(fx.repo, 'spec/modules/providers/features/PRV-001-stream-a-reply.md');
  const before = readFileSync(file, 'utf8');
  expect(before).toContain('content is "Hello"');
  writeFileSync(file, before.replace('content is "Hello"', 'content is "Hello!"'));
  const check = (ids: string[]) => fx.spec(message(ids), 'check-report', 'spec-writer', TICKET, '--format', 'json');
  const eligible = [PRV, 'PRV-001/S1'];
  const accepted = await check(eligible);
  expect.soft(accepted.code).toBe(0);
  expect.soft(readCheck(accepted), accepted.stderr).toMatchObject({ ok: true, problems: [], report: { documents: eligible } });
  commit(fx, 'Record the added and edited scenarios on the ticket');
  gitOk(fx, 'branch', 'side');
  config(fx.repo, (cfg) => { cfg.baseBranch = 'side'; });
  commit(fx, 'The ticket names a ref that already contains the changed scenarios');
  const redirected = await check(eligible);
  expect.soft(redirected.code).toBe(0);
  expect.soft(readCheck(redirected), redirected.stderr).toMatchObject({ ok: true, problems: [], report: { documents: eligible } });
  const refused = await check([...eligible, 'PRV-001/S2', 'PRV-001/S9']);
  expect(refused.code).toBe(1);
  expectIneligible(readCheck(refused).problems);
  expect(ranTests()).toBe(false);
}, TIMEOUT);

it('PIP-006/S31 Ineligible reports cannot list documents', async () => {
  const reviewer = await documentationStage({ addedOnly: true, role: 'reviewer', history: [entry('tester'), entry('implementer')] });
  const reportForReviewer = (docs: string) => report(`role: reviewer\nticket: ${TICKET}\nresult: done\nsummary: Approved\nverdict: approve${docs}`);
  const review = (docs: string) => reviewer.fx.spec(reportForReviewer(docs), 'check-report', 'reviewer', TICKET, '--format', 'json');
  expect(readCheck(await review('')).ok).toBe(true);
  expect.soft(readCheck(await review(`\ndocuments: [${PRV}]`)).problems).toEqual([
    expect.stringMatching(/documents.*(?:role|reviewer|writer|tester)|reviewer.*documents/i),
  ]);

  for (const buildHistory of [false, true]) {
    const history = buildHistory ? [entry('implementer', { result: 'blocked', lane: 'full' })]
      : [entry('tester'), entry('implementer')];
    const later = await documentationStage({ addedOnly: true, seedRunning: true, buildHistory, history });
    later.results('stage', later.rowsWithFailure(PRV_TITLE));
    expect(readCheck(await later.check()).ok).toBe(true);
    const out = await later.check([SET]);
    expect.soft(out.code).toBe(1);
    expect.soft(readCheck(out).problems).toEqual([expect.stringMatching(/documents.*implementer|implementer.*documents/i)]);
  }

  const bug = selectionFixture({ select: false });
  gitOk(bug.fx, 'switch', '-qc', 'ticket/BUG-301');
  insertScenario(bug.fx.repo, 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md',
    '### S5: Keeps the first chunk\nGiven the active provider streamed a chunk\nWhen the fallback rate-limits\nThen the reply keeps the first chunk\n\n');
  commit(bug.fx, 'Add a scenario to exercise the report eligibility rule');
  await start(bug, 'tester', 'BUG-301');
  bug.results('full', names(bug.fx.repo, ['PRV-002']).map((name) => name.startsWith('PRV-002/S3 ') ? failed(name) : passed(name)), { code: 1 });
  const bugCheck = (docs: string) => check(bug, 'tester', 'BUG-301', report(`role: tester\nticket: BUG-301\nresult: done\nsummary: Reproduced the bug\n${validTesterMutations('PRV-002/S3')}${docs}`));
  expect(readCheck(await bugCheck('')).ok).toBe(true);
  const bugOut = await bugCheck('\ndocuments: [PRV-002/S5]');
  expect.soft(bugOut.code).toBe(1);
  expect.soft(readCheck(bugOut).problems).toEqual([expect.stringMatching(/documents.*(?:bug|proposal)|(?:bug|proposal).*documents/i)]);

  const eligible = await documentationStage({ addedOnly: true });
  eligible.results('stage', eligible.rowsWithFailure(PRV_TITLE));
  expectIneligible(readCheck(await eligible.check(['PRV-001/S2', 'PRV-001/S9'])).problems);
}, TIMEOUT);

it('PIP-008/S24 Documented scenarios are kept in the record of the stage that declared them', async () => {
  const writer = await writerStage();
  const recorded = await writer.fx.spec(writer.message([SET]), 'ticket', 'advance', TICKET, '--format', 'json');
  expect(recorded.code, recorded.stderr).toBe(0);
  expect(writer.fx.ticket(TICKET)?.history.at(-1)).toMatchObject({ role: 'spec-writer', documents: [SET] });
  expect(writer.fx.ticket(TICKET)?.changed).toEqual(expect.arrayContaining([PRV, SET]));

  const tester = await documentationStage({ writer: [SET] });
  const before = tester.fx.ticket(TICKET)?.history ?? [];
  const accepted = await tester.advance([PRV]);
  expect.soft(accepted.code, accepted.stderr).toBe(0);
  expect.soft(tester.fx.ticket(TICKET)?.history.slice(0, -1)).toEqual(before);
  expect.soft(tester.fx.ticket(TICKET)?.history.at(-1)).toMatchObject({ role: 'tester', documents: [PRV] });

  const unknown = await documentationStage();
  unknown.results('proof', unknown.rowsWithFailure(PRV_TITLE));
  const history = unknown.fx.ticket(TICKET)?.history;
  const refused = await unknown.advance([PRV, SET]);
  expect.soft(refused.code).toBe(1);
  expect.soft(JSON.parse(refused.stdout)).toMatchObject({ attempt: 1, problems: [expect.stringMatching(/PRV-001\/S4.*fail|fail.*PRV-001\/S4/i)] });
  expect.soft(loadReportRefusals(unknown.fx.repo, TICKET, 'tester')).toBe(1);
  expect.soft(unknown.fx.ticket(TICKET)?.history).toEqual(history);

  const noDocs = await documentationStage();
  noDocs.results('stage', noDocs.rowsWithFailure(PRV_TITLE));
  const done = await noDocs.advance();
  expect(done.code, done.stderr).toBe(0);
  expect(noDocs.fx.ticket(TICKET)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done' });
  expect(noDocs.fx.ticket(TICKET)?.history.at(-1)).not.toHaveProperty('documents');
  const blockedStage = await documentationStage();
  const blocked = await blockedStage.fx.spec(report(`role: tester\nticket: ${TICKET}\nresult: blocked\nsummary: Needs a decision\nblockers: [{text: "An expected value is unclear", cites: [${PRV}]}]`), 'ticket', 'advance', TICKET, '--format', 'json');
  expect(blocked.code, blocked.stderr).toBe(0);
  expect(blockedStage.fx.ticket(TICKET)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'blocked' });
  expect(blockedStage.fx.ticket(TICKET)?.history.at(-1)).not.toHaveProperty('documents');
}, TIMEOUT);
