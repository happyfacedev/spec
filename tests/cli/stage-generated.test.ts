import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { fileBarrier } from '../file-barrier';
import { testGitEnv } from '../git-environment';
import { REPO, gitFixture, report, tempDir, trackChild } from '../helpers';
import { interceptGit } from './merge-candidate-fixture';

const done = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Updated provider selection');
const rebuild = 'touch .git/generator-ran && cp src/app.ts bundle.txt && rm -f obsolete.txt && cp bundle.txt new-bundle.txt';

async function fixture(command: string, specGlobs: string[] = []) {
  const fx = gitFixture('spec-stage-generated', {
    setup(dir) {
      const path = join(dir, 'spec/config.json');
      const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      config.codeGlobs = ['**'];
      config.generated = { globs: ['bundle.txt', 'new-bundle.txt', 'obsolete.txt'], command };
      config.specGlobs = specGlobs;
      config.testCommand = 'touch .git/test-ran && cp passed.json "{report}"';
      config.checkCommands = [{ command: 'touch .git/gate-ran', stages: 'all' }];
      writeFileSync(path, JSON.stringify(config));
      writeFileSync(join(dir, 'bundle.txt'), 'old bundle\n');
      writeFileSync(join(dir, 'obsolete.txt'), 'old output\n');
      writeFileSync(join(dir, 'passed.json'), JSON.stringify({ testResults: [{ assertionResults: [{ title: 'PRV-001/S1 Streams tokens', status: 'passed' }] }] }));
    },
  });
  const started = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
  expect(started.code, started.stderr).toBe(0);
  return fx;
}

it('PIP-005/S18 Stale generated files are refused before any stage command', async () => {
  const fx = await fixture(rebuild);
  const updated = 'export const updated = true;\n';
  writeFileSync(join(fx.repo, 'src/app.ts'), updated);
  writeFileSync(join(fx.repo, 'bundle.txt'), 'staged bundle\n');
  expect(fx.git('add', 'bundle.txt').code).toBe(0);
  const index = fx.git('write-tree').stdout;
  writeFileSync(join(fx.repo, 'bundle.txt'), 'unstaged bundle\n');

  const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toContain(`generated files are stale: bundle.txt, new-bundle.txt, obsolete.txt; run ${rebuild}`);
  expect(readFileSync(join(fx.repo, 'bundle.txt'), 'utf8')).toBe('unstaged bundle\n');
  expect(readFileSync(join(fx.repo, 'obsolete.txt'), 'utf8')).toBe('old output\n');
  expect(existsSync(join(fx.repo, 'new-bundle.txt'))).toBe(false);
  expect(fx.git('write-tree').stdout).toBe(index);
  expect(existsSync(join(fx.repo, '.git/generator-ran'))).toBe(true);

  const refused = await fx.spec(done, 'ticket', 'advance', 'TASK-101', '--report', '-');
  expect(refused.code, refused.stderr).toBe(1);
  expect(refused.stderr).toContain(`run ${rebuild}`);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(false);

  writeFileSync(join(fx.repo, 'bundle.txt'), updated);
  writeFileSync(join(fx.repo, 'new-bundle.txt'), updated);
  expect(fx.git('rm', 'obsolete.txt').code).toBe(0);
  const advance = await fx.spec(done, 'ticket', 'advance', 'TASK-101', '--report', '-');
  expect(advance.code, advance.stderr).toBe(0);
  expect(fx.git('show', 'HEAD:bundle.txt').stdout).toBe(updated);
  expect(fx.git('show', 'HEAD:new-bundle.txt').stdout).toBe(updated);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(true);
});

it('PIP-005/S19 A failed generator or a change to an intent file cannot pass', async () => {
  const failed = `${rebuild}; echo build-broke; exit 1`;
  for (const entry of [
    { command: failed, spec: [], problem: `generated command failed: build-broke; run ${failed}` },
    { command: rebuild, spec: ['bundle.txt'], problem: `generated command ${rebuild} changes paths outside the stage's generated outputs: bundle.txt` },
  ]) {
    const fx = await fixture(entry.command, entry.spec);
    writeFileSync(join(fx.repo, 'src/app.ts'), 'updated\n');
    const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
    expect(out.code).toBe(1);
    expect(out.stdout).toContain(entry.problem);
    expect(readFileSync(join(fx.repo, 'bundle.txt'), 'utf8')).toBe('old bundle\n');
    for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(false);
  }
});

it('PIP-005/S20 A stage that changes only tests does not run the generator', async () => {
  const fx = await fixture(rebuild);
  writeFileSync(join(fx.repo, 'tests/new.test.ts'), '// a test-only edit\n');
  const out = await fx.spec(done, 'check-report', 'implementer', 'TASK-101');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(existsSync(join(fx.repo, '.git/generator-ran'))).toBe(false);
  for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(join(fx.repo, '.git', marker))).toBe(true);
});

