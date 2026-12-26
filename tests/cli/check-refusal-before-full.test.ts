// PIP-037/R1 (PROP-292): a check command that refuses the report skips every otherwise required full
// run, and the refusal says so; selected runs still run and their complete results may be kept.
// The stage fixtures log each test command call; a check command fails while a flag file outside the
// tree exists, so toggling it changes no test reuse input.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { REPO, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { buildStage, cleanupAll, resetRuns } from './build-lane-fixture';
import {
  advance, append, check, checkJson, cli, failed, gitOk, message, names, passed, proposal, put, quote,
  selectionFixture, start, tester, waitFor, PROP, PRV, SET, TASK, TIMEOUT, type Selection,
} from './stage-selection-fixture';

afterAll(cleanupAll);

const SKIPPED = ' (tests did not run because this check failed)';
const FULL_SKIPPED = ' (full tests did not run because this check failed)';
const WAITING = 'waiting for a test run to finish';
const REUSED = /^tests: reused the test run made at .+ on this tree$/m;
const PROOF = 'tests: running the proof run on the code before the build';

/** A check command that fails, naming `path`, while the flag file in the fixture's scratch folder exists. */
const lint = (scratch: string, path = 'src/app.ts') =>
  `test ! -f ${quote(join(scratch, 'lint-fails'))} || { echo '${path}:3 unused'; exit 1; }`;
const failLint = (f: Selection, on: boolean) => {
  if (on) put(f.scratch, 'lint-fails', '');
  else rmSync(join(f.scratch, 'lint-fails'), { force: true });
};
const checkRuns = (repo: string) => join(repo, '.git/spec/check-runs');

/** TASK-101's implementer stage with only the unfiltered full command and the toggled lint command. */
async function fullOnlyStage() {
  const f = selectionFixture({ select: false, configure(cfg, _selected, _full, scratch) { cfg.checkCommands = [lint(scratch)]; } });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// The implementer changes the code.\n');
  return f;
}

/** TASK-101's implementer stage under changed-path selection with the toggled lint command. */
async function selectedStage() {
  const f = selectionFixture({ configure(cfg, _selected, _full, scratch) { cfg.checkCommands = [lint(scratch)]; } });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// The implementer changes the code.\n');
  return f;
}

const advanceJson = (f: Selection, input = message('implementer')) =>
  cli(f.fx.repo, 'spec', input, ['ticket', 'advance', TASK, '--report', '-', '--format', 'json']);

it.each(['check-report', 'advance'] as const)(
  'PIP-037/S7 A failed check refuses the report before a full test run (%s while another run holds the turn)', async (entry) => {
    const f = await fullOnlyStage();
    const problem = `${lint(f.scratch)} fails (exit 1): src/app.ts:3 unused`;
    const history = f.fx.ticket(TASK)?.history;
    failLint(f, true);

    // Another worktree's test run takes the only turn and holds it until its gate is removed.
    const other = join(f.scratch, 'other-worktree');
    gitOk(f.fx, 'worktree', 'add', '-q', '--detach', other, 'main');
    const gate = join(f.scratch, 'full-gate');
    put(f.scratch, 'full-gate', '');
    const holder = trackChild(spawn(process.execPath, [
      join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), 'test', '--root', join(other, 'spec'),
    ], { cwd: other, env: testGitEnv(process.env), stdio: 'ignore' }));
    const held = new Promise((resolve, reject) => {
      holder.once('error', reject);
      holder.once('close', resolve);
    });
    const env = { SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '50', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' };
    let stderr = '';
    let out: Awaited<ReturnType<typeof cli>> | undefined;
    let checking: Promise<unknown> | undefined;
    try {
      await waitFor(() => f.calls().length === 1, held, 'the other worktree\'s test command holds the only turn', 30_000);
      const argv = entry === 'check-report'
        ? ['check-report', 'implementer', TASK, '--format', 'json'] : ['ticket', 'advance', TASK, '--report', '-'];
      checking = cli(f.fx.repo, 'spec', message('implementer'), argv, env, (chunk) => { stderr += chunk; })
        .then((result) => { out = result; });
      await waitFor(() => out !== undefined || stderr.includes(WAITING), held, `${entry} finishes or waits for a turn`, 20_000);
      const turns = join(realpathSync(join(f.fx.repo, '.git')), 'spec-test-runs');
      const requests = join(realpathSync(join(f.fx.repo, '.git')), 'spec-test-requests');
      expect.soft(stderr, 'no test turn was requested').not.toContain(WAITING);
      expect.soft(out?.code, 'refused while the other run holds its turn').toBe(1);
      expect.soft(existsSync(turns) ? readdirSync(turns) : []).toContain(String(holder.pid));
      expect.soft(existsSync(requests) ? readdirSync(requests) : []).not.toContain(String(process.pid));
      expect.soft(f.calls().map(({ cwd }) => cwd), 'only the other worktree\'s run started').toEqual([realpathSync(other)]);
    } finally {
      rmSync(gate, { force: true });
      await Promise.all([held, checking]);
    }
    const result = out ?? { code: null, stdout: '', stderr: '' };
    const output = result.stdout + stderr + result.stderr;
    expect.soft(result.code, output).toBe(1);
    if (entry === 'check-report') {
      expect.soft(checkJson(result).problems).toContain(problem + SKIPPED);
      expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer'), 'check-report counts no attempt').toBe(0);
    } else {
      expect.soft(output).toContain(`- ${problem}${SKIPPED}\n`);
      expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer'), 'advance counts one refusal').toBe(1);
      expect.soft(f.fx.ticket(TASK)?.history, 'no done stage is recorded').toEqual(history);
    }
    expect.soft(existsSync(f.kept(TASK)), 'no full-run evidence is written').toBe(false);

    // The other form of the same entry point gives the same notice, still without a run.
    const calls = f.calls().length;
    if (entry === 'check-report') {
      const text = await cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK]);
      expect.soft(text.code).toBe(1);
      expect.soft(text.stdout + text.stderr).toContain(problem + SKIPPED);
    } else {
      const json = await advanceJson(f);
      expect.soft(json.code).toBe(1);
      expect.soft(checkJson(json).problems).toContain(problem + SKIPPED);
      expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(2);
    }
    expect.soft(f.calls()).toHaveLength(calls);

    // Lint passes later: the entry point runs the full command once and accepts its passing result.
    failLint(f, false);
    const accepted = entry === 'check-report' ? await check(f) : await advance(f);
    expect.soft(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
    expect(f.calls().slice(calls).map(({ mode, cwd }) => [mode, cwd])).toEqual([['full', realpathSync(f.fx.repo)]]);
  }, TIMEOUT);

