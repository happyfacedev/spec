import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO } from '../helpers';
import { AGENT_MARKERS } from '../person-terminal-helpers';
import { writeLocalConfig } from './config-set-helpers';
import { g } from './merge-candidate-fixture';
import { limit, observed, passed, turnFixture, turnWait, type Cli, type TurnFixture } from './ordered-turn-fixture';
import { config, names, put } from './stage-selection-fixture';
import { loadLines, testTimingLines } from './test-load-fixture';

const inherited = { SPEC_TEST_MAX_WORKERS: '6', VITEST_MAX_WORKERS: '6' };
// Read by ordered-turn-preload.mjs: the process then runs at a person's own terminal (INS-025/R4).
const atTerminal = { SPEC_FIXTURE_PERSON: '1', ...Object.fromEntries(AGENT_MARKERS.map((name) => [name, undefined])) };
const capped = { workers: '2', vitestWorkers: '2' };
const timing = (runs: number, workers: number | 'off', load: string) =>
  `; maxTestRuns=${runs} maxWorkers=${workers} testLoad=${load}`;

function chooseSelected(f: TurnFixture) {
  config(f.repo, (cfg) => {
    cfg.stageTestCommand = String(cfg.testCommand).replace('"{report}" "{filter}"', '{report} selected {base} {files}');
  });
  g(f.repo, 'add', 'spec/config.json');
  g(f.repo, 'commit', '-qm', 'Configure selected stage tests');
}

async function waitingOrStarted(f: TurnFixture, cli: Cli, name: string, noticeText = turnWait) {
  return observed(() => {
    if (f.names().includes(`start-${name}-1`)) return false;
    return cli.stderr.includes(noticeText) ? true : undefined;
  }, `${name} neither started nor reported waiting`, cli);
}

async function expectWaiting(f: TurnFixture, cli: Cli, name: string, runs: number, holders: Cli[]) {
  const waiting = await waitingOrStarted(f, cli, name);
  expect.soft(waiting, cli.stdout + cli.stderr).toBe(true);
  if (waiting) {
    expect.soft(f.request(cli)).toMatchObject({ pid: cli.pid, maxTestRuns: runs });
    expect.soft(f.holders()).toEqual(holders.map(({ pid }) => pid).sort((a, b) => a - b));
    expect.soft(cli.stdout).toBe('');
  }
  return waiting;
}

