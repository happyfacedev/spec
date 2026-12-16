import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { parseTicket } from '../../src/core/parse/tickets';
import { git } from '../../src/io/git';
import { REPO, gitFixture, tempDir } from '../helpers';
import { configured, type Fx, type Next, type Out } from './model-lists-helpers';
import { testGitEnv } from '../git-environment';

export const TASK = 'TASK-101';
export const PROP = 'PROP-201';
export const SECOND = 'PROP-202';
export const JSON_ARGS = ['--format', 'json'];
export const MARKS = { unavailableModels: { opus: true, haiku: true } };
export const FEATURE = 'spec/modules/providers/features/PRV-009-fixture-branch.md';
export const FEATURE_TITLE = 'A feature committed only on the ticket branch';
export const SOURCES = ['src/one.ts', 'src/two words.ts'];
export const INDEX = 'spec/index.md';
export const ASSETS = 'src/generated/assets.ts';
export const OLD = 'src/generated/old.ts';

export type WaitEntry = Next & {
  branch?: string;
  missingModels?: string[];
  questions?: { id: string; text: string }[];
  reason?: { kind: string; tickets?: string[]; questions?: string[]; paths?: string[]; worktree?: string; commands?: string[]; generatedPaths?: string[]; models?: string[] };
};

export function write(dir: string, path: string, text: string): void {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export const read = (dir: string, path: string): string => readFileSync(join(dir, path), 'utf8');
export function replace(dir: string, path: string, pattern: string | RegExp, value: string): void {
  const before = read(dir, path);
  const after = before.replace(pattern, value);
  expect(after, path).not.toBe(before);
  write(dir, path, after);
}
export const ticketPath = (id: string) => 'tickets/' + id + '.md';
export const ticket = (dir: string, id: string) => parseTicket(ticketPath(id), read(dir, ticketPath(id))).ticket?.data;
export const blocker = (id: string) =>
  'questions: [{ id: ' + id + ', kind: blocker, text: Choose a behavior, default: null, cites: [], answer: null, raised_by: overseer }]';
export const historyEntry = (role: string, at: string, verdict = 'null') =>
  '  - { at: "' + at + '", role: ' + role + ', result: done, summary: recorded, verdict: ' + verdict + ', assumed: [] }';

export const models = {
  astro: { implementer: 'original-builder', reviewer: 'astro-reviewer' },
  'claude-code': { 'spec-writer': [{ model: 'opus' }, { model: 'haiku' }], 'spec-review': 'sonnet', implementer: 'sonnet', reviewer: 'haiku' },
};
export const fixture = (prefix: string, only: string[], tweak?: (dir: string) => void) =>
  gitFixture(prefix, { setup(dir) { configured(models, { only })(dir); tweak?.(dir); } });

export function config(dir: string, values: Record<string, unknown>): void {
  const path = 'spec/config.json';
  write(dir, path, JSON.stringify({ ...JSON.parse(read(dir, path)) as Record<string, unknown>, ...values }, null, 2) + '\n');
}

export function g(dir: string, ...args: string[]): string {
  const out = git(dir, args);
  expect(out.code, 'git ' + args.join(' ') + ': ' + out.stderr).toBe(0);
  return out.stdout.trimEnd();
}
export function commit(dir: string, message: string, ...paths: string[]): string {
  g(dir, 'add', '-A', '--', ...paths);
  g(dir, 'commit', '-qm', message);
  return g(dir, 'rev-parse', 'HEAD');
}
export function tree(fx: Fx, id: string, path = join(realpathSync(fx.repo) + '.worktrees', id)): string {
  mkdirSync(dirname(path), { recursive: true });
  g(fx.repo, 'worktree', 'add', '-b', 'ticket/' + id, path);
  return realpathSync(path);
}

export function invoke(cwd: string, argv: string[], options: { root?: string; now?: string; stdin?: string; env?: Record<string, string | undefined> } = {}): Promise<Out> {
  return run({
    argv: [...argv, '--root', options.root ?? join(cwd, 'spec')],
    env: options.env ?? {},
    cwd,
    scriptPath: undefined,
    stdin: () => Promise.resolve(options.stdin ?? ''),
    now: () => options.now ?? '2026-10-30T12:00:00.000Z',
  });
}
export const next = (cwd: string, id: string, ...args: string[]) => invoke(cwd, ['next', id, ...JSON_ARGS, ...args]);
export const entry = (out: Out): WaitEntry => JSON.parse(out.stdout) as WaitEntry;
export const entries = (out: Out): WaitEntry[] => JSON.parse(out.stdout) as WaitEntry[];
export function wait(out: Out, id: string, kind: string): WaitEntry {
  expect(out.code, out.stderr || out.stdout).toBe(1);
  const result = entry(out);
  expect(result).toMatchObject({ ticket: id, action: 'waiting', reason: { kind } });
  return result;
}
export function delegate(out: Out, id: string, role: string): WaitEntry {
  expect(out.code, out.stderr || out.stdout).toBe(0);
  const result = entry(out);
  expect(result).toMatchObject({ ticket: id, action: 'delegate', role });
  expect(result.task).toBeTypeOf('string');
  expect(result.advance).toBeTypeOf('string');
  expect(result).not.toHaveProperty('reason');
  return result;
}
// The stock fixture also tracks a legacy pointer. These tests use the pinned layout in every checkout.
export function pinnedLayout(dir: string): void {
  rmSync(join(dir, '.claude/skills/chat-spec/skill.json'));
}

export const taskBrief = (task: string | undefined): string | undefined =>
  task?.split('\n## Brief\n')[1]?.split('\n## Report block\n')[0]?.trim();

export async function liveBrief(wt: string, id: string, role: string): Promise<string> {
  const out = await invoke(wt, ['brief', role, id]);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout).toContain('## Ticket');
  return out.stdout.trim();
}

