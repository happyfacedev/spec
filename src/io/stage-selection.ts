import { join, relative } from 'node:path';
import { deltaScenarios, removedScenarios, specDelta } from '../core/delta';
import { matchesAny } from '../core/glob';
import { classifyId } from '../core/ids';
import { computeImpact } from '../core/impact';
import type { Ticket } from '../core/model';
import { parseSpec } from '../core/parse/spec';
import { parseConfig } from '../core/parse/tickets';
import { activeMergeFailures } from '../core/pipeline';
import { inScopeScenarios } from '../core/report';
import type { Config } from '../core/schemas';
import { failedFileDiagnostic, scenarioOfTest, singleLineDiagnostic } from '../core/test-report';
import { buildIndex } from '../core/units';
import { realPath, toPosix } from './fs';
import { filesAt, git, gitProcessEnvironment, resolveCommit } from './git';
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
  readonly configUnavailable?: true;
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
  readonly config: Config | null;
  readonly ref: string;
}

export function selectionBase(
  root: string, specRoot: string, baseBranch: string, ticket: string, knownBase?: Pick<SelectionBase, 'base' | 'config'>,
): SelectionBase | { error: string } {
  const ref = 'refs/heads/ticket/' + ticket;
  const bases = git(root, ['merge-base', '--all', '--', ref, baseBranch]);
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
  if (knownBase?.base === base) return { base, cwd, prefix, spec, path, config: knownBase.config, ref };
  const blob = spec === '..' || spec.startsWith('../') ? null : git(cwd, ['cat-file', 'blob', `${base}:${path}`]);
  const config = blob?.code === 0 ? parseConfig('config.json', blob.stdout).config : null;
  return { base, cwd, prefix, spec, path, config, ref };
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
  ws: Workspace, ticket: Ticket, config: Config, baseBranch: string, context: Omit<RunContext, 'tree' | 'excludedTickets'>, ticketsDir?: string,
  knownBase?: Pick<SelectionBase, 'base' | 'config'>,
): StageRunContext | { error: string } | null {
  const root = ws.projectRoot;
  const revision = selectionBase(root, ws.specRoot, baseBranch, ticket.id, knownBase);
  const legacy = context.role === 'spec-writer' ? undefined : config.stageTestCommand;
  if ('error' in revision) {
    if (legacy !== undefined || config.scenarioTestCommand !== undefined) {
      return { error: legacy === undefined ? revision.error.replace('stageTestCommand', 'scenarioTestCommand') : revision.error };
    }
    return runContext(root, context, ticketsDir);
  }
  const { base, cwd, prefix } = revision;
  const scenarioCommand = revision.config?.scenarioTestCommand;
  const snapshot = runContext(root, {
    ...context, configRevision: base, ...(scenarioCommand === undefined ? {} : { retainFull: true }),
  }, ticketsDir);
  const command = scenarioCommand ?? legacy;
  if (command === undefined) return snapshot;
  const paths = snapshot && diffPaths(cwd, base, snapshot.checkedTree);
  if (!paths) return { error: `${scenarioCommand === undefined ? 'stageTestCommand' : 'scenarioTestCommand'} could not determine changed paths` };
  const all = splitPaths(paths);
  const prefixBytes = Buffer.from(prefix);
  const inside = (p: Buffer) => p.length > prefixBytes.length && p.subarray(0, prefixBytes.length).equals(prefixBytes);
  const selection = {
    command, base, paths: paths.toString('base64'), prefix, mode: 'full' as const,
    ...(!revision.config ? { configUnavailable: true as const } : {}),
  };
  const full = { ...snapshot, selection };
  if (!revision.config || all.some((p) => p.equals(Buffer.from(revision.path))) || !all.every(inside)) return full;
  if (scenarioCommand === undefined) return all.length === 0 ? full : { ...snapshot, selection: { ...selection, mode: 'selected' } };
  const changedPaths = projectPaths(paths, prefixBytes);
  if (!changedPaths) return full;
  const baseConfig = revision.config;
  if (changedPaths.some((path) => matchesAny(path, baseConfig.fullSuiteGlobs ?? []))) return full;
  const scenario = scenarioFiles(ws, ticket, revision, baseConfig, snapshot.checkedTree, changedPaths);
  if (!scenario) return full;
  return {
    ...snapshot,
    fullRun: ticket.data.type === 'task' && all.length > 0 ? 'if-empty' : undefined,
    selection: { ...selection, mode: 'selected', scenario },
  };
}

