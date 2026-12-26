import { join, relative } from 'node:path';
import { z } from 'zod';
import { deltaScenarios, removedScenarios, specDelta } from '../core/delta';
import { matchesAny } from '../core/glob';
import { classifyId, PATTERNS, refsMatch } from '../core/ids';
import { computeImpact } from '../core/impact';
import { CODE_LINKS, type Spec, type Ticket } from '../core/model';
import { parseSpec } from '../core/parse/spec';
import { activeMergeFailures } from '../core/pipeline';
import { inScopeScenarios } from '../core/report';
import type { Config } from '../core/schemas';
import { coversScenario, failedFileDiagnostic, failedWhole, scenarioOfTest, singleLineDiagnostic, type FullRunReason, type TestRun } from '../core/test-report';
import { buildIndex, type UnitIndex } from '../core/units';
import { realPath, toPosix } from './fs';
import { catFiles, filesAt, git, gitProcessEnvironment, resolveCommit } from './git';
import { latestFullReport } from './full-test-reports';
import { runnerPaths } from './test-command';
import { runContext, type RunContext, type StageRunContext } from './test-run-store';
import type { Workspace } from './workspace';

export interface StageSelection {
  readonly command: string;
  readonly base: string;
  /** NUL-delimited Git paths encoded without losing non-UTF-8 bytes. */
  readonly paths: string;
  readonly mode: 'selected' | 'full';
  /** Project's repo-relative directory, including its trailing slash when nonempty. */
  readonly prefix: string;
  readonly scenario?: {
    readonly files: readonly string[];
    readonly changed: readonly string[];
    readonly scope: readonly string[];
    readonly mapped: readonly string[];
  };
}

interface SelectionBase {
  readonly base: string;
  readonly cwd: string;
  readonly prefix: string;
  readonly spec: string;
  readonly path: string;
  readonly ref: string;
}

const unavailable = 'unavailable evidence';
const DEFAULT_MAX_SELECTED_SHARE = 0.8;
const codeMapPath = 'traceability/code-map.json';
const CodeMap = z.object({ formatVersion: z.literal(1), contracts: z.record(z.string(), z.unknown()) });
const CodeMapEntry = z.object({ symbol: z.string().trim().min(1), file: z.string().min(1) });
const codeMapDecoder = new TextDecoder('utf-8', { fatal: true });

export function selectionBase(
  root: string, specRoot: string, baseBranch: string, ticket: string, tip: string,
): SelectionBase | { error: string } {
  const ref = 'refs/heads/ticket/' + ticket;
  const bases = git(root, ['merge-base', '--all', '--', ref, tip]);
  const base = bases.stdout.trim();
  if (bases.code !== 0 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base)) {
    return { error: 'stageTestCommand needs exactly one merge base of ' + ref + ' and ' + baseBranch };
  }
  const top = git(root, ['rev-parse', '--show-toplevel']);
  const project = git(root, ['rev-parse', '--show-prefix']);
  if (top.code !== 0 || project.code !== 0) return { error: 'stageTestCommand could not determine changed paths' };
  const cwd = top.stdout.replace(/\n$/, '');
  const prefix = project.stdout.replace(/\n$/, '');
  const spec = toPosix(relative(realPath(cwd), realPath(specRoot)));
  const path = toPosix(join(spec, 'config.json'));
  return { base, cwd, prefix, spec, path, ref };
}

function gitPaths(cwd: string, args: string[]): Buffer | null {
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  const paths = spawnSync('git', args, {
    cwd, env: gitProcessEnvironment(cwd), maxBuffer: 64 * 1024 * 1024,
  });
  return paths.status === 0 ? paths.stdout : null;
}

const diffPaths = (cwd: string, from: string, to: string) =>
  gitPaths(cwd, ['diff-tree', '-r', '--name-only', '-z', '--no-renames', '--no-commit-id', from, to]);

