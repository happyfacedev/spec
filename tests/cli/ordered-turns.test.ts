import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { writeLocalConfig } from './config-set-helpers';
import { g } from './merge-candidate-fixture';
import { config } from './stage-selection-fixture';
import { emptyWait, limit, notice, observed, passed, suspended, turnFixture, turnWait, waiting, type Cli, type Request, type TurnFixture } from './ordered-turn-fixture';

const mergeArgs = ['merge', 'TASK-103'];
const stageCommand = 'spec check-report';
const testCommand = 'spec test';
const mergeCommand = 'spec merge';
const gapsCommand = 'spec gaps';
const highLoad = 'waiting for load 8.00/9.00 to fall below 3.5/off';
const withLoad = { testLoad: { max1m: 3.5, maxWaitSeconds: 120 } };
const resume = (cli: Cli) => cli.child.kill('SIGCONT');
const main = (f: TurnFixture) => g(f.repo, 'rev-parse', 'main');

async function holder(f: TurnFixture) {
  const cli = f.start('holder', ['test']);
  await f.started('holder', cli);
  return cli;
}

async function nextRequest(f: TurnFixture, cli: Cli, previous: Request) {
  return observed(() => {
    try {
      const request = JSON.parse(readFileSync(f.requestPath(cli.pid), 'utf8')) as Request;
      return request.requestId === previous.requestId ? undefined : request;
    } catch (error) {
      // The old record may be missing or malformed until the waiter replaces it.
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }, 'waiter did not publish a fresh request', cli);
}

async function queued(f: TurnFixture, cli: Cli, command: string, fields: Partial<Request> = {}) {
  const request = await waiting(f, cli, { command, ...fields });
  await suspended(cli);
  return request;
}

it('PIP-009/S19 Stopping a run that waits', async () => {
  const f = turnFixture();
  try {
    const active = await holder(f);
    const canceled = f.start('canceled', ['test']);
    await notice(canceled, testCommand + ': ' + turnWait);
    canceled.child.kill('SIGTERM');
    expect((await f.closed(canceled)).stdout).toBe('');
    expect(f.holders()).toEqual([active.pid]);

    const next = f.start('gaps', ['gaps']);
    await notice(next, `in the main checkout (pid ${active.pid})\n`);
    expect(next.stderr).toContain(`${gapsCommand}: ${turnWait} "spec test" in the main checkout (pid ${active.pid})\n`);
    expect(f.names()).toEqual(['start-holder-1']);
    f.finish('holder');
    await passed(active);
    await f.started('gaps', next);
    expect(f.holders()).toEqual([next.pid]);
    expect(f.names()).toEqual(['start-gaps-1', 'start-holder-1']);
    f.finish('gaps');
    await passed(next);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S1 A waiting merge takes the next turn', async () => {
  for (const verdict of ['passed', 'failed']) {
    const f = turnFixture({ flakyRerun: false });
    try {
      const base = main(f);
      const ticket = f.candidate();
      const stage = await f.stage();
      const active = await holder(f);
      const check = f.start('stage', stage.args, { cwd: stage.cwd });
      const checkRequest = await waiting(f, check, { command: stageCommand, location: 'ticket', ticket: 'TASK-101' });
      const merge = f.start('merge', mergeArgs, { stop: turnWait });
      const mergeRequest = await queued(f, merge, mergeCommand, { location: 'main', ticket: null });
      expect(mergeRequest.requestedAt).toBeGreaterThan(checkRequest.requestedAt);
      expect(f.holders()).toEqual([active.pid]);

      f.finish('holder');
      await passed(active);
      await notice(check, stageCommand + ': ' + emptyWait);
      expect(f.holders()).toEqual([]);
      expect(f.names()).toEqual(['start-holder-1']);
      expect(f.request(merge)).toEqual(mergeRequest);
      expect(main(f)).toBe(base);

      resume(merge);
      const gate = await f.started('merge', merge);
      expect(g(f.repo, 'show', '-s', '--format=%P', gate.head)).toBe(`${base} ${ticket}`);
      expect(f.holders()).toEqual([merge.pid]);
      expect(existsSync(f.requestPath(merge.pid))).toBe(false);
      expect(f.names()).toEqual(['start-holder-1', 'start-merge-1']);
      expect(main(f)).toBe(base);
      f.finish('merge', 1, verdict);
      const result = await merge.done;
      expect(result.code, result.stdout + result.stderr).toBe(verdict === 'passed' ? 0 : 1);
      expect(main(f)).toBe(verdict === 'passed' ? gate.head : base);
      await f.started('stage', check);
      f.finish('stage');
      expect((await passed(check)).stdout).toBe('report ok\n');
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S2 Other test runs keep their places while they wait', async () => {
  const f = turnFixture();
  try {
    const stage = await f.stage();
    const path = f.worktree('unowned');
    const link = join(f.scratch, 'worktree-link');
    symlinkSync(path, link);
    const active = await holder(f);
    const first = f.start('stage', stage.args, { cwd: stage.cwd, stop: turnWait });
    const earliest = await queued(f, first, stageCommand, { location: 'ticket', ticket: 'TASK-101' });
    const second = f.start('gaps', ['gaps'], { stop: turnWait });
    const later = await queued(f, second, gapsCommand, { location: 'main', ticket: null });
    expect(later.requestedAt).toBeGreaterThan(earliest.requestedAt);
    f.finish('holder');
    await passed(active);

    const third = f.start('test', ['test'], { cwd: link });
    await notice(third, testCommand + ': ' + emptyWait);
    expect(f.request(third)).toMatchObject({ command: testCommand, location: 'worktree', ticket: null, maxTestRuns: 1 });
    expect(f.request(third).requestedAt).toBeGreaterThan(later.requestedAt);
    expect(f.holders()).toEqual([]);
    resume(second);
    await notice(second, gapsCommand + ': ' + emptyWait);
    expect(f.holders()).toEqual([]);
    expect(f.request(first)).toEqual(earliest);
    expect(f.request(second)).toEqual(later);
    resume(first);
    await f.started('stage', first);
    expect(f.holders()).toEqual([first.pid]);
    f.finish('stage');
    await passed(first);
    await f.started('gaps', second);
    expect(f.holders()).toEqual([second.pid]);
    expect(f.names()).toEqual(['start-gaps-1', 'start-holder-1', 'start-stage-1']);
    f.finish('gaps');
    await passed(second);
    await f.started('test', third);
    f.finish('test');
    await passed(third);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S3 A dead waiter loses its place', async () => {
  const f = turnFixture();
  try {
    const stage = await f.stage();
    const active = await holder(f);
    const dead = f.start('stage', stage.args, { cwd: stage.cwd, stop: turnWait });
    const deadRequest = await queued(f, dead, stageCommand);
    const next = f.start('test', ['test'], { stop: turnWait });
    const nextRequestRecord = await queued(f, next, testCommand);
    const last = f.start('gaps', ['gaps'], { stop: turnWait });
    const lastRequest = await queued(f, last, gapsCommand);
    expect(nextRequestRecord.requestedAt).toBeGreaterThan(deadRequest.requestedAt);
    expect(lastRequest.requestedAt).toBeGreaterThan(nextRequestRecord.requestedAt);
    dead.child.kill('SIGKILL');
    const stopped = await f.closed(dead);
    expect(stopped.signal).toBe('SIGKILL');
    expect(stopped.stdout).toBe('');
    expect(f.request(dead)).toEqual(deadRequest);
    // A real PID cannot be reassigned on demand. Put the stale claim under this live, unrelated PID.
    writeFileSync(f.requestPath(process.pid), JSON.stringify({ ...deadRequest, pid: process.pid }));
    f.finish('holder');
    await passed(active);
    resume(last);
    await notice(last, gapsCommand + ': ' + emptyWait);
    expect(f.holders()).toEqual([]);
    resume(next);
    await f.started('test', next);
    expect(f.holders()).toEqual([next.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-test-1']);
    f.finish('test');
    await passed(next);
    await f.started('gaps', last);
    f.finish('gaps');
    await passed(last);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S4 A turn removed before the first test command must be taken again', async () => {
  for (const removeFolder of [false, true]) {
    const f = turnFixture(withLoad);
    try {
      f.candidate();
      const stage = await f.stage();
      const clock = f.clock('load');
      const load = f.start('load', ['test', '--format', 'json'], { env: clock.env });
      await clock.sampled(load, 0);
      expect(f.holders()).toEqual([load.pid]);
      const old = f.acquisition(load);
      const check = f.start('stage', stage.args, { cwd: stage.cwd });
      const stageRequest = await waiting(f, check, { command: stageCommand });
      const merge = f.start('merge', mergeArgs, { stop: turnWait });
      const mergeRequest = await queued(f, merge, mergeCommand);
      expect(mergeRequest.requestedAt).toBeGreaterThan(stageRequest.requestedAt);
      clock.set(45_000, true);
      await notice(load, highLoad + ' (45s waited)');

      if (removeFolder) renameSync(f.turns, f.turns + '.removed');
      else rmSync(f.heldPath(load.pid));
      await notice(check, stageCommand + ': ' + emptyWait);
      expect(f.holders()).toEqual([]);
      expect(f.request(check)).toEqual(stageRequest);
      expect(f.request(merge)).toEqual(mergeRequest);
      resume(merge);
      await f.started('merge', merge);
      clock.set(46_000, false);
      const replacement = await observed(() => existsSync(f.requestPath(load.pid)) ? f.request(load) : undefined,
        'the former turn holder did not enter the queue again', load);
      expect(replacement).toMatchObject({ command: testCommand, maxTestRuns: 1 });
      expect(replacement.requestedAt).toBeGreaterThan(stageRequest.requestedAt);
      expect(f.names()).toEqual(['start-merge-1']);
      expect(load.stdout).toBe('');

      // The clock jumps while the run is waiting for the replacement turn. That time is outside the load budget.
      clock.set(226_000, true);
      f.finish('merge');
      await passed(merge);
      await f.started('stage', check);
      expect(f.holders()).toEqual([check.pid]);
      expect(f.request(load)).toEqual(replacement);
      f.finish('stage');
      await passed(check);
      await clock.sampled(load, 226_000);
      expect(f.acquisition(load)).not.toBe(old);
      expect(f.names()).toEqual(['start-merge-1', 'start-stage-1']);
      const previousNotices = load.stderr.split(highLoad).length;
      clock.set(286_000, true);
      await observed(() => load.stderr.split(highLoad).length > previousNotices ? true : undefined,
        'the replacement still has a load budget after 60 seconds of load waiting', load);
      expect(f.names()).toEqual(['start-merge-1', 'start-stage-1']);
      clock.set(306_000, true);
      expect((await f.started('load', load)).limit).toBe('60000');
      f.finish('load');
      const result = await passed(load);
      expect(JSON.parse(result.stdout)).toMatchObject({
        tests: [{ name: 'PRV-001/S1 Streams tokens', status: 'passed' }], limitSeconds: 60, error: null,
      });
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S5 A retry or rerun also needs a turn when it starts', async () => {
  for (const timeout of [false, true]) {
    const f = turnFixture({ ...withLoad, flakyRerun: true });
    try {
      const firstStage = await f.stage();
      const nextStage = await f.stage('TASK-102');
      const clock = f.clock('first');
      clock.set(0, false);
      const expectedLimit = timeout ? '10000' : '60000';
      const refusalFile = g(firstStage.cwd, 'rev-parse', '--path-format=absolute', '--git-path', 'spec/reports/TASK-101.implementer.refusals');
      const attempts = readFileSync(refusalFile, 'utf8');
      const first = f.start('first', firstStage.args, { cwd: firstStage.cwd,
        env: { ...clock.env, SPEC_TEST_RUN_TIMEOUT_MS: expectedLimit } });
      const initial = await f.started('first', first);
      expect(initial.limit).toBe(expectedLimit);
      const old = f.acquisition(first);
      const second = f.start('second', nextStage.args, { cwd: nextStage.cwd });
      const next = await waiting(f, second, { command: stageCommand });
      clock.set(700, true);
      if (!timeout) f.finish('first', 1, 'failed');
      // One sample ends the first command, and the next begins the continuation's load wait.
      await clock.sampled(first, 700, 2);
      clock.set(1500, true);
      await notice(first, highLoad);
      expect(f.names()).toEqual(['start-first-1']);

      rmSync(f.heldPath(first.pid));
      await f.started('second', second);
      clock.set(2000, false);
      const replacement = await observed(() => existsSync(f.requestPath(first.pid)) ? f.request(first) : undefined,
        'the retry or rerun did not request a replacement turn', first);
      expect(replacement.requestedAt).toBeGreaterThan(next.requestedAt);
      expect(f.names()).toEqual(['start-first-1', 'start-second-1']);
      expect(first.stdout).toBe('');
      f.finish('second');
      await passed(second);
      const continuation = await f.started('first', first, 2);
      expect(continuation.limit).toBe(expectedLimit);
      expect(f.acquisition(first)).not.toBe(old);
      if (!timeout) expect(continuation.filter).toContain('PRV-001/S1');
      f.finish('first', 2, timeout ? 'passed' : 'failed');
      const result = await first.done;
      expect(result.code, result.stdout + result.stderr).toBe(timeout ? 0 : 1);
      if (timeout) expect(result.stdout).toBe('report ok\n');
      else expect(result.stdout + result.stderr).toContain('PRV-001/S1 Streams tokens');
      expect(f.names()).toEqual(['start-first-1', 'start-first-2', 'start-second-1']);
      expect(readFileSync(refusalFile, 'utf8')).toBe(attempts);
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S6 A request can use capacity its predecessor cannot use', async () => {
  for (const isMerge of [false, true]) {
    const f = turnFixture({ maxTestRuns: 1 });
    try {
      f.candidate();
      const stage = await f.stage();
      const tree = f.worktree('two-turns');
      writeLocalConfig(f.repo, { maxTestRuns: 2 });
      config(tree, (cfg) => { delete cfg.maxTestRuns; });
      const active = await holder(f);
      const older = isMerge ? f.start('earlier', mergeArgs) : f.start('earlier', stage.args, { cwd: stage.cwd });
      const request = await waiting(f, older, { command: isMerge ? mergeCommand : stageCommand, maxTestRuns: 1 });
      const later = f.start('later', ['test'], { cwd: tree });
      const admitted = await observed(() => {
        if (f.names().includes('start-later-1')) return true;
        return later.stderr.includes(turnWait) ? false : undefined;
      }, 'the later request neither started nor reported waiting', later);
      expect.soft(admitted, later.stderr).toBe(true);
      if (!admitted) continue;
      expect(f.holders()).toEqual([active.pid, later.pid].sort((a, b) => a - b));
      expect(f.request(older)).toEqual(request);
      f.finish('holder');
      await passed(active);
      await notice(older, `(pid ${later.pid})`);
      expect(f.holders()).toEqual([later.pid]);
      expect(f.request(older)).toEqual(request);
      f.finish('later');
      await passed(later);
      await f.started('earlier', older);
      f.finish('earlier');
      await passed(older);
    } finally { await f.clean(); }
  }

  const f = turnFixture({ maxTestRuns: 2 });
  try {
    const active = await holder(f);
    const other = f.start('other', ['test']);
    await f.started('other', other);
    const earlier = f.start('earlier', ['test'], { stop: turnWait });
    const request = await queued(f, earlier, testCommand, { maxTestRuns: 2 });
    const later = f.start('later', ['gaps'], { stop: turnWait });
    const laterRequest = await queued(f, later, gapsCommand, { maxTestRuns: 2 });
    expect(laterRequest.requestedAt).toBeGreaterThan(request.requestedAt);
    f.finish('holder');
    await passed(active);
    resume(later);
    const afterRelease = await observed(() => later.stderr.split('\n').slice(0, -1).find((line) =>
      line.startsWith(`${gapsCommand}: ${turnWait}`) && line.endsWith(`(pid ${other.pid})`) && !line.includes(`(pid ${active.pid})`)),
    'later waiter did not report the only remaining holder', later);
    expect(afterRelease).toBe(`${gapsCommand}: ${turnWait} "spec test" in the main checkout (pid ${other.pid})`);
    expect(f.holders()).toEqual([other.pid]);
    resume(earlier);
    await f.started('earlier', earlier);
    expect(f.holders()).toEqual([other.pid, earlier.pid].sort((a, b) => a - b));
    f.finish('other');
    await passed(other);
    await f.started('later', later);
    expect(f.holders()).toEqual([earlier.pid, later.pid].sort((a, b) => a - b));
    f.finish('earlier');
    f.finish('later');
    await Promise.all([passed(earlier), passed(later)]);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S7 An unverifiable turn cannot authorize a start', async () => {
  for (const change of [
    'invalid', 'unreadable', 'replaced', 'replaced-stop', 'missing-id', 'empty-id', 'unreadable-id',
    'changed-id', 'changed-id-stop', 'mtime', 'folder',
  ]) {
    if (change.startsWith('unreadable') && process.getuid?.() === 0) continue;
    const f = turnFixture(withLoad);
    try {
      const clock = f.clock('load');
      const load = f.start('load', ['test', '--format', 'json'], { env: clock.env });
      await clock.sampled(load, 0);
      const original = f.held(load);
      const id = f.acquisition(load);
      expect(id).not.toBe('');
      expect(existsSync(f.requestPath(load.pid))).toBe(false);
      const record = f.heldPath(load.pid);
      const sibling = f.acquisitionPath(load.pid);
      const siblingText = readFileSync(sibling, 'utf8');
      const replacement = { ...original, startedAt: new Date(Date.parse(original.startedAt) - 1000).toISOString() };
      const otherId = randomUUID();
      const replacedRecord = change.startsWith('replaced');
      const retainsCapacity = replacedRecord || change.includes('-id');
      if (change === 'invalid') writeFileSync(record, '{not JSON');
      else if (change === 'unreadable') chmodSync(record, 0);
      else if (replacedRecord) writeFileSync(record, JSON.stringify(replacement));
      else if (change === 'missing-id') rmSync(sibling);
      else if (change === 'empty-id') writeFileSync(sibling, '');
      else if (change === 'unreadable-id') chmodSync(sibling, 0);
      else if (change.startsWith('changed-id')) writeFileSync(sibling, otherId);
      else if (change === 'mtime') {
        const oldMtime = statSync(record).mtimeMs;
        const time = new Date();
        utimesSync(record, time, time);
        expect(statSync(record).mtimeMs).not.toBe(oldMtime);
      }
      else {
        renameSync(f.turns, f.turns + '.removed');
        writeFileSync(f.turns, 'not a directory');
      }

      // Another holder makes the new request observable after the invalid record is reaped.
      let blocker: Cli | undefined;
      if (change === 'invalid' || change === 'unreadable') {
        blocker = await holder(f);
        expect(existsSync(record)).toBe(false);
        expect(existsSync(sibling)).toBe(false);
      }
      // A holder allowed two turns counts the first run's still-valid record and takes the other one, so the first
      // run waits for it while that record stays in place; the first run never counts its own record.
      let other: Cli | undefined;
      if (retainsCapacity) {
        const otherTree = f.worktree('other-holder');
        config(otherTree, (cfg) => { cfg.maxTestRuns = 2; });
        other = f.start('other', ['test'], { cwd: otherTree });
        await f.started('other', other);
      }
      clock.set(1000, false);
      if (retainsCapacity || blocker) {
        await waiting(f, load, { command: testCommand, ticket: null, location: 'main' });
        expect(f.names()).toEqual(blocker ? ['start-holder-1'] : ['start-other-1']);
        expect(load.stdout).toBe('');
      }
      if (retainsCapacity && other) {
        const holderLocation = `in a worktree without a ticket (pid ${other.pid})\n`;
        await notice(load, holderLocation);
        expect(load.stderr).toContain(`${testCommand}: ${turnWait} "spec test" ${holderLocation}`);
        expect(load.stderr).not.toContain(`(pid ${load.pid})`);
        const expectIntact = () => {
          expect(f.held(load)).toMatchObject(replacedRecord ? replacement : original);
          if (change === 'missing-id') expect(existsSync(sibling)).toBe(false);
          else if (change === 'empty-id') expect(readFileSync(sibling, 'utf8')).toBe('');
          else if (change === 'unreadable-id') expect(statSync(sibling).mode & 0o777).toBe(0);
          else expect(readFileSync(sibling, 'utf8')).toBe(replacedRecord ? siblingText : otherId);
        };
        expectIntact();
        const otherRecord = readFileSync(f.heldPath(other.pid), 'utf8');
        const otherSibling = readFileSync(f.acquisitionPath(other.pid), 'utf8');
        if (change.endsWith('-stop')) {
          load.child.kill('SIGTERM');
          expect((await f.closed(load)).stdout).toBe('');
          expect(f.names()).toEqual(['start-other-1']);
          expectIntact();
          expect(readFileSync(f.heldPath(other.pid), 'utf8')).toBe(otherRecord);
          expect(readFileSync(f.acquisitionPath(other.pid), 'utf8')).toBe(otherSibling);
          f.finish('other');
          await passed(other);
          continue;
        }
        // Nobody removes the record: the first run's own new turn replaces it once the other run gives its turn back.
        f.finish('other');
        await passed(other);
      } else if (change === 'folder') {
        await notice(load, `spec test: cannot keep a required test turn in ${f.turns}; waiting for access\n`);
        expect(f.names()).toEqual([]);
        expect(load.stdout).toBe('');
        rmSync(f.turns);
      }
      if (blocker) {
        expect(f.holders()).toEqual([blocker.pid]);
        expect(f.acquisition(blocker)).not.toBe('');
        f.finish('holder');
        await passed(blocker);
      }
      await f.started('load', load);
      const newId = f.acquisition(load);
      expect(newId).not.toBe('');
      if (change === 'mtime') expect(newId).toBe(id);
      else expect(newId).not.toBe(id);
      if (change.startsWith('changed-id')) expect(newId).not.toBe(otherId);
      if (retainsCapacity) {
        expect(f.holders()).toEqual([load.pid]);
        expect(f.held(load).startedAt).not.toBe((replacedRecord ? replacement : original).startedAt);
        expect(load.stderr).not.toContain(`(pid ${load.pid})`);
      }
      f.finish('load');
      await passed(load);
    } finally { await f.clean(); }
  }
}, limit);

it('PIP-039/S8 A forged merge request gets no priority', async () => {
  const f = turnFixture();
  try {
    const stage = await f.stage();
    const active = await holder(f);
    const first = f.start('test', ['test'], { stop: turnWait });
    const firstRequest = await queued(f, first, testCommand);
    const second = f.start('stage', stage.args, { cwd: stage.cwd, stop: turnWait });
    const secondRequest = await queued(f, second, stageCommand);
    expect(secondRequest.requestedAt).toBeGreaterThan(firstRequest.requestedAt);
    const forged = { pid: process.pid, command: mergeCommand, location: 'main', ticket: null, maxTestRuns: 1,
      requestedAt: firstRequest.requestedAt - 1, requestId: randomUUID() };
    writeFileSync(f.requestPath(process.pid), JSON.stringify(forged));
    writeFileSync(f.requestPath(second.pid), JSON.stringify({ ...secondRequest, command: mergeCommand }));
    f.finish('holder');
    await passed(active);
    resume(first);
    await f.started('test', first);
    expect(f.holders()).toEqual([first.pid]);
    expect(f.names()).toEqual(['start-holder-1', 'start-test-1']);
    expect(first.stdout).toBe('');
    resume(second);
    const correction = await nextRequest(f, second, secondRequest);
    expect(correction).toMatchObject({ command: stageCommand, location: 'ticket', ticket: 'TASK-101', maxTestRuns: 1 });
    expect(second.stdout).toBe('');
    f.finish('test');
    expect((await passed(first)).stdout).toContain('PASS PRV-001/S1 Streams tokens');
    await f.started('stage', second);
    f.finish('stage');
    expect((await passed(second)).stdout).toBe('report ok\n');
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S9 A waiter whose request is lost asks again', async () => {
  for (const corrupt of [false, true]) {
    const f = turnFixture();
    try {
      const active = await holder(f);
      const first = f.start('first', ['test']);
      const old = await waiting(f, first, { command: testCommand });
      const second = f.start('second', ['gaps'], { stop: turnWait });
      const next = await queued(f, second, gapsCommand);
      expect(next.requestedAt).toBeGreaterThan(old.requestedAt);
      // Observe a later notice before editing, so the request clock is past both publication stamps.
      await observed(() => first.stderr.split(turnWait).length > 2 ? true : undefined, 'no second notice', first);
      if (corrupt) {
        const malformed = join(f.scratch, 'malformed-request');
        writeFileSync(malformed, '{not JSON');
        renameSync(malformed, f.requestPath(first.pid));
      } else rmSync(f.requestPath(first.pid));
      const replacement = await nextRequest(f, first, old);
      expect(replacement.requestedAt).toBeGreaterThan(next.requestedAt);
      expect(f.request(second)).toEqual(next);
      f.finish('holder');
      await passed(active);
      await notice(first, testCommand + ': ' + emptyWait);
      expect(f.holders()).toEqual([]);
      resume(second);
      await f.started('second', second);
      expect(f.holders()).toEqual([second.pid]);
      f.finish('second');
      await passed(second);
      await f.started('first', first);
      f.finish('first');
      await passed(first);
    } finally { await f.clean(); }
  }

  const f = turnFixture();
  try {
    // Create a working turn folder before obstructing request publication.
    const active = await holder(f);
    f.finish('holder');
    await passed(active);
    rmSync(f.requests, { recursive: true, force: true });
    writeFileSync(f.requests, 'not a directory');
    const blocked = f.start('blocked', ['test']);
    await notice(blocked, `spec test: cannot keep a test turn request in ${f.requests}; waiting for access\n`);
    expect(f.holders()).toEqual([]);
    expect(f.names()).toEqual(['start-holder-1']);
    expect(blocked.stdout).toBe('');
    rmSync(f.requests);
    await f.started('blocked', blocked);
    expect(f.holders()).toEqual([blocked.pid]);
    f.finish('blocked');
    await passed(blocked);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S11 A pinned CLI can still hold a turn without ordering its requests', async () => {
  const f = turnFixture();
  try {
    const pinned = f.installPinnedCli();
    f.candidate();
    const stage = await f.stage();
    const active = f.start('pinned-holder', ['test'], { pinned });
    await f.started('pinned-holder', active);
    expect(f.held(active)).not.toHaveProperty('acquisitionId');
    expect(existsSync(f.acquisitionPath(active.pid))).toBe(false);
    expect(existsSync(f.requestPath(active.pid))).toBe(false);
    const merge = f.start('merge', mergeArgs, { stop: turnWait });
    const request = await queued(f, merge, mergeCommand);
    const check = f.start('pinned-stage', stage.args, { cwd: stage.cwd, pinned });
    await notice(check, stageCommand + ': ' + turnWait);
    expect(existsSync(f.requestPath(check.pid))).toBe(false);
    f.finish('pinned-holder');
    await passed(active);
    await f.started('pinned-stage', check);
    expect(f.holders()).toEqual([check.pid]);
    expect(f.held(check)).not.toHaveProperty('acquisitionId');
    expect(existsSync(f.acquisitionPath(check.pid))).toBe(false);
    expect(existsSync(f.requestPath(check.pid))).toBe(false);
    expect(f.request(merge)).toEqual(request);
    resume(merge);
    await notice(merge, `(pid ${check.pid})`);
    expect(f.request(merge)).toEqual(request);
    expect(f.names()).toEqual(['start-pinned-holder-1', 'start-pinned-stage-1']);
    f.finish('pinned-stage');
    await passed(check);
    await f.started('merge', merge);
    f.finish('merge');
    await passed(merge);
  } finally { await f.clean(); }
}, limit);

it('PIP-039/S12 A pinned CLI waits for a current holder', async () => {
  const f = turnFixture();
  try {
    const pinned = f.installPinnedCli();
    const cwd = f.worktree('pinned-waiter');
    const before = Date.now();
    const current = await holder(f);
    const record = f.heldPath(current.pid);
    const sibling = f.acquisitionPath(current.pid);
    const originalRecord = readFileSync(record, 'utf8');
    const { startedAt } = f.held(current);
    expect(startedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(Date.parse(startedAt)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(startedAt)).toBeLessThanOrEqual(Date.now());
    expect(JSON.parse(originalRecord)).toEqual({
      pid: current.pid, command: testCommand, ticket: null, startedAt, location: 'main',
    });
    const originalSibling = existsSync(sibling) ? readFileSync(sibling, 'utf8') : undefined;

    const older = f.start('pinned-waiter', ['test'], { cwd, pinned });
    const prefix = `${testCommand}: ${turnWait}`;
    const line = `${prefix} spec test in the main checkout (pid ${current.pid})`;
    // The pinned CLI has its own notice formatting. Check the named holder.
    const waits = () => older.stderr.split('\n').filter((text) => text.startsWith(prefix)).map((text) => text.replace(/['"]/g, ''));
    await notice(older, prefix);
    expect(waits()[0]).toBe(line);
    expect(f.names()).toEqual(['start-holder-1']);
    expect(readFileSync(record, 'utf8')).toBe(originalRecord);
    if (originalSibling !== undefined) expect(readFileSync(sibling, 'utf8')).toBe(originalSibling);

    await observed(() => waits().length >= 2 ? true : undefined, 'pinned CLI printed no second turn-wait notice', older);
    expect(waits()[1]).toBe(line);
    expect(f.names()).toEqual(['start-holder-1']);
    expect(readFileSync(record, 'utf8')).toBe(originalRecord);
    expect(originalSibling).toEqual(expect.stringMatching(/\S/));
    expect(readFileSync(sibling, 'utf8')).toBe(originalSibling);

    f.finish('holder');
    await passed(current);
    await f.started('pinned-waiter', older);
    expect(existsSync(record)).toBe(false);
    expect(existsSync(sibling)).toBe(false);
    f.finish('pinned-waiter');
    await passed(older);
  } finally { await f.clean(); }
}, limit);
