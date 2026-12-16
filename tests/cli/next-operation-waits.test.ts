import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as gitModule from '../../src/io/git';
import { loadReport, saveReport } from '../../src/io/report-store';
import { stageRecordPath } from './model-lists-helpers';
import {
  TASK, commit, delegate, entry, fixture, g, invoke, next, outsideTree, pinnedLayout, quote, read,
  retryCommand, ticket, ticketPath, tree, treeState, wait, write,
} from './next-waits-fixture';

const CONFLICT = "src/owner's café.ts";
const STAGE_EDIT = 'src/stage.ts';
const OPERATIONS = ['rebase --merge', 'rebase --apply', 'cherry-pick', 'revert', 'am'] as const;
type Operation = typeof OPERATIONS[number];
const TIMEOUT = 180_000;

async function checkout(prefix: string, running: boolean) {
  const fx = fixture(prefix, [TASK], (dir) => {
    pinnedLayout(dir);
    write(dir, CONFLICT, 'original\n');
    write(dir, STAGE_EDIT, 'before stage edit\n');
  });
  const wt = tree(fx, TASK, join(realpathSync(fx.repo) + '.worktrees', "owner's worktrees", TASK));
  if (running) {
    delegate(await next(fx.repo, TASK), TASK, 'implementer');
    // A real rebase requires a clean checkout before it starts.
    if (g(wt, 'status', '--porcelain', '--', ticketPath(TASK)) !== '') commit(wt, 'Record the running stage', ticketPath(TASK));
    saveReport(wt, TASK, 'Keep this report while waiting');
  }
  expect(ticket(wt, TASK)).toMatchObject(running
    ? { status: 'in_progress', stage: 'implementer', questions: [] }
    : { status: 'open', stage: null, questions: [] });
  expect(existsSync(stageRecordPath(fx, TASK))).toBe(running);
  return { fx, wt };
}

function resolveConflict(wt: string): void {
  write(wt, CONFLICT, 'resolved\n');
  g(wt, '--literal-pathspecs', 'add', '--', CONFLICT);
  expect(g(wt, 'diff', '--name-only', '--diff-filter=U', '-z')).toBe('');
}

async function stopped(operation: Operation, restart: boolean) {
  const { fx, wt } = await checkout('next-stopped-' + operation.replace(' --', '-'), restart);
  const rebase = operation === 'rebase --merge' || operation === 'rebase --apply';
  const gitDir = g(wt, 'rev-parse', '--absolute-git-dir');
  let marker: string;
  let args: string[];
  if (operation === 'revert') {
    write(wt, CONFLICT, 'to be reverted\n');
    const reverted = commit(wt, 'Change original', CONFLICT);
    write(wt, CONFLICT, 'local\n');
    commit(wt, 'Change the same line again', CONFLICT);
    args = ['revert', '--no-edit', reverted];
    marker = 'REVERT_HEAD';
  } else {
    write(wt, CONFLICT, 'local\n');
    commit(wt, 'Ticket change', CONFLICT);
    write(fx.repo, CONFLICT, 'incoming\n');
    const incoming = commit(fx.repo, 'Conflicting change', CONFLICT);
    if (rebase) {
      args = ['rebase', operation === 'rebase --merge' ? '--merge' : '--apply', 'refs/heads/main'];
      marker = operation === 'rebase --merge' ? 'rebase-merge' : 'rebase-apply';
    } else if (operation === 'cherry-pick') {
      args = ['cherry-pick', incoming];
      marker = 'CHERRY_PICK_HEAD';
    } else {
      const patch = g(fx.repo, 'format-patch', '-1', '--output-directory', outsideTree(), incoming);
      args = ['am', '--3way', patch];
      marker = 'rebase-apply';
    }
  }

  const result = gitModule.git(wt, args);
  expect(result.code, result.stdout + result.stderr).not.toBe(0);
  expect(g(wt, 'diff', '--name-only', '--diff-filter=U', '-z'), result.stdout + result.stderr).toBe(CONFLICT + '\0');
  if (rebase) {
    expect(g(wt, 'branch', '--show-current')).toBe('');
    expect(read(gitDir, marker + '/head-name').trim()).toBe('refs/heads/ticket/' + TASK);
  }
  if (operation === 'am') expect(existsSync(join(gitDir, marker, 'applying'))).toBe(true);
  expect(existsSync(join(gitDir, marker))).toBe(true);
  write(wt, STAGE_EDIT, 'uncommitted stage edit\n');
  return { fx, wt, gitDir, marker, command: rebase ? 'rebase' : operation };
}

