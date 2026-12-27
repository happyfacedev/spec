import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { asPerson } from '../person-terminal-helpers';
import { writeLocalConfig } from './config-set-helpers';
import { APP, DRAFT, FIRST, LIMIT, SECOND, finish, g, interceptGit, main, noCandidate, project, read, ticketTree } from './merge-candidate-fixture';
import { config, entry, put, setTicket, waitFor, withHistory } from './stage-selection-fixture';
import { loadClock, loadLines, virtualLoad } from './test-load-fixture';

const turns = (repo: string) => {
  const folder = join(repo, '.git/spec-test-runs');
  return existsSync(folder) ? readdirSync(folder).filter((name) => /^\d+$/.test(name)) : [];
};

it('WSP-011/S23 Two merges wait for load without holding the merge lock', async () => {
  const f = project({ configure(cfg) {
    Object.assign(cfg, { testLoad: { max1m: 3.5, max5m: 4.5, maxWaitSeconds: 185 }, flakyRerun: true });
  } });
  const base = main(f);
  const a = finish(f);
  const b = finish(f, SECOND, () => {
    f.write('other-ticket.md', 'second ticket\n');
    config(f.repo, (cfg) => { cfg.testLoad = { max1m: 3.5, max5m: 4.5, maxWaitSeconds: 1 }; });
  });
  f.state('hold-1');
  f.state('hold-2');
  f.state('hold-3');
  f.state('action-2.sh', 'set -e\necho changed > "$1/base-change.md"\n'
    + 'git -C "$1" add base-change.md\ngit -C "$1" commit -qm "base moved again"\n');
  f.state('result-2', DRAFT);
  f.state('report-3', JSON.stringify({ testResults: [{ assertionResults: [{ title: DRAFT, status: 'passed' }] }] }));
  const clock = loadClock();
  const sampled: number[] = [];
  let load: [number, number, number] = [8, 9, 10];
  const stop = virtualLoad(() => { sampled.push(Date.now()); return load; });
  const env = { SPEC_MERGE_LOCK_TIMEOUT_MS: '90000' };
  let firstErr = '';
  let secondErr = '';
  let second: ReturnType<typeof f.spec> | undefined;
  const first = f.spec(['merge', FIRST], { env, stderr(s) { firstErr += s; } });
  try {
    await waitFor(() => sampled.length > 0 && vi.getTimerCount() > 0, first, 'first merge is waiting on high load');
    expect(existsSync(f.lock)).toBe(false);
    expect(turns(f.repo)).toEqual([]);
    expect(f.events()).toEqual([]);
    await vi.advanceTimersByTimeAsync(75_000);
    const samplesBeforeSecond = sampled.length;
    // Its branch changes the config, which only a person merges (PIP-071/R1).
    second = asPerson(() => f.spec(['merge', SECOND], { env, stderr(s) { secondErr += s; } }));
    await waitFor(() => sampled.length > samplesBeforeSecond, second, 'second merge begins its own load wait');
    await vi.advanceTimersByTimeAsync(60_000);
    const notice = 'waiting for load 8.00/9.00 to fall below 3.5/4.5 (60s waited)';
    expect(loadLines(firstErr)[0]).toBe(notice);
    expect(loadLines(secondErr)).toEqual([notice]);
    expect(secondErr.includes('waiting for merge lock')).toBe(false);
    expect(existsSync(f.lock)).toBe(false);
    expect(turns(f.repo)).toEqual([]);
    expect(f.events()).toEqual([]);
    expect(main(f)).toBe(base);
    noCandidate(f);
    await vi.advanceTimersByTimeAsync(50_000);
    await waitFor(() => f.events().length === 1, first, 'first merge starts its gate at the load deadline');
    const firstCandidate = f.events()[0]?.head;
    expect(f.events()[0]?.parents).toBe(`${base} ${a}`);
    expect(existsSync(f.lock)).toBe(true);
    expect(turns(f.repo)).toEqual([String(process.pid)]);
    expect(loadLines(firstErr).at(-1)).toBe('load wait limit reached after 185s; starting tests anyway');
    await vi.advanceTimersByTimeAsync(74_999);
    expect(secondErr.includes('waiting for merge lock')).toBe(false);
    expect(f.events().length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(loadLines(secondErr).at(-1)).toBe('load wait limit reached after 185s; starting tests anyway');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(secondErr.split('\n').filter((line) => line.includes('waiting for merge lock'))).toEqual([
      'TASK-102: waiting for merge lock held by TASK-101 (135s)',
    ]);
    expect(f.events().length).toBe(1);
    expect(main(f)).toBe(base);
    rmSync(join(f.scratch, 'hold-1'));
    const landed = await first;
    expect(landed.code, firstErr + landed.stdout + landed.stderr).toBe(0);
    expect(main(f)).toBe(firstCandidate);
    await vi.advanceTimersByTimeAsync(1000);
    await waitFor(() => f.events().length === 2, second, 'second merge starts its gate on the newly published base');
    const held = join(f.repo, '.git/spec-test-runs', String(process.pid));
    const acquisition = `${held}.acquisition`;
    const initialAcquisitionId = readFileSync(acquisition, 'utf8').trim();
    expect(initialAcquisitionId).not.toBe('');
    rmSync(held);
    rmSync(join(f.scratch, 'hold-2'));
    await waitFor(() => f.events().length === 3, second, 'second merge reacquires a turn before the rerun');
    expect(existsSync(f.lock)).toBe(true);
    expect(existsSync(held), 'merge rerun started without a held turn').toBe(true);
    const rerunAcquisitionId = readFileSync(acquisition, 'utf8').trim();
    expect(rerunAcquisitionId).not.toBe('');
    expect(rerunAcquisitionId).not.toBe(initialAcquisitionId);
    rmSync(join(f.scratch, 'hold-3'));
    await waitFor(() => f.events().length === 4, second, 'second merge gates and reruns on the new base without a second load wait');
    const next = await second;
    expect(next.code, secondErr + next.stdout + next.stderr).toBe(0);
    const [, initialGate, rerun, freshGate] = f.events();
    expect(initialGate?.main).toBe(firstCandidate);
    expect(initialGate?.parents).toBe(`${firstCandidate ?? ''} ${b}`);
    expect(rerun?.head).toBe(initialGate?.head);
    expect(freshGate?.main).not.toBe(firstCandidate);
    expect(freshGate?.parents).toBe(`${freshGate?.main ?? ''} ${b}`);
    expect(main(f)).toBe(freshGate?.head);
    expect(loadLines(secondErr + next.stderr)).toEqual([
      notice,
      'waiting for load 8.00/9.00 to fall below 3.5/4.5 (120s waited)',
      'waiting for load 8.00/9.00 to fall below 3.5/4.5 (180s waited)',
      'load wait limit reached after 185s; starting tests anyway',
    ]);
    noCandidate(f);
  } finally {
    load = [0, 0, 0];
    rmSync(join(f.scratch, 'hold-1'), { force: true });
    rmSync(join(f.scratch, 'hold-2'), { force: true });
    rmSync(join(f.scratch, 'hold-3'), { force: true });
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(90_000);
    await Promise.allSettled([first, second]);
    stop();
    clock();
  }
}, LIMIT);

it('WSP-011/S24 A merge that already knows it will not test skips the load wait', async () => {
  const f = project({ configure(cfg) { cfg.testLoad = { max1m: 3.5 }; } });
  finish(f);
  finish(f, SECOND, () => { f.write('other-ticket.md', 'second ticket\n'); });
  g(f.repo, 'merge', '--no-ff', '-qm', 'Landed ticket before cleanup', 'ticket/TASK-101');
  const tree = ticketTree(f);
  const marker = join(f.repo, '.git/spec/setup/TASK-101.failed');
  const worktreeLock = join(f.repo, '.git/spec/worktree-TASK-101.lock');
  const deadPid = execFileSync(process.execPath, ['-p', 'process.pid'], { encoding: 'utf8' }).trim();
  f.write('.git/spec/setup/TASK-101.failed', 'previous setup failed');
  f.write('.git/spec/worktree-TASK-101.lock', deadPid + ' stale\n');
  const base = main(f);
  let removedUnderLock = false;
  const git = interceptGit(({ args }) => {
    if (args.includes('worktree') && args.includes('remove') && args.includes(tree)) removedUnderLock = existsSync(f.lock);
    return undefined;
  });
  const stop = virtualLoad(() => [8, 9, 10]);
  const clock = loadClock();
  writeLocalConfig(f.repo, { maxTestRun: 1 });
  try {
    for (const [id, refusal] of [
      ['TASK-999', 'unknown ticket TASK-999'],
      [FIRST, `ticket/${FIRST} is already merged into main; removed its worktree ${tree}`],
      [SECOND, 'config.json has no testCommand to run on the merged result'],
    ] as const) {
      if (id === SECOND) {
        config(f.repo, (cfg) => { delete cfg.testCommand; });
        g(f.repo, 'add', 'spec/config.json');
        g(f.repo, 'commit', '-qm', 'Remove the test command');
      }
      const before = main(f);
      const running = f.spec(['merge', id]);
      let complete = false;
      void running.then(() => { complete = true; });
      try {
        await waitFor(() => complete, running, `${id} does not wait for load before refusing`);
        const out = await running;
        expect(out.code, out.stdout + out.stderr).toBe(1);
        expect(out.stdout).toBe(`${id}: not merged, ${refusal}\n`);
        expect(out.stderr).not.toContain('config.local.json');
        expect(loadLines(out.stderr)).toEqual([]);
        expect(existsSync(join(f.repo, '.git/spec-test-runs'))).toBe(false);
        expect(f.events()).toEqual([]);
        expect(main(f)).toBe(before);
        expect(existsSync(f.lock)).toBe(false);
      } finally {
        if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(3_600_000);
        await running;
      }
    }
    expect(existsSync(tree)).toBe(false);
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(worktreeLock)).toBe(false);
    expect(g(f.repo, 'branch', '--list', 'ticket/TASK-101').trim()).toBe('ticket/TASK-101');
    expect(removedUnderLock).toBe(true);
    expect(g(f.repo, 'rev-parse', 'main^1')).toBe(base);
  } finally {
    git.mockRestore();
    stop();
    clock();
  }
  await checkPreflightRefusalsUnderLoad();
}, LIMIT);

