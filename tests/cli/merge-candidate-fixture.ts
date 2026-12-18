import { spawn, spawnSync, type SpawnSyncOptionsWithStringEncoding, type SpawnSyncReturns } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { afterEach, expect, vi } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import { FIXTURE, REPO, gitFixture, tempDir, trackChild } from '../helpers';
import { cli, config, put, quote } from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';

export const FIRST = 'TASK-101';
export const SECOND = 'TASK-102';
export const DRAFT = 'restores a draft';
export const APP = 'src/app.ts';
export const PLAN = 'docs/plan.md';
export const GENERATED = 'src/generated/assets.ts';
export const LIMIT = 120_000;
export const branch = (id = FIRST) => 'ticket/' + id;
export const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');
export const gitAt = (cwd: string, ...args: string[]) => spawnSync('git', args, { env: testGitEnv(), cwd, encoding: 'utf8' });
export function g(cwd: string, ...args: string[]) {
  const out = gitAt(cwd, ...args);
  expect(out.status, `git ${args.join(' ')}: ${out.stderr}`).toBe(0);
  return out.stdout.trimEnd();
}

function ticketPath(id: string) {
  return `tickets/${id}.md`;
}

// These fixtures know whether the ticket is checked out or only has a branch tip.
export function mergeTicketText(repo: string, id: string, worktree?: string) {
  const file = ticketPath(id);
  return worktree === undefined ? g(repo, 'show', `${branch(id)}:${file}`) : read(worktree, file);
}

export function readMergeTicket(repo: string, id: string, worktree?: string) {
  const { ticket, findings } = parseTicket(ticketPath(id), mergeTicketText(repo, id, worktree));
  if (!ticket) throw new Error(`Fixture ticket ${id} did not parse: ${JSON.stringify(findings)}`);
  return ticket.data;
}

const ticket = (id: string) => `---
id: ${id}
type: task
title: Restore drafts
status: open
stage: null
touches: [CNV-003]
questions: []
history: []
---
Maintain drafts.
`;

