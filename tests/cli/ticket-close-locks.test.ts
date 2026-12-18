import { spawn } from 'node:child_process';
import type * as ChildProcess from 'node:child_process';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { observeAdvance } from './advance-lock-observer';
import { launch, notice, turnWait } from './ordered-turn-fixture';
import { mergeProgress } from '../../src/cli/merge-progress';
import * as locks from '../../src/io/lock';
import { bumpReportRefusal, loadReport, loadReportRefusals, saveReport } from '../../src/io/report-store';
import { fileBarrier } from '../file-barrier';
import { report, tempDir, trackChild } from '../helpers';
import {
  BRANCH, BUSY, BY, ID, commit, edits, fixture, get, git, head, hook, inTree, keptStash, put, snapshot, stashList, ticketText, tip,
  type CloseFixture,
} from './ticket-close-fixture';
import { testGitEnv } from '../git-environment';

const START = `start/${ID}.lock`;
const REMOVE_BUSY = `${ID} is busy (start lock held); run spec worktree remove again\n`;
const reason = ['--superseded-by', BY];
const refusalReport = report(`role: tester\nticket: ${ID}\nresult: blocked\nsummary: Blocked stage\nblockers: [{text: Fixture blocker}]`);

function take(fx: CloseFixture, name: string) {
  const path = locks.lockPath(fx.repo, name);
  if (path === null) throw new Error('test repository has no Git lock directory');
  const lock = locks.tryLock(path);
  if (!lock.ok) throw new Error(`fixture could not take ${name}`);
  return lock;
}

async function timed<T>(call: () => Promise<T>, waitRead?: (elapsed: number) => void) {
  const realNow = Date.now;
  const start = realNow();
  let elapsed = -60_000;
  // No start-lock timeout override exists. Advance the clock only at reads by the actual wait loops.
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => {
    if (!/waitForLock|acquireMergeLock/.test(new Error().stack ?? '')) return realNow();
    elapsed += 60_000;
    waitRead?.(elapsed);
    return start + elapsed;
  });
  try {
    return await call();
  } finally {
    spy.mockRestore();
  }
}

