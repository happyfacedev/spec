import { spawn } from 'node:child_process';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git } from '../../src/io/git';
import { testGitEnv } from '../git-environment';
import { REPO, trackChild } from '../helpers';
import {
  clean, counter, failedMark, finish, type Fx, head, holdTicketLock, lockProbe, markedTests, mergeLock,
  type Opts, project, recordFile, runs, scratch, setMergeTests, short, text, ticketLock, TITLE, WAIT,
  waitClock, withWorktree, write,
} from './merge-scenarios-fixture';
import { cli, config, gitOk, quote, waitFor } from './stage-selection-fixture';

describe('WSP-006: merge a done ticket when the merged result passes', () => {
  it('WSP-006/S1 A done ticket merges', async () => {
    const fx = project();
    finish(fx, 'TASK-101');
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('Merge ticket/TASK-101: Extract provider selection into its own module');
    expect(fx.git('log', '-1', '--format=%B').stdout).toContain('Spec-Ticket: TASK-101');
    expect(fx.git('rev-list', '--parents', '-n', '1', 'HEAD').stdout.trim().split(' ')).toHaveLength(3);
    expect(fx.git('rev-parse', 'HEAD^1').stdout.trim()).toBe(before);
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)})\n`);
    expect(out.code).toBe(0);
  }, 120_000);

  it('WSP-006/S4 Lint errors on the merged result: a dangling symlink under spec/ is one L037 error and refuses the merge', async () => {
    const fx = project({ tickets: [['TASK-107', 'Dangle a link']] });
    finish(fx, 'TASK-107', () => { symlinkSync('does-not-exist.md', join(fx.repo, 'spec/modules/conversation/broken.md')); });
    fx.git('checkout', '-q', 'ticket/TASK-107');
    const lint = await fx.spec('', 'lint', '--format', 'json');
    expect((JSON.parse(lint.stdout) as { findings: { rule: string; file: string }[] }).findings).toContainEqual(expect.objectContaining({ rule: 'L037', file: 'modules/conversation/broken.md' }));
    fx.git('checkout', '-q', 'main');
    const before = head(fx);
    const out = await fx.spec('', 'merge', 'TASK-107');
    expect(out.stdout).toBe('TASK-107: not merged, after merging ticket/TASK-107 the spec has lint errors; ticket/TASK-107 stays unmerged\n');
    expect(head(fx)).toBe(before);
    expect(clean(fx)).toBe('');
    expect(fx.git('ls-files', 'spec/modules/conversation/broken.md').stdout).toBe('');
  }, 120_000);

  it('WSP-006/S17 A test that fails again is not flaky', async () => {
    const fx = project({ tests: 'fail', tickets: [['TASK-111', 'Copy things']] });
    const gate = join(scratch, String(counter));
    finish(fx, 'TASK-111');
    const tree = join(scratch, 'merge-turn-waiter');
    gitOk(fx, 'worktree', 'add', '--detach', tree, 'main');
    const started = join(gate, 'waiter-started');
    const waiterReport = '{"testResults":[{"assertionResults":[{"title":"waiter","status":"passed"}]}]}';
    config(tree, (cfg) => { cfg.testCommand = `touch ${quote(started)}; printf '%s' ${quote(waiterReport)} > "{report}"`; });
    const holds = [join(gate, 'hold-1'), join(gate, 'hold-2')] as const;
    for (const hold of holds) writeFileSync(hold, '');
    const count = join(gate, 'count');
    const reached = (n: string) => existsSync(count) && readFileSync(count, 'utf8').trim() === n;
    const merged = fx.spec('', 'merge', 'TASK-111');
    let waiting: typeof merged | undefined;
    let fd: number | undefined;
    try {
      await waitFor(() => reached('1'), merged, 'the candidate starts the first run');
      const record = join(fx.repo, '.git/spec-test-runs', String(process.pid));
      fd = openSync(record, 'r');
      let waitStderr = '';
      waiting = cli(tree, 'spec', '', ['test'], {}, (chunk) => { waitStderr += chunk; });
      await waitFor(() => waitStderr.includes('waiting for a test run to finish'), waiting, 'the other worktree waits for merge');
      rmSync(holds[0]);
      await waitFor(() => reached('2'), merged, 'the candidate starts the rerun');
      expect(statSync(record).ino).toBe(fstatSync(fd).ino);
      expect(existsSync(started)).toBe(false);
      rmSync(holds[1]);
      const out = await merged;
      expect(out.code).toBe(1);
      expect(out.stdout.startsWith(`TASK-111: not merged, after merging ticket/TASK-111 tests fail (${TITLE}); ticket/TASK-111 stays unmerged`)).toBe(true);
      expect(out.stdout.endsWith('; next: implementer\n')).toBe(true);
      expect(out.stderr).not.toContain('flaky:');
      expect((await waiting).stdout).toContain('PASS waiter');
      expect(existsSync(started)).toBe(true);
      expect(reached('2')).toBe(true);
      expect(existsSync(record)).toBe(false);
    } finally {
      if (fd !== undefined) closeSync(fd);
      for (const hold of holds) rmSync(hold, { force: true });
      await Promise.allSettled([merged, waiting]);
    }
  }, 120_000);

  it('WSP-006/S22 Without afterMerge nothing runs', async () => {
    const fx = project({ tickets: [['TASK-112', 'Ship the CLI']] });
    finish(fx, 'TASK-112');
    const out = await fx.spec('', 'merge', 'TASK-112');
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('Merge ticket/TASK-112: Ship the CLI');
    expect(out.stdout).toBe(`TASK-112: merged (${short(fx)})\n`);
    expect(out.code).toBe(0);
  }, 120_000);

  const mergeIn = (fx: Fx, id: string) =>
    new Promise<{ code: number; stdout: string }>((done) => {
      const child = trackChild(spawn(process.execPath, [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), 'merge', id, '--root', join(fx.repo, 'spec')], { env: testGitEnv(), cwd: fx.repo, stdio: ['ignore', 'pipe', 'pipe'] }));
      let stdout = '';
      child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
      child.on('close', (code) => {
        done({ code: code ?? 1, stdout });
      });
    });

  it("WSP-006/S25 Two merges at once: a refused one never changes the other's result", async () => {
    const log = join(scratch, 'competing-gates');
    const fx = project({ tickets: [['TASK-201', 'Merge first'], ['TASK-202', 'Fail after the other']], setup(dir) {
      setMergeTests(dir, markedTests(`printf '%s %s\\n' "$(git rev-parse main)" "$(git rev-parse HEAD^1)" >> '${log}'`));
    } });
    finish(fx, 'TASK-201');
    finish(fx, 'TASK-202', () => { write(fx, 'fail.mark', 'x\n'); });
    const [a, b] = await Promise.all([mergeIn(fx, 'TASK-201'), mergeIn(fx, 'TASK-202')]);
    expect(a.stdout).toMatch(/^TASK-201: merged \(/);
    expect(b.stdout).toContain('TASK-202: not merged, after merging ticket/TASK-202 tests fail');
    expect([a.code, b.code]).toEqual([0, 1]);
    // Each gate saw the base it was built from, never its own candidate on main.
    const observed = runs(log).map((entry) => entry.split(' '));
    expect(observed).toHaveLength(3);
    for (const [mainDuring, parent] of observed) expect(mainDuring).toBe(parent);
    expect(fx.git('reflog', 'show', '--format=%gs', 'main').stdout).not.toContain('Merge ticket/TASK-202');
    // Whichever ran first, the successful merge is on main and the refused one left nothing.
    const history = fx.git('log', '--first-parent', '--format=%s', 'main').stdout.split('\n');
    expect(history).toContain('Merge ticket/TASK-201: Merge first');
    expect(history).not.toContain('Merge ticket/TASK-202: Fail after the other');
    expect(existsSync(join(fx.repo, 'fail.mark'))).toBe(false);
    expect(clean(fx)).toBe('');
  }, 240_000);

  it('WSP-006/S26 A refused merge leaves a base branch that moved on', async () => {
    // Something outside spec commits on main while the merged result is tested.
    const fx = project({ tickets: [['TASK-203', 'Fail while main moves']], setup(dir) {
      const base = realpathSync(dir);
      const once = join(scratch, 'external-commit-made');
      setMergeTests(dir, markedTests(`if [ ! -e '${once}' ]; then git -C '${base}' commit -q --allow-empty -m 'someone else' && touch '${once}'; fi`, false));
    } });
    finish(fx, 'TASK-203', () => { write(fx, 'fail.mark', 'x\n'); });
    const out = await fx.spec('', 'merge', 'TASK-203');
    expect(out.stdout.startsWith('TASK-203: not merged, after merging ticket/TASK-203 tests fail (')).toBe(true);
    expect(out.stdout).toContain('; ticket/TASK-203 stays unmerged');
    expect(fx.git('merge-base', '--is-ancestor', 'ticket/TASK-203', 'main').code).toBe(1);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe('someone else');
    expect(out.code).toBe(1);
  }, 240_000);

  const BUSY = (pid: number | undefined) => `another spec worktree add for TASK-101 is still running (pid ${String(pid)})`;

  /** Merges TASK-101 (which has a worktree) while another process holds its lock; checks nothing changes during the 15 minutes. */
  const mergeWhileHeld = async (extra: Opts, ...args: string[]) => {
    const { fx, tree } = await withWorktree(undefined, extra);
    const holder = holdTicketLock(fx);
    const state = () => ({ lock: text(ticketLock(fx)), failed: text(failedMark(fx)), record: text(recordFile(fx)), tree: existsSync(tree) });
    const before = state();
    const treeHead = git(tree, ['rev-parse', 'HEAD']).stdout;
    const treeStatus = git(tree, ['status', '--porcelain']).stdout;
    const early: string[] = [];
    const clock = waitClock((elapsed) => {
      if (elapsed < WAIT && JSON.stringify(state()) !== JSON.stringify(before)) early.push(`state changed at ${String(elapsed)} ms: ${JSON.stringify(state())}`);
    });
    try {
      const out = await fx.spec('', 'merge', 'TASK-101', ...args);
      return { fx, tree, out, pid: holder.pid, early, last: clock.elapsed(), before, after: state(), same: git(tree, ['rev-parse', 'HEAD']).stdout === treeHead && git(tree, ['status', '--porcelain']).stdout === treeStatus };
    } finally {
      clock.stop();
      holder.kill();
    }
  };

  /** What the merge must not touch while another process holds the ticket's lock and 15 minutes pass. */
  const expectLeftAlone = (r: Awaited<ReturnType<typeof mergeWhileHeld>>) => {
    expect(r.early).toEqual([]);
    // It waited the whole 15 minutes (not 1 minute, not an hour) and then went on.
    expect(r.last).toBeGreaterThanOrEqual(WAIT);
    expect(r.last).toBeLessThanOrEqual(WAIT + 10_000);
    expect(r.before).toEqual({ lock: `${String(r.pid)} held\n`, failed: 'earlier-token\n', record: 'vendor-modules\n', tree: true });
    expect(r.after).toEqual(r.before);
    expect(existsSync(mergeLock(r.fx))).toBe(false);
    expect(r.same).toBe(true);
    expect(existsSync(r.tree)).toBe(true);
    expect(r.fx.git('merge-base', '--is-ancestor', 'ticket/TASK-101', 'main').code).toBe(0);
  };

  it("WSP-006/S30 An add that holds the ticket's lock too long", async () => {
    const r = await mergeWhileHeld({});
    expect(r.fx.git('log', '--first-parent', '--format=%s', '-1').stdout.trim()).toBe('Merge ticket/TASK-101: Extract provider selection into its own module');
    expect(r.out.stdout).toBe(`TASK-101: merged (${short(r.fx)}), but its worktree was not removed: ${BUSY(r.pid)}\n`);
    expect(r.out.code).toBe(0);
    expectLeftAlone(r);
  }, 120_000);

  it('WSP-006/S31 The JSON form of a worktree left behind a busy lock', async () => {
    const r = await mergeWhileHeld({}, '--format', 'json');
    expect(JSON.parse(r.out.stdout)).toEqual([{ ok: true, ticket: 'TASK-101', commit: short(r.fx), rebuilt: false, worktreeBusy: BUSY(r.pid) }]);
    expect(r.out.code).toBe(0);
    expectLeftAlone(r);
  }, 120_000);

  it("WSP-006/S30 afterMerge runs once under merge.lock when the ticket's lock stayed busy, and leaves that lock alone", async () => {
    const probe = lockProbe();
    const r = await mergeWhileHeld({ afterMerge: probe.command });
    expect(r.out.stdout).toBe(`TASK-101: merged (${short(r.fx)}), but its worktree was not removed: ${BUSY(r.pid)}\n`);
    expect(r.out.code).toBe(0);
    // This merge held merge.lock (it is the process that started afterMerge); the ticket's lock is still the other process's.
    expect(probe.seen()).toEqual([`${String(process.pid)} ${String(r.pid)} ${String(process.pid)}`]);
    expectLeftAlone(r);
  }, 120_000);

  it("WSP-006/S30 A failing afterMerge after a busy ticket lock reports both and leaves that lock alone", async () => {
    const probe = lockProbe(true);
    const r = await mergeWhileHeld({ afterMerge: probe.command });
    expect(r.out.stdout).toBe(`TASK-101: merged (${short(r.fx)}), but its worktree was not removed: ${BUSY(r.pid)}, but afterMerge failed: probe failed\n`);
    expect(r.out.code).toBe(1);
    expect(probe.seen()).toEqual([`${String(process.pid)} ${String(r.pid)} ${String(process.pid)}`]);
    expectLeftAlone(r);
  }, 120_000);

  it('WSP-006/S8 A failing afterMerge still runs under merge.lock, and both locks are released', async () => {
    const probe = lockProbe(true);
    const { fx, tree } = await withWorktree(undefined, { afterMerge: probe.command });
    const out = await fx.spec('', 'merge', 'TASK-101');
    expect(out.stdout).toBe(`TASK-101: merged (${short(fx)}), but afterMerge failed: probe failed\n`);
    expect(out.code).toBe(1);
    expect(existsSync(tree)).toBe(false);
    expect(probe.seen()).toEqual([`${String(process.pid)} absent ${String(process.pid)}`]);
    expect(existsSync(ticketLock(fx))).toBe(false);
    expect(existsSync(mergeLock(fx))).toBe(false);
  }, 120_000);
});
