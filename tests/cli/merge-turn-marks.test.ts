// PIP-039/R1, R3: how a merge publishes the passed marks that bound how often it passes a waiting request, how
// equal request times are ordered, and when a dead waiter's request and mark are removed. Faults in a run's
// process inspection, mark publication and turn release come from turn-fault-preload.mjs, steered by files.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  armMarkReads, failFirstMerge, failRelease, faulty, gapsCommand, holder, inspected, inspection, inspections, limit, mark,
  markPath, mergeArgs, mergeCommand, observed, pausedAtMarkRead, published, releaseFailures, resume, resumeMarkRead,
  secondMerge, stageCommand, stoppedOutsideGate, turnFixture, waiting, writeMark,
} from './merge-mark-fixture';
import { emptyWait, passed, suspended, turnWait, type Cli, type Request, type TurnFixture } from './ordered-turn-fixture';

const started = (f: TurnFixture, name: string) => f.names().includes(`start-${name}-1`);

it('PIP-039/S23 Failure to publish the second mark defers the merge', async () => {
  const f = turnFixture();
  const blocked: string[] = [];
  try {
    f.candidate();
    const one = await f.stage('TASK-101');
    const two = await f.stage('TASK-102');
    const active = await holder(f);
    // Three verified waiters, suspended so only the merge competes for the freed turn; each stays verifiable.
    const first = f.start('stage1', one.args, { cwd: one.cwd, stop: turnWait });
    const firstRequest = await waiting(f, first, stageCommand);
    await suspended(first);
    const second = f.start('stage2', two.args, { cwd: two.cwd, stop: turnWait });
    const secondRequest = await waiting(f, second, stageCommand);
    await suspended(second);
    const third = f.start('gaps', ['gaps'], { stop: turnWait });
    const thirdRequest = await waiting(f, third, gapsCommand);
    await suspended(third);
    const merge = f.start('merge', mergeArgs, { env: faulty(f) });
    const mergeRequest = await waiting(f, merge, mergeCommand);
    const order = [firstRequest, secondRequest, thirdRequest, mergeRequest].map(({ requestedAt }) => requestedAt);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    // A non-empty folder the merge cannot remove stands where the second waiter's mark goes.
    const obstacle = markPath(f, second.pid);
    mkdirSync(obstacle);
    writeFileSync(join(obstacle, 'keep'), '');
    chmodSync(obstacle, 0o555);
    blocked.push(obstacle);

    const deferral = `${mergeCommand}: cannot keep a test turn request in ${f.requests}; waiting for access`;
    const from = merge.stderr.length;
    f.finish('holder');
    await passed(active);
    const outcome = await observed(() => {
      if (started(f, 'merge')) return 'started';
      return merge.stderr.slice(from).includes(deferral) ? 'deferred' : undefined;
    }, 'the merge neither started nor deferred', merge);
    expect(outcome, 'the merge started its test command after a mark failed').toBe('deferred');

    await stoppedOutsideGate(f, merge);
    try {
      const attempts = published(f, 'merge');
      expect(attempts.slice(0, 2)).toEqual([`${first.pid} ok`, `${second.pid} failed`]);
      expect(attempts.some((attempt) => attempt.startsWith(`${third.pid} `))).toBe(false);
      if (existsSync(markPath(f, first.pid))) expect(mark(f, first.pid)).toBe(firstRequest.requestId);
      expect(existsSync(markPath(f, third.pid))).toBe(false);
      expect(f.holders()).toEqual([]);
      expect(existsSync(f.heldPath(merge.pid))).toBe(false);
      expect(existsSync(f.acquisitionPath(merge.pid))).toBe(false);
      expect(f.request(merge)).toEqual(mergeRequest);
      expect(f.names()).toEqual(['start-holder-1']);
      expect(merge.closed).toBe(false);
    } finally { resume(merge); }

    // Releasing the provisional turn fails: the merge retries the release on each poll and starts nothing.
    failRelease(f, 'merge', true);
    rmSync(markPath(f, first.pid), { force: true });
    await observed(() => releaseFailures(f, 'merge') >= 4 ? true : undefined, 'the merge did not retry its release', merge);
    expect(f.holders()).toEqual([merge.pid]);
    expect(f.names()).toEqual(['start-holder-1']);
    failRelease(f, 'merge', false);
    await observed(() => !existsSync(f.heldPath(merge.pid)) && !existsSync(f.acquisitionPath(merge.pid)) ? true : undefined,
      'the merge never released its provisional turn', merge);
    expect(f.names()).toEqual(['start-holder-1']);
    expect(f.request(merge)).toEqual(mergeRequest);

    // Publication works again; the first waiter keeps the mark it was given and goes first, in queue order.
    writeMark(f, first.pid, firstRequest.requestId);
    chmodSync(obstacle, 0o755);
    rmSync(obstacle, { recursive: true });
    blocked.length = 0;
    resume(first);
    await f.started('stage1', first);
    expect(f.holders()).toEqual([first.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-stage1-1']);
    f.finish('stage1');
    expect((await passed(first)).stdout).toBe('report ok\n');
    await f.started('merge', merge);
    expect(mark(f, second.pid)).toBe(secondRequest.requestId);
    expect(mark(f, third.pid)).toBe(thirdRequest.requestId);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-stage1-1']);
    f.finish('merge');
    await passed(merge);
  } finally {
    for (const path of blocked) chmodSync(path, 0o755);
    await f.clean();
  }
}, limit);

it('PIP-039/S24 Equal request times use lower process numbers for ordering and marking', async () => {
  const tie = { SPEC_FIXTURE_REQUEST_TIME: String(process.hrtime.bigint() / 1_000_000n) };
  const tied = Number(tie.SPEC_FIXTURE_REQUEST_TIME);
  // Two stage requests at the same priority: the higher pid polls first while the lower one is suspended.
  {
    const f = turnFixture();
    try {
      const one = await f.stage('TASK-101');
      const two = await f.stage('TASK-102');
      const active = await holder(f);
      // Process numbers can wrap between launches, so the run with the lower one is the run that waits suspended.
      const a = f.start('a', one.args, { cwd: one.cwd, env: faulty(f, tie) });
      const aRequest = await waiting(f, a, stageCommand);
      const b = f.start('b', two.args, { cwd: two.cwd, env: faulty(f, tie) });
      const bRequest = await waiting(f, b, stageCommand);
      expect([aRequest.requestedAt, bRequest.requestedAt]).toEqual([tied, tied]);
      const [lowName, low, highName, high] = a.pid < b.pid ? ['a', a, 'b', b] as const : ['b', b, 'a', a] as const;
      low.child.kill('SIGSTOP');
      await suspended(low);

      const from = high.stderr.length;
      f.finish('holder');
      await passed(active);
      await observed(() => high.stderr.slice(from).includes(`${stageCommand}: ${emptyWait}`) || started(f, highName) ? true : undefined,
        'the higher pid neither waited with the turn free nor started', high);
      expect(f.names()).toEqual(['start-holder-1']);
      expect(f.holders()).toEqual([]);

      resume(low);
      await f.started(lowName, low);
      expect(f.holders()).toEqual([low.pid]);
      expect(f.names()).toEqual([`start-${lowName}-1`, 'start-holder-1']);
      f.finish(lowName);
      await passed(low);
      await f.started(highName, high);
      f.finish(highName);
      await passed(high);
    } finally { await f.clean(); }
  }

  // A merge tied with both stage requests marks only the one with the lower pid.
  {
    const f = turnFixture();
    try {
      f.candidate();
      const one = await f.stage('TASK-101');
      const two = await f.stage('TASK-102');
      const active = await holder(f);
      const tiedTriple = async () => {
        // A stage request with a lower pid than the merge's and one with a higher pid; a wrap of process numbers
        // between launches spoils that order, so the runs are stopped and launched again.
        for (let attempt = 1; ; attempt++) {
          const low = f.start('low', one.args, { cwd: one.cwd, env: faulty(f, tie) });
          const lowRequest = await waiting(f, low, stageCommand);
          const merge = f.start('merge', mergeArgs, { env: faulty(f, tie) });
          const mergeRequest = await waiting(f, merge, mergeCommand);
          const high = f.start('high', two.args, { cwd: two.cwd, env: faulty(f, tie) });
          const highRequest = await waiting(f, high, stageCommand);
          expect([lowRequest, mergeRequest, highRequest].map(({ requestedAt }) => requestedAt)).toEqual([tied, tied, tied]);
          if ((low.pid < merge.pid && merge.pid < high.pid) || attempt === 3) {
            expect(low.pid, 'process numbers were not given out in launch order').toBeLessThan(merge.pid);
            expect(merge.pid, 'process numbers were not given out in launch order').toBeLessThan(high.pid);
            return { low, lowRequest, merge, high };
          }
          for (const cli of [low, merge, high]) cli.child.kill('SIGTERM');
          await Promise.all([low.done, merge.done, high.done]);
          rmSync(join(f.repo, '.git/spec/merge.lock'), { force: true });
        }
      };
      const { low, lowRequest, merge, high } = await tiedTriple();

      f.finish('holder');
      await passed(active);
      await f.started('merge', merge);
      expect(f.holders()).toEqual([merge.pid]);
      expect(existsSync(markPath(f, low.pid)), 'the lower pid tied with the merge was not marked').toBe(true);
      expect(mark(f, low.pid)).toBe(lowRequest.requestId);
      expect(existsSync(markPath(f, high.pid))).toBe(false);
      f.finish('merge');
      await passed(merge);
    } finally { await f.clean(); }
  }
}, limit);

/** A merge takes the turn ahead of a verified stage request, which it marks; the stage waiter then dies outright. */
async function deadPair(f: TurnFixture): Promise<{ merge: Cli; check: Cli; request: Request }> {
  f.candidate();
  const stage = await f.stage();
  const active = await holder(f);
  const check = f.start('stage', stage.args, { cwd: stage.cwd });
  const request = await waiting(f, check, stageCommand);
  const merge = f.start('merge', mergeArgs);
  await waiting(f, merge, mergeCommand);
  f.finish('holder');
  await passed(active);
  await f.started('merge', merge);
  expect(mark(f, check.pid)).toBe(request.requestId);
  check.child.kill('SIGKILL');
  await check.done;
  expect(f.request(check)).toEqual(request);
  expect(mark(f, check.pid)).toBe(request.requestId);
  return { merge, check, request };
}

it('PIP-039/S25 Conclusive inspection removes a dead waiter and its matching mark', async () => {
  // A live waiter whose registration the completed snapshot does not show is disregarded; both files stay.
  {
    const f = turnFixture();
    try {
      f.candidate();
      const stage = await f.stage();
      const active = await holder(f);
      const check = f.start('stage', stage.args, { cwd: stage.cwd, stop: turnWait });
      const request = await waiting(f, check, stageCommand);
      await suspended(check);
      const merge = f.start('merge', mergeArgs);
      await waiting(f, merge, mergeCommand);
      f.finish('holder');
      await passed(active);
      await f.started('merge', merge);
      expect(mark(f, check.pid)).toBe(request.requestId);

      inspection(f, 'merge2', `hide ${check.pid}`);
      const second = await secondMerge(f, merge, faulty(f));
      await failFirstMerge(f, merge);
      await f.started('merge2', second.cli);
      expect(inspections(f, 'merge2')).toContain(`hide ${check.pid}`);
      expect(f.holders()).toEqual([second.cli.pid]);
      expect(f.request(check)).toEqual(request);
      expect(mark(f, check.pid)).toBe(request.requestId);
      f.finish('merge2');
      await passed(second.cli);
    } finally { await f.clean(); }
  }

  // The mark changes after the later merge reads the dead pair and before its cleanup's final check.
  {
    const f = turnFixture();
    try {
      const { merge, check, request } = await deadPair(f);
      armMarkReads(f, 'merge2', true);
      const second = await secondMerge(f, merge, faulty(f));
      await failFirstMerge(f, merge);
      await observed(() => pausedAtMarkRead(f, second.cli, 'merge2') ? true : undefined, 'the later merge read no passed mark', second.cli);
      const replacement = randomUUID();
      writeMark(f, check.pid, replacement);
      resumeMarkRead(f, second.cli, 'merge2');
      // The next mark read, or the merge's start if there is none, comes after that cleanup's final check.
      await observed(() => pausedAtMarkRead(f, second.cli, 'merge2') || started(f, 'merge2') ? true : undefined,
        'the later merge neither read a mark again nor started', second.cli);
      expect(existsSync(markPath(f, check.pid)), 'the cleanup removed the replaced mark').toBe(true);
      expect(readFileSync(markPath(f, check.pid), 'utf8')).toBe(replacement);
      expect(f.request(check)).toEqual(request);
      armMarkReads(f, 'merge2', false);
      if (pausedAtMarkRead(f, second.cli, 'merge2')) resumeMarkRead(f, second.cli, 'merge2');
      await f.started('merge2', second.cli);
      f.finish('merge2');
      await passed(second.cli);
    } finally { await f.clean(); }
  }

  // A completed snapshot without the dead waiter's pid removes both files; incomplete ones leave them.
  {
    const f = turnFixture();
    try {
      const { merge, check, request } = await deadPair(f);
      inspection(f, 'merge2', 'timeout');
      const second = await secondMerge(f, merge, faulty(f));
      await failFirstMerge(f, merge);
      for (const mode of ['timeout', 'error', 'nonzero', 'overflow']) {
        inspection(f, 'merge2', mode);
        await inspected(f, second.cli, 'merge2', mode);
        expect(f.request(check), `the request after inspections ending in ${mode}`).toEqual(request);
        expect(mark(f, check.pid), `the mark after inspections ending in ${mode}`).toBe(request.requestId);
        expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2']);
        expect(f.holders()).toEqual([]);
        expect(second.cli.closed).toBe(false);
      }

      inspection(f, 'merge2', null);
      await f.started('merge2', second.cli);
      expect(inspections(f, 'merge2')).toContain('real');
      expect(f.holders()).toEqual([second.cli.pid]);
      expect(existsSync(f.requestPath(check.pid)), 'the dead waiter\'s request is still there').toBe(false);
      expect(existsSync(markPath(f, check.pid)), 'the dead waiter\'s mark is still there').toBe(false);
      f.finish('merge2');
      await passed(second.cli);
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S26 A merge admitted after a timed-out inspection marks earlier stage waiters', async () => {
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
    inspection(f, 'merge', 'timeout');
    const merge = f.start('merge', mergeArgs, { env: faulty(f) });
    const mergeRequest = await waiting(f, merge, mergeCommand);
    expect(mergeRequest.requestedAt).toBeGreaterThan(secondRequest.requestedAt);

    f.finish('holder');
    await passed(active);
    await f.started('merge', merge);
    const modes = inspections(f, 'merge');
    expect(modes.length).toBeGreaterThan(0);
    expect(modes.every((mode) => mode === 'timeout')).toBe(true);
    expect(mark(f, first.pid)).toBe(firstRequest.requestId);
    expect(mark(f, second.pid)).toBe(secondRequest.requestId);

    const later = await secondMerge(f, merge);
    expect(later.request.requestedAt).toBeGreaterThan(secondRequest.requestedAt);
    await failFirstMerge(f, merge);
    await f.started('stage1', first);
    expect(f.holders()).toEqual([first.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-merge-1', 'start-merge-2', 'start-stage1-1']);
    f.finish('stage1');
    expect((await passed(first)).stdout).toBe('report ok\n');
    await f.started('stage2', second);
    expect(f.holders()).toEqual([second.pid]);
    f.finish('stage2');
    expect((await passed(second)).stdout).toBe('report ok\n');
    await f.started('merge2', later.cli);
    expect(f.holders()).toEqual([later.cli.pid]);
    f.finish('merge2');
    await passed(later.cli);
  } finally { await f.clean(); }
}, limit);
