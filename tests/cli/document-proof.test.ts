import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { testGitEnv } from '../git-environment';
import { REPO, trackChild } from '../helpers';
import { cli, config, gitOk, passed, pending, waitFor } from './stage-selection-fixture';
import {
  documentationStage, moveProviderTest, noLiteralTitle, PRV, PRV_FILE, PRV_TITLE, PROOF_NOTICE, proofNeedsChangedTest,
  readCheck, redRequired, SET, SET_FILE, SET_TITLE, TICKET, UNDOCUMENTED, unchangedSource, UPDATED_ASSERTION,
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
      const out = await stage.fx.spec(stage.message([PRV]), 'check-report', 'tester', TICKET, '--fresh', '--format', 'json');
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
  const options = { role: 'implementer' as const, settingsOnly: true, writer: [SET], seedRunning: true };
  const stage = await documentationStage(options);
  const out = await stage.check();
  const refused = readCheck(out);
  expect.soft(out.code).toBe(1);
  expect.soft(refused.ok).toBe(false);
  expect.soft(refused.problems).toEqual([expect.stringContaining(SET)]);
  expect.soft(refused.problems[0] ?? '').toMatch(proofNeedsChangedTest);
  expect(stage.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);

  const originalAssertion = 'expect(6).toBeGreaterThan(0)';
  const changedAssertion = 'expect(6).toBe(6)';
  const declaration = `\nit.each(['claude', 'gemini'])('${SET_TITLE} for %s', () => { ${originalAssertion}; });\n`;
  const curried = await documentationStage({ ...options, settingsTest: declaration });
  const file = join(curried.fx.repo, SET_FILE);
  const source = readFileSync(file, 'utf8');
  expect(source).toContain(declaration);
  writeFileSync(file, source.replace(originalAssertion, changedAssertion));
  const rows = curried.inventory.map((row) => row.title === SET_TITLE ? passed(`${SET_TITLE} for claude`) : row);
  curried.results('stage', rows);
  curried.results('proof', rows);

  const accepted = await curried.check();
  const check = readCheck(accepted);
  expect.soft(accepted.code, check.problems.join('\n')).toBe(0);
  expect.soft(check).toMatchObject({ ok: true, problems: [] });
  const calls = curried.calls();
  expect.soft(calls.map(({ tree }) => tree)).toEqual(['stage', 'proof']);
  expect.soft(calls[1]?.settings).toContain(declaration.replace(originalAssertion, changedAssertion));
}, TIMEOUT);

it('PIP-048/S1 One ineligible claim stops both test runs', async () => {
  const waiting = 'waiting for a test run to finish';
  const env = { SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '50', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' };
  for (const claimant of ['tester', 'spec-writer']) {
    for (const surface of ['check', 'advance']) {
      const stage = await documentationStage({ unchangedTest: true, writer: [claimant === 'tester' ? SET : PRV] });
      const docs = [claimant === 'tester' ? PRV : SET];
      const root = join(stage.fx.repo, 'spec');
      const moved = moveProviderTest(stage.fx.repo);
      stage.results('stage', stage.inventory, moved);
      stage.results('proof', stage.inventory, moved);

      const gate = join(stage.scratch, 'stage-gate');
      writeFileSync(gate, '');
      const holder = trackChild(spawn(process.execPath, [
        join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), 'test', '--root', root,
      ], { cwd: stage.fx.repo, env: testGitEnv(process.env), stdio: 'ignore' }));
      const heldRun = new Promise((resolve, reject) => {
        holder.once('error', reject);
        holder.once('close', resolve);
      });
      let out: Awaited<ReturnType<typeof cli>> | undefined;
      let check: ReturnType<typeof cli> | undefined;
      let stderr = '';
      const label = `${surface}, ${claimant} claim`;
      try {
        await waitFor(() => stage.calls().length === 1, heldRun, 'the other test command holds the only turn', 30_000);
        const argv = surface === 'check' ? ['check-report', 'tester', TICKET] : ['ticket', 'advance', TICKET, '--report', '-'];
        check = cli(stage.fx.repo, root, stage.message(docs), [...argv, '--format', 'json'], env, (chunk) => { stderr += chunk; })
          .then((result) => { out = result; return result; });
        await waitFor(() => out !== undefined || stderr.includes(waiting), heldRun, `${label} completes or requests a turn`, 20_000);
        expect.soft(out?.code, label).toBe(1);
        expect.soft(stderr, label).not.toContain(waiting);
        const records = (folder: string) => {
          const path = join(stage.fx.repo, '.git', folder);
          return existsSync(path) ? readdirSync(path) : [];
        };
        expect.soft(records('spec-test-requests'), label).not.toContain(String(process.pid));
        expect.soft(records('spec-test-runs'), label).toContain(String(holder.pid));
        expect.soft(stage.calls().map(({ tree }) => tree), label).toEqual(['stage']);
      } finally {
        rmSync(gate, { force: true });
        await Promise.all([heldRun, check]);
      }
      const checked = await check;
      const { problems } = readCheck(checked);
      const refusal = problems.find((problem) => problem.includes(PRV)) ?? '';
      expect.soft(refusal, label).toMatch(unchangedSource);
      expect.soft(refusal, label).toMatch(proofNeedsChangedTest);
      expect.soft(problems.join('\n'), label).not.toContain(SET);
      expect.soft(stage.calls().map(({ tree }) => tree), label).toEqual(['stage']);
    }
  }
}, TIMEOUT);