type OperationSnapshot = Omit<Awaited<ReturnType<typeof stopped>>, 'command'>;

function snapshot({ fx, wt, gitDir, marker }: OperationSnapshot) {
  const directory = marker.startsWith('rebase-');
  const operation = !existsSync(join(gitDir, marker)) ? null : directory
    ? Object.fromEntries(readdirSync(join(gitDir, marker), { withFileTypes: true })
      .filter((file) => file.isFile()).map((file) => [file.name, read(gitDir, join(marker, file.name))]))
    : read(gitDir, marker);
  const record = stageRecordPath(fx, TASK);
  return {
    ...treeState(wt, [CONFLICT, STAGE_EDIT, ticketPath(TASK)]),
    branch: g(wt, 'branch', '--show-current'),
    ticketTip: g(wt, 'rev-parse', 'refs/heads/ticket/' + TASK),
    operation,
    ticketOnBase: read(fx.repo, ticketPath(TASK)),
    startRecord: existsSync(record) ? readFileSync(record, 'utf8') : null,
    report: loadReport(wt, TASK),
  };
}

// A stash pushed and restored by the same request would not show up in the final stash list.
async function observeStash(request: () => ReturnType<typeof next>) {
  const git = vi.spyOn(gitModule, 'git');
  try {
    const out = await request();
    const stashes = git.mock.calls.map(([, args]) => args).filter(([command, subcommand]) =>
      command === 'stash' && (subcommand === undefined || /^(push|save|create|store|apply|pop|drop|clear)$/.test(subcommand)));
    return { out, stashes };
  } finally {
    git.mockRestore();
  }
}

function textCommands(stdout: string): string[] {
  return stdout.split('\n').map((line) => line.trim().replace(/^(?:[-*]|\d+\.)\s+/, '').replace(/^`|`$/g, ''))
    .filter((line) => /^(?:git -C |\.spec\/bin\/spec next )/.test(line));
}

async function checkFailure() {
  const s = await stopped('cherry-pick', true);
  resolveConflict(s.wt);
  const before = snapshot(s);
  // Only the linked worktree's index is unreadable: Git can still discover the checkout and ticket.
  const index = join(s.gitDir, 'index');
  const original = readFileSync(index);
  const corrupt = Buffer.from('not a Git index\n');
  writeFileSync(index, corrupt);
  try {
    expect(gitModule.git(s.wt, ['diff', '--name-only', '--diff-filter=U', '-z']).code).not.toBe(0);
    const { out, stashes } = await observeStash(() => next(s.fx.repo, TASK, '--restart'));
    expect.soft(out.code).not.toBe(0);
    const error = entry(out);
    expect.soft(error).toMatchObject({ ticket: TASK, action: 'error' });
    expect.soft(error.reason).toBeUndefined();
    expect.soft(error.task).toBeUndefined();
    expect.soft(stashes).toEqual([]);
    expect.soft(readFileSync(index)).toEqual(corrupt);
  } finally {
    writeFileSync(index, original);
  }
  expect.soft(snapshot(s)).toEqual(before);
}