function pauseClose(fx: CloseFixture) {
  const barrier = fileBarrier(tempDir('spec-close-barrier-'));
  hook(fx.repo, barrier.pauseInShell);
  const child = trackChild(spawn(join(fx.repo, '.spec/bin/spec'), ['ticket', 'close', ID, ...reason], {
    env: testGitEnv(),
    cwd: fx.repo, stdio: ['ignore', 'pipe', 'pipe'],
  }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (b: Buffer) => { stdout += b.toString(); });
  child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
  child.on('error', (error) => { stderr += error.message; });
  let exited = false;
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((settle) => {
    child.once('close', (code) => {
      exited = true;
      settle({ code, stdout, stderr });
    });
  });
  const entered = barrier.waitUntilReady('close did not reach its pre-commit hook', { exited: () => exited });
  return { entered, done, release: barrier.release };
}

it("TKT-013/S6 Refuse without losing the running stage's work", async () => {
  for (const kind of ['unverifiable checkout', 'stash lock', 'Git stash failure', 'commit hook refusal'] as const) {
    const fx = fixture();
    fx.start();
    keptStash(fx.repo, `${ID} tester: blocked`);
    edits(fx.tree);
    const before = snapshot(fx);
    const dotGit = get(fx.tree, '.git');
    const gitDir = resolve(fx.tree, dotGit.trim().replace(/^gitdir: /, ''));
    const index = readFileSync(join(gitDir, 'index'));
    const lock = kind === 'stash lock' ? take(fx, 'stash.lock') : undefined;
    if (kind === 'unverifiable checkout') put(fx.tree, '.git', `gitdir: ${join(gitDir, 'missing')}\n`);
    if (kind === 'Git stash failure') put(gitDir, 'index.lock', '');
    if (kind === 'commit hook refusal') {
      hook(fx.repo, "echo 'refused by fixture hook' >&2\nexit 1");
    }
    try {
      const out = await timed(() => fx.supersede());
      const diagnostic = {
        'unverifiable checkout': /worktree|checkout|verify/i,
        'stash lock': /stash.*lock|lock.*stash/i,
        'Git stash failure': /git.*stash|stash.*index/i,
        'commit hook refusal': /refused by fixture hook[\s\S]*nothing was saved; the worktree is as it was\n$/,
      }[kind];
      expect.soft(out.code, kind).toBe(1);
      expect.soft(out.stderr, kind).toMatch(diagnostic);
      if (kind === 'unverifiable checkout') {
        expect(get(fx.tree, '.git')).toBe(`gitdir: ${join(gitDir, 'missing')}\n`);
        expect(readFileSync(join(gitDir, 'index'))).toEqual(index);
      }
    } finally {
      lock?.release();
      if (kind === 'unverifiable checkout') put(fx.tree, '.git', dotGit);
      if (kind === 'Git stash failure') rmSync(join(gitDir, 'index.lock'), { force: true });
    }
    expect.soft(snapshot(fx), kind).toEqual(before);
  }
}, 60_000);

it('TKT-013/S7 Closing overlaps a start, report or second close', async () => {
  const timeout = fixture();
  timeout.addTree();
  const beforeTimeout = snapshot(timeout);
  const holder = take(timeout, START);
  const timeoutPath = locks.startLockPath(timeout.repo, ID);
  const wait = locks.waitForLockSync;
  // Check the configured deadline at the real lock boundary and do one acquisition attempt.
  const deadline = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => wait(path, path === timeoutPath ? 0 : ms));
  try {
    const removed = await timeout.spec('worktree', 'remove', ID);
    expect.soft(removed.code).toBe(1);
    expect.soft(removed.stderr).toBe(REMOVE_BUSY);
    expect.soft(deadline).toHaveBeenCalledExactlyOnceWith(timeoutPath, 15 * 60_000);
    expect.soft(snapshot(timeout)).toEqual(beforeTimeout);
  } finally {
    deadline.mockRestore();
    holder.release();
  }

  for (const owner of ['advance', 'removal']) {
    const fx = fixture();
    fx.start();
    edits(fx.tree);
    const before = snapshot(fx);
    const lock = take(fx, START);
    try {
      let reads = 0;
      const out = await timed(() => fx.supersede(), () => { reads++; });
      expect.soft(out.code, owner).toBe(1);
      expect.soft(out.stderr, owner).toBe(BUSY);
      expect.soft(reads, owner).toBe(0);
      expect.soft(snapshot(fx), owner).toEqual(before);
    } finally {
      lock.release();
    }
    if (owner === 'advance') {
      commit(fx.tree, { [fx.path()]: ticketText(ID, 'done') }, 'advance finished the ticket');
      const afterAdvance = snapshot(fx);
      const refused = await fx.supersede();
      expect.soft(refused.stderr).toContain(`${ID} is done`);
      expect.soft(snapshot(fx)).toEqual(afterAdvance);
    } else {
      git(fx.tree, 'restore', '--staged', '--worktree', 'staged.txt', 'unstaged.txt');
      rmSync(join(fx.tree, 'new.txt'));
      // The ticket still has its stage running, which `spec worktree remove` refuses (WSP-002/R4); git takes the clean tree away.
      git(fx.repo, 'worktree', 'remove', fx.tree);
      const again = await fx.supersede('--format', 'json');
      expect.soft(again.code, again.stderr).toBe(0);
      if (again.code === 0) expect(JSON.parse(again.stdout)).toMatchObject({ worktree: null, branch: BRANCH });
    }
  }

  const fx = fixture({ launcher: true });
  fx.start();
  edits(fx.tree);
  saveReport(fx.tree, ID, refusalReport);
  bumpReportRefusal(fx.tree, ID, 'tester', 2);
  const branchTip = tip(fx);
  const barrier = pauseClose(fx);
  let pendingAdvance: ReturnType<typeof observeAdvance> | undefined;
  try {
    const entered = await barrier.entered;
    expect(entered, entered ? '' : (await barrier.done).stderr).toBe(true);
    const before = snapshot(fx);
    expect(stashList(fx.repo)).toContain(`spec: ${ID} closed`);
    const stashed = git(fx.repo, 'rev-parse', 'stash@{0}').trim();
    const competing = await timed(() => fx.supersede());
    expect(competing).toMatchObject({ code: 1, stderr: BUSY });
    const start = await timed(() => fx.spec('ticket', 'start', ID, 'tester'));
    expect(start.code).toBe(1);
    const restart = await timed(() => fx.spec('next', ID, '--restart', '--harness', 'claude-code', '--format', 'json'));
    expect(JSON.parse(restart.stdout)).not.toMatchObject({ action: 'delegate' });
    expect(snapshot(fx)).toEqual(before);

    const scratch = tempDir('spec-advance-during-close-');
    const lock = locks.startLockPath(fx.repo, ID);
    if (!lock) throw new Error('test repository has no start lock path');
    const reportFile = join(scratch, 'report.md');
    writeFileSync(reportFile, refusalReport);
    const saved = loadReport(fx.tree, ID);
    const refusals = loadReportRefusals(fx.tree, ID, 'tester');
    pendingAdvance = observeAdvance(fx.repo, lock, scratch, ['ticket', 'advance', ID, '--report-file', reportFile, '--root', join(fx.repo, 'spec')]);
    expect.soft(await pendingAdvance.observation, 'advance should wait while close holds the start lock').toBe('waiting');
    expect.soft(pendingAdvance.child.exitCode).toBeNull();
    expect.soft(snapshot(fx)).toEqual(before);

    // Keep a checked-out copy for testing late advances; use a separate close for removal below.
    barrier.release();
    expect((await barrier.done).code).toBe(0);
    expect.soft(await pendingAdvance.done).toEqual({ code: 1, stdout: '', stderr: `${ID} is closed; nothing recorded\n` });
    const closed = snapshot(fx);
    expect(closed.linked).toEqual(before.linked);
    expect(closed.stashes).toBe(before.stashes);
    expect(get(scratch, 'report.md')).toBe(refusalReport);
    const session = { cwd: fx.tree, session_id: 'close-session', transcript_path: join(fx.repo, '.git/session.jsonl'), permission_mode: 'acceptEdits',
      agent_id: 'delegate', agent_type: 'general-purpose' };
    const stop = { ...session, hook_event_name: 'SubagentStop', stop_hook_active: false, last_assistant_message: refusalReport };
    const handback = { ...session, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_use_id: 'tool-request', tool_input: { message: refusalReport } };
    for (const [event, input] of [['subagent-stop', stop], ['before-handback', handback]] as const) {
      expect((await inTree(fx.tree, ['hook', 'claude-code', event], JSON.stringify(input))).code).toBe(0);
    }
    expect(snapshot(fx)).toEqual(closed);
    expect(loadReport(fx.tree, ID)).toBe(saved);
    expect(loadReportRefusals(fx.tree, ID, 'tester')).toBe(refusals);
    expect(tip(fx)).toBe(branchTip);
    expect(git(fx.repo, 'rev-parse', 'stash@{0}').trim()).toBe(stashed);
    const second = await fx.supersede();
    expect(second.code).toBe(1);
    expect(second.stderr).toContain(`${ID} is absorbed`);
  } finally {
    barrier.release();
    await barrier.done;
    await pendingAdvance?.done;
  }

  const testGate = fileBarrier(tempDir('spec-close-test-turn-'));
  const queued = fixture({ launcher: true, testCommand: [
    'if [ "$SPEC_CLOSE_TEST_HOLDER" = 1 ]; then', testGate.pauseInShell, 'fi',
    `printf '%s' '{"testResults":[{"assertionResults":[{"title":"SET-001/S1 A passing test","status":"passed"}]}]}' > "{report}"`,
  ].join('\n') });
  queued.start();
  edits(queued.tree);
  saveReport(queued.tree, ID, refusalReport);
  bumpReportRefusal(queued.tree, ID, 'tester', 2);
  const queuedFile = join(tempDir('spec-close-queued-report-'), 'report.md');
  writeFileSync(queuedFile, report(`role: tester\nticket: ${ID}\nresult: done\nsummary: Finished checking`));
  const launchAt = (cwd: string, args: string[], env: NodeJS.ProcessEnv) => launch(cwd,
    [join(queued.repo, '.spec/bin/spec')], args, env, join(cwd, 'spec'));
  const testHolder = launchAt(queued.repo, ['test'], { SPEC_CLOSE_TEST_HOLDER: '1' });
  let waitingAdvance: ReturnType<typeof launch> | undefined;
  try {
    expect(await testGate.waitUntilReady('standalone test did not take the turn', { exited: () => testHolder.closed })).toBe(true);
    waitingAdvance = launchAt(queued.tree, ['ticket', 'advance', ID, '--report-file', queuedFile], {
      SPEC_CLOSE_TEST_HOLDER: '0', SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '100', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10',
    });
    await notice(waitingAdvance, `spec ticket advance: ${turnWait}`);
    const closedDuringWait = await queued.supersede();
    expect.soft(closedDuringWait.code, closedDuringWait.stderr).toBe(0);
    const beforeRelease = snapshot(queued);
    const savedBeforeRelease = loadReport(queued.tree, ID);
    const refusalsBeforeRelease = loadReportRefusals(queued.tree, ID, 'tester');
    testGate.release();
    expect((await testHolder.done).code).toBe(0);
    const late = await waitingAdvance.done;
    expect.soft(late.code, late.stdout + late.stderr).toBe(1);
    expect.soft(late.stdout).toBe('');
    expect.soft(late.stderr.trimEnd().split('\n').at(-1)).toBe(`${ID} is closed; nothing recorded`);
    expect.soft(snapshot(queued)).toEqual(beforeRelease);
    expect.soft(loadReport(queued.tree, ID)).toBe(savedBeforeRelease);
    expect.soft(loadReportRefusals(queued.tree, ID, 'tester')).toBe(refusalsBeforeRelease);
  } finally {
    testGate.release();
    if (waitingAdvance && !waitingAdvance.closed) waitingAdvance.child.kill('SIGTERM');
    await Promise.allSettled([testHolder.done, waitingAdvance?.done]);
  }

  const removable = fixture({ launcher: true });
  removable.start();
  edits(removable.tree);
  const branch = tip(removable);
  const during = pauseClose(removable);
  try {
    const reached = await during.entered;
    expect(reached, reached ? '' : (await during.done).stderr).toBe(true);
    const stash = git(removable.repo, 'rev-parse', 'stash@{0}').trim();
    const startPath = locks.startLockPath(removable.repo, ID);
    let observedWaiting = false;
    const removalWait = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => {
      if (path !== startPath) return wait(path, ms);
      // The first sleep follows a failed acquisition of this start lock.
      const sleep = vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => {
        observedWaiting = existsSync(join(removable.tree, '.git'));
        during.release();
        return 'timed-out';
      });
      try {
        // Bound synchronous retries if close fails to release its lock.
        return wait(path, Math.min(ms, 10_000));
      } finally {
        sleep.mockRestore();
      }
    });
    try {
      const removed = await removable.spec('worktree', 'remove', ID);
      expect(observedWaiting).toBe(true);
      expect(removed.code, removed.stderr).toBe(0);
      expect(existsSync(removable.tree)).toBe(false);
    } finally {
      removalWait.mockRestore();
    }
    expect((await during.done).code).toBe(0);
    expect(removable.ticket()).toContain('status: absorbed');
    expect(tip(removable)).toBe(branch);
    expect(git(removable.repo, 'rev-parse', 'stash@{0}').trim()).toBe(stash);
  } finally {
    during.release();
    await during.done;
  }
}, 90_000);

