// PIP-039/R3: a merge passes each waiting test-turn request at most once, so back-to-back merges cannot starve a
// waiting stage run. Merges hold the merge lock while they test, so a second merge reaches the test gate while the
// first one still runs only once a person has removed merge.lock; the first merge's test fails so main stays put.
// Every wait is for an event; the bounds only catch a run that never gets there.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  armMarkReads, failFirstMerge, faulty, gapsCommand, holder, limit, mark, markPath, mergeArgs, mergeCommand, nextRequest,
  observed, pausedAtMarkRead, resume, resumeMarkRead, secondMerge, stageCommand, turnFixture, waiting, writeMark,
} from './merge-mark-fixture';
import { emptyWait, passed, suspended, turnWait } from './ordered-turn-fixture';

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

  // The mark changes after a run reads the stale pair and before its cleanup's final check: the current mark stays.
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
    const seen = gaps.stderr.length;
    await observed(() => gaps.stderr.slice(seen).includes(`${gapsCommand}: ${turnWait}`) ? true : undefined,
      'the renewed waiter gave no later notice', gaps);
    writeMark(f, gaps.pid, old.requestId);
    // The renewed waiter stays verifiable while it is suspended, so only the second merge reads the stale pair.
    gaps.child.kill('SIGSTOP');
    await suspended(gaps);
    armMarkReads(f, 'merge2', true);
    const second = await secondMerge(f, merge, faulty(f));

    await failFirstMerge(f, merge);
    await observed(() => pausedAtMarkRead(f, second.cli, 'merge2') ? true : undefined, 'the second merge read no passed mark', second.cli);
    writeMark(f, gaps.pid, renewed.requestId);
    armMarkReads(f, 'merge2', false);
    const from = second.cli.stderr.length;
    resumeMarkRead(f, second.cli, 'merge2');
    const next = await observed(() => {
      if (f.names().includes('start-merge2-1')) return 'started';
      return second.cli.stderr.slice(from).includes(`${mergeCommand}: ${emptyWait}`) ? 'waiting' : undefined;
    }, 'the second merge neither started nor kept waiting', second.cli);
    expect(next, 'the cleanup removed the mark that names the renewed request').toBe('waiting');
    expect(mark(f, gaps.pid)).toBe(renewed.requestId);
    expect(f.holders()).toEqual([]);

    resume(gaps);
    await f.started('gaps', gaps);
    expect(f.holders()).toEqual([gaps.pid]);
    f.finish('gaps');
    await passed(gaps);
    await f.started('merge2', second.cli);
    f.finish('merge2');
    await passed(second.cli);
  } finally { await f.clean(); }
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