async function checkPreflightRefusalsUnderLoad() {
  const dependent = 'TASK-103';
  const unheld = 'TASK-104';
  const f = project({
    configure(cfg) {
      cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 120 };
      cfg.codeGlobs = ['src/**'];
    },
    setup(root) {
      const task = read(root, `tickets/${FIRST}.md`);
      for (const id of [dependent, unheld]) {
        put(root, `tickets/${id}.md`, task.replace(`id: ${FIRST}`, `id: ${id}`));
      }
    },
  });
  finish(f, FIRST, () => {
    f.write(APP, 'earlier edit\n');
    setTicket(f.root, FIRST, (ticket) => withHistory(
      ticket, [entry('tester', { at: '2026-10-27T09:00:00.000Z' }), entry('implementer')],
    ));
  });
  finish(f, SECOND, () => {
    f.write(APP, 'later edit\n');
    setTicket(f.root, SECOND, (ticket) => withHistory(ticket, [entry('tester')]));
  });
  finish(f, dependent, () => {
    setTicket(f.root, dependent, (ticket) => ticket.replace('questions: []', `depends_on: [${SECOND}]\nquestions: []`));
  });
  finish(f, unheld, () => { f.write('unheld.md', 'independent ticket\n'); });

  const clock = loadClock();
  let load: [number, number, number] = [8, 9, 10];
  const stop = virtualLoad(() => load);
  try {
    for (const [id, refusal] of [
      [SECOND, `merge ${FIRST} first: both change ${APP}`],
      [dependent, `waits for ${SECOND}: it is done, but ticket/${SECOND} is not merged into the base branch yet`],
    ] as const) {
      const running = f.spec(['merge', id]);
      let complete = false;
      void running.then(() => { complete = true; });
      try {
        await vi.waitUntil(() => complete || vi.getTimerCount() > 0, { timeout: 10_000 });
      } finally {
        if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(120_000);
        await running;
      }
      const out = await running;
      expect(out.code, out.stdout + out.stderr).toBe(1);
      expect(out.stdout).toBe(`${id}: not merged, ${refusal}\n`);
      expect(loadLines(out.stderr), `${id} skips the load wait`).toEqual([]);
      expect(f.events()).toEqual([]);
    }

    let stderr = '';
    const running = f.spec(['merge', unheld], { stderr(s) { stderr += s; } });
    try {
      await vi.waitUntil(() => vi.getTimerCount() > 0, { timeout: 10_000 });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(loadLines(stderr)).toEqual(['waiting for load 8.00/9.00 to fall below 3.5/off (60s waited)']);
      expect(f.events()).toEqual([]);
    } finally {
      load = [0, 0, 0];
      if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(120_000);
      const out = await running;
      expect(out.code, out.stdout + out.stderr).toBe(0);
    }
    expect(f.events().map(({ label }) => label)).toEqual(['tests']);
  } finally {
    stop();
    clock();
  }
}