async function checkWaits(restart: boolean): Promise<void> {
  const flags = restart ? ['--restart'] : [];
  for (const operation of OPERATIONS) {
    const s = await stopped(operation, restart);
    const recovery = ['continue', 'abort'].map((choice) => `git -C ${quote(s.wt)} ${s.command} --${choice}`);
    const commands = [...recovery, retryCommand(restart)];
    for (const resolved of [false, true]) {
      if (resolved) resolveConflict(s.wt);
      const paths = resolved ? [] : [CONFLICT];
      const label = operation + (resolved ? ', staged' : ', unmerged');
      const before = snapshot(s);
      const { out: json, stashes } = await observeStash(() => next(s.fx.repo, TASK, ...flags));
      const result = entry(json);
      expect.soft(json.code, label + ': JSON exit').toBe(1);
      expect.soft(result, label + ': JSON wait').toMatchObject({
        ticket: TASK, action: 'waiting', reason: { kind: 'sync-conflict', paths, worktree: s.wt, commands },
      });
      for (const member of ['task', 'advance', 'questions']) expect.soft(result, label).not.toHaveProperty(member);
      expect.soft(result.reason?.questions, label).toBeUndefined();
      expect.soft(stashes, label + ': JSON stash activity').toEqual([]);
      expect.soft(snapshot(s), label + ': state after JSON').toEqual(before);

      const { out: text, stashes: textStashes } = await observeStash(() => invoke(s.fx.repo, ['next', TASK, ...flags]));
      expect.soft(text.code, label + ': text exit').toBe(1);
      expect.soft(textCommands(text.stdout), label + ': text commands').toEqual(commands);
      const guidance = commands.reduce((output, command) => output.replaceAll(command, ''), text.stdout);
      for (const part of ['sync-conflict', s.wt, ...paths]) expect.soft(guidance, label).toContain(part);
      expect.soft(guidance, label + ': choice of recovery').toMatch(/\b(?:or|alternativ(?:e|ely|es)|either|instead|choose)\b/i);
      expect.soft(guidance, label + ': retry location').toMatch(/\bproject root\b/i);
      expect.soft(textStashes, label + ': text stash activity').toEqual([]);
      expect.soft(snapshot(s), label + ': state after text').toEqual(before);
    }
  }
}

it('CLI-009/S19 A fully staged manual merge prints commit then restart', async () => {
  const { fx, wt } = await checkout('next-staged-manual-merge', true);
  write(wt, CONFLICT, 'local\n');
  commit(wt, 'Ticket change', CONFLICT);
  write(fx.repo, CONFLICT, 'incoming\n');
  commit(fx.repo, 'Base change', CONFLICT);
  write(wt, STAGE_EDIT, 'uncommitted stage edit\n');
  wait(await next(fx.repo, TASK, '--restart'), TASK, 'sync-conflict');
  expect(g(wt, 'stash', 'list')).toContain('TASK-101 implementer: blocked');

  expect(gitModule.git(wt, ['merge', '--no-ff', '--no-commit', 'refs/heads/main']).code).toBe(1);
  expect(g(wt, 'diff', '--name-only', '--diff-filter=U', '-z')).toBe(CONFLICT + '\0');
  resolveConflict(wt);

  const commands = [
    `git -C ${quote(wt)} commit -m 'TASK-101: sync with main' -m 'Spec-Ticket: TASK-101'`,
    '.spec/bin/spec next TASK-101 --restart',
  ];
  expect(wait(await next(fx.repo, TASK, '--restart'), TASK, 'sync-conflict').reason?.commands).toEqual(commands);
  const text = await invoke(fx.repo, ['next', TASK, '--restart']);
  expect(text.code).toBe(1);
  expect(textCommands(text.stdout)).toEqual(commands);
}, TIMEOUT);

it('CLI-009/S20 Restart waits for a stopped rebase, cherry-pick, revert or am', async () => {
  await checkFailure();
  await checkWaits(true);
}, TIMEOUT);

