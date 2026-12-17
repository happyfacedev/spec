// PIP-032 and WSP-010: run at most one retry, then reconcile it with the original inventory.
import { stageCommandSlots } from '../core/stage-command';
import { type FailedFile, type ReportEntry, type TestCase, type TestIdentity, type TestRun, failedFileDiagnostic, testRunPassed } from '../core/test-report';
import { runTestCommandWithTurn, type TestRunTurnOptions, type TestRetry } from './test-run-turn';

type RequiredPass = (test: TestCase) => boolean;
const allTests: RequiredPass = () => true;
const finished = (run: TestRun) => run.error === null && !run.endedEarly;

const literalPattern = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  .replace(/\p{Cc}/gu, (c) => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));

function retryFor(command: string, first: TestRun, options: TestRunTurnOptions, required: RequiredPass): TestRetry | undefined {
  if (!finished(first)) return undefined;
  const rows = first.tests.flatMap((test, i) => {
    if (test.status !== 'failed' || !test.name.trim() || !required(test)) return [];
    const file = test.identity?.path;
    return test.identity?.kind === 'file' && !file ? [] : [{ test, i, file }];
  });
  if (rows.length === 0) return undefined;
  if (options.selection && stageCommandSlots(command, options.selection.scenario)?.some((slot) => slot.name === 'files' || slot.name === 'testFiles')) {
    const targets = rows.flatMap((row) => row.file ? [{ i: row.i, file: row.file }] : []);
    const files = [...new Set(targets.map((row) => row.file))];
    if (files.length === 0) return undefined;
    return { selection: { ...options.selection, files: files.map((name) => Buffer.from(name.startsWith('-') ? './' + name : name)) },
      targets: targets.map((row) => row.i) };
  }
  if (!options.selection && command.includes('{filter}')) {
    // Match runner names literally. Where the parser supplies a runner's qualified name, use it;
    // a name that still selects a non-target row cannot safely be used with this command.
    const vitest = /\bvitest\b/.test(command);
    const retryNames = (test: TestCase) => {
      if (!vitest || !test.ancestorTitles?.length) return [test.fullName ?? test.name];
      // Vitest's JSON name includes the file; its name filter uses just the suites and title.
      const parts = [...test.ancestorTitles.slice(1), test.name];
      return [parts.join(' > '), parts.join(' ')];
    };
    const expected = new Set(rows.map((row) => row.test));
    const excluded = new Set(first.tests.filter((test) => !expected.has(test)).flatMap(retryNames));
    const targets = rows.filter(({ test }) => retryNames(test).every((name) => !excluded.has(name)));
    if (targets.length === 0) return undefined;
    const names = [...new Set(targets.flatMap(({ test }) => retryNames(test)).map(literalPattern))];
    return { pattern: `^(${names.join('|')})$`, targets: targets.map((row) => row.i) };
  }
  return { targets: rows.map((row) => row.i) };
}

export async function runTestGate(
  projectRoot: string, command: string, options: TestRunTurnOptions,
  retry: 'enabled' | 'disabled' | 'diagnostic', required: RequiredPass = allTests,
  canRetry: (first: TestRun) => boolean = () => true,
) {
  return runTestCommandWithTurn(projectRoot, command, '', {
    ...options,
    retry: retry === 'disabled' ? undefined : (first) => {
      if (!canRetry(first)) return undefined;
      return retry === 'diagnostic' ? testRunPassed(first) ? undefined : {} : retryFor(command, first, options, required);
    },
  });
}

function group<T>(items: readonly T[], key: (item: T) => string | null): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    if (id === null) continue;
    const list = groups.get(id);
    if (list) list.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

/** Merge reopens on named report entries even when the runner gave no message. */
export function failedEntryDiagnostics(run: TestRun): string[] {
  return run.entries?.flatMap((entry) => {
    if (!entry.failed || !entry.identity) return [];
    const name = entry.identity.path ?? entry.identity.name;
    return entry.messages?.length ? entry.messages.map((message) => failedFileDiagnostic({ name, message })) : [name];
  }) ?? (run.failedFiles ?? []).map(failedFileDiagnostic);
}

