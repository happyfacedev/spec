// PIP-066 S1–S7: `spec check-report` reuses kept stage-tree and proof runs on the conditions advance uses.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { buildStage, cleanupAll, lines } from './build-lane-fixture';
import {
  append, checkJson, cli, commit, config, failed, gitOk, message, names, passed, put, quote,
  selectionFixture, start, tester, TASK, TIMEOUT, type Selection,
} from './stage-selection-fixture';

afterAll(cleanupAll);

const T1 = '2026-12-26T09:00:00.000Z';
const T2 = '2026-12-26T09:30:00.000Z';
const REUSE_T1 = `tests: reused the test run made at ${T1} on this tree`;
const RUNNING = 'tests: running the test command';
const SKIPPED = ' (tests did not run because this check failed)';
const TIMING = /^ran \d+(?:\.\d{0,2}[1-9])?s of a 600s limit$/;
const REUSED = /^tests: reused/m;

const lintCommand = (scratch: string) =>
  `test ! -f ${quote(join(scratch, 'lint-fails'))} || { echo 'src/app.ts:3 unused'; exit 1; }`;

async function taskStage(opts: Parameters<typeof selectionFixture>[0] = {}): Promise<Selection> {
  const f = selectionFixture({ select: false, ...opts });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Implementer change.\n');
  return f;
}

const checkTask = (f: Selection, now: string, ...extra: string[]) =>
  cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK, ...extra], {}, undefined, now);

it('PIP-066/S1 A second check-report reuses the first one\'s run', async () => {
  for (const extra of [[], ['--format', 'json']] as const) {
    const f = await taskStage();
    const first = await checkTask(f, T1, ...extra);
    expect(first.code, first.stderr).toBe(0);
    expect(f.calls()).toHaveLength(1);

    const second = await checkTask(f, T2, ...extra);
    expect.soft(f.calls(), extra.join(' ') || 'text').toHaveLength(1);
    expect.soft(second.stderr.split('\n')[0], extra.join(' ') || 'text').toBe(REUSE_T1);
    expect.soft(second.stdout, extra.join(' ') || 'text').toBe(first.stdout);
    expect.soft(second.code, extra.join(' ') || 'text').toBe(first.code);
  }
}, TIMEOUT);

it('PIP-066/S2 A run reused by check-report still serves advance', async () => {
  const f = await taskStage();
  const first = await checkTask(f, T1);
  expect(first.code, first.stderr).toBe(0);
  const second = await checkTask(f, T2);
  expect(second.code, second.stderr).toBe(0);
  expect(second.stderr.split('\n')[0]).toBe(REUSE_T1);
  expect(f.calls()).toHaveLength(1);

  const advanced = await cli(f.fx.repo, 'spec', message('implementer'), ['ticket', 'advance', TASK, '--report', '-'], {}, undefined, T2);
  expect(advanced.code, advanced.stdout + advanced.stderr).toBe(0);
  expect(f.calls()).toHaveLength(1);
  expect(advanced.stderr.split('\n')[0]).toBe(REUSE_T1);
}, TIMEOUT);

it('PIP-066/S3 Changed inputs run the tests again', async () => {
  for (const kind of ['tracked file', 'base testCommand'] as const) {
    const f = await taskStage();
    const first = await checkTask(f, T1);
    expect(first.code, first.stderr).toBe(0);
    expect(f.calls()).toHaveLength(1);

    if (kind === 'tracked file') {
      append(f.fx.repo, 'src/app.ts', '\n// Edited after kept run.\n');
    } else {
      const baseRoot = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', baseRoot, 'main');
      config(baseRoot, (cfg) => { cfg.testCommand = `${String(cfg.testCommand)} && true`; });
      commit(f.fx, 'Update base testCommand', baseRoot);
    }

    const second = await checkTask(f, T2);
    expect.soft(second.code, `${kind}: ${second.stderr}`).toBe(0);
    expect.soft(f.calls(), kind).toHaveLength(2);
    expect.soft(second.stderr.split('\n'), kind).toContain(RUNNING);
    expect.soft(second.stderr, kind).not.toMatch(REUSED);
  }
}, TIMEOUT);

