import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, posix } from 'node:path';
import type { TestIdentity, TestRun } from '../core/test-report';
import { replaceFileSync } from './fs';
import { commonDir, git, resolveCommit } from './git';
import { runnerPaths } from './test-command';
import { usableRun } from './test-run-store';

interface FullReport {
  readonly project: string;
  readonly commit: string;
  readonly completedAt: string;
  readonly run: TestRun;
}

function location(root: string) {
  const common = commonDir(root);
  const project = git(root, ['rev-parse', '--show-prefix']);
  return common && project.code === 0
    ? { dir: join(common, 'spec/full-test-reports'), project: project.stdout.replace(/\n$/, '').replace(/\/$/, '') }
    : null;
}

function cleanCommit(root: string): string | null {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']);
  return status.code === 0 && status.stdout === '' ? resolveCommit(root, 'HEAD') : null;
}

function normalizeRun(root: string, run: TestRun): TestRun {
  const path = runnerPaths(root, false);
  const normalize = (identity: TestIdentity) => {
    const file = identity.path ?? null;
    return { ...identity, path: file, name: identity.kind === 'file' && file !== null ? file : identity.name };
  };
  const durations = new Map<string, number>();
  for (const [name, seconds] of Object.entries(run.fileDurations ?? {})) {
    const file = path(name).path ?? name;
    durations.set(file, Math.max(durations.get(file) ?? 0, seconds));
  }
  const suiteFiles = new Map(run.entries?.flatMap(({ identity }) => identity?.path
    ? [[identity.name, identity.kind === 'file' ? identity.path : identity.name]] : []));
  return {
    ...run,
    tests: run.tests.map((test) => test.identity ? { ...test, identity: normalize(test.identity) } : test),
    entries: run.entries?.map((entry) => entry.identity ? { ...entry, identity: normalize(entry.identity) } : entry),
    failedFiles: run.failedFiles?.map((failure) => ({ ...failure, name: suiteFiles.get(failure.name) ?? path(failure.name).path ?? failure.name })),
    fileDurations: run.fileDurations && Object.fromEntries(durations),
  };
}

/** Capture the original full invocation, then publish only once its caller has finished checking or publishing. */
export function collectFullReport(root: string) {
  let initial: string | null | undefined;
  let before: string | null;
  let record: FullReport | undefined;
  const store = location(root);
  return {
    options: {
      captureIdentity: 'selection' as const,
      beforeOriginal: () => {
        before = cleanCommit(root);
        if (initial === undefined) initial = before;
      },
      afterOriginal: (run: TestRun) => {
        const completedAt = new Date().toISOString();
        const after = cleanCommit(root);
        if (store && after !== null && before === after && initial === after && usableRun(run, false)) {
          record = { project: store.project, commit: after, completedAt, run: normalizeRun(root, run) };
        }
        if (after !== initial) initial = null;
      },
    },
    publish: (expectedCommit?: string) => {
      if (!store || !record || (expectedCommit !== undefined && expectedCommit !== record.commit)) return;
      try {
        mkdirSync(store.dir, { recursive: true });
        replaceFileSync(join(store.dir, randomUUID() + '.json'), JSON.stringify(record), 0o600);
      } catch {
        // Retention is an optimization. A later stage can still run the full command.
      }
      record = undefined;
    },
  };
}

function relativeFile(path: unknown): path is string {
  return typeof path === 'string' && path !== '' && !path.includes('\0') && !isAbsolute(path)
    && posix.normalize(path) === path && path !== '..' && !path.startsWith('../') && path !== '.';
}

function fileTimes(root: string, run: TestRun): Map<string, number> | null {
  const normalize = runnerPaths(root, false);
  const valid = (file: unknown): file is string => relativeFile(file) && typeof normalize(file).path === 'string';
  const executed = new Set<string>();
  const reported = new Set<string>();
  for (const test of run.tests) {
    const file = test.identity?.path;
    if (!valid(file)) return null;
    reported.add(file);
    if (test.status !== 'skipped') executed.add(file);
  }
  const suitePaths = new Map<string, Set<string>>();
  for (const entry of run.entries ?? []) {
    const file = entry.identity?.path;
    if (!valid(file)) {
      if (entry.failed || entry.identity?.kind === 'file') return null;
      continue;
    }
    reported.add(file);
    if (entry.failed) executed.add(file);
    if (entry.identity?.kind === 'suite') {
      const paths = suitePaths.get(entry.identity.name) ?? new Set<string>();
      paths.add(file);
      suitePaths.set(entry.identity.name, paths);
    }
  }
  for (const failure of run.failedFiles ?? []) {
    const files = suitePaths.get(failure.name) ?? new Set([failure.name]);
    for (const file of files) {
      if (!valid(file)) return null;
      executed.add(file);
    }
  }
  const times = new Map<string, number>();
  const raw = run.fileDurations;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  for (const [file, seconds] of Object.entries(raw)) {
    if (!valid(file) || !Number.isFinite(seconds) || seconds < 0) return null;
    times.set(file, executed.has(file) ? seconds : 0);
  }
  if ([...executed].some((file) => !times.has(file))) return null;
  for (const file of reported) if (!times.has(file)) times.set(file, 0);
  return times;
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

interface TimedReport {
  readonly commit: string;
  readonly run: TestRun;
  readonly times: Map<string, number>;
  readonly total: number;
}

/** Find the newest usable report and distinguish missing records from unusable file evidence. */
export function latestFullReport(root: string, tip: string): { report?: TimedReport; foundEligible: boolean } {
  const store = location(root);
  if (!store) return { foundEligible: false };
  let foundEligible = false;
  try {
    const candidates = readdirSync(store.dir).flatMap((name) => {
      if (!name.endsWith('.json')) return [];
      try {
        const row = JSON.parse(readFileSync(join(store.dir, name), 'utf8')) as Partial<FullReport> | null;
        if (row?.project !== store.project || typeof row.commit !== 'string' || !/^(?:[\da-f]{40}|[\da-f]{64})$/.test(row.commit)
          || typeof row.completedAt !== 'string' || !Number.isFinite(Date.parse(row.completedAt)) || !usableRun(row.run, false)) return [];
        return [{ commit: row.commit, at: Date.parse(row.completedAt), run: row.run }];
      } catch {
        return [];
      }
    });
    candidates.sort((a, b) => b.at - a.at || compare(a.commit, b.commit));
    for (let i = 0; i < candidates.length;) {
      const next = candidates[i++];
      if (!next) break;
      const group = [next];
      while (candidates[i]?.at === next.at && candidates[i]?.commit === next.commit) {
        const tied = candidates[i++];
        if (tied) group.push(tied);
      }
      if (git(root, ['merge-base', '--is-ancestor', next.commit, tip]).code !== 0) continue;
      foundEligible = true;
      const usable = group.flatMap(({ run }) => {
        const times = fileTimes(root, run);
        const total = [...(times?.values() ?? [])].reduce((sum, seconds) => sum + seconds, 0);
        return times && total > 0 && Number.isFinite(total) ? [{ commit: next.commit, run, times, total }] : [];
      });
      const order = ({ run, times }: (typeof usable)[number]) => JSON.stringify([...times].sort(([a], [b]) => compare(a, b))
        .map(([file, time]) => [file, run.tests.filter((test) => test.identity?.path === file).map((test) => test.name).sort(), time]));
      if (usable.length > 0) return { report: usable.sort((a, b) => compare(order(a), order(b)))[0], foundEligible };
    }
  } catch {
    // Missing or unreadable stores cannot select tests.
  }
  return { foundEligible };
}