export function selectionContext(
  ws: Workspace, ticket: Ticket, config: Config, baseBranch: string, baseTip: string, context: Omit<RunContext, 'tree' | 'excludedTickets'>, ticketsDir?: string,
): StageRunContext | { error: string } | null {
  const root = ws.projectRoot;
  const revision = selectionBase(root, ws.specRoot, baseBranch, ticket.id, baseTip);
  const legacy = context.role === 'spec-writer' ? undefined : config.stageTestCommand;
  const scenarioCommand = config.scenarioTestCommand;
  if ('error' in revision) {
    if (legacy !== undefined || config.scenarioTestCommand !== undefined) {
      return { error: legacy === undefined ? revision.error.replace('stageTestCommand', 'scenarioTestCommand') : revision.error };
    }
    return runContext(root, context, ticketsDir);
  }
  const { base, cwd, prefix } = revision;
  const snapshot = runContext(root, {
    ...context, mergeBase: base, ...(scenarioCommand === undefined ? {} : { retainFull: true }),
  }, ticketsDir);
  const command = scenarioCommand ?? legacy;
  const paths = snapshot && diffPaths(cwd, base, snapshot.checkedTree);
  const configPath = Buffer.from(revision.path);
  if (command === undefined) {
    return snapshot && paths && splitPaths(paths).some((path) => path.equals(configPath))
      ? { ...snapshot, fullRunReason: 'config edit' } : snapshot;
  }
  if (!paths) return { error: `${scenarioCommand === undefined ? 'stageTestCommand' : 'scenarioTestCommand'} could not determine changed paths` };
  const all = splitPaths(paths);
  const prefixBytes = Buffer.from(prefix);
  const inside = (p: Buffer) => p.length > prefixBytes.length && p.subarray(0, prefixBytes.length).equals(prefixBytes);
  const selection = {
    command, base, paths: paths.toString('base64'), prefix, mode: 'full' as const,
  };
  const full = (fullRunReason: FullRunReason, wouldRun?: readonly string[]) =>
    ({ ...snapshot, selection, fullRunReason, ...(wouldRun === undefined ? {} : { wouldRun }) });
  const configEdit = all.some((path) => path.equals(configPath));
  if (scenarioCommand === undefined) {
    if (configEdit) return full('config edit');
    return all.length === 0 || !all.every(inside) ? full(unavailable) : { ...snapshot, selection: { ...selection, mode: 'selected' } };
  }
  const changedPaths = all.filter(inside).map((path) => decodePath(path.subarray(prefixBytes.length)));
  // These two force the full run whatever the selection holds, which is still worked out to name its files.
  const forced: FullRunReason | undefined = configEdit ? 'config edit'
    : changedPaths.some((path) => path !== null && matchesAny(path, config.fullSuiteGlobs ?? [])) ? 'fullSuiteGlobs match' : undefined;
  const ticketTip = resolveCommit(root, revision.ref);
  const retained = ticketTip === null ? null : latestFullReport(root, ticketTip);
  if (!retained?.report) return full(forced ?? (retained?.foundEligible ? unavailable : 'no retained report'));
  if (changedPaths.length !== all.length || !changedPaths.every((path) => path !== null)) return full(forced ?? unavailable);
  const scenario = scenarioFiles(ws, ticket, revision, config, snapshot.checkedTree, changedPaths, retained.report);
  if (scenario === null) return full(forced ?? unavailable);
  const { times, total } = retained.report;
  const seconds = scenario.files.reduce((sum, path) => sum + (times.get(path) ?? 0), 0);
  const share = config.maxSelectedShare ?? DEFAULT_MAX_SELECTED_SHARE;
  // A share of 1 never forces the full run, however the sums round.
  const reason = forced ?? (share < 1 && seconds / total > share ? 'selection above maxSelectedShare' : undefined);
  if (reason !== undefined) return full(reason, scenario.files);
  return {
    ...snapshot,
    fullRun: ticket.data.type === 'task' && all.length > 0 ? 'if-empty' : undefined,
    selection: { ...selection, mode: 'selected', scenario },
  };
}

