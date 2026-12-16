import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { buildSync } from 'esbuild';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { saveStageStart } from '../../src/io/ticket-state';
import { gitFixture, REPO } from '../helpers';
import { testGitEnv } from '../git-environment';

export const ID = 'PROP-205';
export const BY = 'PROP-063';
export const BRANCH = `ticket/${ID}`;
export const BUSY = `${ID} is already busy; run the close again when the start lock is released
`;
export const CLOSE_USAGE = 'usage: spec ticket close <TICKET> (--superseded-by <ID> | --resolved-by <ADR-ID | commit>)';

export const HISTORY = [
  '  - {at: 2026-10-27T10:00:00Z, role: spec-writer, result: done, summary: drafted, verdict: null, assumed: [], duration_s: 5}',
  '  - {at: 2026-10-27T11:00:00Z, role: spec-review, result: done, summary: reviewed, verdict: approve, assumed: [], duration_s: 5}',
].join('\n');

export const QUESTION = 'questions: [{id: Q1, kind: preference, text: Which format?, default: text, cites: [], answer: null, raised_by: null}]';
export const ticketText = (id: string, status = 'open', { stage = 'null', history = '', extra = '' } = {}) => [
  '---', `id: ${id}`, `type: ${id.startsWith('TASK-') ? 'task' : 'proposal'}`, `title: ${id}`, `status: ${status}`, `stage: ${stage}`,
  'touches: [SET-001]', 'violates: []', 'depends_on: []', 'changed: []', QUESTION,
  history ? `history:
${history}` : 'history: []', ...(extra ? [extra] : []), '---', 'Keep the ticket body.', '',
].join('\n');

