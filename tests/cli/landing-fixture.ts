import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import { APP, FIRST, SECOND, branch, g, gitAt, project, read, type Project } from './merge-candidate-fixture';
import { cli, entry, put, quote, withHistory } from './stage-selection-fixture';
import { asPerson } from '../person-terminal-helpers';

export const auditPath = '.spec/bypasses.jsonl';
export const baseline = 'landing-baseline';
export const secondPath = 'src/second.ts';
export const bundle = 'bundle/result.txt';
export const bundleContents = 'fresh bundle\n';
export const passedGenerated = /generat[^\n]*\b(?:ok|pass(?:ed)?|success|succeeded)\b|\b(?:ok|pass(?:ed)?|success|succeeded)\b[^\n]*generat/i;
export const ticketPath = (id: string) => `tickets/${id}.md`;
export const head = (f: Project) => g(f.repo, 'rev-parse', 'HEAD');
export const branchTip = (f: Project, id: string) => g(f.repo, 'rev-parse', branch(id));
export const parents = (f: Project, commit: string) => g(f.repo, 'show', '-s', '--format=%P', commit).split(' ');
export const trailers = (f: Project, commit: string) =>
  g(f.repo, 'show', '-s', '--format=%(trailers:only)', commit).split('\n').filter(Boolean);

export function bundleBuild(scratch: string, dir = 'bundle') {
  const trace = join(scratch, `built-${dir}`);
  const command = [
    `git rev-parse HEAD >> ${quote(trace)}`,
    `pwd -P >> ${quote(trace)}`,
    `mkdir -p ${dir}`,
    `rm -f ${dir}/result.txt ${dir}/obsolete.txt`,
    `printf %s ${quote(bundleContents)} > ${dir}/result.txt`,
    `chmod 644 ${dir}/result.txt`,
  ].join(' && ');
  return { generated: { command, globs: [`${dir}/**`] }, trace };
}

export function landingProject(options: Parameters<typeof project>[0] = {}, base = 'main') {
  const f = project({
    ...options,
    configure(cfg, fixture) {
      Object.assign(cfg, { baseBranch: base, enforceSince: baseline, codeGlobs: ['src/**'],
        checkCommands: [], flakyRerun: false, enforce: { history: true } });
      options.configure?.(cfg, fixture);
    },
  });
  if (base !== 'main') g(f.repo, 'switch', '-qc', base);
  g(f.repo, 'tag', baseline);
  const spec: Project['spec'] = (args, options) => cli(
    options?.cwd ?? f.root, options?.specRoot ?? join(f.root, 'spec'), '', args,
    options?.env, options?.stderr, new Date().toISOString(),
  );
  return { ...f, spec };
}

export function save(f: Project, message: string, cwd = f.repo) {
  g(cwd, 'add', '-A');
  g(cwd, 'commit', '-qm', message);
  return g(cwd, 'rev-parse', 'HEAD');
}

export function coordinatorBranch(f: Project, id: string, edit: () => void, from = 'HEAD') {
  const base = g(f.repo, 'branch', '--show-current');
  g(f.repo, 'switch', '-qc', branch(id), from);
  edit();
  const tip = save(f, `${id} coordinator work`);
  g(f.repo, 'switch', '-q', base);
  return tip;
}

export function batch(f: Project) {
  return [
    coordinatorBranch(f, FIRST, () => { f.write(APP, 'first change\n'); }),
    coordinatorBranch(f, SECOND, () => { f.write(secondPath, 'second change\n'); }),
  ] as const;
}

export async function openBypass(repo: string) {
  // The person opens the landing's bypass from their own terminal (INS-025/S5).
  const out = await asPerson(() => cli(repo, join(repo, 'spec'), '', [
    'bypass', 'coordinator landing', '--format', 'json',
  ], {}, undefined, new Date().toISOString()));
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const { id } = JSON.parse(out.stdout) as { id: string };
  expect(id).toMatch(/^BYPASS-/);
  return id;
}

export async function historyClean(f: Project) {
  const result = await f.spec(['verify-history']);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  expect(result.stdout).toMatch(/^history clean/);
}

export function checkClosure(f: Project, commit: string, id: string, tip: string, source = tip) {
  const path = ticketPath(id);
  const ticketAt = (rev: string) => parseTicket(path, g(f.repo, 'show', `${rev}:${path}`)).ticket?.data;
  const closed = ticketAt(commit);
  expect(closed).toMatchObject({ status: 'absorbed', resolved_by: tip, history: ticketAt(source)?.history });
  expect(closed?.stage ?? null).toBeNull();
  expect(closed?.absorbed_into ?? null).toBeNull();
}

export const audit = (f: Project) => existsSync(join(f.repo, auditPath)) ? read(f.repo, auditPath) : '';

export function checkRecord(f: Project, commit: string, parent: string, id: string, existing = '') {
  const log = g(f.repo, 'show', `${commit}:${auditPath}`) + '\n';
  expect(log.startsWith(existing)).toBe(true);
  const lines = log.slice(existing.length).trimEnd().split('\n');
  expect(lines).toHaveLength(1);
  const record = JSON.parse(lines[0] ?? '') as { scope: { paths: string[] } };
  const changed = g(f.repo, 'diff', '--name-only', '--no-renames', parent, commit).split('\n')
    .filter((path) => path !== auditPath).sort();
  expect(record).toMatchObject({ id, reason: 'coordinator landing',
    who: { approvedByPerson: true }, scope: { parent } });
  expect([...record.scope.paths].sort()).toEqual(changed);
}

export function appendRecord(f: Project, parent: string, id: string, paths: string[], cwd = f.repo) {
  const prior = gitAt(cwd, 'show', `${parent}:${auditPath}`).stdout;
  put(cwd, auditPath, prior + JSON.stringify({
    id, reason: 'coordinator landing', when: new Date().toISOString(),
    who: { user: 'Test', agent: null, approvedByPerson: true }, scope: { parent, paths: [...paths].sort() },
  }) + '\n');
}

// Create the persisted shape independently so a verifier test can run without the landing command.
export async function recordedBatch() {
  const f = landingProject();
  const base = head(f);
  const [first, second] = batch(f);
  const bypass = await openBypass(f.repo);
  const tree = join(f.trees(), `.spec-merge-${FIRST}-${process.pid}`);
  g(f.repo, 'worktree', 'add', '-q', '--detach', tree, base);
  g(tree, 'merge', '--no-ff', '--no-commit', first, second);
  for (const [id, tip] of [[FIRST, first], [SECOND, second]] as const) {
    const path = ticketPath(id);
    put(tree, path, read(tree, path).replace('status: open', `status: absorbed\nresolved_by: ${tip}`));
  }
  appendRecord(f, base, bypass, [APP, secondPath, ticketPath(FIRST), ticketPath(SECOND)], tree);
  const candidate = save(f, `Coordinator batch\n\nSpec-Bypass: ${bypass}`, tree);
  return { f, base, first, second, tree, bypass, candidate };
}

export const withReviewedHistory = (ticket: string) => withHistory(ticket, [entry('implementer')]);
