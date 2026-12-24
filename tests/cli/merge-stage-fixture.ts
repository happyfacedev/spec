// PIP-060: throwaway chat-mini copies whose ticket branch and main clash, driven through `spec next` and
// `spec ticket advance`. The project's test and check commands are scripts outside the repo that log each run.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { git } from '../../src/io/git';
import { gitFixture, report, tempDir } from '../helpers';
import { configured, type Fx, type Out } from './model-lists-helpers';
import {
  JSON_ARGS, commit, config, delegate, g, invoke, mergeHead, next, pinnedLayout, read, taskBrief, ticket, ticketPath,
  tree, write, type WaitEntry,
} from './next-waits-fixture';
import { history, overlapTicket } from './overlap-fixture';
import { group } from './reviewer-diff-helpers';

export const TASK = 'TASK-101';
export const NEWER = 'TASK-102';
export const DONE = 'TASK-103';
export const LATER = 'TASK-104';
export const PROP = 'PROP-201';
export const ONE = 'src/one.ts';
export const OTHER = 'src/other.ts';
export const NAMES = 'src/names.ts';
export const INDEX = 'spec/index.md';
export const EXPORT = 'src/conversation/export.ts';
export const SET_ONE = 'spec/modules/settings/features/SET-001-enable-providers.md';
export const SET_TWO = 'spec/modules/settings/features/SET-002-manage-api-keys.md';
export const BOTH_LINES = 'ticket\nbase\n';

const MODELS = {
  'claude-code': { 'spec-writer': 'opus', 'spec-review': 'sonnet', tester: 'sonnet', implementer: 'sonnet', reviewer: 'haiku' },
};

export const taskTicket = (id = TASK, state: Parameters<typeof overlapTicket>[1] = {}) =>
  overlapTicket(id, { touches: ['CNV-001'], ...state });
/** A proposal whose spec stages are done: its next stage is the tester. */
export const propTicket = (state: Parameters<typeof overlapTicket>[1] = {}) =>
  overlapTicket(PROP, { touches: ['SET-002'], history: history(PROP, 'spec-writer', 'spec-review'), ...state });

interface ProjectOptions {
  tickets: Record<string, string>;
  files?: Record<string, string>;
  config?: Record<string, unknown>;
}

export function mergeProject(prefix: string, options: ProjectOptions) {
  const logs = tempDir(prefix + '-logs-');
  const testLog = join(logs, 'tests.log');
  const checkLog = join(logs, 'checks.log');
  const script = join(logs, 'tests.sh');
  // Fails while src/fail.mark is in the tree; tests/title.txt names the one test it reports.
  writeFileSync(script, [
    `echo run >> '${testLog}'`,
    "t='CNV-003/S1 Copy a message'",
    'if [ -f tests/title.txt ]; then t=$(cat tests/title.txt); fi',
    'if [ -f src/fail.mark ]; then s=failed; c=1; else s=passed; c=0; fi',
    `printf '{"testResults":[{"assertionResults":[{"title":"%s","status":"%s"}]}]}' "$t" "$s" > "$1"`,
    'exit $c', '',
  ].join('\n'));
  const fx = gitFixture(prefix, {
    setup(dir) {
      configured(MODELS, { only: Object.keys(options.tickets) })(dir);
      pinnedLayout(dir);
      config(dir, { testCommand: `sh '${script}' "{report}"`, checkCommands: [`echo checked >> '${checkLog}'`], ...options.config });
      for (const [id, text] of Object.entries(options.tickets)) write(dir, ticketPath(id), text);
      for (const [path, text] of Object.entries(options.files ?? {})) write(dir, path, text);
    },
  });
  const runs = (path: string): number => existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).length : 0;
  return { fx, testRuns: () => runs(testLog), checkRuns: () => runs(checkLog) };
}

/** The ticket's own worktree, outside the project folder. */
export const worktree = (fx: Fx, id: string): string => tree(fx, id, join(realpathSync(tempDir('merge-stage-tree-')), id));

export function work(dir: string, message: string, files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) write(dir, path, text);
  return commit(dir, message, ...Object.keys(files));
}

interface ClashOptions extends ProjectOptions {
  id: string;
  /** What the ticket's branch commits. */
  branch: Record<string, string>;
  /** What main commits afterwards. */
  base: Record<string, string>;
}

export function clash(prefix: string, options: ClashOptions) {
  const project = mergeProject(prefix, options);
  const wt = worktree(project.fx, options.id);
  const head = work(wt, options.id + ' work', options.branch);
  const tip = work(project.fx.repo, 'Main moves on', options.base);
  return { ...project, wt, head, tip };
}
export type Clash = ReturnType<typeof clash>;