export function project(opts: {
  nested?: string;
  configure?: (cfg: Record<string, unknown>, f: { scratch: string; tests: string }) => void;
  setup?: (root: string) => void;
} = {}) {
  const scratch = realpathSync(tempDir('spec-candidate-state-'));
  const nested = opts.nested ?? '';
  const fixture = nested ? tempDir('spec-nested-input-') : undefined;
  if (fixture) cpSync(FIXTURE, join(fixture, nested), { recursive: true,
    filter: (name) => !/(?:^|\/)(?:\.git|node_modules|\.dart_tool)(?:\/|$)/.test(name) });
  const runner = join(scratch, 'gate.cjs');
  writeFileSync(runner, `
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');
const [state, label, report, filter] = process.argv.slice(2);
const status = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const root = fs.readFileSync(join(state, 'base-root'), 'utf8');
const number = fs.readdirSync(state).filter((name) => /^event-[0-9]+$/.test(name)).length + 1;
const [head, parents, message] = git('show', '-s', '--format=%H%x00%P%x00%B', 'HEAD').split('\\0');
const snapshot = {
  label, cwd: fs.realpathSync(process.cwd()), head, main: git('rev-parse', 'main').trim(), parents,
  trailers: message.trim().split('\\n').filter((s) => s.startsWith('Spec-Ticket:')),
  app: status('src/app.ts'), baseApp: status(join(root, 'src/app.ts')), plan: status('docs/plan.md'),
  generated: status('src/generated/assets.ts'), pin: status('base-change.md'), dependency: status('node_modules/dependency.txt'),
  mainRoot: process.env.SPEC_MAIN_ROOT, ticket: process.env.SPEC_TICKET, timeoutMs: process.env.SPEC_TEST_TIMEOUT_MS, filter,
  checkBase: process.env.SPEC_CHECK_BASE,
  workers: process.env.SPEC_TEST_MAX_WORKERS,
};
const event = join(state, 'event-' + number);
fs.writeFileSync(event + '.tmp', JSON.stringify(snapshot));
fs.renameSync(event + '.tmp', event);
const action = join(state, 'action-' + number + '.sh');
if (fs.existsSync(action)) execFileSync('/bin/sh', [action, root], { stdio: 'inherit' });
if (label.startsWith('tests') || fs.existsSync(join(state, 'hold-' + number))) {
  const start = Date.now();
  const timer = setInterval(() => {
    if (fs.existsSync(join(state, 'hold-' + number)) && Date.now() - start < 90000) return;
    clearInterval(timer);
    if (!label.startsWith('tests')) return;
    const raw = status(join(state, 'report-' + number));
    const result = status(join(state, 'result-' + number)) || 'pass';
    if (raw !== null) fs.writeFileSync(report, raw);
    else fs.writeFileSync(report, JSON.stringify({
      testResults: [{ assertionResults: result === 'unnamed' ? [] : [{
        title: result === 'pass' ? 'suite passed' : result, status: result === 'pass' ? 'passed' : 'failed'
      }] }]
    }));
    process.exitCode = result === 'pass' ? 0 : 1;
  }, 20);
}
`);
  const command = (label: string) => `${quote(process.execPath)} ${quote(runner)} ${quote(scratch)} ${label}`;
  const tests = `${command('tests')} "{report}" "{filter}"`;
  const fx = gitFixture('spec-candidate', {
    ...(fixture ? { fixture } : {}),
    setup(repo) {
      const root = join(repo, nested);
      config(root, (cfg) => {
        cfg.testCommand = tests;
        opts.configure?.(cfg, { scratch, tests });
      });
      put(root, APP, 'base app\n');
      for (const id of [FIRST, SECOND]) put(root, `tickets/${id}.md`, ticket(id));
      opts.setup?.(root);
    },
  });
  const repo = realpathSync(fx.repo);
  const root = join(repo, nested);
  const trees = () => {
    const cfg = JSON.parse(read(root, 'spec/config.json')) as { worktrees?: string };
    return cfg.worktrees ? join(root, cfg.worktrees) : repo + '.worktrees';
  };
  writeFileSync(join(scratch, 'base-root'), root);
  return { repo, root, nested, scratch, trees, command, tests, lock: join(repo, '.git/spec/merge.lock'),
    spec: (args: string[], options: { cwd?: string; specRoot?: string; env?: NodeJS.ProcessEnv; stderr?: (s: string) => void } = {}) =>
      cli(options.cwd ?? root, options.specRoot ?? join(root, 'spec'), '', args, options.env, options.stderr),
    write: (file: string, body: string) => { put(root, file, body); },
    state: (file: string, body = '') => { put(scratch, file, body); },
    events: () => readdirSync(scratch).filter((f) => /^event-\d+$/.test(f))
      .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6))).map((f) => JSON.parse(read(scratch, f)) as GateEvent),
  };
}
interface GateEvent {
  label: string; cwd: string; head: string; main: string; parents: string; trailers: string[];
  app: string | null; baseApp: string | null; plan: string | null; generated: string | null;
  pin: string | null; dependency: string | null; mainRoot?: string; ticket?: string; filter?: string; timeoutMs?: string;
  checkBase?: string;
  workers?: string;
}
export type Project = ReturnType<typeof project>;