it('CLI-009/S20 Unreadable rebase state fails closed for next and restart', async () => {
  for (const flags of [[], ['--restart']]) {
    const s = await stopped('rebase --merge', flags.length > 0);
    resolveConflict(s.wt);
    // Keep the index readable so a later unmerged-path check cannot mask this failure.
    const headName = 'rebase-merge/head-name';
    write(s.gitDir, headName, 'not a Git branch ref\n');
    const before = snapshot(s);
    const worktrees = g(s.fx.repo, 'worktree', 'list', '--porcelain', '-z');

    const label = ['next', ...flags].join(' ');
    const { out, stashes } = await observeStash(() => next(s.fx.repo, TASK, ...flags));
    const error = entry(out);
    expect.soft(out.code, label).not.toBe(0);
    expect.soft(error, label).toMatchObject({ ticket: TASK, action: 'error' });
    expect.soft(error, label).not.toHaveProperty('reason');
    expect.soft(error, label).not.toHaveProperty('task');
    expect.soft(error.blockers?.map(({ text }) => text).join('\n'), label).toContain(headName);
    expect.soft(stashes, label).toEqual([]);
    expect.soft(snapshot(s), label).toEqual(before);
    expect.soft(g(s.fx.repo, 'worktree', 'list', '--porcelain', '-z'), label).toBe(worktrees);
  }
}, TIMEOUT);

it.each([
  { command: 'next --restart', running: true, flags: ['--restart'] },
  { command: 'next', running: false, flags: [] },
])('CLI-009/S20 $command refuses malformed rebase state in an attached worktree', async ({ command, running, flags }) => {
  const { fx, wt } = await checkout('next-attached-rebase-state', running);
  expect(g(wt, 'symbolic-ref', 'HEAD')).toBe('refs/heads/ticket/' + TASK);
  const gitDir = g(wt, 'rev-parse', '--absolute-git-dir');
  const marker = 'rebase-merge';
  const headName = marker + '/head-name';
  // Leave HEAD attached so worktree discovery does not read the broken marker before manualSync.
  write(gitDir, headName, 'not a Git branch ref\n');
  write(wt, STAGE_EDIT, 'uncommitted stage edit\n');
  expect(g(wt, 'diff', '--name-only', '--', STAGE_EDIT)).toBe(STAGE_EDIT);
  const state = { fx, wt, gitDir, marker };
  const before = snapshot(state);

  if (running) {
    // An ordinary request on the same running stage is only a lookup.
    const lookup = await observeStash(() => next(fx.repo, TASK));
    expect(wait(lookup.out, TASK, 'running').role).toBe('implementer');
    expect(lookup.stashes).toEqual([]);
    expect(snapshot(state)).toEqual(before);
  }

  const { out, stashes } = await observeStash(() => next(fx.repo, TASK, ...flags));
  const result = entry(out);
  expect.soft(out.code, command).not.toBe(0);
  expect.soft(result, command).toMatchObject({ ticket: TASK, action: 'error' });
  expect.soft(result, command).not.toHaveProperty('reason');
  expect.soft(result, command).not.toHaveProperty('task');
  expect.soft(result.blockers?.map(({ text }) => text).join('\n'), command).toContain(headName);
  expect.soft(stashes, command).toEqual([]);
  expect.soft(snapshot(state), command).toEqual(before);
}, TIMEOUT);

it('CLI-009/S21 An ordinary next waits for the same stopped Git operations', async () => {
  await checkWaits(false);
}, TIMEOUT);

it('CLI-007/S10 Restart a stage after its delegate stops — staged resolutions stay in the index', async () => {
  for (const operation of ['rebase --merge', 'cherry-pick', 'revert'] as const) {
    const s = await stopped(operation, true);
    resolveConflict(s.wt);
    const before = snapshot(s);
    expect(g(s.wt, 'show', ':' + CONFLICT)).toBe('resolved');
    const { out, stashes } = await observeStash(() => next(s.fx.repo, TASK, '--restart'));
    expect.soft(out.code, operation).toBe(1);
    expect.soft(entry(out), operation).toMatchObject({ action: 'waiting', reason: { kind: 'sync-conflict', paths: [] } });
    expect.soft(entry(out), operation).not.toHaveProperty('task');
    expect.soft(stashes, operation).toEqual([]);
    expect.soft(snapshot(s), operation).toEqual(before);
  }
}, TIMEOUT);
