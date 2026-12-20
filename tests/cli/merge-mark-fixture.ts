// PIP-039/R3: shared steps for traces where a merge passes waiting test-turn requests and marks them. Merges hold the
// merge lock while they test, so a second merge reaches the test gate while the first one still runs only once a
// person has removed merge.lock; the first merge's test fails so main stays put. Every wait is for an event; the
// bounds only catch a run that never gets there.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { REPO } from '../helpers';
import {
  notice as noticeWithin, observed as observedWithin, turnFixture as orderedTurnFixture, turnWait,
  type Cli, type Request, type TurnFixture,
} from './ordered-turn-fixture';

/** How long one step of a trace may take under machine load. */
export const waitMs = 120_000;
export const limit = 900_000;
export const observed = <T>(probe: () => T | undefined, why: string, cli?: Cli) => observedWithin(probe, why, cli, waitMs);
export const notice = (cli: Cli, line: string) => noticeWithin(cli, line, waitMs);
export const turnFixture = () => orderedTurnFixture({ testTimeout: 1_800, flakyRerun: false }, { waitMs });

export const mergeArgs = ['merge', 'TASK-103'];
export const stageCommand = 'spec check-report';
export const mergeCommand = 'spec merge';
export const gapsCommand = 'spec gaps';
export const resume = (cli: Cli) => cli.child.kill('SIGCONT');

export const markPath = (f: TurnFixture, pid: number) => join(f.requests, `${pid}.passed`);
export const mark = (f: TurnFixture, pid: number) => {
  const file = markPath(f, pid);
  expect(existsSync(file), `no passed mark for pid ${pid}`).toBe(true);
  return readFileSync(file, 'utf8').trim();
};
/** Replaces a mark in one step, as a run publishes one. */
export const writeMark = (f: TurnFixture, pid: number, text: string) => {
  const temporary = markPath(f, pid) + '.tmp';
  writeFileSync(temporary, text);
  renameSync(temporary, markPath(f, pid));
};

export async function waiting(f: TurnFixture, cli: Cli, command: string): Promise<Request> {
  await notice(cli, `${command}: ${turnWait}`);
  const request = f.request(cli);
  expect(request).toMatchObject({ pid: cli.pid, command });
  return request;
}

export async function holder(f: TurnFixture) {
  const cli = f.start('holder', ['test']);
  await f.started('holder', cli);
  return cli;
}

/** The first merge holds merge.lock while it tests; a person removes it so a second merge reaches the test gate. */
export async function secondMerge(f: TurnFixture, first: Cli, env?: NodeJS.ProcessEnv): Promise<{ cli: Cli; request: Request }> {
  rmSync(join(f.repo, '.git/spec/merge.lock'), { force: true });
  const cli = f.start('merge2', mergeArgs, env ? { env } : {});
  await notice(cli, `${mergeCommand}: ${turnWait} "spec merge" in the main checkout (pid ${first.pid})`);
  const request = f.request(cli);
  expect(request).toMatchObject({ pid: cli.pid, command: mergeCommand });
  return { cli, request };
}

/** The first merge's test fails, so it gives up its turn and leaves main where it was. */
export async function failFirstMerge(f: TurnFixture, merge: Cli, name = 'merge') {
  // A failed merge gate reruns the named failures once as a diagnostic under the same turn.
  f.finish(name, 2, 'failed');
  f.finish(name, 1, 'failed');
  await observed(() => merge.closed ? true : undefined, 'the first merge did not end', merge);
  const out = await merge.done;
  expect(out.code, out.stdout + out.stderr).toBe(1);
}

export async function nextRequest(f: TurnFixture, cli: Cli, previous: Request) {
  return observed(() => {
    try {
      const request = JSON.parse(readFileSync(f.requestPath(cli.pid), 'utf8')) as Request;
      return request.requestId === previous.requestId ? undefined : request;
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }, 'waiter did not publish a fresh request', cli);
}

const preloads = ['ordered-turn-preload.mjs', 'turn-fault-preload.mjs']
  .map((file) => '--import=' + JSON.stringify(join(REPO, 'tests/cli', file)));

/** Environment for a run steered by turn-fault-preload.mjs; `requestTime` ties its request time to that millisecond. */
export function faulty(f: TurnFixture, more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { NODE_OPTIONS: [process.env.NODE_OPTIONS, ...preloads].filter(Boolean).join(' '), SPEC_FIXTURE_FAULT_DIR: f.scratch, ...more };
}

/** How the named run's next waiting-process inspections end; null lets `ps` run as it is. */
export function inspection(f: TurnFixture, name: string, mode: string | null) {
  const file = join(f.scratch, `ps-${name}`);
  if (mode === null) rmSync(file, { force: true });
  else writeFileSync(file, mode);
}

/** The modes of the named run's inspections so far, in order. */
export const inspections = (f: TurnFixture, name: string) => {
  const file = join(f.scratch, `inspected-${name}`);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};

/** Waits until the named run has made `count` more inspections in `mode` than it had made before. */
export async function inspected(f: TurnFixture, cli: Cli, name: string, mode: string, count = 2) {
  const before = inspections(f, name).filter((seen) => seen === mode).length;
  await observed(() => inspections(f, name).filter((seen) => seen === mode).length >= before + count ? true : undefined,
    `${name} made no further inspections ending in ${mode}`, cli);
}

export const armMarkReads = (f: TurnFixture, name: string, armed: boolean) => {
  const file = join(f.scratch, `armed-${name}-mark-read`);
  if (armed) writeFileSync(file, '');
  else rmSync(file, { force: true });
};

const isStopped = (cli: Cli) => execFileSync('ps', ['-o', 'stat=', '-p', String(cli.pid)], { encoding: 'utf8' }).trim().startsWith('T');
const pausedFile = (f: TurnFixture, name: string) => join(f.scratch, `paused-${name}-mark-read`);
export const pausedAtMarkRead = (f: TurnFixture, cli: Cli, name: string) => existsSync(pausedFile(f, name)) && isStopped(cli);

/** Resumes a run stopped just after it read a passed mark. */
export function resumeMarkRead(f: TurnFixture, cli: Cli, name: string) {
  rmSync(pausedFile(f, name), { force: true });
  resume(cli);
}

export const releaseFailures = (f: TurnFixture, name: string) => {
  const file = join(f.scratch, `release-failed-${name}`);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
};

export const failRelease = (f: TurnFixture, name: string, failing: boolean) => {
  const file = join(f.scratch, `fail-release-${name}`);
  if (failing) writeFileSync(file, '');
  else rmSync(file, { force: true });
};

/** The named run's attempts to publish passed marks so far, as "<pid> ok" or "<pid> failed". */
export const published = (f: TurnFixture, name: string) => {
  const file = join(f.scratch, `published-${name}`);
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};

/** Stops a run where it holds no turn gate, so its turn files are not mid-change; resume it afterwards. */
export async function stoppedOutsideGate(f: TurnFixture, cli: Cli) {
  const gate = join(f.turns, '.turn-gate');
  for (let attempt = 0; attempt < 200; attempt++) {
    cli.child.kill('SIGSTOP');
    await observed(() => isStopped(cli) ? true : undefined, 'the run did not stop', cli);
    if (!existsSync(gate)) return;
    resume(cli);
    await new Promise((resolve) => setTimeout(resolve, 5 + attempt));
  }
  throw new Error('the run kept holding the turn gate');
}