function scenarioFiles(
  ws: Workspace, ticket: Ticket, revision: SelectionBase,
  config: Config, tree: string, changedPaths: readonly string[],
  report: NonNullable<ReturnType<typeof latestFullReport>['report']>,
): NonNullable<StageSelection['scenario']> | null {
  const root = ws.projectRoot;
  const historic = diffPaths(revision.cwd, report.commit, tree);
  const before = filesAt(revision.cwd, revision.base, revision.spec);
  if (!historic || !before) return null;
  const index = buildIndex(ws.spec);
  const delta = specDelta(revision.base, buildIndex(parseSpec(before)), index);
  const impact = computeImpact(ws.spec, index, ticket.id, ticket);
  if (impact.mustChange.some((entry) => entry.scenarios.length === 0)) return null;
  const scope = inScopeScenarios(ws.spec, ticket);
  const ids = new Set([...scope, ...deltaScenarios(delta), ...removedScenarios(delta),
    ...delta.reworded.filter((id) => classifyId(id) === 'scenario'), ...impact.mustChange.flatMap((entry) => entry.scenarios)]);
  const changedCode = new Set(changedPaths.filter((path) => matchesAny(path, config.codeGlobs)));
  for (const id of codeLinkedScenarios(ws.spec, index, root, [revision.base, tree], changedCode)) ids.add(id);
  const extant = runnerPaths(root, true);
  const currentFile = (name: string) => extant(name).path;
  const changed = new Set<string>();
  const prefix = Buffer.from(revision.prefix);
  const historicalPaths = projectPaths(historic, prefix);
  if (!historicalPaths) return null;
  for (const name of [...changedPaths, ...historicalPaths]) {
    if (!matchesAny(name, config.testGlobs)) continue;
    const file = currentFile(name);
    if (file) changed.add(file);
  }
  const files = new Set(changed);
  const mapped = new Set<string>();
  const recovery = new Set(activeMergeFailures(ticket.data.history));
  const recovered = new Set<string>();
  const matchFailure = (path: string, ...names: string[]) => {
    for (const name of names.map(singleLineDiagnostic)) {
      if (!recovery.has(name)) continue;
      recovered.add(name);
      files.add(path);
    }
  };
  for (const test of report.run.tests) {
    const identity = test.identity;
    const path = identity?.path && currentFile(identity.path);
    if (!path) continue;
    const id = scenarioOfTest(test.name);
    if (id && ids.has(id)) {
      mapped.add(id);
      files.add(path);
    }
    matchFailure(path, test.name, path, identity.name);
  }
  for (const entry of report.run.entries ?? []) {
    const identity = entry.identity;
    const path = identity?.path && currentFile(identity.path);
    if (!path) continue;
    matchFailure(path, path, identity.name, ...(entry.messages ?? []).flatMap((message) =>
      [path, identity.name].map((name) => failedFileDiagnostic({ name, message }))));
  }
  if ([...recovery].some((name) => !recovered.has(name)) || (changed.size === 0 && scope.some((id) => !mapped.has(id)))) return null;
  if (config.alwaysRunTestGlobs?.length) {
    // Include extant files explicitly covered by an always-run glob, even if ignored by Git.
    const current = gitPaths(revision.cwd, ['--literal-pathspecs', 'ls-files', '--cached', '--others', '-z', '--', revision.prefix || '.']);
    if (!current) return null;
    const candidates = projectPaths(current, prefix);
    if (!candidates) return null;
    for (const path of candidates) {
      if (!matchesAny(path, config.alwaysRunTestGlobs)) continue;
      const file = currentFile(path);
      if (file) files.add(file);
    }
  }
  if (files.size === 0) return null;
  return { files: [...files].sort(), changed: [...changed].sort(), scope: [...scope].sort(), mapped: [...mapped].sort() };
}

