// Runs config.json's testCommand. It is the project's own command, so it runs in a shell; the
// only values substituted in are a validated scenario ID (or nothing) and a temp file path.
import { gitEnvironment } from './git-environment';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { PATTERNS } from '../core/ids';
import { type TestCase, type TestFailureText, type TestIdentity, type TestRun, parseTestReport } from '../core/test-report';
import { toPosix } from './fs';

export const TEST_TIMEOUT_MS = 10 * 60 * 1000;

export interface ShellResult {
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error: string | null;
  readonly timedOut?: true;
  readonly timeoutCleanupVerified?: boolean;
  readonly elapsedSeconds?: number;
}

const signalStatuses = new Set(Object.values(constants.signals).map((signal) => 128 + signal));
export const isSignalExit = (status: number | null): boolean => status !== null && signalStatuses.has(status);

/** Follow symlinks but retain the spelling of ordinary path components, even on a case-insensitive FS. */
export function runnerPaths(projectRoot: string, proof: boolean): (name: string) => Pick<TestIdentity, 'path' | 'outside'> {
  let root: string;
  try {
    root = realpathSync.native(projectRoot);
  } catch {
    return () => ({ path: null });
  }
  const paths = new Map<string, Pick<TestIdentity, 'path' | 'outside'>>();
  return (name) => {
    const cached = paths.get(name);
    if (cached) return cached;
    let path = isAbsolute(name) ? sep : root;
    let missing = false;
    let result: Pick<TestIdentity, 'path' | 'outside'> = { path: null };
    try {
      if (!name.includes('\0')) {
        for (const component of name.split(sep)) {
          if (!component || component === '.') continue;
          if (component === '..') { path = dirname(path); continue; }
          path = join(path, component);
          let link: boolean;
          try {
            link = lstatSync(path).isSymbolicLink();
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            // A runner can report a path that no longer exists. Its existing ancestors still count.
            missing = true;
            link = false;
          }
          if (link) path = realpathSync.native(path);
        }
        const file = relative(root, path);
        if (file === '..' || file.startsWith('..' + sep) || isAbsolute(file)) {
          if (proof) result = { path: null, outside: true };
        } else if (file !== '' && (!proof || (!missing && lstatSync(path).isFile()))) {
          result = { path: proof ? toPosix(file) : file };
        }
      }
    } catch {
      // Unresolvable identities cannot select a test or prove that it passed.
    }
    paths.set(name, result);
    return result;
  };
}

export function testRunFromOutput(
  projectRoot: string, report: string, result: ShellResult, timeoutMs: number, captureIdentity: boolean | 'proof' | 'selection' = false,
  explain?: (failure: TestFailureText) => Pick<TestCase, 'failureMessage' | 'failureFrame'>,
): TestRun {
  const { status: exitCode, signal, error, timedOut, elapsedSeconds } = result;
  const timing = { elapsedSeconds, limitSeconds: timeoutMs / 1000 };
  const noResults = (reason: string, endedEarly?: true): TestRun =>
    ({ exitCode, tests: [], error: reason, ...timing, ...(endedEarly ? { endedEarly } : {}) });
  if (timedOut) return noResults(`the test command ${testTimeoutReason(timeoutMs)}`, true);
  if (signal !== null) return noResults(`the test command was killed by ${signal}`, true);
  if (isSignalExit(exitCode)) return noResults(`the test command exited with status ${exitCode}`, true);
  if (error !== null) return noResults(error);
  const separator = result.stderr !== '' && !result.stderr.endsWith('\n') && result.stdout !== '' ? '\n' : '';
  const output = result.stderr + separator + result.stdout;
  if (!existsSync(report)) {
    const tail = output.trim().split('\n').slice(-3).join(' | ');
    return noResults(`the test command wrote no report to {report}${tail ? `: ${tail}` : ''}`);
  }
  const parsed = parseTestReport(readFileSync(report, 'utf8'), captureIdentity === 'proof', captureIdentity === 'selection', explain !== undefined);
  if ('error' in parsed) return noResults(parsed.error, parsed.endedEarly);
  const prefix = `${projectRoot.replace(/\/+$/, '')}/`;
  const failedFiles = parsed.failedFiles?.map((f) => ({ name: f.name.startsWith(prefix) ? f.name.slice(prefix.length) : f.name, message: f.message }));
  const path = captureIdentity ? runnerPaths(projectRoot, captureIdentity === 'proof') : null;
  const resolveIdentity = (identity: TestIdentity) => path && (identity.kind === 'file' || captureIdentity === 'selection')
    ? { ...identity, ...path(identity.path ?? identity.name) } : identity;
  const outputTail = output.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(-5);
  return {
    exitCode,
    tests: parsed.tests.map((test): TestCase => {
      if (captureIdentity) return test.identity ? { ...test, identity: resolveIdentity(test.identity) } : test;
      const { name, status, failureKind, firstErrorLine, failure } = test;
      return { name, status, ...(failureKind === undefined ? {} : { failureKind }), ...(firstErrorLine === undefined ? {} : { firstErrorLine }),
        ...(failure && explain?.(failure)) };
    }),
    error: null,
    ...timing,
    ...(parsed.fileDurations === undefined ? {} : { fileDurations: parsed.fileDurations }),
    ...(failedFiles === undefined ? {} : { failedFiles }),
    ...(parsed.entries === undefined ? {} : { entries: parsed.entries.map((entry) => entry.identity
      ? { ...entry, identity: resolveIdentity(entry.identity) } : entry) }),
    ...(parsed.suiteExecutionFailed ? { suiteExecutionFailed: true } : {}),
    ...((exitCode !== 0 || parsed.suiteExecutionFailed) && outputTail.length > 0 ? { outputTail } : {}),
  };
}

export const testTimeoutReason = (timeoutMs: number): string => `timed out after ${Math.ceil(timeoutMs / 1000)}s`;

export function runShellSync(projectRoot: string, command: string, env: NodeJS.ProcessEnv, timeoutMs: number): ShellResult {
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  const start = performance.now();
  const result = spawnSync('/bin/sh', ['-c', command], {
    cwd: projectRoot, env: gitEnvironment('target', env), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = result.error !== undefined && 'code' in result.error && result.error.code === 'ETIMEDOUT';
  return {
    status: result.status, signal: result.signal, stdout: result.stdout, stderr: result.stderr,
    error: result.error?.message ?? null,
    ...(timedOut ? {
      timedOut: true,
      // Injected start/timeout errors may have no child at all.
      timeoutCleanupVerified: result.pid === 0,
    } : {}),
    elapsedSeconds: (performance.now() - start) / 1000,
  };
}

export function runTestCommand(projectRoot: string, template: string, filter = '', timeoutMs = TEST_TIMEOUT_MS, captureIdentity = false): TestRun {
  if (filter !== '' && !PATTERNS.scenario.test(filter)) return { exitCode: null, tests: [], error: `invalid filter ${filter}` };
  const dir = mkdtempSync(join(tmpdir(), 'spec-tests-'));
  const report = join(dir, 'report');
  try {
    const cmd = template.replaceAll('{filter}', filter).replaceAll('{report}', report);
    const result = runShellSync(projectRoot, cmd, { ...process.env, SPEC_TEST_TIMEOUT_MS: String(timeoutMs) }, timeoutMs);
    return testRunFromOutput(projectRoot, report, result, timeoutMs, captureIdentity);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
