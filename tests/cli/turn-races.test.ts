// PIP-009/R3, R4: test turns stay exclusive and recoverable when runs interleave at the turn folder's file steps.
// Runs are stopped at named filesystem steps by turn-pause-preload.mjs and resumed with SIGCONT, so each trace is
// ordered by events, not by timing. Every wait is for an event; the bounds below only catch a run that never gets
// there, and are generous so a loaded machine (a full suite running beside this file) slows a trace without failing it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO } from '../helpers';
import { notice, observed as observedWithin, passed, turnFixture as orderedTurnFixture, turnWait, type Cli, type TurnFixture } from './ordered-turn-fixture';

/** How long one step of a trace may take: spawning, git work and spec's checks before a turn all slow under load. */
const waitMs = 120_000;
/** Per-test bound, above several steps at `waitMs` so a slow step fails with its own message, not a vitest timeout. */
const limit = 600_000;
const observed = <T>(probe: () => T | undefined, why: string, cli?: Cli) => observedWithin(probe, why, cli, waitMs);
// The test commands wait for the test to finish them; a loaded machine must not time them out first.
const turnFixture = (extra: Record<string, unknown> = {}) => orderedTurnFixture({ testTimeout: 1_800, ...extra }, { waitMs });

const preloads = ['ordered-turn-preload.mjs', 'turn-pause-preload.mjs']
  .map((file) => '--import=' + JSON.stringify(join(REPO, 'tests/cli', file)));

function pausing(f: TurnFixture, points: string[], env: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_OPTIONS: [process.env.NODE_OPTIONS, ...preloads].filter(Boolean).join(' '),
    SPEC_FIXTURE_PAUSE_DIR: f.scratch,
    SPEC_FIXTURE_PAUSE_AT: points.join(','),
    ...env,
  };
}

const isPaused = (f: TurnFixture, name: string, point: string) => existsSync(join(f.scratch, `paused-${name}-${point}`));
const collisions = (f: TurnFixture, name: string) => readdirSync(f.scratch).filter((entry) => entry.startsWith(`collided-${name}-`)).length;
const hasStarted = (f: TurnFixture, name: string) => f.names().includes(`start-${name}-1`);
const waits = (cli: Cli) => cli.stderr.includes('waiting for a test');

function stopped(cli: Cli): boolean {
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(cli.pid)], { encoding: 'utf8' }).stdout.trim();
  return state.startsWith('T');
}

/** Waits until the run is stopped at one of `points`, or has settled past them; returns the point it stopped at. */
async function reached(f: TurnFixture, cli: Cli, name: string, points: string[], settled: () => boolean): Promise<string | null> {
  return observed(() => {
    const point = points.find((candidate) => isPaused(f, name, candidate));
    if (point !== undefined) return stopped(cli) ? point : undefined;
    return settled() ? null : undefined;
  }, `${name} reached none of ${points.join(', ')}`, cli);
}

function resumeAt(f: TurnFixture, cli: Cli, name: string, point: string | null, expected: string): void {
  if (point !== expected) return;
  rmSync(join(f.scratch, `paused-${name}-${point}`));
  cli.child.kill('SIGCONT');
}

/**
 * Two runs judge the same dead gate stale. One reclaims it and takes the gate; the other then moves that live gate
 * aside, and a merge run takes the empty gate path while the first is still publishing its record.
 * Resolves once the first run has started its test command or waits for a turn.
 */
async function staleGateTrace(f: TurnFixture): Promise<{ first: Cli; merge: Cli }> {
  f.candidate();
  const gate = join(f.turns, '.turn-gate');
  mkdirSync(gate, { recursive: true });
  const gone = spawnSync('true');
  writeFileSync(join(gate, 'owner'), String(gone.pid));

  const first = f.start('first', ['test'], { env: pausing(f, ['displace', 'publish']) });
  const firstAt = await reached(f, first, 'first', ['displace', 'publish'], () => hasStarted(f, 'first') || waits(first));
  const reclaimer = f.start('reclaimer', ['test'], { env: pausing(f, ['displace', 'displaced']) });
  // The preload logs a collision before the run judges the gate stale and stops at "displace", so only a second
  // collision shows it went past that step without stopping; settling on the first raced the stop under load.
  await reached(f, reclaimer, 'reclaimer', ['displace'],
    () => collisions(f, 'reclaimer') > 1 || hasStarted(f, 'reclaimer') || waits(reclaimer));
  resumeAt(f, first, 'first', firstAt, 'displace');
  const firstPublish = await reached(f, first, 'first', ['publish'], () => hasStarted(f, 'first') || waits(first));
  const before = collisions(f, 'reclaimer');
  resumeAt(f, reclaimer, 'reclaimer', isPaused(f, 'reclaimer', 'displace') ? 'displace' : null, 'displace');
  await reached(f, reclaimer, 'reclaimer', ['displaced'],
    () => collisions(f, 'reclaimer') > before || hasStarted(f, 'reclaimer') || waits(reclaimer));

  const merge = f.start('merge', ['merge', 'TASK-103']);
  await observed(() => hasStarted(f, 'merge') || waits(merge) ? true : undefined, 'the merge neither started nor waited', merge);
  resumeAt(f, first, 'first', firstPublish, 'publish');
  await observed(() => hasStarted(f, 'first') || waits(first) ? true : undefined, 'the first run neither started nor waited', first);
  return { first, merge };
}

