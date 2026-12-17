import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { passed, pending } from './stage-selection-fixture';
import {
  documentationStage, PRV, PRV_FILE, PRV_TITLE, PROOF_NOTICE, proofNeedsChangedTest,
  readCheck, redRequired, SET, SET_TITLE, TICKET, UNDOCUMENTED, UPDATED_ASSERTION,
} from './documents-fixture';

const TIMEOUT = 120_000;

it('PIP-033/S1 The tester can document existing behaviour without another spec stage', async () => {
  const mixed = await documentationStage({ writer: [SET], unchangedTest: true });
  mixed.editTest();
  mixed.addStub();
  const out = await mixed.check([PRV]);
  expect.soft(readCheck(out), out.stderr).toMatchObject({ ok: true, problems: [] });
  expect.soft(out.code).toBe(0);
  expect.soft(out.stderr.split('\n').filter((line) => line === PROOF_NOTICE)).toEqual([PROOF_NOTICE]);
  expect.soft(mixed.calls()).toMatchObject([
    { tree: 'stage', stub: true },
    { tree: 'proof', stub: false },
  ]);
  const proof = mixed.calls()[1];
  expect.soft(proof?.provider).toContain(UPDATED_ASSERTION);
  expect.soft(proof?.settings).toContain(SET_TITLE);

  const testerOnly = await documentationStage();
  expect(readCheck(await testerOnly.check([PRV, SET]))).toMatchObject({ ok: true, problems: [] });
  expect(testerOnly.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);

  const extra = await documentationStage({ writer: [SET], extra: true });
  const refused = await extra.check([PRV]);
  expect(refused.code).toBe(1);
  expect(readCheck(refused).problems).toEqual([redRequired(UNDOCUMENTED)]);
}, TIMEOUT);

it('PIP-033/S2 Passing on the tester\'s tree is not evidence that the base already passed', async () => {
  const stage = await documentationStage({ writer: [SET] });
  for (const [id, title] of [[PRV, PRV_TITLE], [SET, SET_TITLE]] as const) {
    for (const [label, rows, reason] of [
      ['failed', [...stage.rowsWithFailure(title), passed(`${title} with a second input`)], /fail|did not pass/i],
      ['skipped', stage.inventory.map((row) => row.title === title ? pending(title) : row), /no (?:passing test|test.*pass)|skip/i],
      ['missing', stage.inventory.filter((row) => row.title !== title), /no (?:passing )?test|missing|did not run/i],
    ] as const) {
      stage.results('proof', rows);
      const out = await stage.check([PRV]);
      const checked = readCheck(out);
      expect.soft(out.code, `${id} ${label}`).toBe(1);
      expect.soft(checked.ok, `${id} ${label}`).toBe(false);
      expect.soft(checked.problems.some((problem) => problem.includes(id) && reason.test(problem)
        && /before the build|proof|base code/i.test(problem)), `${id} ${label}: ${checked.problems.join('; ')}`).toBe(true);
    }
  }

  const unrun = await documentationStage({ writer: [SET] });
  unrun.results('proof', null);
  const before = unrun.fx.ticket(TICKET);
  const noResults = await unrun.advance([PRV]);
  expect.soft(noResults.code).toBe(3);
  expect.soft(JSON.parse(noResults.stdout)).toMatchObject({
    status: 'in_progress',
    problems: ['the test command gave no results: on the code before the build: the test command wrote no report'],
  });
  expect.soft(unrun.fx.ticket(TICKET)).toEqual(before);
  expect(loadReportRefusals(unrun.fx.repo, TICKET, 'tester')).toBe(0);
}, TIMEOUT);

it('PIP-033/S3 An unchanged passing base test cannot document a changed scenario', async () => {
  for (const claimant of ['spec-writer', 'tester']) {
    const stage = await documentationStage({
      writer: claimant === 'spec-writer' ? [PRV] : [],
      onlyChanged: true,
      unchangedTest: true,
    });
    const testerDocs = claimant === 'tester' ? [PRV] : [];
    const file = join(stage.fx.repo, PRV_FILE);
    const base = stage.fx.git('show', `main:${PRV_FILE}`);
    expect(base.code, base.stderr).toBe(0);
    expect(base.stdout).toContain(PRV_TITLE);
    const edited = readFileSync(file, 'utf8');
    expect(edited).toBe(base.stdout + "\nit('Unrelated test', () => { expect('x').toHaveLength(1); });\n");

    const out = await stage.check(testerDocs);
    const refused = readCheck(out);
    expect.soft(out.code, claimant).toBe(1);
    expect.soft(refused.ok, claimant).toBe(false);
    expect.soft(refused.problems.some((problem) => problem.includes(PRV) && proofNeedsChangedTest.test(problem)), claimant).toBe(true);

    stage.editTest();
    expect(readFileSync(file, 'utf8')).toContain(UPDATED_ASSERTION);
    const accepted = await stage.check(testerDocs);
    expect(stage.calls().at(-1)?.provider).toContain(UPDATED_ASSERTION);
    expect.soft(readCheck(accepted), accepted.stderr).toMatchObject({ ok: true, problems: [] });
    expect.soft(accepted.code).toBe(0);
  }
}, TIMEOUT);

it('PIP-024/S15 An unchanged passing test cannot prove a build-stage claim about a changed scenario', async () => {
  const stage = await documentationStage({ role: 'implementer', settingsOnly: true, writer: [SET] });
  const out = await stage.check();
  const refused = readCheck(out);
  expect.soft(out.code).toBe(1);
  expect.soft(refused.ok).toBe(false);
  expect.soft(refused.problems).toEqual([expect.stringContaining(SET)]);
  expect.soft(refused.problems[0] ?? '').toMatch(proofNeedsChangedTest);
  expect(stage.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);
}, TIMEOUT);
