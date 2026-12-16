// WSP-001/R7: the setup outcome survives a kill. S23 kills a real `spec worktree add` inside its
// worktreeSetup (the process is a child, killed with SIGKILL by the setup command itself), then adds
// again in-process. S24 and S25 start from the state such a kill leaves: a worktree made by git and a
// `.pending` marker naming it. WSP-002/R3 is checked at the end: a remove deletes the marker.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { REPO, gitFixture, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';

const ID = 'TASK-101';
const TSX = join(REPO, 'node_modules/.bin/tsx');
const MAIN = join(REPO, 'src/cli/main.ts');

const made: (() => void)[] = [];
afterAll(() => {
  for (const done of made) done();
});

/**
 * A throwaway repository whose worktreeSetup creates "setup-ran", after a kill of its own process while
 * the scratch file "kill" exists and a failure while "fail" exists.
 */
function repo(prefix: string) {
  const scratch = tempDir(`${prefix}-scratch-`);
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const path = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      cfg.worktreeSetup = [`echo "$SPEC_TICKET $SPEC_MAIN_ROOT $PWD" >> '${scratch}/runs'`, `if [ -e '${scratch}/kill' ]; then kill -9 $PPID; exit 1; fi`,
        `if [ -e '${scratch}/fail' ]; then echo "npm ERR! a"; exit 1; fi`, 'touch setup-ran'].join('\n');
      writeFileSync(path, `${JSON.stringify(cfg, null, 2)}\n`);
    },
  });
  const top = realpathSync(fx.repo);
  const trees = `${top}.worktrees`;
  made.push(() => {
    fx.git('worktree', 'prune');
    rmSync(trees, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
    fx.cleanup();
  });
  const setupDir = join(top, '.git/spec/setup');
  const tree = join(trees, ID);
  return {
    fx,
    top,
    tree,
    toggle: (name: string, on: boolean) => {
      if (on) writeFileSync(join(scratch, name), '');
      else rmSync(join(scratch, name), { force: true });
    },
    runs: () => (existsSync(join(scratch, 'runs')) ? readFileSync(join(scratch, 'runs'), 'utf8').split('\n').filter(Boolean).length : 0),
    pending: join(setupDir, `${ID}.pending`),
    failed: join(setupDir, `${ID}.failed`),
    record: join(setupDir, `${ID}.txt`),
    /** What a kill after git made the worktree and before the outcome was recorded leaves behind. */
    killedAdd: () => {
      const r = fx.git('worktree', 'add', '-q', '-b', `ticket/${ID}`, tree, 'main');
      if (r.code !== 0) throw new Error(`git worktree add: ${r.stderr}`);
      mkdirSync(setupDir, { recursive: true });
      writeFileSync(join(setupDir, `${ID}.pending`), `${tree}\n`);
    },
    add: () => run({ argv: ['worktree', 'add', ID, '--root', join(fx.repo, 'spec')], env: {}, cwd: fx.repo, scriptPath: undefined }),
    /** The real CLI as a child process, to be killed. */
    addProcess: () =>
      new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        const child = trackChild(spawn(TSX, [MAIN, 'worktree', 'add', ID, '--root', join(fx.repo, 'spec')], { env: testGitEnv(), cwd: fx.repo, stdio: 'ignore' }));
        child.on('close', (code, signal) => {
          resolve({ code, signal });
        });
      }),
  };
}