export const decisionPath = (id: string) => `spec/decisions/${id}-provider.md`;
export const decisionText = (id: string) => `---
id: ${id}
title: Adopt the provider
status: accepted
---
## Decision
Use the existing provider.

## Consequences
No new provider is needed.

## Context
A provider is already available.

## Alternatives
Adding another provider is unnecessary.
`;
export const put = (repo: string, path: string, data: string) => {
  const full = join(repo, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
};
export const get = (repo: string, path: string) => readFileSync(join(repo, path), 'utf8');
export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { env: testGitEnv(), cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export function commit(repo: string, files: Record<string, string>, message = 'fixture') {
  for (const [path, data] of Object.entries(files)) put(repo, path, data);
  git(repo, 'add', '-f', '--', ...Object.keys(files));
  git(repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message, '--', ...Object.keys(files));
  return git(repo, 'rev-parse', 'HEAD').trim();
}

let sourceBundle: Uint8Array | undefined;
function installSourceBundle(repo: string) {
  sourceBundle ??= buildSync({
    entryPoints: [join(REPO, 'src/cli/main.ts')], bundle: true, write: false, platform: 'node', format: 'cjs',
    define: { __SPEC_VERSION__: JSON.stringify((JSON.parse(get(REPO, 'package.json')) as { version: string }).version) },
  }).outputFiles[0]?.contents;
  if (!sourceBundle) throw new Error('test CLI bundle is missing');
  writeFileSync(join(repo, '.spec/bin/spec.cjs'), sourceBundle);
}

export const inTree = (repo: string, argv: string[], stdin = '', env = {}) =>
  run({ argv, env, cwd: repo, scriptPath: undefined, stdin: () => Promise.resolve(stdin) });

export function fixture(opts: {
  tickets?: Record<string, string>; files?: Record<string, string>; base?: string; store?: string; launcher?: boolean;
  status?: string; hooks?: boolean; id?: string; testCommand?: string;
} = {}) {
  const id = opts.id ?? ID;
  const store = opts.store ?? 'tickets';
  const base = opts.base ?? 'main';
  const path = (which = id) => `${store}/${which}.md`;
  const fx = gitFixture('spec-close', {
    setup: (dir) => {
      const cfg = JSON.parse(get(dir, 'spec/config.json')) as Record<string, unknown>;
      cfg.baseBranch = base;
      if (opts.testCommand !== undefined) cfg.testCommand = opts.testCommand;
      cfg.tickets = { adapter: 'files', dir: store };
      cfg.generated = { globs: ['spec/_generated/**', 'spec/index.md'] };
      cfg.delegation = { 'claude-code': { 'spec-writer': 'opus', 'spec-review': 'opus', tester: 'opus', implementer: 'opus', reviewer: 'opus' } };
      put(dir, 'spec/config.json', JSON.stringify(cfg, null, 2) + '\n');
      for (const [which, body] of Object.entries({ [id]: ticketText(id, opts.status), [BY]: ticketText(BY, 'done'), ...opts.tickets })) {
        put(dir, path(which), body);
      }
      put(dir, 'staged.txt', 'original staged file\n');
      put(dir, 'unstaged.txt', 'original unstaged file\n');
      for (const [file, body] of Object.entries(opts.files ?? {})) put(dir, file, body);
      if (opts.launcher || opts.hooks) installSourceBundle(dir);
    },
  });
  const repo = realpathSync(fx.repo);
  if (base !== 'main') git(repo, 'branch', '-m', base);
  const pinned = (...argv: string[]) => spawnSync(join(repo, '.spec/bin/spec'), argv, { env: testGitEnv(), cwd: repo, encoding: 'utf8', input: '', timeout: 15_000 });
  if (opts.hooks) {
    const installed = pinned('init', '.', '--name', 'chat');
    expect(installed.status, installed.stdout + installed.stderr).toBe(0);
    expect(get(repo, '.git/hooks/pre-commit')).toContain('# spec-managed-hook v1');
    git(repo, 'add', '-A');
    git(repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'install enforcement');
  }
  const spec = (...argv: string[]) => inTree(repo, argv);
  const ticket = (which = id) => get(repo, path(which));
  const branch = `ticket/${id}`;
  const tree = join(`${repo}.worktrees`, opts.store ? `${id} linked checkout` : id);
  const close = (...args: string[]) => spec('ticket', 'close', id, ...args);
  const supersede = (...args: string[]) => close('--superseded-by', BY, ...args);
  const addTree = () => git(repo, 'worktree', 'add', '-qb', branch, tree);
  const start = () => {
    addTree();
    commit(tree, { [path()]: ticketText(id, 'in_progress', { stage: 'tester', history: HISTORY }) }, 'fixture: tester running');
    saveStageStart(tree, id, 'tester', '2026-10-27T12:00:00Z', 'opus', 2);
  };
  return { repo, tree, base, path, ticket, spec, close, supersede, start, addTree, branch, pinned };
}
export type CloseFixture = ReturnType<typeof fixture>;

export function edits(tree: string) {
  put(tree, 'staged.txt', 'staged work\n');
  git(tree, 'add', 'staged.txt');
  put(tree, 'unstaged.txt', 'unstaged work\n');
  put(tree, 'new.txt', 'untracked work\n');
}

export function keptStash(repo: string, name: string) {
  put(repo, 'older.txt', 'keep the prior stash\n');
  git(repo, 'stash', 'push', '-uqm', name, '--', 'older.txt');
  return git(repo, 'rev-parse', 'stash@{0}').trim();
}

export const stashList = (repo: string) => git(repo, 'stash', 'list', '--format=%H %gs');
export const head = (repo: string) => git(repo, 'rev-parse', 'HEAD').trim();
export const tip = (fx: CloseFixture) => git(fx.repo, 'rev-parse', fx.branch).trim();
export const ticketPath = (id: string) => `tickets/${id}.md`;

export function snapshot(fx: CloseFixture) {
  const status = (cwd: string) => ({
    porcelain: git(cwd, 'status', '--porcelain=v1', '-uall'), staged: git(cwd, 'diff', '--cached', '--binary'), unstaged: git(cwd, 'diff', '--binary'),
    newFile: existsSync(join(cwd, 'new.txt')) ? get(cwd, 'new.txt') : null,
  });
  return {
    refs: git(fx.repo, 'show-ref'), worktrees: git(fx.repo, 'worktree', 'list', '--porcelain'), stashes: stashList(fx.repo),
    base: fx.ticket(), status: status(fx.repo),
    linked: existsSync(join(fx.tree, '.git')) ? { ticket: get(fx.tree, fx.path()), ...status(fx.tree) } : null,
  };
}

export function expectCloseText(before: string, after: string, reason: string, oldStatus: string, stage?: string) {
  const lines = after.split('\n');
  expect(lines.filter((line) => line === reason)).toHaveLength(1);
  const expected = before.replace(oldStatus, oldStatus.replace(/open|blocked|in_progress/, 'absorbed'))
    .replace(stage ?? /$^/, stage?.replace('tester', 'null') ?? '');
  expect(lines.filter((line) => line !== reason).join('\n')).toBe(expected);
}

export async function expectHistoryClean(fx: CloseFixture, since: string) {
  const out = await fx.spec('verify-history', '--since', since);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout).toMatch(/^history clean/);
}

export function hook(repo: string, shell: string, name = 'pre-commit') {
  writeFileSync(join(repo, '.git/hooks', name), '#!/bin/sh\n' + shell + '\n', { mode: 0o755 });
}

export const relativeRoot = (repo: string) => relative(repo, join(repo, 'spec'));