export function rebuiltRunning(out: Out, wt: string, id: string, role: string, model: string | null, brief: string): WaitEntry {
  const result = wait(out, id, 'running');
  const checkout = realpathSync(wt);
  const report = join(dirname(checkout), id + '-' + role + '-report.md');
  const reportArg = /\s/.test(report) ? quote(report) : report;
  const advance = '.spec/bin/spec ticket advance ' + id + ' --report-file ' + reportArg;
  expect(result).toMatchObject({
    reason: { kind: 'running', tickets: [id] },
    role, branch: g(wt, 'branch', '--show-current'), model, effort: null, advance,
  });
  expect(result.worktree).toBe(checkout);
  expect(taskBrief(result.task)).toBe(brief);
  expect(result.task).toContain('role: ' + role);
  expect(result.task).not.toContain(advance);
  return result;
}

export async function hook(fx: Fx, id: string) {
  const out = await invoke(fx.repo, ['hook', 'claude-code', 'before-agent'], { stdin: JSON.stringify({
    session_id: 'session-1', permission_mode: 'acceptEdits', cwd: fx.repo,
    transcript_path: join(fx.repo, '.git/session.jsonl'), hook_event_name: 'PreToolUse',
    tool_name: 'Agent', tool_input: { prompt: 'spec:' + id, subagent_type: 'general-purpose', description: 'drive' },
    tool_use_id: 'toolu_agent',
  }) });
  expect(out.code, out.stderr).toBe(0);
  const parsed = JSON.parse(out.stdout) as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string; updatedInput?: { prompt?: string } } };
  return { decision: parsed.hookSpecificOutput?.permissionDecision, reason: parsed.hookSpecificOutput?.permissionDecisionReason ?? '', prompt: parsed.hookSpecificOutput?.updatedInput?.prompt };
}