const check = ['check-report', 'implementer', 'TASK-101', '--format', 'json'];
const staged = 'staged bundle\n';
const working = 'working bundle\n';
const rebuilt = 'rebuilt bundle\n';
const rewrite = "touch .git/generator-ran && printf '%s\\n' 'rebuilt bundle' > bundle.txt && git add bundle.txt";

async function stagedFixture(command: string, initial = working) {
  const fx = await fixture(command);
  const bundle = join(fx.repo, 'bundle.txt');
  writeFileSync(join(fx.repo, 'src/app.ts'), 'updated source\n');
  writeFileSync(bundle, staged);
  expect(fx.git('add', 'bundle.txt').code).toBe(0);
  const index = fx.git('write-tree');
  expect(index.code, index.stderr).toBe(0);
  writeFileSync(bundle, initial);
  return {
    ...fx,
    bundle,
    lock: join(realpathSync(fx.repo), '.git/spec/generated-stage.lock'),
    marker: (name: string) => join(fx.repo, '.git', name),
    check: () => fx.spec(done, ...check),
    expectStaging: () => {
      expect(fx.git('show', ':bundle.txt').stdout).toBe(staged);
      expect(fx.git('write-tree').stdout).toBe(index.stdout);
    },
  };
}

function problems(out: { code: number | null; stdout: string; stderr: string }): string[] {
  expect(out.code, out.stderr + out.stdout).toBe(1);
  const result = JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
  expect(result.ok).toBe(false);
  return result.problems;
}

it('WSP-009/S8 Two stage checks serialize rebuilds in one checkout', async () => {
  const barrier = fileBarrier(tempDir('spec-stage-generated-barrier-'));
  const command = [
    'git show :bundle.txt >> .git/staging-seen && cat bundle.txt >> .git/working-seen || exit 1',
    rewrite + ' || exit 1',
    `if [ ! -e '${barrier.readyPath}' ]; then\n${barrier.pauseInShell}\nfi`,
  ].join('\n');
  const fx = await stagedFixture(command);
  // The generator runs synchronously. A separate CLI process can hold it open while this process checks.
  const child = trackChild(spawn(process.execPath, [
    join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), ...check, '--root', join(fx.repo, 'spec'),
  ], { cwd: fx.repo, env: testGitEnv(), stdio: ['pipe', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
  child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
  const first = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => { resolve({ code, stdout, stderr }); });
  });
  child.stdin.end(done);

  try {
    const entered = await barrier.waitUntilReady('first generator did not reach its barrier', {
      exited: () => child.exitCode !== null || child.signalCode !== null,
    });
    expect(entered, stderr + stdout).toBe(true);
    const held = readFileSync(fx.lock, 'utf8');
    expect(readFileSync(fx.bundle, 'utf8')).toBe(rebuilt);
    fx.expectStaging();
    const wait = vi.spyOn(Atomics, 'wait').mockImplementationOnce(() => {
      expect(readFileSync(fx.lock, 'utf8')).toBe(held);
      expect(readFileSync(fx.marker('working-seen'), 'utf8')).toBe(working);
      barrier.release();
      return 'timed-out';
    });
    let second;
    try {
      second = await fx.check();
      expect(wait).toHaveBeenCalled();
    } finally {
      wait.mockRestore();
    }

    const stale = `generated files are stale: bundle.txt; run ${command}`;
    expect(problems(await first)).toContain(stale);
    expect(problems(second)).toContain(stale);
    expect(readFileSync(fx.marker('staging-seen'), 'utf8')).toBe(staged + staged);
    expect(readFileSync(fx.marker('working-seen'), 'utf8')).toBe(working + working);
    expect(readFileSync(fx.bundle, 'utf8')).toBe(working);
    fx.expectStaging();
    expect(existsSync(fx.lock)).toBe(false);
  } finally {
    barrier.release();
    await first;
  }
}, 60_000);

it('WSP-009/S9 A stage check cannot acquire the rebuild lock in time', async () => {
  const fx = await stagedFixture(rewrite);
  const owner = `${process.pid} fixture-owner\n`;
  mkdirSync(dirname(fx.lock), { recursive: true });
  writeFileSync(fx.lock, owner);
  const acquire = locks.waitForLockSync;
  const wait = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => acquire(path, path === fx.lock ? 0 : ms));
  try {
    const out = await fx.check();
    expect(wait).toHaveBeenCalledWith(fx.lock, 10 * 60_000);
    expect(problems(out)).toContain(`could not check generated files: another rebuild is running; run ${rewrite}`);
    for (const marker of ['generator-ran', 'test-ran', 'gate-ran']) expect(existsSync(fx.marker(marker))).toBe(false);
    expect(readFileSync(fx.lock, 'utf8')).toBe(owner);
  } finally {
    wait.mockRestore();
  }
}, 60_000);

