// PIP-039/R3: a merge passes each waiting test-turn request at most once, so back-to-back merges cannot starve a
// waiting stage run. Merges hold the merge lock while they test, so a second merge reaches the test gate while the
// first one still runs only once a person has removed merge.lock; the first merge's test fails so main stays put.
// Every wait is for an event; the bounds only catch a run that never gets there.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  emptyWait, notice as noticeWithin, observed as observedWithin, passed, suspended, turnFixture as orderedTurnFixture, turnWait,
  type Cli, type Request, type TurnFixture,
} from './ordered-turn-fixture';

/** How long one step of a trace may take under machine load. */
const waitMs = 120_000;
const limit = 900_000;
const observed = <T>(probe: () => T | undefined, why: string, cli?: Cli) => observedWithin(probe, why, cli, waitMs);
const notice = (cli: Cli, line: string) => noticeWithin(cli, line, waitMs);
const turnFixture = () => orderedTurnFixture({ testTimeout: 1_800, flakyRerun: false }, { waitMs });

const mergeArgs = ['merge', 'TASK-103'];
const stageCommand = 'spec check-report';
const mergeCommand = 'spec merge';
const gapsCommand = 'spec gaps';
const resume = (cli: Cli) => cli.child.kill('SIGCONT');

const markPath = (f: TurnFixture, pid: number) => join(f.requests, `${pid}.passed`);
const mark = (f: TurnFixture, pid: number) => {
  const file = markPath(f, pid);
  expect(existsSync(file), `no passed mark for pid ${pid}`).toBe(true);
  return readFileSync(file, 'utf8').trim();
};

async function waiting(f: TurnFixture, cli: Cli, command: string): Promise<Request> {
  await notice(cli, `${command}: ${turnWait}`);
  const request = f.request(cli);
  expect(request).toMatchObject({ pid: cli.pid, command });
  return request;
}

async function holder(f: TurnFixture) {
  const cli = f.start('holder', ['test']);
  await f.started('holder', cli);
  return cli;
}

/** The first merge holds merge.lock while it tests; a person removes it so a second merge reaches the test gate. */
async function secondMerge(f: TurnFixture, first: Cli): Promise<{ cli: Cli; request: Request }> {
  rmSync(join(f.repo, '.git/spec/merge.lock'), { force: true });
  const cli = f.start('merge2', mergeArgs);
  await notice(cli, `${mergeCommand}: ${turnWait} "spec merge" in the main checkout (pid ${first.pid})`);
  const request = f.request(cli);
  expect(request).toMatchObject({ pid: cli.pid, command: mergeCommand });
  return { cli, request };
}

/** The first merge's test fails, so it gives up its turn and leaves main where it was. */
async function failFirstMerge(f: TurnFixture, merge: Cli) {
  // A failed merge gate reruns the named failures once as a diagnostic under the same turn.
  f.finish('merge', 2, 'failed');
  f.finish('merge', 1, 'failed');
  await observed(() => merge.closed ? true : undefined, 'the first merge did not end', merge);
  const out = await merge.done;
  expect(out.code, out.stdout + out.stderr).toBe(1);
}

