import { spawn } from 'node:child_process';
import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO, trackChild } from '../helpers';
import {
  advance, append, check, checkJson, cli, commit, gitOk, message, put, selectionFixture, start, waitFor, TASK, TIMEOUT,
} from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';

const QUICK_TURN = { SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '50', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' };

function runChild(dir: string, ...argv: string[]) {
  const p = trackChild(spawn(process.execPath, [
    join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'),
    ...argv, '--root', join(dir, 'spec'),
  ], { cwd: dir, env: testGitEnv({ ...process.env, ...QUICK_TURN }), stdio: ['ignore', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  p.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
  p.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
  return {
    done: new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      p.once('error', reject);
      p.once('close', (code) => { resolve({ code, stdout, stderr }); });
    }),
    stderr: () => stderr,
  };
}

it('PIP-026/S9 Stage checks and full tests share a turn', async () => {
  const f = selectionFixture({ configure(cfg) { cfg.maxTestRuns = 1; } });
  const next = await f.fx.spec('', 'next', TASK, '--format', 'json');
  expect(next.code, next.stdout + next.stderr).toBe(0);
  const { worktree } = JSON.parse(next.stdout) as { worktree: string };
  append(worktree, 'src/app.ts', '\n// Ticket edit\n');
  const reportFile = join(f.scratch, 'agent.md');
  put(f.scratch, 'agent.md', message('implementer'));
  const gate = join(f.scratch, 'selected-gate');
  put(f.scratch, 'selected-gate', '');
  const selected = runChild(worktree, 'check-report', 'implementer', TASK, '--report-file', reportFile);
  let full: ReturnType<typeof runChild> | undefined;
  try {
    await waitFor(() => f.modes().includes('selected'), selected.done, 'the selected test runner starts in the ticket worktree');
    full = runChild(f.fx.repo, 'test');
    await waitFor(() => /waiting for a test run to finish/.test(full?.stderr() ?? ''), full.done, 'spec test waits for the selected runner');
    expect(f.modes()).toEqual(['selected']);
  } finally {
    rmSync(gate, { force: true });
    await Promise.all([selected.done, full?.done]);
  }
  expect(await selected.done).toMatchObject({ code: 0, stdout: 'report ok\n' });
  expect((await full.done).code).toBe(0);
  expect(f.calls()).toEqual([
    expect.objectContaining({ mode: 'selected', cwd: realpathSync(worktree) }),
    expect.objectContaining({ mode: 'full', cwd: realpathSync(f.fx.repo), base: '', args: [] }),
  ]);
}, TIMEOUT);

it('PIP-026/S10 A selection changing during a run cannot be accepted', async () => {
  for (const surface of ['check', 'advance']) {
    for (const changed of ['tree', 'merge base']) {
      const f = selectionFixture();
      const originalBase = gitOk(f.fx, 'rev-parse', 'main');
      gitOk(f.fx, 'commit', '--allow-empty', '-qm', 'Commit the base tip before starting');
      await start(f, 'implementer');
      append(f.fx.repo, 'src/app.ts', '\n// Ticket edit\n');
      commit(f.fx, 'A change before the run');
      const alternate = gitOk(f.fx, 'commit-tree', 'HEAD^{tree}', '-p', originalBase, '-m', 'Same ticket tree from an older fork');
      put(f.fx.repo, 'src/new.ts', 'export const n = 1;\n');
      put(f.scratch, 'selected-gate', '');
      const before = f.fx.ticket(TASK);
      const result = surface === 'check' ? check(f) : advance(f);
      try {
        await waitFor(() => f.modes().includes('selected'), result, 'the selected run starts before its inputs change');
        if (changed === 'tree') append(f.fx.repo, 'src/new.ts', '// Changed during the run\n');
        else gitOk(f.fx, 'update-ref', 'HEAD', alternate);
      } finally {
        rmSync(join(f.scratch, 'selected-gate'), { force: true });
        await result;
      }
      const out = await result;
      expect(out.stdout + out.stderr).toMatch(/again/i);
      if (surface === 'check') {
        expect(out.code).toBe(1);
        expect(checkJson(out).ok).toBe(false);
      } else {
        expect(out.code).toBe(3);
        expect(out.stderr).toContain('no refusal was counted');
      }
      expect(existsSync(f.kept(TASK))).toBe(false);
      expect(f.fx.ticket(TASK)).toEqual(before);
      // A fresh advance runs again and checks the new inputs rather than reusing the stale run.
      const retry = await cli(f.fx.repo, 'spec', message('implementer'), ['ticket', 'advance', TASK, '--report', '-']);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      expect(f.modes()).toEqual(['selected', 'selected']);
      expect(retry.stderr).not.toMatch(/^tests: reused/m);
    }
  }
}, TIMEOUT);