export function branchSpec(prefix: string) {
  const fx = fixture(prefix, [PROP], (dir) => {
    replace(dir, ticketPath(PROP), /^touches: .*$/m, 'touches: [PRV-009]');
    replace(dir, ticketPath(PROP), 'history: []', 'history:\n' + historyEntry('spec-writer', '2026-10-28T10:00:00.000Z'));
  });
  const wt = tree(fx, PROP);
  write(wt, FEATURE, [
    '---', 'id: PRV-009', 'title: ' + FEATURE_TITLE, 'module: providers', 'status: active', '---',
    '## Intent', 'A feature that is absent from the caller.', '',
    '## Behaviour', '### S1: Branch-specific behavior', 'Given a provider', 'When it answers',
    'Then the answer is returned (R1)', '', '## Rules', '- R1: The provider returns the answer.', '',
  ].join('\n'));
  commit(wt, 'Commit the branch feature', FEATURE);
  return { fx, wt };
}

export function overlap(prefix: string, earlierSecond = false) {
  const fx = fixture(prefix, [PROP, SECOND], (dir) => {
    for (const id of [PROP, SECOND]) replace(dir, ticketPath(id), /^touches: .*$/m, 'touches: [providers.ProviderId]');
    if (earlierSecond) {
      replace(dir, ticketPath(SECOND), 'changed: []', 'changed: []\nhistory:\n' + historyEntry('spec-writer', '2026-10-25T10:00:00.000Z'));
    }
  });
  return { fx, first: tree(fx, PROP), second: tree(fx, SECOND) };
}
export async function startOverlap(first: string): Promise<void> {
  const out = await invoke(first, ['ticket', 'start', PROP, 'spec-writer']);
  expect(out.code, out.stderr).toBe(0);
}

interface SyncOptions {
  base?: string;
  sources?: string[];
  index?: boolean;
  assets?: boolean;
  deleted?: boolean;
  rebuild?: 'recreate' | 'omit' | 'fail';
  pointer?: boolean;
  wave?: boolean;
}
export function syncFixture(prefix: string, options: SyncOptions = {}) {
  const base = options.base ?? 'main';
  const sources = options.sources ?? SOURCES;
  const paths = [...sources, ...(options.index ? [INDEX] : []), ...(options.assets ? [ASSETS] : []), ...(options.deleted ? [OLD] : [])].sort();
  const fx = fixture(prefix, options.wave ? [TASK, 'TASK-103'] : [TASK], (dir) => {
    config(dir, {
      baseBranch: base,
      ...(options.assets ? { generated: { globs: ['src/generated/**'], ...(options.rebuild ? { command: 'sh ./rebuild.sh' } : {}) } } : {}),
    });
    for (const path of paths) write(dir, path, 'original\n');
    if (options.rebuild) {
      const lines = [
        'set -eu',
        'test "$(pwd -P)" = "$(git rev-parse --show-toplevel)"',
        'test ! -e src/generated/old.ts',
        'grep -qx base src/generated/assets.ts',
        'test -n "$(git ls-files spec/index.md)"',
        'if grep -Eq "^(base|ticket)$" spec/index.md; then exit 2; fi',
        'cat src/one.ts > src/generated/assets.ts',
      ];
      if (options.rebuild === 'recreate') lines.push('cat "src/two words.ts" > src/generated/old.ts');
      if (options.rebuild === 'fail') lines.push('echo rebuild-failed >&2', 'exit 3');
      write(dir, 'rebuild.sh', lines.join('\n') + '\n');
    }
    if (options.pointer) {
      config(dir, { name: undefined });
      write(dir, 'spec/SKILL.md', '---\nname: spec\n---\nLegacy project pointer.\n');
      const fs = '.claude/skills/spec/';
      write(dir, fs + 'skill.json', '{"specRoot":"spec"}\n');
      mkdirSync(join(dir, fs, 'scripts'), { recursive: true });
      cpSync(join(REPO, 'plugin/scripts/spec'), join(dir, fs, 'scripts/spec'));
      rmSync(join(dir, '.spec/bin'), { recursive: true, force: true });
    }
  });
  if (base !== 'main') g(fx.repo, 'branch', '-m', base);
  const wt = tree(fx, TASK, join(realpathSync(fx.repo) + '.worktrees', 'chat trees', TASK));
  for (const path of paths) write(wt, path, 'ticket\n');
  const head = commit(wt, 'Ticket edits', ...paths);
  for (const path of paths) {
    if (path === OLD) rmSync(join(fx.repo, path));
    else write(fx.repo, path, 'base\n');
  }
  const tip = commit(fx.repo, 'Base edits', ...paths);
  return { fx, wt, head, tip, base, sources, paths };
}
export type SyncFixture = ReturnType<typeof syncFixture>;

