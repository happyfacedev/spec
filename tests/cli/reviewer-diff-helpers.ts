import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { git } from '../../src/io/git';
import { gitFixture } from '../helpers';
import { testGitEnv } from '../git-environment';

export const GENERATED = 'Generated files (patches not shown)';
export const OVER_BUDGET = 'Files over the diff budget (patches not shown)';
export const REVIEW_ALL = 'Review the whole change, including files listed below without patches.';
export const DIFF_FLAGS = ['--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];
export const tokens = (text: string) => Math.ceil(text.length / 4);

export function gitText(repo: string, ...args: string[]): string {
  const out = git(repo, args);
  expect(out.code, `git ${args.join(' ')}: ${out.stderr}`).toBe(0);
  return out.stdout;
}

export function put(repo: string, path: string, content: string | Buffer): void {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

export function config(repo: string, changes: Record<string, unknown>, root = 'spec'): void {
  const path = join(root, 'config.json');
  const previous = JSON.parse(readFileSync(join(repo, path), 'utf8')) as Record<string, unknown>;
  put(repo, path, `${JSON.stringify({ ...previous, ...changes }, null, 2)}\n`);
}

export function reviewerBudgets(diff: number, brief = 8_000): Record<string, unknown> {
  return { budgets: { 'brief.reviewer.diff': diff, 'brief.reviewer': brief } };
}

export function makeRepo(name: string, setup?: (repo: string) => void): string {
  const { repo } = gitFixture(`spec-${name}`, { setup: (dir) => { setup?.(dir); } });
  const top = realpathSync(repo);
  gitText(top, 'config', 'core.quotePath', 'true');
  gitText(top, 'config', 'core.precomposeUnicode', 'true');
  gitText(top, 'config', 'diff.renames', 'true');
  return top;
}

export function commit(repo: string, message: string, ...forceAdd: string[]): string {
  gitText(repo, 'add', '-A');
  if (forceAdd.length > 0) gitText(repo, 'add', '-f', '--', ...forceAdd);
  gitText(repo, 'commit', '-qm', message);
  return rev(repo, 'HEAD');
}

export const rev = (repo: string, ref: string) => gitText(repo, 'rev-parse', ref).trim();
export const onTicket = (repo: string) => gitText(repo, 'checkout', '-qb', 'ticket/TASK-101');

// Update only the committed base settings, leaving the ticket checkout's config in place.
export function setBaseBudget(repo: string, diff: number, brief = 8_000): void {
  gitText(repo, 'checkout', '-q', 'main');
  config(repo, reviewerBudgets(diff, brief));
  commit(repo, 'set base budgets');
  gitText(repo, 'checkout', '-q', 'ticket/TASK-101');
}

export function cli(repo: string, argv: string[], opts: { root?: string; cwd?: string; stdin?: string } = {}) {
  return run({ argv: [...argv, '--root', join(repo, opts.root ?? 'spec')], env: {}, cwd: opts.cwd ?? repo,
    scriptPath: undefined, stdin: () => Promise.resolve(opts.stdin ?? ''), now: () => '2026-10-30T12:00:00.000Z' });
}

export async function reviewer(repo: string, opts: { root?: string; cwd?: string } = {}) {
  const out = await cli(repo, ['brief', 'reviewer', 'TASK-101'], opts);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout).toContain('\n## Diff\n');
  return out.stdout;
}

export function group(text: string, heading: string): string {
  return (text.split(`\n## ${heading}\n`)[1]?.split(/\n## /)[0] ?? '').trimEnd();
}

export const diffGroup = (text: string) => group(text, 'Diff');
export const patches = (diff: string) => [...diff.matchAll(/^(`{3,})diff\n([\s\S]*?)^\1$/gm)].map((m) => m[2]).join('');

export function expectPatches(diff: string, ...expected: string[]): void {
  const individual = (text: string) => text.split(/\n(?=diff --git )/).map((patch) => patch.trimEnd()).filter(Boolean).sort();
  expect(individual(patches(diff))).toEqual(individual(expected.join('')));
}
export const gitPatch = (repo: string, base: string, tip: string, ...paths: string[]) =>
  gitText(repo, '--literal-pathspecs', 'diff', ...DIFF_FLAGS, base, tip, '--', ...paths);

// Parse only the headings, individual path/count lines and copyable commands; bullets and code fences are presentation.
export function listing(diff: string, heading: string): string {
  const lines = diff.split('\n');
  const label = (line: string) => line.replace(/^[#*\s]+|[:*\s]+$/g, '');
  const at = lines.findIndex((line) => label(line) === heading);
  if (at === -1) return '';
  const end = lines.findIndex((line, i) =>
    i > at && (label(line) === GENERATED || label(line) === OVER_BUDGET || /… and \d+ more files/.test(line)));
  return lines.slice(at + 1, end === -1 ? undefined : end).join('\n');
}

const COMMAND = /(?:^|[` \t])(?<command>git -C [^`\n]+)/gm;
export const commands = (text: string) => [...text.matchAll(COMMAND)].map((match) => match.groups?.['command']?.trimEnd() ?? '');

export function rows(text: string): [string, string][] {
  return [...text.matchAll(/^[ \t]*(?:[-*] )?\x60?(.+?)\x60?\s*(?::|[-–—(])?\s*(\+\d+ \/ -\d+|binary \(line counts unavailable\))/gm)]
    .map((match) => [(match[1] ?? '').trimEnd(), match[2] ?? '']);
}

const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;
export function replayCommand(repo: string, base: string, tip: string, path?: string): string {
  const comparison = `git -C ${quote(realpathSync(repo))} --literal-pathspecs diff ${DIFF_FLAGS.join(' ')} ${base} ${tip}`;
  return path === undefined ? comparison : `${comparison} -- ${quote(path)}`;
}

export function expectListing(diff: string, heading: string, repo: string, base: string, tip: string, entries: [string, string][]): string[] {
  const block = listing(diff, heading);
  expect(rows(block), heading).toEqual(entries);
  const replay = commands(block);
  expect(replay, heading).toEqual(entries.map(([path]) => replayCommand(repo, base, tip, path)));
  return replay;
}

export function replay(command: string, cwd: string): string {
  const out = spawnSync('/bin/sh', ['-c', command], { cwd, encoding: 'utf8', env: testGitEnv({ ...process.env, notes: 'EXPANDED' }) });
  expect(out.status, out.stderr).toBe(0);
  return out.stdout;
}