it('PIP-054/S1 A scoped run and a stage share the same local cap', async () => {
  const f = turnFixture({ maxTestRuns: 2 });
  try {
    chooseSelected(f);
    writeLocalConfig(f.repo, { maxTestRuns: 1, maxWorkers: 2 });
    const scoped = f.worktree('scoped');
    const stage = await f.stage();
    put(stage.cwd, 'src/app.ts', '// A stage change\n');
    put(stage.cwd, 'spec/config.local.json', JSON.stringify({ maxTestRuns: 3, maxWorkers: 6 }));
    const alias = join(f.scratch, 'stage-link');
    symlinkSync(stage.cwd, alias, 'dir');

    for (const [index, root] of [join(stage.cwd, 'spec'), 'spec', join(alias, 'spec')].entries()) {
      const firstName = `scoped-${index}`;
      const secondName = `stage-${index}`;
      const first = f.start(firstName, ['test', 'PRV-001/S1', '--format', 'json'], { cwd: scoped, env: inherited });
      expect.soft(await f.started(firstName, first)).toMatchObject({ ...capped, filter: 'PRV-001/S1' });
      const { startedAt, ...record } = f.held(first);
      expect.soft(record).toEqual({ pid: first.pid, command: 'spec test', ticket: null, location: 'worktree' });
      expect.soft(startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

      const second = f.start(secondName, stage.args, { cwd: stage.cwd, root, env: inherited });
      if (await expectWaiting(f, second, secondName, 1, [first])) {
        const request = f.request(second);
        expect.soft(request).toMatchObject({ command: 'spec check-report', ticket: 'TASK-101', location: 'ticket' });
        expect.soft(Object.keys(request).sort()).toEqual(['command', 'location', 'maxTestRuns', 'pid', 'requestId', 'requestedAt', 'ticket']);
      }
      f.finish(firstName);
      expect.soft(testTimingLines((await passed(first)).stderr)[0]).toContain(timing(1, 2, 'off/off'));
      expect.soft(await f.started(secondName, second)).toMatchObject({ ...capped, filter: 'selected' });
      f.finish(secondName);
      expect.soft(testTimingLines((await passed(second)).stderr)[0]).toContain(timing(1, 2, 'off/off'));
      rmSync(join(f.repo, '.git/spec/test-runs/TASK-101.json'), { force: true });
    }

    for (const [folder, message] of [
      [f.turns, `cannot keep a required test turn in ${f.turns}; waiting for access`],
      [f.requests, `cannot keep a test turn request in ${f.requests}; waiting for access`],
    ] as const) {
      // Obstruct Git's shared admission state, leaving the ignored config file readable.
      rmSync(folder, { recursive: true, force: true });
      writeFileSync(folder, 'not a directory\n');
      const name = folder === f.turns ? 'blocked-turns' : 'blocked-requests';
      const blocked = f.start(name, ['test', '--format', 'json'], { cwd: scoped });
      const waiting = await waitingOrStarted(f, blocked, name, message);
      expect.soft(waiting, blocked.stdout + blocked.stderr).toBe(true);
      expect.soft(blocked.stdout).toBe('');
      expect.soft(testTimingLines(blocked.stderr)).toEqual([]);
      rmSync(folder);
      expect.soft(await f.started(name, blocked)).toMatchObject(capped);
      expect.soft(f.holders()).toEqual([blocked.pid]);
      f.finish(name);
      await passed(blocked);
    }
  } finally { await f.clean(); }
}, limit);

it('PIP-054/S3 Merge waits for local load before the lock and still needs a turn', async () => {
  for (const [baseRuns, localRuns] of [[2, 1], [1, 2]]) {
    const f = turnFixture({ maxTestRuns: baseRuns, flakyRerun: true });
    try {
      f.candidate();
      const candidate = join(f.repo + '.worktrees', 'merge-ticket');
      config(candidate, (cfg) => {
        cfg.maxTestRuns = baseRuns === 2 ? 3 : 2;
        cfg.testLoad = { max1m: 99 };
        cfg.testCommand = 'exit 47';
      });
      g(candidate, 'add', 'spec/config.json');
      g(candidate, 'commit', '-qm', 'Change the candidate test policy');
      const tip = g(candidate, 'rev-parse', 'HEAD');
      const base = g(f.repo, 'rev-parse', 'main');
      writeLocalConfig(f.repo, { maxTestRuns: localRuns, maxWorkers: 2, testLoad: { max1m: 3.5 } });
      const stage = await f.stage();
      const holder = f.start('stage', stage.args, { cwd: stage.cwd });
      await f.started('stage', holder);
      const clock = f.clock('merge');
      const lock = join(f.repo, '.git/spec/merge.lock');
      const merge = f.start('merge', ['merge', 'TASK-103'], { env: { ...clock.env, ...inherited, ...atTerminal } });

      const loadNotice = 'waiting for load 8.00/9.00 to fall below 3.5/off';
      await observed(() => merge.stderr.includes(turnWait) || existsSync(lock) || existsSync(join(f.scratch, 'clock-merge.json.samples')) ? true : undefined,
        'merge did not reach either load or turn admission', merge);
      clock.set(100, true);
      await observed(() => merge.stderr.includes(loadNotice) || merge.stderr.includes(turnWait) || f.names().includes('start-merge-1') ? true : undefined,
        'merge did not report load wait or reach its test gate', merge);
      expect.soft(merge.stderr).toContain(loadNotice);
      expect.soft(existsSync(lock)).toBe(false);
      expect.soft(existsSync(f.requestPath(merge.pid))).toBe(false);
      expect.soft(f.holders()).toEqual([holder.pid]);
      expect.soft(f.names()).toEqual(['start-stage-1']);
      expect.soft(g(f.repo, 'rev-parse', 'main')).toBe(base);

      clock.set(200, false);
      await expectWaiting(f, merge, 'merge', 1, [holder]);
      f.finish('stage');
      await passed(holder);
      const initial = await f.started('merge', merge);
      expect.soft(initial).toMatchObject({ ...capped, filter: '' });
      expect.soft(g(candidate, 'show', '-s', '--format=%P', initial.head)).toBe(`${base} ${tip}`);
      expect.soft(f.holders()).toEqual([merge.pid]);
      clock.set(300, true);
      f.finish('merge', 1, 'failed');
      expect.soft(await f.started('merge', merge, 2)).toMatchObject({ ...capped, head: initial.head });
      expect.soft(f.holders()).toEqual([merge.pid]);
      f.finish('merge', 2);
      const out = await passed(merge);
      expect.soft(testTimingLines(out.stderr)).toEqual([
        expect.stringContaining(timing(1, 2, '3.5/off')), expect.stringContaining(timing(1, 2, '3.5/off')),
      ]);
      expect.soft(loadLines(out.stderr)).toHaveLength(1);
    } finally { await f.clean(); }
  }
  await checkVitestWorkers();
}, limit);

async function checkVitestWorkers() {
  const { testCommand, scenarioTestCommand } = JSON.parse(readFileSync(join(REPO, 'spec/config.json'), 'utf8')) as {
    testCommand: string; scenarioTestCommand: string;
  };
  const f = turnFixture({
    testCommand, scenarioTestCommand, fullSuiteGlobs: ['package*.json'], alwaysRunTestGlobs: ['tests/worker-*.test.mjs'],
    worktreeSetup: 'ln -s "$SPEC_MAIN_ROOT/node_modules" node_modules',
  });
  try {
    const workers = join(f.scratch, 'workers');
    const coverage = names(f.repo, ['PRV-001', 'PRV-002']);
    // The same three runnable files are part of both the full and selected command.
    const coverageTests = coverage.map((title) => `it(${JSON.stringify(title)}, () => {});`).join('\n');
    for (const n of [1, 2, 3]) put(f.repo, `tests/worker-${n}.test.mjs`, `
import { appendFileSync } from 'node:fs';
import { it } from 'vitest';
it('PRV-001/S1 worker ${n}', () => appendFileSync(${JSON.stringify(workers)}, process.env.VITEST_POOL_ID + '\\n'));
${n === 1 ? coverageTests : ''}
`);
    const fullOnly = join(f.scratch, 'full-only');
    put(f.repo, 'tests/full-only.test.mjs', `
import { writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { it } from 'vitest';
it('CNV-003/S1 full-only test', async () => {
  await setTimeout(1000);
  writeFileSync(${JSON.stringify(fullOnly)}, '');
});
`);
    put(f.repo, 'vitest.config.ts', "export default { test: { include: ['tests/*.test.mjs'] } };\n");
    g(f.repo, 'add', 'vitest.config.ts', 'tests/worker-1.test.mjs', 'tests/worker-2.test.mjs', 'tests/worker-3.test.mjs', 'tests/full-only.test.mjs');
    g(f.repo, 'commit', '-qm', 'Add three runnable Vitest files');
    // Resolve the installed Vitest from the fixture, including when started in the stage worktree.
    const env = { ...inherited, PATH: `${join(REPO, 'node_modules/.bin')}:${process.env.PATH ?? ''}` };
    const baseline = await passed(f.start('seed-workers', ['test'], { env }));
    expect.soft(baseline.stdout).toContain('PASS CNV-003/S1 full-only test');
    expect.soft(Math.max(...readFileSync(workers, 'utf8').trim().split('\n').map(Number))).toBeGreaterThan(2);
    writeLocalConfig(f.repo, { maxWorkers: 2 });
    const stage = await f.stage();
    if (!existsSync(join(stage.cwd, 'node_modules'))) symlinkSync(join(REPO, 'node_modules'), join(stage.cwd, 'node_modules'), 'dir');
    put(stage.cwd, 'src/app.ts', '// Select the stage tests\n');
    f.candidate();
    for (const [name, args, cwd] of [
      ['selected-workers', stage.args, stage.cwd],
      ['full-workers', ['merge', 'TASK-103'], f.repo],
    ] as const) {
      rmSync(workers);
      rmSync(fullOnly, { force: true });
      const output = await passed(f.start(name, [...args], { cwd, env }));
      const pools = readFileSync(workers, 'utf8').trim().split('\n').map(Number);
      expect.soft(pools).toHaveLength(3);
      expect.soft(Math.max(...pools)).toBeLessThanOrEqual(2);
      expect.soft(existsSync(fullOnly), output.stderr).toBe(name === 'full-workers');
    }
  } finally { await f.clean(); }
}

it('PIP-054/S4 The machine settings cannot raise an explicit project turn limit', async () => {
  for (const [sharedRuns, localRuns, effective] of [[1, 3, 1], [undefined, 2, 2], [2, undefined, 2], [undefined, undefined, 1]] as const) {
    const sharedLoad = { max1m: 2, max5m: 4.5 };
    const f = turnFixture({ ...(sharedRuns === undefined ? {} : { maxTestRuns: sharedRuns }), testLoad: sharedLoad });
    try {
      const clock = f.clock('holders');
      if (localRuns !== undefined) writeLocalConfig(f.repo, { maxTestRuns: localRuns, testLoad: { max1m: 3.5 } });
      const keepShared = localRuns === undefined;
      clock.set(0, [3, 9, 0]);
      const env = { ...clock.env, ...inherited };
      const first = f.start('first', ['test'], { env });
      await clock.sampled(first, 0);
      clock.set(100, [3, 9, 0]);
      const firstWaits = await waitingOrStarted(f, first, 'first', 'waiting for load');
      expect.soft(firstWaits, first.stderr).toBe(keepShared);
      if (keepShared) expect.soft(first.stderr).toContain('waiting for load 3.00/9.00 to fall below 2/4.5');
      if (firstWaits) clock.set(200, [2, 4.5, 0]);
      expect.soft(await f.started('first', first)).toMatchObject({ workers: '6', vitestWorkers: '6' });
      const second = f.start('second', ['test'], { env });
      const holders = [first];
      let blocked = second;
      if (effective === 2) {
        const secondWaits = await waitingOrStarted(f, second, 'second');
        expect.soft(secondWaits, second.stderr).toBe(false);
        if (!secondWaits) {
          holders.push(second);
          blocked = f.start('third', ['test'], { env });
        }
      }
      const name = holders.length === 2 ? 'third' : 'second';
      await expectWaiting(f, blocked, name, effective, holders);
      f.finish('first');
      await f.started(name, blocked);
      f.finish('second');
      if (holders.length === 2) f.finish('third');
      const runs = holders.length === 2 ? [first, second, blocked] : [first, second];
      for (const cli of runs) {
        const lines = testTimingLines((await passed(cli)).stderr);
        expect.soft(lines).toHaveLength(1);
        if (localRuns === undefined) expect.soft(lines[0]).not.toMatch(/maxTestRuns=|maxWorkers=|testLoad=/);
        else expect.soft(lines[0]).toContain(timing(effective, 'off', '3.5/off'));
      }
    } finally { await f.clean(); }
  }

  const f = turnFixture({ testLoad: { max1m: 1, max5m: 1 } });
  try {
    writeLocalConfig(f.repo, { testLoad: {} });
    const clock = f.clock('empty');
    const run = f.start('empty', ['test'], { env: clock.env });
    await clock.sampled(run, 0);
    clock.set(100, true);
    const waits = await waitingOrStarted(f, run, 'empty', 'waiting for load');
    expect.soft(waits, run.stderr).toBe(false);
    if (waits) clock.set(200, false);
    await f.started('empty', run);
    f.finish('empty');
    expect.soft(testTimingLines((await passed(run)).stderr)[0]).toContain(timing(1, 'off', 'off/off'));
  } finally { await f.clean(); }
}, limit);
