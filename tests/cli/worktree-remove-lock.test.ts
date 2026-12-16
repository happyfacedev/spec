// WSP-002/R2: `spec worktree remove` holds the ticket's lock, `spec/worktree-<ID>.lock` in the common git
// directory, the one `spec worktree add` holds. S8 uses real processes ordered by barrier files.
// S9 holds the lock with a live process and drives the 15-minute wait by moving the clock the
// wait reads, since the wait is not exposed; S10 leaves a lock naming a process that has ended.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/run';
import * as locks from '../../src/io/lock';
import { fileBarrier } from '../file-barrier';
import { REPO, gitFixture, tempDir, trackChild } from '../helpers';
import { quote } from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';

const ID = 'BUG-301';
const TSX = join(REPO, 'node_modules/.bin/tsx');
const MAIN = join(REPO, 'src/cli/main.ts');

const made: (() => void)[] = [];
afterAll(() => {
  for (const done of made) done();
});

interface Result {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function repo(prefix: string, setup?: (dir: string) => void) {
  const fx = gitFixture(prefix, { setup });
  const top = realpathSync(fx.repo);
  const trees = `${top}.worktrees`;
  made.push(() => {
    fx.git('worktree', 'prune');
    rmSync(trees, { recursive: true, force: true });
    fx.cleanup();
  });
  const tree = join(trees, ID);
  const lock = join(top, '.git/spec', `worktree-${ID}.lock`);
  const proc = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = trackChild(spawn(TSX, [MAIN, ...args, '--root', join(fx.repo, 'spec')], { env: testGitEnv(), cwd: fx.repo, stdio: ['ignore', 'pipe', 'pipe'] }));
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
    });
  return {
    fx,
    top,
    tree,
    lock,
    proc,
    failed: join(top, '.git/spec/setup', `${ID}.failed`),
    /** The ticket's worktree with nothing uncommitted. */
    makeTree: () => {
      const r = fx.git('worktree', 'add', '-q', '-b', `ticket/${ID}`, tree, 'main');
      if (r.code !== 0) throw new Error(`git worktree add ${ID}: ${r.stderr}`);
    },
    remove: () => run({ argv: ['worktree', 'remove', ID, '--root', join(top, 'spec')], env: {}, cwd: top, scriptPath: undefined }),
  };
}

const REMOVED = `${ID}: removed `;

describe('WSP-002/R2: remove and the ticket lock', () => {
  it('WSP-002/S8 A remove waits for an add in progress', async () => {
    const scratch = tempDir('spec-wt-rm-s8-barrier-');
    const barrier = fileBarrier(scratch);
    const hold = join(scratch, 'hold');
    const r = repo('spec-wt-rm-s8', (dir) => {
      const path = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      cfg.worktreeSetup = [
        `if [ -e ${quote(hold)} ]; then`,
        barrier.pauseInShell,
        'fi',
        'echo "npm ERR! setup"',
        'exit 1',
      ].join('\n');
      writeFileSync(path, `${JSON.stringify(cfg, null, 2)}\n`);
    });
    // An earlier add whose setup failed: the worktree exists and is marked.
    const first = await r.proc('worktree', 'add', ID);
    expect(first.code).toBe(1);
    expect(existsSync(r.failed)).toBe(true);
    expect(existsSync(r.tree)).toBe(true);

    writeFileSync(hold, '');
    const add = r.proc('worktree', 'add', ID);
    const startLock = join(r.top, '.git/spec/start', `${ID}.lock`);
    let waiting: { start: boolean; worktree: boolean; failed: boolean } | undefined;
    let a;
    let b;
    try {
      await barrier.waitUntilReady('worktree add did not reach setup', { timeout: 60_000 });
      expect(existsSync(r.lock)).toBe(true);
      const wait = locks.waitForLockSync;
      const removeWait = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => {
        if (path !== r.lock) return wait(path, ms);
        // The first sleep follows a failed acquisition of the add's lock.
        const sleep = vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => {
          waiting = { start: existsSync(startLock), worktree: existsSync(r.tree), failed: existsSync(r.failed) };
          barrier.release();
          return 'timed-out';
        });
        try {
          return wait(path, Math.min(ms, 60_000));
        } finally {
          sleep.mockRestore();
        }
      });
      try {
        b = await r.remove();
      } finally {
        removeWait.mockRestore();
      }
    } finally {
      barrier.release();
      a = await add;
    }
    expect(waiting).toEqual({ start: true, worktree: true, failed: true });
    expect(existsSync(startLock)).toBe(false);
    expect(a.code).toBe(1);
    expect(a.stderr).toMatch(/^worktreeSetup failed in /);
    expect(b.code, b.stderr).toBe(0);
    expect(b.stdout).toBe(`${REMOVED}${r.tree}; ticket/${ID} is kept\n`);
    expect(existsSync(r.tree)).toBe(false);
    expect(existsSync(r.failed)).toBe(false);
    expect(existsSync(r.lock)).toBe(false);
  }, 180_000);

  it('WSP-002/S9 An add that holds the lock too long', async () => {
    const r = repo('spec-wt-rm-s9');
    r.makeTree();
    // A live process holds the lock: its pid is the one the message names.
    const holder = trackChild(spawn('sleep', ['600'], { env: testGitEnv(), stdio: 'ignore' }));
    const pid = holder.pid;
    expect(pid).toBeDefined();
    mkdirSync(join(r.top, '.git/spec'), { recursive: true });
    writeFileSync(r.lock, `${String(pid)} held\n`);
    // The 15 minutes are not exposed: the clock the wait reads moves a minute per reading, so the
    // real wait loop reaches its limit in about a second.
    let now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => (now += 60_000));
    let out;
    try {
      out = await r.remove();
    } finally {
      clock.mockRestore();
      holder.kill();
    }
    expect(out.code).toBe(1);
    expect(out.stderr).toBe(`another spec worktree add for ${ID} is still running (pid ${String(pid)})\n`);
    expect(out.stdout).toBe('');
    expect(existsSync(r.tree)).toBe(true);
    expect(existsSync(r.lock)).toBe(true);
  }, 60_000);

  it('WSP-002/S10 A lock left by a process that has ended', async () => {
    const r = repo('spec-wt-rm-s10');
    r.makeTree();
    const gone = spawn('true', [], { env: testGitEnv(), stdio: 'ignore' });
    await new Promise((done) => gone.on('close', done));
    mkdirSync(join(r.top, '.git/spec'), { recursive: true });
    writeFileSync(r.lock, `${String(gone.pid)} left\n`);

    const out = await r.remove();
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toBe(`${REMOVED}${r.tree}; ticket/${ID} is kept\n`);
    expect(existsSync(r.tree)).toBe(false);
    // The remove took the dead lock over, held it, and released it: nothing is left behind.
    expect(readdirSync(join(r.top, '.git/spec')).filter((f) => f.startsWith(`worktree-${ID}.lock`))).toEqual([]);
  }, 60_000);
});