it('TKT-012/S14 A close reuses branch refusals and rolls back when the base changes', async () => {
  for (const change of ['tip moved', 'base elsewhere', 'base not checked out'] as const) {
    const fx = fixture();
    fx.start();
    edits(fx.tree);
    keptStash(fx.repo, 'keep this stash');
    const before = snapshot(fx);
    const parent = head(fx.repo);
    const moved = git(fx.repo, 'commit-tree', `${parent}^{tree}`, '-p', parent, '-m', 'Another update to main').trim();
    git(fx.repo, 'branch', 'other', parent);
    const baseCheckout = realpathSync(tempDir('spec-close-raced-base-'));

    // Interpose after the real git add, between close preflight and its guarded commit.
    const real = process.getBuiltinModule.bind(process);
    let injected = false;
    const intercept = (id: string): unknown => {
      const mod: typeof ChildProcess = real(id as 'node:child_process');
      if (id !== 'node:child_process') return mod;
      const spawnSync = (command: string, args?: readonly string[], opts?: object) => {
        const out = (mod.spawnSync as (cmd: string, argv?: readonly string[], options?: object) => unknown)(command, args, opts);
        if (!injected && command === 'git' && args?.join('\0') === ['add', '--', fx.path()].join('\0')) {
          injected = true;
          if (change === 'tip moved') git(fx.repo, 'update-ref', 'refs/heads/main', moved, parent);
          else {
            git(fx.repo, 'symbolic-ref', 'HEAD', 'refs/heads/other');
            if (change === 'base elsewhere') git(fx.repo, 'worktree', 'add', '-q', baseCheckout, 'main');
          }
        }
        return out;
      };
      return { ...mod, spawnSync };
    };
    const spy = vi.spyOn(process, 'getBuiltinModule').mockImplementation(intercept as unknown as typeof process.getBuiltinModule);
    let out;
    try {
      out = await fx.supersede();
    } finally {
      spy.mockRestore();
    }

    expect(injected).toBe(true);
    expect.soft(out.code, change).toBe(1);
    const diagnosis = change === 'tip moved' ? 'main moved while it was being updated; try again'
      : change === 'base elsewhere' ? `file tickets from main: run spec ticket close in ${baseCheckout}; nothing was saved`
        : 'file tickets from main: check out main first; nothing was saved';
    expect.soft(out.stderr, change).toContain(diagnosis);
    const after = snapshot(fx);
    expect(after.base).toBe(before.base);
    expect(after.status).toEqual(before.status);
    expect(after.linked).toEqual(before.linked);
    expect(after.stashes).toBe(before.stashes);
    expect(git(fx.repo, 'rev-parse', 'main').trim()).toBe(change === 'tip moved' ? moved : parent);
  }
}, 60_000);