export function finish(f: Project, id = FIRST, edit: () => void = () => { f.write(APP, 'ticket app\n'); }) {
  g(f.repo, 'checkout', '-qb', branch(id));
  f.write(`tickets/${id}.md`, ticket(id).replace('status: open', 'status: done'));
  edit();
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', `${id}: work\n\nSpec-Ticket: ${id}`);
  const tip = g(f.repo, 'rev-parse', 'HEAD');
  g(f.repo, 'checkout', '-q', 'main');
  return tip;
}
export function otherCommit(f: Project, contents: string, message = 'someone else') {
  f.write('base-change.md', contents);
  g(f.repo, 'add', '--', relative(f.repo, join(f.root, 'base-change.md')));
  g(f.repo, 'commit', '-qm', message);
  return main(f);
}
export const main = (f: Project) => g(f.repo, 'rev-parse', 'refs/heads/main');
export const checkout = (f: Project) => g(f.repo, 'rev-parse', 'HEAD');
export const merge = (f: Project, id = FIRST, ...flags: string[]) => f.spec(['merge', id, ...flags]);
export const scratchRef = (id: string, pid: number) => `refs/spec/merge/${id}/${pid}`;
export const scratchTree = (f: Project, id: string, pid: number) => join(f.trees(), `.spec-merge-${id}-${pid}`);
export function abandonedCandidate(f: Project, id: string, pid: number, base: string) {
  const tree = scratchTree(f, id, pid);
  const ref = scratchRef(id, pid);
  g(f.repo, 'worktree', 'add', '-q', '--detach', tree, base);
  g(tree, 'merge', '-q', '--no-ff', '-m', `Merge ${branch(id)}: Restore drafts\n\nSpec-Ticket: ${id}`, branch(id));
  const tip = g(tree, 'rev-parse', 'HEAD');
  g(f.repo, 'update-ref', ref, tip);
  return { tree, ref, tip };
}
export function ticketTree(f: Project, id = FIRST) {
  const path = join(f.trees(), id);
  g(f.repo, 'worktree', 'add', '-q', path, branch(id));
  return path;
}
export function noCandidate(f: Project) {
  expect(g(f.repo, 'for-each-ref', '--format=%(refname)', 'refs/spec/merge/')).toBe('');
  const registered = g(f.repo, 'worktree', 'list', '--porcelain');
  expect(registered).not.toContain('/.spec-merge-');
  expect(existsSync(f.trees()) ? readdirSync(f.trees()).filter((name) => name.startsWith('.spec-merge-')) : []).toEqual([]);
}
export function reject(f: Project, out: Awaited<ReturnType<typeof merge>>, reason: string, tip: string, id = FIRST) {
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toBe(`${id}: not merged, ${reason}\n`);
  expect(main(f)).toBe(tip);
  noCandidate(f);
}

export async function until<T>(probe: () => T | undefined, ended: Promise<unknown>, detail: string): Promise<T> {
  const finished = new AbortController();
  const outcome = await Promise.race([
    ended.then((result) => ({ result }), (error: unknown) => ({ result: error })),
    (async () => {
      for (let poll = 0; poll < 3000 && !finished.signal.aborted; poll++) {
        const value = probe();
        if (value !== undefined) return { value };
        await pause(20);
      }
      return { result: 'timed out waiting for fixture' };
    })(),
  ]);
  finished.abort();
  expect(outcome, detail).toHaveProperty('value');
  return (outcome as { value: T }).value;
}

export function startCli(f: Project, args: string[], cwd = f.root) {
  // Start Node directly, so the PID in the lock is also the PID the test signals.
  const child = trackChild(spawn(process.execPath, ['--import', join(REPO, 'node_modules/tsx/dist/loader.mjs'),
    join(REPO, 'src/cli/main.ts'), ...args, '--root', join(f.root, 'spec')], { env: testGitEnv(), cwd, stdio: ['ignore', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (c: Buffer) => { stdout += c.toString(); });
  child.stderr.on('data', (c: Buffer) => { stderr += c.toString(); });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    child.once('close', (code) => { resolve({ code, stdout, stderr }); });
  });
  return { child, done, stderr: () => stderr };
}

type GitCall = {
  args: readonly string[];
  options: SpawnSyncOptionsWithStringEncoding;
  invoke: () => SpawnSyncReturns<string>;
};
/** Interpose only at Git's process boundary; all substantive checkout/ref changes use real Git. */
export function interceptGit(hook: (call: GitCall) => SpawnSyncReturns<string> | undefined) {
  const builtin = process.getBuiltinModule.bind(process);
  const patched = (id: string): unknown => {
    const actual = builtin(id as 'node:child_process');
    if (id !== 'node:child_process' && id !== 'child_process') return actual;
    return { ...actual, spawnSync(command: string, args: readonly string[], options: SpawnSyncOptionsWithStringEncoding) {
      const invoke = () => actual.spawnSync(command, args, options);
      return (command === 'git' ? hook({ args, options, invoke }) : undefined) ?? invoke();
    } };
  };
  return vi.spyOn(process, 'getBuiltinModule').mockImplementation(patched as typeof process.getBuiltinModule);
}
export const publishing = (args: readonly string[]) => args.includes('merge') && args.includes('--ff-only');
export const at = (options: { cwd?: string | URL }, dir: string) =>
  typeof options.cwd === 'string' && existsSync(options.cwd) && realpathSync(options.cwd) === dir;
export function fakeLock(f: Project, pid: number, token = '') {
  mkdirSync(dirname(f.lock), { recursive: true });
  writeFileSync(f.lock, `${pid}${token ? ' ' + token : ''}\n`);
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