function scenarioFiles(
  ws: Workspace, ticket: Ticket, revision: SelectionBase,
  config: Config, tree: string, changedPaths: readonly string[],
): StageSelection['scenario'] {
  const root = ws.projectRoot;
  const tip = resolveCommit(root, revision.ref);
  const report = tip === null ? null : latestFullReport(root, tip);
  if (!report) return undefined;
  const historic = diffPaths(revision.cwd, report.commit, tree);
  const before = filesAt(revision.cwd, revision.base, revision.spec);
  if (!historic || !before) return undefined;
  const index = buildIndex(ws.spec);
  const delta = specDelta(revision.base, buildIndex(parseSpec(before)), index);
  const impact = computeImpact(ws.spec, index, ticket.id, ticket);
  if (impact.mustChange.some((entry) => entry.scenarios.length === 0)) return undefined;
  const scope = inScopeScenarios(ws.spec, ticket);
  const ids = new Set([...scope, ...deltaScenarios(delta), ...removedScenarios(delta),
    ...delta.reworded.filter((id) => classifyId(id) === 'scenario'), ...impact.mustChange.flatMap((entry) => entry.scenarios)]);
  const extant = runnerPaths(root, true);
  const currentFile = (name: string) => extant(name).path;
  const changed = new Set<string>();
  const prefix = Buffer.from(revision.prefix);
  const historicalPaths = projectPaths(historic, prefix);
  if (!historicalPaths) return undefined;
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
  if ([...recovery].some((name) => !recovered.has(name)) || (changed.size === 0 && scope.some((id) => !mapped.has(id)))) return undefined;
  if (config.alwaysRunTestGlobs?.length) {
    // Include extant files explicitly covered by an always-run glob, even if ignored by Git.
    const current = gitPaths(revision.cwd, ['--literal-pathspecs', 'ls-files', '--cached', '--others', '-z', '--', revision.prefix || '.']);
    if (!current) return undefined;
    const candidates = projectPaths(current, prefix);
    if (!candidates) return undefined;
    for (const path of candidates) {
      if (!matchesAny(path, config.alwaysRunTestGlobs)) continue;
      const file = currentFile(path);
      if (file) files.add(file);
    }
  }
  const seconds = [...files].reduce((sum, path) => sum + (report.times.get(path) ?? 0), 0);
  return files.size > 0 && seconds <= report.total / 2
    ? { files: [...files].sort(), changed: [...changed].sort(), scope: [...scope].sort(), mapped: [...mapped].sort() }
    : undefined;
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
    const relative = raw.subarray(prefix.length);
    const file = relative.toString();
    // A JSON test report and POSIX globs cannot identify a non-UTF-8 Git path unambiguously.
    if (!Buffer.from(file).equals(relative)) return null;
    files.push(file);
  }
  return files;
}

export function selectionPaths(selection: StageSelection, proofRoot?: string): Buffer[] {
  const prefixLength = Buffer.byteLength(selection.prefix);
  const extant = proofRoot === undefined ? undefined : runnerPaths(proofRoot, true);
  const paths = selection.scenario
    ? selection.scenario.files.filter((file) => !extant || extant(file).path).map((file) => Buffer.from(file))
    : splitPaths(Buffer.from(selection.paths, 'base64')).map((path) => path.subarray(prefixLength));
  return paths.map((path) => path[0] === 45 ? Buffer.concat([Buffer.from('./'), path]) : path);
}