it('PIP-066/S4 Unusable evidence runs the tests again', async () => {
  for (const kind of ['unreadable', 'not finished', 'failed run'] as const) {
    const f = await taskStage();
    if (kind === 'failed run') {
      f.results('full', [failed('PRV-001/S1 Streams tokens')], { code: 1 });
      const failedCheck = await checkTask(f, T1);
      expect(failedCheck.code, failedCheck.stderr).toBe(1);
      expect(existsSync(f.kept(TASK))).toBe(true);
      f.results('full', [passed('PRV-001/S1 Streams tokens')]);
    } else {
      const first = await checkTask(f, T1);
      expect(first.code, first.stderr).toBe(0);
      expect(existsSync(f.kept(TASK))).toBe(true);
      if (kind === 'unreadable') {
        writeFileSync(f.kept(TASK), 'not json {');
      } else {
        const kept = JSON.parse(readFileSync(f.kept(TASK), 'utf8')) as { finished?: boolean };
        delete kept.finished;
        writeFileSync(f.kept(TASK), JSON.stringify(kept));
      }
    }

    const before = f.calls().length;
    const second = await checkTask(f, T2);
    expect.soft(second.code, `${kind}: ${second.stderr}`).toBe(0);
    expect.soft(f.calls().length, kind).toBe(before + 1);
    expect.soft(second.stderr, kind).not.toMatch(REUSED);
  }
}, TIMEOUT);

it('PIP-066/S5 A kept proof is reused with the stage-tree run', async () => {
  const c = await buildStage('pip-066-s5');
  const first = await c.check();
  expect(first.code, first.stderr).toBe(0);
  expect(first.ok).toBe(true);
  expect(c.runCount()).toBe(2);

  const second = await c.check();
  expect(second.code, second.stderr).toBe(0);
  expect(second.ok).toBe(true);
  expect(c.runCount()).toBe(2);
  const reused = lines(second.stderr, 'tests: reused ');
  expect(reused).toEqual([
    expect.stringMatching(/^tests: reused the test run made at .+ on this tree$/),
    expect.stringMatching(/^tests: reused the proof run made at .+ on this tree$/),
  ]);
}, 240_000);

it('PIP-066/S6 A reused run is judged again', async () => {
  const id = 'BUG-301';
  const f = selectionFixture({ select: false });
  await start(f, 'tester', id);
  append(f.fx.repo, 'tests/PRV-002.test.ts', '\n// Reproduction attempt.\n');
  const input = tester(id, 'PRV-002/S3');
  f.results('full', names(f.fx.repo, ['PRV-002']).map(passed));
  const problem = "the test for PRV-002/S3 passes on the current code; a bug's test must fail before the fix";

  const first = await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', id, '--format', 'json'], {}, undefined, T1);
  expect(first.code, first.stderr).toBe(1);
  expect(checkJson(first).problems).toEqual([problem]);
  expect(f.calls()).toHaveLength(1);
  const firstTiming = first.stderr.split('\n').find((line) => TIMING.test(line));
  expect(firstTiming, first.stderr).toBeDefined();

  const second = await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', id, '--format', 'json'], {}, undefined, T2);
  expect(f.calls()).toHaveLength(1);
  expect(second.code, second.stderr).toBe(1);
  expect(checkJson(second).problems).toEqual([problem]);
  const stderrLines = second.stderr.split('\n');
  const reuseIndex = stderrLines.indexOf(REUSE_T1);
  const timingIndex = stderrLines.indexOf(firstTiming ?? '');
  expect(reuseIndex, second.stderr).toBe(0);
  expect(timingIndex, second.stderr).toBeGreaterThan(reuseIndex);
}, TIMEOUT);

it('PIP-066/S7 A refusing check command leaves no full run to reuse', async () => {
  const f = await taskStage({ configure(cfg, _selected, _full, scratch) { cfg.checkCommands = [lintCommand(scratch)]; } });
  const problem = `${lintCommand(f.scratch)} fails (exit 1): src/app.ts:3 unused${SKIPPED}`;
  const first = await checkTask(f, T1);
  expect(first.code, first.stderr).toBe(0);
  expect(f.calls()).toHaveLength(1);

  put(f.scratch, 'lint-fails', '');
  const refused = await checkTask(f, T2, '--format', 'json');
  expect.soft(refused.code, refused.stderr).toBe(1);
  expect.soft(checkJson(refused).problems).toContain(problem);
  expect.soft(f.calls()).toHaveLength(1);
  expect.soft(refused.stderr).not.toMatch(REUSED);

  rmSync(join(f.scratch, 'lint-fails'), { force: true });
  const after = await checkTask(f, T2);
  expect.soft(after.code, after.stderr).toBe(0);
  expect.soft(f.calls()).toHaveLength(2);
  expect.soft(after.stderr).not.toMatch(REUSED);
}, TIMEOUT);