it('PIP-009/S14 A second run waits its turn and says so (a live gate moved aside as stale)', async () => {
  const f = turnFixture();
  try {
    await staleGateTrace(f);
    expect(f.names()).toHaveLength(1);
  } finally { await f.clean(); }
}, limit);

it('PIP-009/S20 More than one run at a time (both turn limits omitted, a live gate moved aside as stale)', async () => {
  const f = turnFixture();
  try {
    await staleGateTrace(f);
    expect(f.holders()).toHaveLength(1);
  } finally { await f.clean(); }
}, limit);

it('PIP-009/S18 A turn whose holder is gone is taken over (a gate left before the machine started)', async () => {
  const f = turnFixture();
  try {
    const gate = join(f.turns, '.turn-gate');
    mkdirSync(gate, { recursive: true });
    const owner = join(gate, 'owner');
    // The gate names a live process that is not a spec run, as a process number reused after a restart does.
    writeFileSync(owner, String(process.pid));
    const beforeBoot = new Date('2000-01-01T00:00:00.000Z');
    utimesSync(owner, beforeBoot, beforeBoot);
    utimesSync(gate, beforeBoot, beforeBoot);
    const run = f.start('run', ['test']);
    await f.started('run', run);
    expect(run.stderr).not.toContain('waiting for a test run to finish');
    f.finish('run');
    await passed(run);
  } finally { await f.clean(); }
}, limit);

it('PIP-009/S24 Interrupting the holder stops its test command and frees the turn (a descendant in its own session)', async () => {
  const f = turnFixture({
    testCommand: 'if [ "$SPEC_FIXTURE_TURN_NAME" = holder ]; then "$S24_NODE" -e "$S24_SPAWNER" "$S24_STATE/descendant" & fi; '
      + 'if [ "$SPEC_FIXTURE_TURN_NAME" = merge ] && [ -f "$S24_STATE/descendant" ] && kill -0 "$(cat "$S24_STATE/descendant")" 2>/dev/null; '
      + 'then touch "$S24_STATE/descendant-alive-at-merge-start"; fi; '
      + 'exec "$S24_NODE" "$S24_COMMAND" "$S24_STATE" "{report}" "{filter}"',
  });
  let descendant = 0;
  try {
    f.candidate();
    // The spawner, part of the test command, starts a descendant in a new session and process group.
    const spawner = 'const {spawn}=require("node:child_process");const fs=require("node:fs");'
      + 'const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{detached:true,stdio:"ignore"});c.unref();'
      + 'fs.writeFileSync(process.argv[1]+".tmp",String(c.pid));fs.renameSync(process.argv[1]+".tmp",process.argv[1]);'
      + 'setInterval(()=>{},1000);';
    const env = {
      S24_NODE: process.execPath, S24_SPAWNER: spawner, S24_STATE: f.scratch,
      S24_COMMAND: join(REPO, 'tests/cli/ordered-turn-command.mjs'),
    };
    const tree = f.worktree('TASK-101', 'TASK-101');
    const holder = f.start('holder', ['test'], { cwd: tree, env });
    await f.started('holder', holder);
    const descendantFile = join(f.scratch, 'descendant');
    descendant = await observed(() => existsSync(descendantFile) ? Number(readFileSync(descendantFile, 'utf8')) : undefined,
      'the holder test command did not start its descendant', holder);
    expect(descendant).toBeGreaterThan(0);
    const merge = f.start('merge', ['merge', 'TASK-103'], { env });
    await notice(merge, `spec merge: ${turnWait} ''spec test'' on TASK-101 (pid ${holder.pid})`, waitMs);
    holder.child.kill('SIGTERM');
    await f.started('merge', merge);
    expect(existsSync(join(f.scratch, 'descendant-alive-at-merge-start'))).toBe(false);
    f.finish('merge');
    await passed(merge);
  } finally {
    if (descendant > 0) {
      try { process.kill(descendant, 'SIGKILL'); } catch { /* the descendant was stopped */ }
    }
    await f.clean();
  }
}, limit);

it('PIP-009/S25 Where a turn is kept, and how a person frees one (folder removed while the run publishes its record)', async () => {
  const f = turnFixture();
  try {
    const holder = f.start('holder', ['test']);
    await f.started('holder', holder);
    const waiter = f.start('waiter', ['test'], { env: pausing(f, ['publish']) });
    await notice(waiter, `spec test: ${turnWait} ''spec test'' in the main checkout (pid ${holder.pid})`, waitMs);
    f.finish('holder');
    await passed(holder);
    const point = await reached(f, waiter, 'waiter', ['publish'], () => hasStarted(f, 'waiter'));
    expect(point).toBe('publish');
    const removed = f.turns + '.removed';
    renameSync(f.turns, removed);
    rmSync(removed, { recursive: true, force: true });
    resumeAt(f, waiter, 'waiter', point, 'publish');
    await f.started('waiter', waiter);
    expect(existsSync(f.heldPath(waiter.pid))).toBe(true);
    expect(waiter.stderr).not.toContain('no turn can be kept');
    f.finish('waiter');
    await passed(waiter);
  } finally { await f.clean(); }
}, limit);
