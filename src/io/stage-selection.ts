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
import { failedFileDiagnostic, scenarioOfTest, singleLineDiagnostic, type FullRunReason } from '../core/test-report';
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

export async function selectionContext(
  ws: Workspace, ticket: Ticket, config: Config, baseBranch: string, baseTip: string, context: Omit<RunContext, 'tree' | 'excludedTickets'>, ticketsDir?: string,
): Promise<StageRunContext | { error: string } | null> {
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
  const full = (fullRunReason: FullRunReason) => ({ ...snapshot, selection, fullRunReason });
  if (all.some((path) => path.equals(configPath))) return full('config edit');
  if (scenarioCommand === undefined) {
    return all.length === 0 || !all.every(inside) ? full(unavailable) : { ...snapshot, selection: { ...selection, mode: 'selected' } };
  }
  const changedPaths = all.filter(inside).map((path) => decodePath(path.subarray(prefixBytes.length)));
  if (changedPaths.some((path) => path !== null && matchesAny(path, config.fullSuiteGlobs ?? []))) return full('fullSuiteGlobs match');
  const ticketTip = resolveCommit(root, revision.ref);
  const retained = ticketTip === null ? null : latestFullReport(root, ticketTip);
  if (!retained?.report) return full(retained?.foundEligible ? unavailable : 'no retained report');
  if (changedPaths.length !== all.length || !changedPaths.every((path) => path !== null)) return full(unavailable);
  const scenario = await scenarioFiles(ws, ticket, revision, config, snapshot.checkedTree, changedPaths, retained.report);
  if (typeof scenario === 'string') return full(scenario);
  return {
    ...snapshot,
    fullRun: ticket.data.type === 'task' && all.length > 0 ? 'if-empty' : undefined,
    selection: { ...selection, mode: 'selected', scenario },
  };
}

async function scenarioFiles(
  ws: Workspace, ticket: Ticket, revision: SelectionBase,
  config: Config, tree: string, changedPaths: readonly string[],
  report: NonNullable<ReturnType<typeof latestFullReport>['report']>,
): Promise<NonNullable<StageSelection['scenario']> | FullRunReason> {
  const root = ws.projectRoot;
  const historic = diffPaths(revision.cwd, report.commit, tree);
  const before = filesAt(revision.cwd, revision.base, revision.spec);
  if (!historic || !before) return unavailable;
  const index = buildIndex(ws.spec);
  const delta = specDelta(revision.base, buildIndex(parseSpec(before)), index);
  const impact = computeImpact(ws.spec, index, ticket.id, ticket);
  if (impact.mustChange.some((entry) => entry.scenarios.length === 0)) return unavailable;
  const scope = inScopeScenarios(ws.spec, ticket);
  const ids = new Set([...scope, ...deltaScenarios(delta), ...removedScenarios(delta),
    ...delta.reworded.filter((id) => classifyId(id) === 'scenario'), ...impact.mustChange.flatMap((entry) => entry.scenarios)]);
  const changedCode = new Set(changedPaths.filter((path) => matchesAny(path, config.codeGlobs)));
  for (const id of codeLinkedScenarios(ws.spec, index, root, [revision.base, tree], changedCode)) ids.add(id);
  const extant = runnerPaths(root, true);
  const currentFile = (name: string) => extant(name).path;
  const prefix = Buffer.from(revision.prefix);
  const historicalPaths = projectPaths(historic, prefix);
  if (!historicalPaths) return unavailable;
  const testChanges = [...new Set([...changedPaths, ...historicalPaths])].filter((path) => matchesAny(path, config.testGlobs));
  let changed = new Set<string>();
  const files = new Set<string>();
  if (testChanges.length > 0) {
    const listed = gitPaths(revision.cwd, ['--literal-pathspecs', 'ls-tree', '-r', '--name-only', '-z', tree, '--', revision.prefix || '.']);
    const project = listed && projectPaths(listed, prefix);
    if (!project) return unavailable;
    const { changedTestSelection } = await import('./test-imports');
    const tests = changedTestSelection(root, testChanges, new Set(project), new Set(report.times.keys()), config.testCommand, config.testGlobs);
    if (!tests) return unavailable;
    changed = tests.changedTests;
    for (const file of changed) files.add(file);
    for (const file of tests.importers) files.add(file);
    for (const file of tests.uncertainTests) files.add(file);
  }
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
  if ([...recovery].some((name) => !recovered.has(name)) || (changed.size === 0 && scope.some((id) => !mapped.has(id)))) return unavailable;
  if (config.alwaysRunTestGlobs?.length) {
    // Include extant files explicitly covered by an always-run glob, even if ignored by Git.
    const current = gitPaths(revision.cwd, ['--literal-pathspecs', 'ls-files', '--cached', '--others', '-z', '--', revision.prefix || '.']);
    if (!current) return unavailable;
    const candidates = projectPaths(current, prefix);
    if (!candidates) return unavailable;
    for (const path of candidates) {
      if (!matchesAny(path, config.alwaysRunTestGlobs)) continue;
      const file = currentFile(path);
      if (file) files.add(file);
    }
  }
  if (files.size === 0) return unavailable;
  const seconds = [...files].reduce((sum, path) => sum + (report.times.get(path) ?? 0), 0);
  if (seconds > report.total / 2) return 'selection above half the file time';
  return { files: [...files].sort(), changed: [...changed].sort(), scope: [...scope].sort(), mapped: [...mapped].sort() };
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