it('PIP-037/S7 A failed check refuses the report before a full test run (advance with a kept full result)', async () => {
  const f = await fullOnlyStage();
  const problem = `${lint(f.scratch)} fails (exit 1): src/app.ts:3 unused`;
  const checked = await check(f);
  expect(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect(existsSync(f.kept(TASK)), 'the passing check keeps its full result').toBe(true);
  expect(f.modes()).toEqual(['full']);
  // Keep the full result but no check-command success, so advance runs lint again.
  rmSync(checkRuns(f.fx.repo), { recursive: true, force: true });
  failLint(f, true);

  const refused = await advance(f);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.stderr).toContain(`- ${problem}${SKIPPED}\n`);
  expect.soft(refused.stderr, 'no test reuse notice').not.toMatch(/^tests: reused/m);
  expect.soft(f.modes()).toEqual(['full']);
  expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);

  // The earlier full result is no longer eligible: a passing advance runs the full command afresh.
  failLint(f, false);
  const accepted = await advance(f);
  expect.soft(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
  expect.soft(accepted.stderr).not.toMatch(/^tests: reused/m);
  expect(f.modes()).toEqual(['full', 'full']);
}, TIMEOUT);

it('PIP-037/S7 A failed check refuses the report before a full test run (build stage with a proof)', async () => {
  const c = await buildStage('check-refusal-proof', { checkCommand: true });
  const problem = `${c.checkCommand} fails (exit 1): src/app.ts:3 unused${SKIPPED}`;
  c.flag('check-fail', true);
  resetRuns(c);
  const checked = await c.check();
  expect.soft(checked.code).toBe(1);
  expect.soft(checked.problems).toEqual([problem]);
  expect.soft(checked.stderr).not.toContain(PROOF);
  expect.soft(c.runCount(), 'neither the stage-tree run nor the proof starts').toBe(0);

  // A passing check keeps the stage-tree result and the proof; with no kept check success advance runs lint again.
  c.flag('check-fail', false);
  resetRuns(c);
  const passing = await c.check();
  expect(passing.problems, passing.stderr).toEqual([]);
  expect(c.runCount()).toBe(2);
  rmSync(checkRuns(c.fx.repo), { recursive: true, force: true });
  c.flag('check-fail', true);
  resetRuns(c);
  const refused = await c.advance();
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.json?.problems).toContain(problem);
  expect.soft(refused.stderr, 'neither kept run is reused').not.toMatch(/^tests: reused/m);
  expect.soft(refused.stderr).not.toContain(PROOF);
  expect(c.runCount(), 'neither the stage-tree run nor the proof starts').toBe(0);
}, 300_000);