export const oneFiles = { [ONE]: 'original\n', [OTHER]: 'original\n' };
export const branchOne = { [ONE]: 'ticket\n', [INDEX]: 'ticket\n' };
export const baseOne = { [ONE]: 'base\n', [INDEX]: 'base\n', [OTHER]: 'main only\n' };

/** TASK-101, ready for its first implementer stage, clashing with main in src/one.ts and the index. */
export const taskClash = (prefix: string, extra: Partial<ClashOptions> = {}) => clash(prefix, {
  id: TASK, tickets: { [TASK]: taskTicket() }, files: oneFiles, branch: branchOne, base: baseOne, ...extra,
});
/** PROP-201, ready for its first tester stage, with the same clash. */
export const propClash = (prefix: string, extra: Partial<ClashOptions> = {}) => clash(prefix, {
  id: PROP, tickets: { [PROP]: propTicket() }, files: oneFiles, branch: branchOne, base: baseOne, ...extra,
});

export const addedScenario = '### S3: Export a key\nGiven a key\nWhen the user exports it\nThen the key is written\n\n';

/** PROP-201 with its own spec scenario and code besides the clash. */
export function reviewedClash(prefix: string) {
  const project = mergeProject(prefix, { tickets: { [PROP]: propTicket({ changed: ['SET-002/S3'] }) }, files: oneFiles });
  const wt = worktree(project.fx, PROP);
  const spec = read(wt, SET_TWO).replace('## Rules', addedScenario + '## Rules');
  const head = work(wt, PROP + ' work', { ...branchOne, [SET_TWO]: spec, 'src/ticket-work.ts': 'ticket work\n' });
  const tip = work(project.fx.repo, 'Main moves on', baseOne);
  return { ...project, wt, head, tip };
}

const doneHistory = (hour: number) => [
  { at: `2026-10-28T${String(hour)}:00:00.000Z`, role: 'implementer' as const, result: 'done' as const, summary: 'Recorded stage', verdict: null, assumed: [], duration_s: 60 },
  { at: `2026-10-28T${String(hour + 1)}:00:00.000Z`, role: 'reviewer' as const, result: 'done' as const, summary: 'Recorded stage', verdict: 'approve' as const, assumed: [], duration_s: 60 },
];
export const exportLine = "join('\\n\\n')";

/** TASK-103 done and clashing with main in the export; TASK-104, started later, done and not clashing. */
export function doneClash(prefix: string) {
  const open = (id: string) => overlapTicket(id, { touches: ['CNV-003'] });
  const project = mergeProject(prefix, { tickets: { [DONE]: open(DONE), [LATER]: open(LATER) } });
  const { fx } = project;
  const finish = (id: string, hour: number, edit: (text: string) => string) => {
    const wt = worktree(fx, id);
    const source = read(wt, EXPORT);
    const edited = edit(source);
    expect(edited).not.toBe(source);
    const head = work(wt, id + ': done', {
      [EXPORT]: edited, [ticketPath(id)]: overlapTicket(id, { status: 'done', touches: ['CNV-003'], history: doneHistory(hour) }),
    });
    return { wt, head };
  };
  const first = finish(DONE, 10, (text) => text.replace(exportLine, "join('\\n---\\n')"));
  const later = finish(LATER, 12, (text) => '// The later ticket\n' + text);
  const main = read(fx.repo, EXPORT).replace(exportLine, "join('\\n\\n\\n')");
  const tip = work(fx.repo, 'Main moves on', { [EXPORT]: main });
  return { ...project, wt: first.wt, head: first.head, tip, later };
}

export const start = (fx: Fx, id: string, ...args: string[]) => next(fx.repo, id, '--harness', 'claude-code', ...args);
export const startStage = async (fx: Fx, id: string, role: string): Promise<WaitEntry> => delegate(await start(fx, id), id, role);

/** Report intake (PIP-018/S5): a refused report counts an attempt and leaves the stage running. */
export const advance = (fx: Fx, id: string, message: string) =>
  invoke(fx.repo, ['ticket', 'advance', id, '--report', '-', ...JSON_ARGS], { stdin: message });