export function resolveTestGate(first: TestRun, required: RequiredPass = allTests) {
  const rerun = first.rerun;
  const cleared = new Set<TestCase>();
  const flipped: TestCase[] = [];
  if (!rerun || !finished(first) || !finished(rerun)) return { run: first, cleared, flipped };
  const identity = (item: TestIdentity) => {
    if (item.kind === 'file') return item.path ? [item.kind, item.path] : null;
    return item.name ? [item.kind, item.name, item.path ?? null] : null;
  };
  const testKey = (test: TestCase) => {
    if (!test.name.trim()) return null;
    const id = test.identity === undefined ? [] : identity(test.identity);
    return id === null ? null : JSON.stringify([test.name, ...id]);
  };
  const entryKey = (entry: ReportEntry) => {
    const id = entry.identity && identity(entry.identity);
    return id ? JSON.stringify(id) : null;
  };

  const firstTests = group(first.tests, testKey);
  const nextTests = group(rerun.tests, testKey);
  const firstNames = group(first.tests, (test) => test.name);
  const nextNames = group(rerun.tests, (test) => test.name);
  const targetRows = first.retryTargets === undefined ? null : new Set(first.retryTargets.map((i) => first.tests[i]));
  for (const [key, originals] of firstTests) {
    const next = nextTests.get(key);
    const test = originals[0];
    if (!test) continue;
    if (test.identity === undefined && (firstNames.get(test.name)?.length !== 1 || nextNames.get(test.name)?.length !== 1)) continue;
    if (!next || next.length !== originals.length || next.some((row) => row.status !== 'passed')
      || originals.some((row) => row.status !== 'failed')) continue;
    for (const row of originals) {
      if (!required(row)) flipped.push(row);
      else if (targetRows === null || targetRows.has(row)) cleared.add(row);
    }
  }

  const firstEntries = group(first.entries ?? [], entryKey);
  const nextEntries = group(rerun.entries ?? [], entryKey);
  const unresolvedEntries = (first.entries ?? []).filter((entry) => {
    if (!entry.failed) return false;
    const key = entryKey(entry);
    if (key === null) return true;
    const next = nextEntries.get(key);
    return firstEntries.get(key)?.length !== 1 || next?.length !== 1 || next[0]?.failed !== false;
  });

  // One first-run failure accounts for at most one second-run failure. Keep the rest in report order.
  const newRows = <T>(originals: readonly T[], next: readonly T[], key: (item: T) => string | null): T[] => {
    const counts = group(originals, key);
    return next.filter((item) => {
      const id = key(item);
      const rows = id === null ? undefined : counts.get(id);
      return !rows?.pop();
    });
  };
  const newFailures = newRows(first.tests.filter((t) => t.status === 'failed'), rerun.tests.filter((t) => t.status === 'failed'), testKey);
  const newEntries = newRows((first.entries ?? []).filter((entry) => entry.failed), (rerun.entries ?? []).filter((entry) => entry.failed), entryKey);
  const entries = [...unresolvedEntries, ...newEntries];
  const failedFiles = entries.flatMap((entry): FailedFile[] => {
    if (!entry.identity) return [];
    const name = entry.identity.path ?? entry.identity.name;
    return (entry.messages ?? []).map((message) => ({ name, message }));
  });
  const tests = first.tests.map((test): TestCase => cleared.has(test) ? { ...test, status: 'passed' } : test);
  const run: TestRun = {
    ...first, tests, newFailures, entries, failedFiles,
    suiteExecutionFailed: entries.some((entry) => entry.independent) ? true : undefined,
    exitCode: rerun.exitCode !== 0 ? rerun.exitCode
      : cleared.size > 0 && first.exitCode !== null && !tests.some((test) => test.status === 'failed') && unresolvedEntries.length === 0 ? 0 : first.exitCode,
    outputTail: rerun.exitCode !== 0 && rerun.outputTail?.length ? rerun.outputTail : first.outputTail,
  };
  return { run, cleared, flipped };
}
