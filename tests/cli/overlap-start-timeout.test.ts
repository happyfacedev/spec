import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { saveStageStart } from '../../src/io/ticket-state';
import { tempDir, trackChild } from '../helpers';
import { stageRecordPath } from './model-lists-helpers';
import { TASK, commit, fixture, g, invoke, pinnedLayout, tree, treeState, wait, write } from './next-waits-fixture';
import { testGitEnv } from '../git-environment';

const TIMEOUT = 120_000;
const LIMIT = 'SPEC_START_LOCK_TIMEOUT_MS';
const APP = 'src/app.ts';
const json = ['--format', 'json'];

function setup(prefix: string, behind: boolean) {
  const fx = fixture(prefix, [TASK], pinnedLayout);
  const wt = tree(fx, TASK, join(tempDir(prefix + '-trees-'), TASK));
  const baseline = readFileSync(join(wt, APP), 'utf8');
  if (behind) {
    write(wt, 'src/own-work.ts', 'export const ownWork = true;\n');
    commit(wt, 'Ticket work', 'src/own-work.ts');
    write(fx.repo, APP, baseline + '\nexport const baseWork = true;\n');
    commit(fx.repo, 'Main changes app', APP);
  }
  const lock = join(realpathSync(fx.repo), '.git/spec/start.lock');
  return { fx, wt, lock, baseline };
}

/** A different process owns the lock until the test closes its stdin. */
async function holdLock(lock: string) {
  const script = [
    'const fs = require("node:fs"), path = require("node:path");',
    'const lock = process.argv[1];',
    'fs.mkdirSync(path.dirname(lock), { recursive: true });',
    'fs.writeFileSync(lock, process.pid + " fixture-token\\n", { flag: "wx" });',
    'process.stdin.once("end", () => fs.unlinkSync(lock));',
    'process.stdin.resume(); process.stdout.write("locked\\n");',
  ].join(' ');
  const child = trackChild(spawn(process.execPath, ['-e', script, lock], { env: testGitEnv(), stdio: ['pipe', 'pipe', 'inherit'] }));
  const exit = once(child, 'close');
  const ready = once(child.stdout, 'data');
  expect(await Promise.race([ready.then(() => 'held'), exit.then(() => 'exited')])).toBe('held');
  const pid = child.pid;
  if (pid === undefined) throw new Error('test lock holder has no PID');
  let released = false;
  return { pid, async release() {
    if (!released) {
      released = true;
      child.stdin.end();
      expect((await exit)[0]).toBe(0);
    }
  } };
}

const startState = (wt: string) => treeState(wt, [APP, 'tickets/TASK-101.md']);
const diagnostic = (lock: string, pid: number | '?') => `another stage start (pid ${pid}) holds ${lock}; try again once it ends`;

it('PIP-027/S11 A busy repository start lock times out without admitting the stage', async () => {
  const { fx, wt, lock } = setup('repo-start-timeout', false);
  const held = await holdLock(lock);
  write(wt, 'src/other-saved-work.ts', '// unrelated saved work\n');
  g(wt, 'stash', 'push', '-u', '-m', 'unrelated saved work');
  saveStageStart(wt, TASK, 'implementer', '2026-10-28T08:00:00.000Z');
  const before = startState(wt);
  const record = stageRecordPath(fx, TASK);
  const priorRecord = readFileSync(record, 'utf8');
  const limits: number[] = [];
  const originalWait = locks.waitForLock;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation((path, ms) => {
    if (path !== lock) return originalWait(path, ms);
    limits.push(ms);
    // Inspect the configured limit at the real lock boundary; do one actual acquisition attempt.
    return originalWait(path, 0);
  });
  const commands = async (value: string | undefined, pid: number | '?') => {
    vi.stubEnv(LIMIT, value);
    const options = { env: { [LIMIT]: value } };
    const refusal = await invoke(wt, ['ticket', 'start', TASK, 'implementer'], options);
    expect.soft(refusal.code, String(value)).toBe(1);
    expect.soft(refusal.stderr.trimEnd(), String(value)).toBe(diagnostic(lock, pid));
    const named = await invoke(fx.repo, ['next', TASK, ...json], options);
    expect.soft(named.code).toBe(1);
    expect.soft(JSON.parse(named.stdout)).toMatchObject({
      ticket: TASK, action: 'waiting', reason: { kind: 'running' },
      blockers: [expect.objectContaining({ text: diagnostic(lock, pid) })],
    });
    expect(startState(wt)).toEqual(before);
    expect(readFileSync(record, 'utf8')).toBe(priorRecord);
  };
  try {
    await commands(undefined, held.pid);
    await commands('5', held.pid);
    for (const invalid of ['60000', '60001', '0', '-1', '1.5', 'not-a-number']) await commands(invalid, held.pid);
    await held.release();
    // A fresh lock can have no readable PID. Keep it present throughout both requests.
    writeFileSync(lock, 'unreadable-owner\n');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      await commands('5', '?');
    } finally {
      now.mockRestore();
    }
    expect(limits).toEqual([60_000, 60_000, 5, 5, ...Array<number>(12).fill(60_000), 5, 5]);
  } finally {
    await held.release();
    vi.unstubAllEnvs();
    spy.mockRestore();
  }
}, TIMEOUT);

it('PIP-027/S16 A repository-lock timeout undoes the sync', async () => {
  const { fx, wt, lock, baseline } = setup('sync-start-timeout', true);
  const held = await holdLock(lock);
  const before = startState(wt);
  const originalWait = locks.waitForLock;
  const arrivals: { title: string; parents: string; limit: number }[] = [];
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation((path, ms) => {
    if (path !== lock) return originalWait(path, ms);
    arrivals.push({ title: g(wt, 'log', '-1', '--format=%s'), parents: g(wt, 'log', '-1', '--format=%P'), limit: ms });
    return originalWait(path, 0);
  });
  vi.stubEnv(LIMIT, '5');
  try {
    const named = await invoke(fx.repo, ['next', TASK, ...json], { env: { [LIMIT]: '5' } });
    expect.soft(arrivals).toEqual([{ title: 'TASK-101: sync with main', parents: before.head + ' ' + g(fx.repo, 'rev-parse', 'main'), limit: 5 }]);
    expect(wait(named, TASK, 'running').blockers).toContainEqual(expect.objectContaining({ text: diagnostic(lock, held.pid) }));
    expect(startState(wt)).toEqual(before);
    expect(g(wt, 'branch', '--show-current')).toBe('ticket/' + TASK);
    expect(readFileSync(join(wt, APP), 'utf8')).toBe(baseline);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    spy.mockRestore();
    await held.release();
  }
}, TIMEOUT);