it('PIP-048/S5 Recording checks the claims against the inputs it will record', async () => {
  for (const variant of ['test removed', 'extra claim', 'base policy changed', 'matching inputs'] as const) {
    // Seed a legacy running stage without an authoritative routingBase record.
    const stage = await documentationStage({ settingsChanged: true, seedRunning: true });
    const moved = moveProviderTest(stage.fx.repo);
    expect(gitOk(stage.fx, 'status', '--short', '--', moved)).toBe(`?? ${moved}`);
    stage.results('stage', stage.rowsWithFailure(SET_TITLE), moved);
    stage.results('proof', stage.inventory, moved);
    const checked = await stage.check([PRV]);
    expect(checked.code, checked.stdout + checked.stderr).toBe(0);
    const before = stage.fx.ticket(TICKET)?.history.length ?? 0;
    expect(stage.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);

    if (variant === 'test removed') rmSync(join(stage.fx.repo, moved));
    if (variant === 'base policy changed') {
      gitOk(stage.fx, 'switch', '-q', 'main');
      config(stage.fx.repo, (cfg) => { cfg.testGlobs = [PRV_FILE, SET_FILE]; });
      gitOk(stage.fx, 'add', 'spec/config.json');
      gitOk(stage.fx, 'commit', '-qm', 'Exclude the moved test from the base policy');
      gitOk(stage.fx, 'switch', '-q', `ticket/${TICKET}`);
    }
    const docs = variant === 'extra claim' ? [PRV, SET] : [PRV];
    const out = await stage.advance(docs);
    const history = stage.fx.ticket(TICKET)?.history ?? [];
    expect.soft(stage.calls().map(({ tree }) => tree), variant).toEqual(['stage', 'proof']);
    if (variant === 'matching inputs') {
      expect.soft(out.code, out.stdout + out.stderr).toBe(0);
      expect.soft(out.stderr).toMatch(/^tests: reused the test run made at .+ on this tree$/m);
      expect.soft(out.stderr).toMatch(/^tests: reused the proof run made at .+ on this tree$/m);
      expect.soft(history.slice(before)).toEqual([expect.objectContaining({ role: 'tester', result: 'done', documents: [PRV] })]);
    } else {
      expect.soft(out.code, variant).toBe(1);
      const id = variant === 'extra claim' ? SET : PRV;
      const problem = readCheck(out).problems.find((line) => line.includes(id)) ?? '';
      expect.soft(problem, variant).toMatch(variant === 'extra claim' ? unchangedSource : noLiteralTitle);
      expect.soft(out.stderr, variant).not.toMatch(/^tests: reused/m);
      expect.soft(history.slice(before).some((entry) => entry.role === 'tester' && entry.result === 'done'), variant).toBe(false);
    }
  }
}, TIMEOUT);
