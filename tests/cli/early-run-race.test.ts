import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO, trackChild } from '../helpers';
import { DART_PARTIAL, RATE_LIMIT } from './early-run-fixture';
import { append, failed, names, passed, put, quote, selectionFixture, start, tester, TIMEOUT, waitFor } from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';

function runChild(dir: string, ...argv: string[]) {
  const child = trackChild(spawn(process.execPath, [
    join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'),
    ...argv, '--root', join(dir, 'spec'),
  ], { cwd: dir, env: testGitEnv({ ...process.env, SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' }), stdio: ['ignore', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
  child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => { resolve({ code, stdout, stderr }); });
  });
  return { done, stderr: () => stderr };
}

it('PIP-022/S7 A second check never receives the first check\'s partial run', async () => {
  const id = 'BUG-301';
  const f = selectionFixture({ select: false, configure(cfg, _selected, _full, scratch) {
    cfg.maxTestRuns = 1;
    cfg.testCommand = `sh ${quote(join(scratch, 'runner.sh'))} ${quote(scratch)} "{report}"`;
  } });
  await start(f, 'tester', id);
  append(f.fx.repo, 'tests/PRV-002.test.ts', '\n// Cover the regression\n');
  put(f.scratch, 'final.md', tester(id, 'PRV-002/S3'));
  put(f.scratch, 'partial', DART_PARTIAL);
  put(f.scratch, 'finished', JSON.stringify({
    testResults: [{ assertionResults: names(f.fx.repo, ['PRV-002']).map((name) => name === RATE_LIMIT ? failed(name) : passed(name)) }],
  }));
  put(f.scratch, 'runner.sh', [
    'scratch=$1; report=$2',
    'if [ ! -f "$scratch/first-wrote-report" ]; then',
    '  cp "$scratch/partial" "$report"',
    '  touch "$scratch/first-wrote-report"',
    '  until [ -f "$scratch/release" ]; do sleep 0.05; done',
    '  exit 143',
    'fi',
    'touch "$scratch/second-started"',
    'until [ -f "$scratch/finish-second" ]; do sleep 0.05; done',
    'cp "$scratch/finished" "$report"',
    'exit 1',
  ].join('\n'));
  const reportFile = join(f.scratch, 'final.md');
  const checking = runChild(f.fx.repo, 'check-report', 'tester', id, '--report-file', reportFile, '--format', 'json');
  let advancing: ReturnType<typeof runChild> | undefined;
  try {
    await waitFor(() => existsSync(join(f.scratch, 'first-wrote-report')), checking.done, 'first runner has written partial results');
    const next = runChild(f.fx.repo, 'ticket', 'advance', id, '--report-file', reportFile);
    advancing = next;
    await waitFor(() => next.stderr().includes('waiting for a test run to finish'), next.done, 'advance waits for the first run');
    expect(existsSync(join(f.scratch, 'second-started'))).toBe(false);
    expect(existsSync(f.kept(id))).toBe(false);
    put(f.scratch, 'release', '');
    await waitFor(() => existsSync(join(f.scratch, 'second-started')), next.done, 'advance runs its own test command');
    const checked = await checking.done;
    expect(checked.code, checked.stdout + checked.stderr).toBe(1);
    expect(existsSync(f.kept(id)), 'the first partial run must not be kept while advance is running').toBe(false);
    expect(JSON.parse(checked.stdout)).toMatchObject({ problems: [expect.stringMatching(/^the test command gave no results: .*143/)] });
  } finally {
    put(f.scratch, 'release', '');
    put(f.scratch, 'finish-second', '');
    await Promise.allSettled([checking.done, advancing?.done]);
  }
  const advanced = await advancing.done;
  expect(advanced.code, advanced.stderr).toBe(0);
  expect(advanced.stderr).not.toMatch(/^tests: reused/m);
  expect(advanced.stdout).toContain('next: implementer');
  expect(f.fx.ticket(id)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done' });
}, TIMEOUT);
