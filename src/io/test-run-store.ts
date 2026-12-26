// PIP-008/R12: the test run a check made, kept in the repository's common git directory (never
// committed) with the time and the context it ran in, so `ticket advance` need not run the same
// tests on the same tree again. Anything unreadable or different means no reuse.
import { copyFileSync, existsSync, statSync, utimesSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isFullRunReason, scenarioOfTest, testRunPassed, type FullRunReason, type TestRun } from '../core/test-report';
import type { StageSelection } from './stage-selection';
import { toPosix } from './fs';
import { commonDir, git, gitProcessEnvironment } from './git';
import { isSignalExit } from './test-command';
import { resolveTestGate } from './test-gate';
import type { Config } from '../core/schemas';
import { PATTERNS } from '../core/ids';

export type ProofMode = 'selected' | 'full';

/** What a kept run is valid for. */
export interface RunContext {
  readonly specRoot: string;
  readonly ticket: string;
  readonly role: string;
  readonly testCommand: string;
  readonly flakyRerun: boolean;
  /** Digest of the committed base config's bytes. */
  readonly configRevision?: string;
  /** Common ancestor used to compare stage-tree selections. */
  readonly mergeBase?: string;
  readonly tree: string;
  readonly excludedTickets?: string;
  readonly selection?: StageSelection;
  readonly namePattern?: string;
  readonly fullRun?: 'required' | 'if-empty';
  readonly retainFull?: true;
  /** The Git revision used by a proof run or by a docs tester's base policy. */
  readonly base?: string;
  readonly worktreeSetup?: string;
  readonly scopedProof?: true;
  /** The files a selected proof takes from a full stage result; a selected stage run's are in `selection`. */
  readonly proofFiles?: readonly string[];
  /** The proof run resolved direct suite imports before removing the proof tree. */
  readonly proofSuitePaths?: true;
  /** Actual mode of a scoped proof, which may have lost all of its selected files. */
  readonly proofMode?: ProofMode;
}

interface TreeSnapshot {
  /** The tree used to match cached evidence. */
  readonly tree: string;
  readonly excludedTickets?: string;
  /** Complete snapshot for test selection and proof tree construction. */
  readonly checkedTree: string;
}

export type StageRunContext = RunContext & TreeSnapshot & {
  /** Diagnostic for a planned full stage run, outside the cache key. */
  readonly fullRunReason?: FullRunReason;
  /** The files a selection would have run instead, named with that diagnostic. */
  readonly wouldRun?: readonly string[];
};

/** The stage's whole-tree run, or a build stage's proof run. */
export type KeptKind = 'whole' | 'proof';

export interface KeptRun {
  readonly finished: true;
  readonly at: string;
  readonly context: RunContext;
  readonly run: TestRun;
  /** Accompanying full run when `run` is the selected one. */
  readonly full?: TestRun;
}

const fileOf = (cwd: string, ticket: string, kind: KeptKind): string | null => {
  const dir = commonDir(cwd);
  return dir ? join(dir, 'spec', 'test-runs', `${ticket}${kind === 'proof' ? '.proof' : ''}.json`) : null;
};

/** The complete working tree for comparisons outside the stage caches. */
export function treeKey(cwd: string): string | null {
  return snapshotTree(cwd)?.tree ?? null;
}

function ticketSubdir(cwd: string, root: string, dir: string): string | undefined {
  const inside = (path: string) => path !== '' && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
  const path = relative(root, dir);
  if (inside(path)) return toPosix(path);
  // Git reports a physical root. The CLI may have entered it through a parent alias such as /var on macOS.
  const prefix = git(cwd, ['rev-parse', '--show-prefix']);
  if (prefix.code !== 0) return undefined;
  const parents = prefix.stdout.replace(/\n$/, '').split('/').filter(Boolean).map(() => '..');
  const enteredRoot = resolve(cwd, ...parents);
  const fromEnteredRoot = relative(enteredRoot, dir);
  return inside(fromEnteredRoot) && realpathSync(enteredRoot) === root ? toPosix(fromEnteredRoot) : undefined;
}