export interface Recorded { next: string | null; status: string; problems: string[]; attempt?: number; stash?: string }
export async function accepted(fx: Fx, id: string, message: string): Promise<Recorded> {
  const out = await advance(fx, id, message);
  expect(out.code, out.stderr || out.stdout).toBe(0);
  const result = JSON.parse(out.stdout) as Recorded;
  expect(result.problems).toEqual([]);
  return result;
}
export function refusal(out: Out): Recorded & { text: string } {
  expect(out.code, out.stderr || out.stdout).toBe(1);
  const result = JSON.parse(out.stdout) as Recorded;
  return { ...result, text: result.problems.join('\n') };
}

export const implemented = (id: string, summary = 'Resolved the clash') =>
  report(`role: implementer\nticket: ${id}\nresult: done\nsummary: ${summary}`);
export const stopped = (id: string, role = 'implementer', extra = '') => report(
  `role: ${role}\nticket: ${id}\nresult: blocked\nsummary: The two sides contradict\nblockers: [{ text: The two sides contradict each other, cites: []${extra} }]`);
export const reviewed = (id: string, verdict: 'approve' | 'changes', mark = '') => report(
  `role: reviewer\nticket: ${id}\nresult: done\nsummary: Read the resolution\nverdict: ${verdict}`
  + (verdict === 'changes' ? `\nfindings: [{ cites: [SET-001/S1], text: "Keep both lines"${mark}, class: C9 }]` : ''));

export function resolve(wt: string, path: string, text: string): void {
  write(wt, path, text);
  g(wt, 'add', '--', path);
}
export const unmerged = (wt: string): string[] => g(wt, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
export const records = (wt: string, id: string) => ticket(wt, id)?.history ?? [];
export const revision = (dir: string, ref = 'HEAD'): string => g(dir, 'rev-parse', ref);
export const holds = (dir: string, ancestor: string): boolean => git(dir, ['merge-base', '--is-ancestor', ancestor, 'HEAD']).code === 0;
export const stashes = (dir: string): string => g(dir, 'stash', 'list');
/** The newest stash's copy of a path, tracked or new. */
export function stashed(dir: string, path: string): string {
  const tracked = git(dir, ['show', 'stash@{0}:' + path]);
  return tracked.code === 0 ? tracked.stdout : g(dir, 'show', 'stash@{0}^3:' + path) + '\n';
}
export const stashFiles = (dir: string): string[] => g(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').split('\n');

export const briefOf = (entry: WaitEntry): string => taskBrief(entry.task) ?? '';
export const groupNames = (brief: string): string[] => brief.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3));
export const conflictsOf = (brief: string): string => group(brief, 'Merge conflicts');

/** The state PIP-060/S10 leaves: the base merge in progress, one unmerged file and the reopened entry. */
export function expectMergeStage(s: { wt: string; head: string; tip: string }, id: string, paths: string[]): void {
  expect(ticket(s.wt, id)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  const last = records(s.wt, id).at(-1) as { conflicts?: string[] } | undefined;
  expect(last).toMatchObject({ role: 'implementer', result: 'reopened' });
  // No scenario sets an order for the paths.
  expect([...last?.conflicts ?? []].sort()).toEqual([...paths].sort());
  expect(mergeHead(s.wt)).toBe(s.tip);
  expect(unmerged(s.wt).sort()).toEqual([...paths].sort());
  expect(revision(s.wt)).toBe(s.head);
}

/** An answered question, as a person leaves it after a blocked stage. */
export async function answer(wt: string, id: string): Promise<void> {
  const question = ticket(wt, id)?.questions.at(-1);
  expect(question).toMatchObject({ kind: 'blocker', answer: null });
  const out = await invoke(wt, ['ticket', 'answer', id, question?.id ?? '', 'Keep both sides']);
  expect(out.code, out.stderr).toBe(0);
}

/** Runs `run` with a fake Git from before 2.38 first on PATH: it cannot rebuild an automatic merge. */
export async function withOldGit<T>(run: () => Promise<T>): Promise<T> {
  const dir = tempDir('old-git-');
  const original = process.env['PATH'] ?? '';
  const real = original.split(':').map((part) => join(part, 'git')).find((path) => existsSync(path));
  expect(real).toBeDefined();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'git'), [
    '#!/bin/sh',
    'for a in "$@"; do',
    '  case "$a" in',
    '    version|--version) echo "git version 2.37.0"; exit 0 ;;',
    '    --write-tree|--remerge-diff) echo "usage: git merge-tree <base-tree> <branch1> <branch2>" >&2; exit 129 ;;',
    '  esac',
    'done',
    `exec '${real ?? ''}' "$@"`, '',
  ].join('\n'), { mode: 0o755 });
  process.env['PATH'] = dir + ':' + original;
  try {
    return await run();
  } finally {
    process.env['PATH'] = original;
  }
}