/**
 * PIP-041/R7: the files a proof needs from a full stage result: each file with a test of a scenario whose proof
 * evidence is required, and each file marked failed as a whole. Null when one names no file of the stage tree inside
 * the project root, such as a JUnit suite that gives only its own name.
 */
export function proofFiles(root: string, run: TestRun, scenarios: readonly string[]): string[] | null {
  const extant = runnerPaths(root, true);
  const files = new Set<string>();
  const needed = run.tests.filter((test) => scenarios.some((id) => coversScenario(test.name, id)));
  for (const identity of [...needed.map((test) => test.identity), ...failedWhole(run)]) {
    const file = identity?.path && extant(identity.path).path;
    if (!file) return null;
    files.add(file);
  }
  return [...files].sort();
}

function readCodeMap(blob: Uint8Array | null): Record<string, unknown> {
  if (blob === null) return {};
  try {
    const map = CodeMap.safeParse(JSON.parse(codeMapDecoder.decode(blob)));
    return map.success ? map.data.contracts : {};
  } catch {
    return {};
  }
}

/** PIP-059: either tree can link the changed source files to current scenarios. */
function codeLinkedScenarios(
  spec: Spec, index: UnitIndex, root: string, trees: readonly string[], changedCode: ReadonlySet<string>,
): string[] {
  if (changedCode.size === 0) return [];
  const contracts = new Set<string>();
  for (const blob of catFiles(root, trees.map((tree) => `${tree}:./${codeMapPath}`))) {
    for (const [id, value] of Object.entries(readCodeMap(blob))) {
      if (!PATTERNS.contract.test(id)) continue;
      const entry = CodeMapEntry.safeParse(value);
      if (entry.success && changedCode.has(entry.data.file)) contracts.add(id);
    }
  }
  if (contracts.size === 0) return [];
  const mapped = [...contracts];
  return spec.features
    .filter((feature) => feature.status !== 'removed' && CODE_LINKS.some((kind) =>
      feature.links[kind].some(({ id }) => mapped.some((contract) => refsMatch(id, contract)))))
    .flatMap((feature) => feature.scenarios.filter((scenario) => !index.byId.get(scenario.id)?.supersededBy)
      .map((scenario) => scenario.id));
}

function splitPaths(bytes: Buffer): Buffer[] {
  const paths: Buffer[] = [];
  for (let start = 0, end = bytes.indexOf(0); end >= 0; start = end + 1, end = bytes.indexOf(0, start)) {
    paths.push(bytes.subarray(start, end));
  }
  return paths;
}

function projectPaths(bytes: Buffer, prefix: Buffer): string[] | null {
  const files: string[] = [];
  for (const raw of splitPaths(bytes)) {
    if (!raw.subarray(0, prefix.length).equals(prefix)) continue;
    const file = decodePath(raw.subarray(prefix.length));
    if (file === null) return null;
    files.push(file);
  }
  return files;
}

function decodePath(path: Buffer): string | null {
  const name = path.toString();
  // A JSON test report and POSIX globs cannot identify a non-UTF-8 Git path unambiguously.
  return Buffer.from(name).equals(path) ? name : null;
}

export function selectionPaths(selection: StageSelection, proofRoot?: string): Buffer[] {
  const prefixLength = Buffer.byteLength(selection.prefix);
  const extant = proofRoot === undefined ? undefined : runnerPaths(proofRoot, true);
  const paths = selection.scenario
    ? selection.scenario.files.filter((file) => !extant || extant(file).path).map((file) => Buffer.from(file))
    : splitPaths(Buffer.from(selection.paths, 'base64')).map((path) => path.subarray(prefixLength));
  return paths.map((path) => path[0] === 45 ? Buffer.concat([Buffer.from('./'), path]) : path);
}