/**
 * Stage every tracked change and non-ignored untracked file into a temporary index. If a
 * configured ticket directory is excluded, write the cache tree from the same index.
 */
export function snapshotTree(cwd: string, ticketsDir?: string): TreeSnapshot | null {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  const index = git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  if (top.code !== 0 || index.code !== 0) return null;
  const root = top.stdout.replace(/\n$/, '');
  const tmp = mkdtempSync(join(tmpdir(), 'spec-tree-'));
  try {
    const temp = join(tmp, 'index');
    const realIndex = index.stdout.trim();
    const { spawnSync } = process.getBuiltinModule('node:child_process');
    const env = gitProcessEnvironment(root, { GIT_INDEX_FILE: temp });
    const run = (args: string[]) => spawnSync('git', args, { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (existsSync(realIndex)) {
      copyFileSync(realIndex, temp);
      // Keep the live index's times so Git's racy-clean check compares stat data as it does for the live index.
      const stat = statSync(realIndex);
      utimesSync(temp, Math.floor(stat.atimeMs / 1000), Math.floor(stat.mtimeMs / 1000)); // whole seconds: never later than the source (racy-clean safe)
    }
    else if (run(['read-tree', 'HEAD']).status !== 0) return null;
    if (run(['add', '-A']).status !== 0) return null;
    const checked = run(['write-tree']);
    if (checked.status !== 0) return null;
    const checkedTree = checked.stdout.trim();
    const excludedTickets = ticketsDir === undefined ? undefined : ticketSubdir(cwd, root, ticketsDir);
    if (excludedTickets === undefined) return { tree: checkedTree, checkedTree };
    // A literal directory pathspec keeps siblings, and the trailing slash also keeps a file or symlink at this path.
    if (run(['--literal-pathspecs', 'rm', '--cached', '-qrf', '--ignore-unmatch', '--', `${excludedTickets}/`]).status !== 0) return null;
    const key = run(['write-tree']);
    return key.status === 0 ? { tree: key.stdout.trim(), excludedTickets, checkedTree } : null;
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The context a run made now would have; null when the tree cannot be made. */
export function runContext(cwd: string, context: Omit<RunContext, 'tree' | 'excludedTickets'>, ticketsDir?: string): StageRunContext | null {
  const snapshot = snapshotTree(cwd, ticketsDir);
  return snapshot === null ? null : { ...context, ...snapshot };
}

/** Deletes the runs kept for the ticket. */
export function dropTestRun(cwd: string, ticket: string): void {
  for (const kind of ['whole', 'proof'] as const) {
    const file = fileOf(cwd, ticket, kind);
    if (file) rmSync(file, { force: true });
  }
}

/** Keeps the run, replacing any kept for the ticket. Nothing is kept when the run gave no results. */
export function keepTestRun(cwd: string, ticket: string, context: RunContext | null, at: string, run: TestRun, kind: KeptKind = 'whole', full?: TestRun): void {
  const file = fileOf(cwd, ticket, kind);
  if (!file || context?.configRevision === undefined || !usableRun(run) || (full !== undefined && !usableRun(full))
    || (kind === 'whole' && needsFullRun(context, run) !== (full !== undefined))) return;
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    const cachedContext = { ...context, fullRunReason: undefined, wouldRun: undefined };
    const kept: KeptRun = { finished: true, at, context: cachedContext, run, ...(full === undefined ? {} : { full }) };
    writeFileSync(file, JSON.stringify(kept));
  } catch {
    // A run that cannot be kept is simply run again by advance.
  }
}

/** The run kept for the ticket; null when there is none or the file cannot be read. */
export function readTestRun(cwd: string, ticket: string, kind: KeptKind = 'whole'): KeptRun | null {
  const file = fileOf(cwd, ticket, kind);
  if (!file) return null;
  try {
    const k = JSON.parse(readFileSync(file, 'utf8')) as Partial<KeptRun> | null;
    const c = k?.context;
    const run = k?.run;
    if (!k || k.finished !== true || typeof k.at !== 'string' || !c || !run) return null;
    if (![c.specRoot, c.ticket, c.role, c.testCommand, c.tree].every((v) => typeof v === 'string')) return null;
    if (!usableRun(run) || (k.full !== undefined && !usableRun(k.full))) return null;
    return k as KeptRun;
  } catch {
    return null;
  }
}

export function usableRun(value: unknown, allowRetry = true): value is TestRun {
  if (value === null || typeof value !== 'object') return false;
  const { error, exitCode, tests, endedEarly, failedFiles, suiteExecutionFailed, outputTail, entries, rerun, retryTargets } = value as Record<string, unknown>;
  const rows = (items: unknown, valid: (row: Record<string, unknown>) => boolean) =>
    Array.isArray(items) && items.every((row: unknown) => row !== null && typeof row === 'object' && valid(row as Record<string, unknown>));
  const strings = (value: unknown) => Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
  const identity = (value: unknown) => value === undefined || (value !== null && typeof value === 'object'
    && 'kind' in value && (value.kind === 'file' || value.kind === 'suite') && 'name' in value && typeof value.name === 'string'
    && (!('path' in value) || value.path === null || typeof value.path === 'string')
    && (!('suitePaths' in value) || strings(value.suitePaths)));
  return (rerun === undefined || (allowRetry && usableRun(rerun, false)))
    && (retryTargets === undefined || (rerun !== undefined && Array.isArray(tests) && Array.isArray(retryTargets)
      && retryTargets.every((i: unknown) => typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < tests.length)))
    && (entries === undefined || rows(entries, (entry) => identity(entry.identity) && typeof entry.failed === 'boolean'
      && (entry.independent === undefined || entry.independent === true) && (entry.messages === undefined || strings(entry.messages))))
    && error === null && endedEarly === undefined && typeof exitCode === 'number' && Number.isInteger(exitCode) && !isSignalExit(exitCode)
    && (suiteExecutionFailed === undefined || suiteExecutionFailed === true)
    && rows(tests, (t) => typeof t.name === 'string' && (t.status === 'passed' || t.status === 'failed' || t.status === 'skipped')
      && identity(t.identity) && (t.fullName === undefined || typeof t.fullName === 'string')
      && (t.ancestorTitles === undefined || strings(t.ancestorTitles))
      && (t.failureKind === undefined || t.failureKind === 'assertion' || t.failureKind === 'error')
      && (t.firstErrorLine === undefined || typeof t.firstErrorLine === 'string'))
    && (failedFiles === undefined || rows(failedFiles, (f) => typeof f.name === 'string' && typeof f.message === 'string'))
    && (outputTail === undefined || (Array.isArray(outputTail) && outputTail.every((line: unknown) => typeof line === 'string')));
}

const baseCoverageFile = (cwd: string, specPrefix: string, revision: string): string | null => {
  const dir = commonDir(cwd);
  return dir && PATTERNS.objectId.test(revision)
    ? join(dir, 'spec', 'base-coverage', revision, encodeURIComponent(specPrefix) + '.json') : null;
};

const testPolicy = (config: Config) => JSON.stringify([
  config.projectRoot ?? null, config.testCommand, config.testGlobs, config.specGlobs, config.flakyRerun !== false,
]);

/** Retain the original outcomes, under the policy of the published revision. */
export function keepBaseCoverage(cwd: string, specPrefix: string, revision: string, config: Config, tested: Config, first: TestRun): void {
  const file = baseCoverageFile(cwd, specPrefix, revision);
  const policy = testPolicy(config);
  const run = { ...first };
  delete run.rerun;
  delete run.retryTargets;
  if (file === null || policy !== testPolicy(tested) || !usableRun(run, false)) return;
  const temporary = file + '.' + randomUUID();
  try {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(temporary, JSON.stringify({ finished: true, revision, policy, run }), { flag: 'wx' });
    renameSync(temporary, file);
  } catch {
    // Missing evidence will be reported when an approval needs it.
    try { rmSync(temporary, { force: true }); } catch { /* An incomplete temporary file is never read. */ }
  }
}

export function readBaseCoverage(cwd: string, specPrefix: string, revision: string, config: Config): TestRun | null {
  const file = baseCoverageFile(cwd, specPrefix, revision);
  if (file === null) return null;
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { finished?: unknown; revision?: unknown; policy?: unknown; run?: TestRun };
    return kept.finished === true && kept.revision === revision && kept.policy === testPolicy(config)
      && usableRun(kept.run, false) ? kept.run ?? null : null;
  } catch {
    return null;
  }
}

export function sameRunContext(a: RunContext, b: RunContext): boolean {
  const x = a.selection;
  const y = b.selection;
  return a.specRoot === b.specRoot && a.ticket === b.ticket && a.role === b.role && a.testCommand === b.testCommand && a.tree === b.tree
    && a.configRevision !== undefined && a.configRevision === b.configRevision && a.mergeBase === b.mergeBase
    && a.excludedTickets === b.excludedTickets && a.flakyRerun === b.flakyRerun
    && a.namePattern === b.namePattern
    && a.base === b.base && a.worktreeSetup === b.worktreeSetup && a.scopedProof === b.scopedProof && a.fullRun === b.fullRun
    && a.retainFull === b.retainFull && a.proofSuitePaths === b.proofSuitePaths
    && JSON.stringify(a.proofFiles) === JSON.stringify(b.proofFiles)
    && (x === undefined ? y === undefined : y !== undefined && x.command === y.command && x.base === y.base
      && x.paths === y.paths && x.prefix === y.prefix && x.mode === y.mode
      && JSON.stringify(x.scenario?.files) === JSON.stringify(y.scenario?.files));
}

export function needsFullRun(context: RunContext, selected: TestRun): boolean {
  const scenario = context.selection?.scenario;
  if (scenario) {
    if (selected.error !== null || selected.endedEarly) return false;
    if (context.fullRun === 'if-empty' && selected.tests.every((test) => test.status === 'skipped')) return true;
    const changed = new Set(scenario.changed);
    const mapped = new Set(scenario.mapped);
    const covered = new Set(selected.tests.flatMap((test) => {
      const id = scenarioOfTest(test.name);
      const path = test.identity?.path;
      return id && (mapped.has(id) || (path && changed.has(path))) ? [id] : [];
    }));
    return scenario.scope.some((id) => !covered.has(id));
  }
  return context.selection?.mode === 'selected' && (context.fullRun === 'required'
    || (context.fullRun === 'if-empty' && selected.error === null && selected.tests.every((t) => t.status === 'skipped')));
}

/** Reuse a complete, matching set. A proof run holds failing tests by design. */
export function reusable(kept: KeptRun, now: RunContext, proofMode = kept.context.proofMode): boolean {
  if (!sameRunContext(kept.context, now)) return false;
  if (now.namePattern !== undefined) return true;
  if (now.base !== undefined) {
    if (!now.scopedProof || proofMode === 'full') return isFullRunReason(kept.run.fullRunReason);
    return proofMode === 'selected';
  }
  if (needsFullRun(now, kept.run) !== (kept.full !== undefined)) return false;
  const full = now.selection?.mode === 'selected' ? kept.full : kept.run;
  if (full && !isFullRunReason(full.fullRunReason)) return false;
  const evidence = kept.full && now.selection?.scenario ? [kept.full] : [kept.run, ...(kept.full ? [kept.full] : [])];
  return now.role !== 'implementer' || evidence
    .every((run) => testRunPassed(resolveTestGate(run).run));
}