export const quote = (arg: string): string => "'" + arg.replaceAll("'", "'\\''") + "'";
export const gitAt = (wt: string): string => 'git -C ' + quote(wt);
export const mergeCommand = ({ wt, base }: SyncFixture): string => gitAt(wt) + ' merge --no-ff --no-commit ' + quote('refs/heads/' + base);
export const addCommand = (wt: string, paths: string[]): string => gitAt(wt) + ' --literal-pathspecs add -A -- ' + paths.map(quote).join(' ');
export const commitCommand = ({ wt, base }: SyncFixture): string => gitAt(wt) + ' commit -m ' + quote(TASK + ': sync with ' + base) + ' -m ' + quote('Spec-Ticket: ' + TASK);
export const retryCommand = (restart = false): string => '.spec/bin/spec next ' + TASK + (restart ? ' --restart' : '');
export const buildCommand = (wt: string, launcher = '.spec/bin/spec'): string => launcher + ' --root ' + quote(join(wt, 'spec')) + ' build';
export const restoreCommand = (wt: string, path: string): string => gitAt(wt) + " --literal-pathspecs restore --source='MERGE_HEAD' --staged --worktree -- " + quote(path);
export const removeCommand = (wt: string, path: string): string => gitAt(wt) + ' --literal-pathspecs rm -- ' + quote(path);

export function inOrder(items: string[], expected: string[]): void {
  let from = 0;
  for (const item of expected) {
    const position = items.indexOf(item, from);
    expect(position, 'missing or out of order: ' + item + '\n' + items.join('\n')).toBeGreaterThanOrEqual(from);
    from = position + 1;
  }
}
export const shell = (cwd: string, command: string) => spawnSync('/bin/sh', ['-ec', command], { env: testGitEnv(), cwd, encoding: 'utf8' });
export function shellOk(cwd: string, command: string): void {
  const out = shell(cwd, command);
  expect(out.status, command + '\n' + out.stderr).toBe(0);
}
export function printedGitArgs(command: string): string[] {
  const stdout = execFileSync('/bin/sh', ['-c', 'git() { printf "%s\\000" "$@"; }\n' + command], { env: testGitEnv(), encoding: 'utf8' });
  return stdout.split('\0').slice(0, -1);
}
export function manualMerge(s: SyncFixture, resolve = true): string | undefined {
  const out = shell(s.fx.repo, mergeCommand(s));
  expect(out.status, out.stderr).toBe(1);
  if (!resolve) return undefined;
  resolveSources(s);
  shellOk(s.fx.repo, addCommand(s.wt, s.sources));
  shellOk(s.fx.repo, commitCommand(s));
  return g(s.wt, 'rev-parse', 'HEAD');
}
export function resolveSources(s: SyncFixture): void {
  for (const path of s.sources) write(s.wt, path, 'resolved ' + path + '\n');
}

export function noStage(dir: string, id: string): void {
  expect(ticket(dir, id)).toMatchObject({ status: 'open', stage: null });
}
export const mergeHead = (dir: string): string | null => {
  const out = git(dir, ['rev-parse', '--verify', 'MERGE_HEAD']);
  return out.code === 0 ? out.stdout.trim() : null;
};
export function treeState(dir: string, paths: string[]) {
  return {
    head: g(dir, 'rev-parse', 'HEAD'),
    merge: mergeHead(dir),
    index: g(dir, 'ls-files', '--stage'),
    status: g(dir, 'status', '--porcelain'),
    stash: g(dir, 'stash', 'list', '--format=%H %s'),
    files: paths.map((p) => existsSync(join(dir, p)) ? read(dir, p) : null),
  };
}
export const outsideTree = () => realpathSync(tempDir('next-waits-path-'));