describe('WSP-001/R7: the setup outcome is crash-safe', () => {
  it('WSP-001/S23 A kill between making the worktree and recording its setup', async () => {
    const r = repo('spec-wt-crash-s23');
    r.toggle('kill', true);
    const killed = await r.addProcess();
    expect(killed.code === 0, 'the add must not finish').toBe(false);
    expect(existsSync(r.tree)).toBe(true);
    expect(existsSync(join(r.tree, 'setup-ran'))).toBe(false);
    expect(existsSync(r.pending)).toBe(true);
    expect(existsSync(r.record) || existsSync(r.failed)).toBe(false);
    expect(r.runs()).toBe(1);

    r.toggle('kill', false);
    const out = await r.add();
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).toBe(`${ID}: set up ${r.tree} on ticket/${ID}\n`);
    expect(r.runs()).toBe(2);
    expect(existsSync(join(r.tree, 'setup-ran'))).toBe(true);
    expect(readFileSync(r.record, 'utf8').split('\n')).toContain('setup-ran');
    expect(existsSync(r.pending)).toBe(false);
    expect(existsSync(r.failed)).toBe(false);
    expect(r.fx.git('worktree', 'list', '--porcelain').stdout.split('worktree ').length).toBe(3);

    const third = await r.add();
    expect(third.stdout).toBe(`${ID}: already at ${r.tree} on ticket/${ID}\n`);
    expect(r.runs()).toBe(2);
  }, 120_000);

  it('WSP-001/S24 A kill leaves setup to fail on the next add', async () => {
    const r = repo('spec-wt-crash-s24');
    r.killedAdd();
    r.toggle('fail', true);
    const out = await r.add();
    expect(out.code).toBe(1);
    expect(out.stderr).toBe(`worktreeSetup failed in ${r.tree}: npm ERR! a\n`);
    expect(existsSync(r.failed)).toBe(true);
    expect(existsSync(r.pending)).toBe(false);
    expect(existsSync(r.record)).toBe(false);
    // The failure marker now carries it, as WSP-001/S18 says: the next add runs setup again.
    r.toggle('fail', false);
    const again = await r.add();
    expect(again.stdout).toBe(`${ID}: set up ${r.tree} on ticket/${ID}\n`);
    expect(r.runs()).toBe(2);
  }, 60_000);

  it('WSP-001/S25 A stage start sets up a worktree whose setup never finished', async () => {
    const r = repo('spec-wt-crash-s25');
    r.killedAdd();
    const out = await r.fx.spec('', 'next', ID, '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    const entry = JSON.parse(out.stdout) as { action: string; worktree: string };
    expect(entry.action).toBe('delegate');
    expect(realpathSync(entry.worktree)).toBe(r.tree);
    expect(existsSync(join(r.tree, 'setup-ran'))).toBe(true);
    expect(r.runs()).toBe(1);
    expect(existsSync(r.pending)).toBe(false);
    expect(readFileSync(join(r.tree, 'tickets', `${ID}.md`), 'utf8')).toContain('status: in_progress');
  }, 60_000);

  it('WSP-001/R7 A pending marker for another path is ignored, and a refused add leaves none', async () => {
    const r = repo('spec-wt-crash-r7');
    r.killedAdd();
    writeFileSync(r.pending, `${r.tree}-elsewhere\n`);
    const ignored = await r.add();
    expect(ignored.stdout).toBe(`${ID}: already at ${r.tree} on ticket/${ID}\n`);
    expect(r.runs()).toBe(0);
    // git refuses: the folder exists, is not empty and is not a worktree.
    const other = repo('spec-wt-crash-r7b');
    mkdirSync(other.tree, { recursive: true });
    writeFileSync(join(other.tree, 'file'), 'x');
    const refused = await other.add();
    expect(refused.code).toBe(1);
    expect(refused.stderr).toMatch(/^git could not add a worktree for TASK-101: /);
    expect(existsSync(other.pending)).toBe(false);
  }, 60_000);
});

describe('WSP-002/R3: a remove deletes the pending marker', () => {
  it('WSP-002/R3 A remove of a worktree whose setup never finished', async () => {
    const r = repo('spec-wt-crash-rm');
    r.killedAdd();
    const out = await r.fx.spec('', 'worktree', 'remove', ID);
    expect(out.code, out.stderr).toBe(0);
    expect(existsSync(r.tree)).toBe(false);
    expect(existsSync(r.pending)).toBe(false);
  }, 60_000);
});