it('PIP-037/S8 A refusal keeps only complete eligible stage-tree test evidence (check-report, then advance)', async () => {
  const f = await selectedStage();
  const problem = `${lint(f.scratch)} fails (exit 1): src/app.ts:3 unused`;
  failLint(f, true);
  const checked = await check(f);
  expect.soft(checked.code).toBe(1);
  // Nothing full was skipped, so the problem carries no notice.
  expect.soft(checkJson(checked).problems).toEqual([problem]);
  expect.soft(f.modes()).toEqual(['selected']);
  expect.soft(existsSync(f.kept(TASK)), 'check-report keeps the finished selected result').toBe(true);

  const refused = await advance(f);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(refused.stderr).toMatch(REUSED);
  expect.soft(refused.stderr).toContain(`- ${problem}\n`);
  expect.soft(f.modes(), 'advance reuses the selected result').toEqual(['selected']);
  expect.soft(existsSync(f.kept(TASK)), 'advance keeps the selected result').toBe(true);
  expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);

  failLint(f, false);
  const accepted = await advance(f);
  expect.soft(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
  expect.soft(accepted.stderr).toMatch(REUSED);
  expect(f.modes(), 'the refused attempt\'s selected result serves the passing advance').toEqual(['selected']);
}, TIMEOUT);

it('PIP-037/S8 A refusal keeps only complete eligible stage-tree test evidence (advance, then check-report)', async () => {
  const f = await selectedStage();
  const problem = `${lint(f.scratch)} fails (exit 1): src/app.ts:3 unused`;
  failLint(f, true);
  const refused = await advance(f);
  expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect.soft(f.modes()).toEqual(['selected']);
  expect.soft(existsSync(f.kept(TASK)), 'advance keeps the finished selected result').toBe(true);

  const refusedAgain = await check(f);
  expect.soft(refusedAgain.code, refusedAgain.stdout + refusedAgain.stderr).toBe(1);
  expect.soft(refusedAgain.stderr).toMatch(REUSED);
  expect.soft(checkJson(refusedAgain).problems).toEqual([problem]);
  expect.soft(f.modes(), 'check-report reuses the selected result while refusing').toEqual(['selected']);
  expect.soft(existsSync(f.kept(TASK)), 'check-report keeps the selected result').toBe(true);

  failLint(f, false);
  const checked = await check(f);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  expect.soft(checked.stderr).toMatch(REUSED);
  expect(f.modes(), 'check-report reuses the selected result once lint passes').toEqual(['selected']);
}, TIMEOUT);

it.each(['check-report', 'advance'] as const)(
  'PIP-037/S8 A refusal keeps only complete eligible stage-tree test evidence (tester, then %s after lint passes)', async (later) => {
    const f = await proposal('tester', { setup: { configure(cfg, _selected, _full, scratch) {
      cfg.checkCommands = [lint(scratch, 'tests/PRV-001.test.ts')];
    } } });
    append(f.fx.repo, 'tests/PRV-001.test.ts', '\n// The tester strengthens a test.\n');
    const red = names(f.fx.repo, ['PRV-001', 'SET-001']).map((title) => title === PRV || title === SET ? failed(title) : passed(title));
    f.results('selected', red, { code: 1 });
    f.results('full', red, { code: 1 });
    const command = lint(f.scratch, 'tests/PRV-001.test.ts');
    const problem = `${command} fails on tests/PRV-001.test.ts: tests/PRV-001.test.ts:3 unused; fix it before the implementer starts${FULL_SKIPPED}`;
    const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4');
    failLint(f, true);

    const checked = await check(f, 'tester', PROP, input);
    expect.soft(checked.code).toBe(1);
    expect.soft(checkJson(checked).problems).toContain(problem);    expect.soft(f.modes(), 'the selected command runs and the full inventory is skipped').toEqual(['selected']);
    expect.soft(existsSync(f.kept(PROP)), 'no stage-tree result is kept').toBe(false);

    const refused = await advance(f, 'tester', PROP, input);
    expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect.soft(refused.stderr).toContain(`- ${problem}\n`);
    expect.soft(refused.stderr).not.toMatch(/^tests: reused/m);
    expect.soft(f.modes()).toEqual(['selected', 'selected']);
    expect.soft(existsSync(f.kept(PROP)), 'no stage-tree result is kept').toBe(false);
    expect.soft(loadReportRefusals(f.fx.repo, PROP, 'tester')).toBe(1);

    failLint(f, false);
    const before = f.calls().length;
    const passing = later === 'check-report' ? await check(f, 'tester', PROP, input) : await advance(f, 'tester', PROP, input);
    expect.soft(passing.code, passing.stdout + passing.stderr).toBe(0);
    expect(f.calls().slice(before).map(({ mode }) => mode).sort(), 'both stage-tree commands run afresh').toEqual(['full', 'selected']);
  }, TIMEOUT);