async function nextRequest(f: TurnFixture, cli: Cli, previous: Request) {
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

it('PIP-039/S20 A merge passes a waiting stage run only once', async () => {
  const f = turnFixture();
  try {
    f.candidate();
    const stage = await f.stage();
    const active = await holder(f);
    const check = f.start('stage', stage.args, { cwd: stage.cwd, stop: turnWait });
    const checkRequest = await waiting(f, check, stageCommand);
    await suspended(check);
    const merge = f.start('merge', mergeArgs);
    const mergeRequest = await waiting(f, merge, mergeCommand);
    expect(mergeRequest.requestedAt).toBeGreaterThan(checkRequest.requestedAt);

    f.finish('holder');
    await passed(active);
    await f.started('merge', merge);
    expect(f.holders()).toEqual([merge.pid]);
    const second = await secondMerge(f, merge);
    expect(mark(f, check.pid)).toBe(checkRequest.requestId);

    await failFirstMerge(f, merge);
    const from = second.cli.stderr.length;
    await observed(() => second.cli.stderr.slice(from).includes(`${mergeCommand}: ${emptyWait}`) ? true : undefined,
      'the second merge did not keep waiting with the turn free', second.cli);
    expect(f.holders()).toEqual([]);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2']);
    expect(f.request(check)).toEqual(checkRequest);

    resume(check);
    await f.started('stage', check);
    expect(f.holders()).toEqual([check.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2', 'start-stage-1']);
    expect(existsSync(f.requestPath(check.pid))).toBe(false);
    expect(existsSync(markPath(f, check.pid))).toBe(false);
    f.finish('stage');
    expect((await passed(check)).stdout).toBe('report ok\n');
    await f.started('merge2', second.cli);
    expect(f.holders()).toEqual([second.cli.pid]);
    f.finish('merge2');
    await passed(second.cli);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S21 A passed mark counts only for the request it names', async () => {
  for (const forged of [false, true]) {
    const f = turnFixture();
    try {
      f.candidate();
      const active = await holder(f);
      const gaps = f.start('gaps', ['gaps']);
      const old = await waiting(f, gaps, gapsCommand);
      const merge = f.start('merge', mergeArgs);
      await waiting(f, merge, mergeCommand);
      f.finish('holder');
      await passed(active);
      await f.started('merge', merge);
      expect(mark(f, gaps.pid)).toBe(old.requestId);

      rmSync(f.requestPath(gaps.pid));
      const renewed = await nextRequest(f, gaps, old);
      expect(renewed.requestId).not.toBe(old.requestId);
      // A notice after the renewal shows the waiter is past asking again, so it does not clear the mark written next.
      const seen = gaps.stderr.length;
      await observed(() => gaps.stderr.slice(seen).includes(`${gapsCommand}: ${turnWait}`) ? true : undefined,
        'the renewed waiter gave no later notice', gaps);
      // The old mark names the old request ID; a mark under a process with no live request is left beside it.
      writeFileSync(markPath(f, gaps.pid), forged ? renewed.requestId : old.requestId);
      const orphan = markPath(f, process.pid);
      if (!forged) writeFileSync(orphan, randomUUID());
      const second = await secondMerge(f, merge);
      expect(second.request.requestedAt).toBeGreaterThan(renewed.requestedAt);

      await failFirstMerge(f, merge);
      if (forged) {
        await f.started('gaps', gaps);
        expect(f.holders()).toEqual([gaps.pid]);
        expect(f.names()).toEqual(['start-gaps-1', 'start-holder-1', 'start-merge-1', 'start-merge-2']);
        f.finish('gaps');
        await passed(gaps);
        expect(f.names()).toEqual(['start-gaps-1', 'start-holder-1', 'start-merge-1', 'start-merge-2']);
        await f.started('merge2', second.cli);
        f.finish('merge2');
        await passed(second.cli);
      } else {
        await f.started('merge2', second.cli);
        expect(f.holders()).toEqual([second.cli.pid]);
        expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2', 'start-merge2-1']);
        // R3: the second merge passes the renewed request and marks it; the old mark must be gone.
        if (existsSync(markPath(f, gaps.pid))) {
          const mark = readFileSync(markPath(f, gaps.pid), 'utf8');
          expect(mark).not.toContain(old.requestId);
          expect(mark).toContain(renewed.requestId);
        }
        expect(existsSync(orphan)).toBe(false);
        f.finish('merge2', 2, 'failed');
        f.finish('merge2', 1, 'failed');
        const out = await f.closed(second.cli);
        expect(out.code, out.stdout + out.stderr).toBe(1);
        await f.started('gaps', gaps);
        f.finish('gaps');
        await passed(gaps);
      }
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S22 Each waiting stage run waits behind at most one later merge', async () => {
  const f = turnFixture();
  try {
    f.candidate();
    const one = await f.stage('TASK-101');
    const two = await f.stage('TASK-102');
    const active = await holder(f);
    const first = f.start('stage1', one.args, { cwd: one.cwd });
    const firstRequest = await waiting(f, first, stageCommand);
    const second = f.start('stage2', two.args, { cwd: two.cwd });
    const secondRequest = await waiting(f, second, stageCommand);
    expect(secondRequest.requestedAt).toBeGreaterThan(firstRequest.requestedAt);
    const merge = f.start('merge', mergeArgs);
    const mergeRequest = await waiting(f, merge, mergeCommand);
    expect(mergeRequest.requestedAt).toBeGreaterThan(secondRequest.requestedAt);

    f.finish('holder');
    await passed(active);
    await f.started('merge', merge);
    const later = await secondMerge(f, merge);
    expect(mark(f, first.pid)).toBe(firstRequest.requestId);
    expect(mark(f, second.pid)).toBe(secondRequest.requestId);

    await failFirstMerge(f, merge);
    await f.started('stage1', first);
    expect(f.holders()).toEqual([first.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2', 'start-stage1-1']);
    f.finish('stage1');
    expect((await passed(first)).stdout).toBe('report ok\n');
    await f.started('stage2', second);
    expect(f.holders()).toEqual([second.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2', 'start-stage1-1', 'start-stage2-1']);
    f.finish('stage2');
    expect((await passed(second)).stdout).toBe('report ok\n');
    await f.started('merge2', later.cli);
    expect(f.holders()).toEqual([later.cli.pid]);
    f.finish('merge2');
    await passed(later.cli);
  } finally { await f.clean(); }
}, limit);