it("WSP-009/S10 A failing generator's output and staging are discarded by the check", async () => {
  const command = `${rewrite} || exit 2; echo build-broke; exit 1`;
  const fx = await stagedFixture(command);

  expect(problems(await fx.check())).toContain(`generated command failed: build-broke; run ${command}`);
  expect(existsSync(fx.marker('generator-ran'))).toBe(true);
  expect(readFileSync(fx.bundle, 'utf8')).toBe(working);
  fx.expectStaging();
}, 60_000);

it('WSP-009/S13 A stage check takes over a lock left by a process that ended', async () => {
  const abandoned = 'output left by the previous check\n';
  const fx = await stagedFixture(rewrite, abandoned);
  const previous = spawnSync(process.execPath, ['-e', ''], { env: testGitEnv() });
  expect(previous.status, previous.error?.message).toBe(0);
  mkdirSync(dirname(fx.lock), { recursive: true });
  writeFileSync(fx.lock, `${previous.pid} abandoned\n`);
  const acquire = locks.waitForLockSync;
  const wait = vi.spyOn(locks, 'waitForLockSync').mockImplementation((path, ms) => acquire(path, path === fx.lock ? 0 : ms));
  try {
    expect(problems(await fx.check())).toContain(`generated files are stale: bundle.txt; run ${rewrite}`);
    expect(existsSync(fx.marker('generator-ran'))).toBe(true);
    expect(readFileSync(fx.bundle, 'utf8')).toBe(abandoned);
    fx.expectStaging();
    expect(existsSync(fx.lock)).toBe(false);
  } finally {
    wait.mockRestore();
  }
}, 60_000);

it('WSP-009/S14 A stage check refuses when it cannot prepare, compare or restore generated files', async () => {
  const cases = [
    { step: 'find Git directory', diagnostic: `could not check generated files; run ${rewrite}`, runs: false },
    { step: 'copy temporary index', diagnostic: 'could not check generated files: Error:', runs: false },
    { step: 'capture resulting tree', diagnostic: `could not compare generated files after running ${rewrite}`, runs: true },
    { step: 'compare trees', diagnostic: `could not compare generated files after running ${rewrite}: fixture Git error`, runs: true },
    { step: 'restore output', diagnostic: `could not restore generated files after running ${rewrite}: fixture Git error`, runs: true },
  ] as const;
  for (const { step, diagnostic, runs } of cases) {
    const fx = await stagedFixture(rewrite);
    let capturedOriginal = false;
    let injected = false;
    const stderr = 'fixture Git error\n';
    const fail = { pid: process.pid, status: 1, signal: null, stdout: '', stderr, output: [null, '', stderr] };
    const git = interceptGit(({ args, invoke }) => {
      const command = args.join(' ');
      if (injected) return undefined;
      if (step === 'find Git directory' && command === 'rev-parse --absolute-git-dir') {
        injected = true;
        return fail;
      }
      if (!existsSync(fx.lock)) return undefined;
      if (step === 'copy temporary index' && capturedOriginal && command === 'rev-parse --path-format=absolute --git-path index') {
        injected = true;
        return { ...invoke(), stdout: join(fx.repo, '.git') + '\n' };
      }
      const ran = existsSync(fx.marker('generator-ran'));
      if (!ran && command === 'write-tree') capturedOriginal = true;
      if (ran && (
        (step === 'capture resulting tree' && command === 'write-tree')
        || (step === 'compare trees' && args[0] === 'diff-tree')
        || (step === 'restore output' && command.startsWith('--literal-pathspecs restore '))
      )) {
        injected = true;
        return fail;
      }
      return undefined;
    });
    let out;
    try {
      out = await fx.check();
    } finally {
      git.mockRestore();
    }
    expect(injected, step).toBe(true);
    const reported = problems(out);
    if (step === 'copy temporary index') {
      const problem = reported.find((line) => line.startsWith(diagnostic));
      expect(problem, step).toContain('copyfile');
      expect(problem, step).toContain(`'; run ${rewrite}`);
    } else {
      expect(reported, step).toContain(diagnostic);
    }
    expect(existsSync(fx.marker('generator-ran')), step).toBe(runs);
    for (const marker of ['test-ran', 'gate-ran']) expect(existsSync(fx.marker(marker)), step).toBe(false);
    fx.expectStaging();
    expect(existsSync(fx.lock), step).toBe(false);
  }
}, 60_000);