it('TKT-013/S11 The superseding ticket can change while a close is in progress', async () => {
  const target = 'PROP-206';
  const fx = fixture({ launcher: true, tickets: { [target]: ticketText(target) } });
  fx.start();
  edits(fx.tree);
  const other = join(`${fx.repo}.worktrees`, target);
  git(fx.repo, 'worktree', 'add', '-qb', `ticket/${target}`, other);
  const otherTicket = get(other, fx.path(target));
  put(other, 'new.txt', 'work from second checkout\n');
  const before = snapshot(fx);
  const otherStatus = git(other, 'status', '--porcelain');
  const otherTip = head(other);
  const result = 'race-close-code';
  hook(fx.repo, `
unset GIT_INDEX_FILE GIT_DIR GIT_WORK_TREE
if [ "$(git rev-parse --show-toplevel)" = '${fx.repo}' ] && [ ! -e '.git/racing' ]; then
  touch '.git/racing'
  ./.spec/bin/spec ticket close ${target} --superseded-by ${BY} > '.git/race-close-out' 2>&1
  echo $? > '.git/${result}'
fi
exit 0`);
  const outer = await fx.close('--superseded-by', target);
  expect(existsSync(join(fx.repo, '.git', result)), outer.stderr).toBe(true);
  const inner = Number(get(fx.repo, '.git/' + result).trim());
  expect([outer.code, inner].filter((code) => code === 0).length).toBeLessThanOrEqual(1);
  if (inner !== 0) {
    expect(fx.ticket(target)).toBe(otherTicket);
    expect(get(other, fx.path(target))).toBe(otherTicket);
    expect(get(other, 'new.txt')).toBe('work from second checkout\n');
    expect(git(other, 'status', '--porcelain')).toBe(otherStatus);
    expect(head(other)).toBe(otherTip);
    expect(stashList(fx.repo)).not.toContain(`spec: ${target} closed`);
  }
  if (outer.code !== 0) {
    const after = snapshot(fx);
    expect(after.base).toBe(before.base);
    expect(after.linked).toEqual(before.linked);
    expect(stashList(fx.repo)).not.toContain(`spec: ${ID} closed`);
  }
}, 60_000);

