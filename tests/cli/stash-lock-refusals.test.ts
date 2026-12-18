import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { report, tempDir, trackChild } from '../helpers';
import { testGitEnv } from '../git-environment';
import { invoke } from './next-waits-fixture';
import { edits, fixture, get, git, head, keptStash, snapshot } from './ticket-close-fixture';

const ID = 'TASK-101';
const blocked = report(`role: implementer\nticket: ${ID}\nresult: blocked\nsummary: Blocked stage\nblockers: [{ text: Fixture blocker }]`);

async function runningStage() {
  const fx = fixture({ id: ID });
  fx.addTree();
  const started = await invoke(fx.tree, ['ticket', 'start', ID, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  expect(get(fx.tree, fx.path())).toMatch(/^stage: implementer$/m);
  return fx;
}

async function withStashLock(repo: string, attempt: (refusal: string) => Promise<void>) {
  const lock = join(repo, '.git/spec/stash.lock');
  mkdirSync(dirname(lock), { recursive: true });
  const owner = trackChild(spawn(process.execPath, ['-e', `
    require('node:fs').writeFileSync(process.argv[1], process.pid + '\\n', { flag: 'wx' });
    setInterval(() => {}, 1_000);
  `, lock], { cwd: repo, env: testGitEnv(), stdio: 'ignore' }));
  await vi.waitFor(() => { expect(existsSync(lock)).toBe(true); });

  const acquire = locks.waitForLockSync;
  // Keep the real acquisition and owner check, but skip the minute of wall-clock polling.
  const wait = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => acquire(path, path === lock ? 0 : ms));
  try {
    await attempt(`another spec command (pid ${owner.pid}) holds ${lock}; try again once it ends`);
    expect(wait.mock.calls.filter(([path]) => path === lock)).toEqual([[lock, 60_000]]);
    expect(readFileSync(lock, 'utf8')).toBe(`${owner.pid}\n`);
  } finally {
    wait.mockRestore();
  }
}

it('PIP-042/S1 A blocked stage cannot save work while another command holds the stash lock', async () => {
  const fx = await runningStage();
  keptStash(fx.repo, 'Prior saved work');
  edits(fx.tree);
  const before = snapshot(fx);

  await withStashLock(fx.repo, async (refusal) => {
    const out = await invoke(fx.tree, ['ticket', 'advance', ID], { stdin: blocked });
    expect.soft(out.code, out.stderr).toBe(1);
    expect.soft(out.stderr).toBe(`${refusal}; nothing was recorded, the stage is still running\n`);
    expect(snapshot(fx)).toEqual(before);
  });
});

it('PIP-042/S2 A close cannot save work while another command holds the stash lock', async () => {
  const fx = await runningStage();
  keptStash(fx.repo, 'Prior saved work');
  edits(fx.tree);
  const before = snapshot(fx);
  expect(git(fx.repo, 'status', '--porcelain')).toBe('');

  await withStashLock(fx.repo, async (refusal) => {
    const out = await fx.close('--resolved-by', head(fx.repo));
    expect.soft(out.code, out.stderr).toBe(1);
    expect.soft(out.stderr).toBe(`${refusal}\n`);
    expect(snapshot(fx)).toEqual(before);
  });
});

it('PIP-042/S2 A restart gives the same stash-lock refusal as close and preserves the running ticket', async () => {
  const fx = await runningStage();
  keptStash(fx.repo, 'Prior saved work');
  edits(fx.tree);
  const before = snapshot(fx);
  const stage = () => get(fx.repo, `.git/spec/stages/${ID}.json`);
  const startRecord = stage();

  await withStashLock(fx.repo, async (refusal) => {
    const out = await invoke(fx.repo, ['next', ID, '--restart']);
    expect.soft(out.code, out.stderr).toBe(1);
    expect.soft(out.stderr).toBe(`${refusal}\n`);
    expect(stage()).toBe(startRecord);
    expect(snapshot(fx)).toEqual(before);
  });
});

it('PIP-042/S3 Stage recording requires a Git repository', async () => {
  const fx = await runningStage();
  const repo = realpathSync(tempDir('advance-without-git-'));
  for (const dir of ['spec', 'tickets']) cpSync(join(fx.tree, dir), join(repo, dir), { recursive: true });
  const before = get(repo, fx.path());

  const out = await invoke(repo, ['ticket', 'advance', ID], { stdin: blocked });
  expect.soft(out.code, out.stderr).toBe(1);
  expect.soft(out.stderr).toBe(`${repo} is not a git repository\n`);
  expect(get(repo, fx.path())).toBe(before);
});