it('TKT-013/S14 Do not close while a merge is running', async () => {
  const fx = fixture();
  fx.start();
  edits(fx.tree);
  const before = snapshot(fx);
  const lock = take(fx, 'merge.lock');
  mergeProgress(lock, 'PROP-206', () => {}).step('tests');
  try {
    let reads = 0;
    const out = await timed(() => fx.supersede(), () => { reads++; });
    expect.soft(out).toMatchObject({ code: 1, stderr: 'a merge is running; run the close again when it ends\n' });
    expect.soft(reads).toBe(0);
    expect.soft(snapshot(fx)).toEqual(before);
  } finally {
    lock.release();
  }
}, 60_000);

it('TKT-013/S15 A conflicting rollback never overwrites later work', async () => {
  const fx = fixture();
  fx.start();
  edits(fx.tree);
  const base = fx.ticket();
  const running = get(fx.tree, fx.path());
  const parent = head(fx.repo);
  keptStash(fx.repo, `${ID} tester: blocked`);
  hook(fx.repo, `printf '%s\\n' 'conflicting later edit' > '${join(fx.tree, 'unstaged.txt')}'\necho 'refused by fixture hook' >&2\nexit 1`);
  const out = await fx.supersede();
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/restore/i);
  expect(out.stderr).toMatch(/advanc/i);
  expect(out.stderr).not.toContain('the worktree is as it was');
  const stash = git(fx.repo, 'rev-parse', 'stash@{0}').trim();
  expect(out.stderr).toContain(stash);
  const newest = stashList(fx.repo).split('\n')[0];
  expect(newest).toMatch(new RegExp(`^${stash} (?:.*: )?spec: ${ID} closed$`));
  expect(git(fx.repo, 'show', `${stash}:unstaged.txt`)).toBe('unstaged work\n');
  expect(get(fx.tree, 'unstaged.txt')).toBe('conflicting later edit\n');
  expect(fx.ticket()).toBe(base);
  expect(head(fx.repo)).toBe(parent);
  expect(get(fx.tree, fx.path())).toBe(running);

  const still = snapshot(fx);
  const refused = await inTree(fx.tree, ['ticket', 'advance', ID, '--report', '-'], refusalReport);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain(stash);
  expect(refused.stderr).toMatch(/restore/i);
  expect(loadReportRefusals(fx.tree, ID, 'tester')).toBe(0);
  expect(snapshot(fx)).toEqual(still);
}, 60_000);
