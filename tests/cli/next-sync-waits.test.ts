import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { git } from '../../src/io/git';
import { bumpReportRefusal, loadReport, loadReportRefusals, saveReport } from '../../src/io/report-store';
import { stageRecordPath } from './model-lists-helpers';
import {
  ASSETS, INDEX, JSON_ARGS, OLD, PROP, SECOND, SOURCES, TASK, addCommand, blocker, buildCommand, commit, commitCommand,
  delegate, entries, g, hook, inOrder, invoke, manualMerge, mergeCommand, mergeHead, next, noStage, outsideTree,
  printedGitArgs, quote, read, removeCommand, replace, resolveSources, restoreCommand, retryCommand, shell, shellOk,
  syncFixture, ticket, ticketPath, treeState, wait, write, type SyncFixture, type WaitEntry,
} from './next-waits-fixture';
import { CONTRACT, history, overlapRepo } from './overlap-fixture';
import { ALP2, AMBIGUOUS, RIGHT, assertCleanMerge, collision } from './sync-renumber-fixture';

const TIMEOUT = 180_000;
const printed = (result: WaitEntry): string[] => {
  expect(result.reason?.commands).toBeInstanceOf(Array);
  return result.reason?.commands ?? [];
};
function syncResult(result: WaitEntry, s: SyncFixture, generated?: string[]): void {
  const reason = result.reason;
  expect(result).toMatchObject({ action: 'waiting', reason: { kind: 'sync-conflict', worktree: s.wt } });
  expect([...reason?.paths ?? []].sort()).toEqual(s.paths);
  if (generated === undefined) expect(reason).not.toHaveProperty('generatedPaths');
  else expect([...reason?.generatedPaths ?? []].sort()).toEqual([...generated].sort());
}

it('CLI-009/S8 A sync conflict gives the exact steps to resume in the right worktree', async () => {
  const s = syncFixture('next-sync-recovery');
  const { fx, wt, head, paths, sources } = s;
  const before = treeState(wt, [...paths, ticketPath(TASK)]);
  const metadata = ticket(wt, TASK);
  const expected = [mergeCommand(s), addCommand(wt, sources), commitCommand(s), retryCommand()];
  const first = wait(await next(fx.repo, TASK), TASK, 'sync-conflict');
  syncResult(first, s);
  inOrder(printed(first), expected);
  expect(printed(first).at(-1)).toBe(retryCommand());
  expect(first).not.toHaveProperty('questions');
  expect(first.reason).not.toHaveProperty('questions');
  expect(mergeHead(wt)).toBeNull();
  expect(g(wt, 'rev-parse', 'HEAD')).toBe(head);
  expect(treeState(wt, [...paths, ticketPath(TASK)])).toEqual(before);
  expect(ticket(wt, TASK)).toEqual(metadata);
  expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);

  const text = await invoke(fx.repo, ['next', TASK]);
  expect(text.code).toBe(1);
  for (const value of ['sync-conflict', ...paths, ...expected]) expect(text.stdout).toContain(value);
  expect(text.stdout).toMatch(/resolv[^\n]*conflict/i);
  expect(text.stdout).toMatch(/project root/i);
  expect(treeState(wt, [...paths, ticketPath(TASK)])).toEqual(before);

  const retried = wait(await next(fx.repo, TASK), TASK, 'sync-conflict');
  syncResult(retried, s);
  expect(printed(retried)).toEqual(printed(first));

  // The same real merge on another branch and a forged sync subject/trailer on the ticket do not count.
  const other = join(outsideTree(), 'other');
  g(fx.repo, 'worktree', 'add', '-b', 'other', other, head);
  manualMerge({ ...s, wt: other });
  g(wt, 'commit', '--allow-empty', '-qm', 'TASK-101: sync with main', '-m', 'Spec-Ticket: TASK-101');
  const forged = g(wt, 'rev-parse', 'HEAD');
  syncResult(wait(await next(fx.repo, TASK), TASK, 'sync-conflict'), s);
  expect(g(wt, 'rev-parse', 'HEAD')).toBe(forged);
  expect(ticket(wt, TASK)).toEqual(metadata);

  expect(shell(fx.repo, expected[0] ?? '').status).toBe(1);
  const checkInProgress = async (remaining: string[]) => {
    const snapshot = treeState(wt, [...paths, ticketPath(TASK)]);
    const result = wait(await next(fx.repo, TASK), TASK, 'sync-conflict');
    expect(result.reason?.paths).toEqual(remaining);
    expect(result.reason?.worktree).toBe(wt);
    expect(printed(result)).not.toContain(mergeCommand(s));
    expect(treeState(wt, [...paths, ticketPath(TASK)])).toEqual(snapshot);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
  };
  await checkInProgress(sources);
  resolveSources(s);
  g(wt, '--literal-pathspecs', 'add', '--', sources[0] ?? '');
  await checkInProgress(sources.slice(1));
  shellOk(fx.repo, expected[1] ?? '');
  await checkInProgress([]);
  const stagedText = await invoke(fx.repo, ['next', TASK]);
  expect(stagedText.code).toBe(1);
  expect(stagedText.stdout).toMatch(/\bcommit\b/i);
  shellOk(fx.repo, expected[2] ?? '');
  const merged = g(wt, 'rev-parse', 'HEAD');
  expect(g(wt, 'rev-parse', 'HEAD^2')).toBe(s.tip);
  expect(g(wt, 'log', '-1', '--format=%B').split('\n').filter((line) => line.startsWith('Spec-Ticket:'))).toEqual(['Spec-Ticket: TASK-101']);

  delegate(await next(fx.repo, TASK), TASK, 'implementer');
  expect(g(wt, 'rev-parse', 'HEAD')).toBe(merged);
  expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer', questions: metadata?.questions });

  const ambiguous = collision('next-sync-ambiguous', { ambiguous: true });
  assertCleanMerge(ambiguous.fx.repo, ambiguous.baseTip, ambiguous.tip);
  const files = [...AMBIGUOUS, ticketPath(RIGHT)];
  const saved = treeState(ambiguous.wt, files);
  const refusal = wait(await next(ambiguous.fx.repo, RIGHT), RIGHT, 'sync-conflict');
  expect(refusal.reason?.paths?.toSorted()).toEqual(AMBIGUOUS);
  expect(refusal.blockers?.map(({ text }) => text).join('\n')).toContain(ALP2);
  expect((refusal.reason?.commands ?? []).join('\n')).not.toMatch(/merge --no-ff|--literal-pathspecs add/);
  expect(refusal).not.toHaveProperty('task');
  expect(treeState(ambiguous.wt, files)).toEqual(saved);
  expect(existsSync(stageRecordPath(ambiguous.fx, RIGHT))).toBe(false);
}, TIMEOUT);

it('CLI-009/S10 A sync wait adds a reason to a wave start', async () => {
  const s = syncFixture('next-wave-sync', { index: true, wave: true });
  const other = 'TASK-103';
  const wave = await invoke(s.fx.repo, ['next', '--start', ...JSON_ARGS]);
  expect(wave.code, wave.stderr).toBe(1);
  const all = entries(wave);
  expect(all.map((item) => item.ticket).sort()).toEqual([TASK, other]);
  const held = all.find((item) => item.ticket === TASK);
  const started = all.find((item) => item.ticket === other);
  expect(started).toMatchObject({ action: 'delegate', role: 'implementer' });
  for (const field of [started?.task, started?.advance, started?.worktree]) expect(field).toBeTypeOf('string');
  expect(started).not.toHaveProperty('reason');
  expect(ticket(started?.worktree ?? '', other)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(held).toBeDefined();
  if (held === undefined) return;
  syncResult(held, s, [INDEX]);
  for (const source of SOURCES) expect(held.blockers?.map((b) => b.text).join('\n')).toContain(source);
  const commands = printed(held);
  inOrder(commands, [mergeCommand(s), restoreCommand(s.wt, INDEX), buildCommand(s.wt), commitCommand(s), retryCommand()]);
  expect(commands.at(-1)).toBe(retryCommand());
  expect(commands.slice(commands.indexOf(buildCommand(s.wt)) + 1, commands.indexOf(commitCommand(s))).some((item) => /\badd\b/.test(item) && item.includes(quote(INDEX)))).toBe(true);
  expect(commands.some((item) => /\badd\b/.test(item) && SOURCES.every((path) => item.includes(quote(path))))).toBe(true);
  noStage(s.wt, TASK);

  const generatedOnly = syncFixture('next-wave-generated-only', { index: true, sources: [] });
  delegate(await next(generatedOnly.fx.repo, TASK), TASK, 'implementer');
  expect(g(generatedOnly.wt, 'rev-parse', 'HEAD^2')).toBe(generatedOnly.tip);
  expect(g(generatedOnly.wt, 'show', 'HEAD:' + INDEX)).toContain('Generated by');
  expect(g(generatedOnly.wt, 'show', 'HEAD:' + INDEX)).not.toMatch(/^(base|ticket)$/m);
  const rebuild = await invoke(generatedOnly.wt, ['build']);
  expect(rebuild.code, rebuild.stderr).toBe(0);
  expect(g(generatedOnly.wt, 'status', '--porcelain', '--', INDEX)).toBe('');
}, TIMEOUT);

it('CLI-009/S12 A newer base tip still goes through the start checks', async () => {
  const clean = syncFixture('next-base-advanced');
  const original = manualMerge(clean);
  write(clean.fx.repo, 'src/later.ts', 'base advanced\n');
  const newer = commit(clean.fx.repo, 'New nonconflicting base tip', 'src/later.ts');
  delegate(await next(clean.fx.repo, TASK), TASK, 'implementer');
  expect(g(clean.wt, 'rev-parse', 'HEAD^1')).toBe(original);
  expect(g(clean.wt, 'rev-parse', 'HEAD^2')).toBe(newer);
  expect(read(clean.wt, 'src/later.ts')).toBe('base advanced\n');

  const divergent = syncFixture('next-base-advanced-conflict');
  const prior = manualMerge(divergent);
  const source = SOURCES[0] ?? '';
  write(divergent.fx.repo, source, 'new base collision\n');
  commit(divergent.fx.repo, 'New conflicting base tip', source);
  const clash = wait(await next(divergent.fx.repo, TASK), TASK, 'sync-conflict');
  expect(clash.reason?.paths).toEqual([source]);
  expect(g(divergent.wt, 'rev-parse', 'HEAD')).toBe(prior);
  noStage(divergent.wt, TASK);

  for (const committed of [false, true]) {
    const s = syncFixture('next-base-question');
    manualMerge(s, committed);
    replace(s.wt, ticketPath(TASK), 'questions: []', blocker('Q2'));
    const paths = [...SOURCES, ticketPath(TASK)];
    const before = treeState(s.wt, paths);
    expect(wait(await next(s.fx.repo, TASK), TASK, 'question').reason?.questions).toEqual([TASK + '#Q2']);
    expect(treeState(s.wt, paths)).toEqual(before);
    noStage(s.wt, TASK);
  }

  const old = syncFixture('next-base-legacy-question');
  const direct = await invoke(old.wt, ['ticket', 'start', TASK, 'implementer']);
  expect(direct.code).toBe(1);
  const question = ticket(old.wt, TASK)?.questions.at(-1);
  expect(question).toMatchObject({ kind: 'blocker', answer: null });
  expect(question?.text).toContain('a person must merge');
  manualMerge(old);
  const blocked = wait(await next(old.fx.repo, TASK), TASK, 'question');
  expect(blocked.reason?.questions).toEqual([TASK + '#' + (question?.id ?? '')]);
  expect(ticket(old.wt, TASK)).toMatchObject({ status: 'blocked', stage: null });
  expect(ticket(old.wt, TASK)?.questions.at(-1)).toEqual(question);
}, TIMEOUT);

it('CLI-009/S14 Sync recovery uses the launcher installed in a pointer-layout project', async () => {
  const s = syncFixture('next-sync-pointer', { index: true, pointer: true });
  const launcher = '.claude/skills/spec/scripts/spec';
  expect(existsSync(join(s.fx.repo, '.spec/bin/spec.cjs'))).toBe(false);
  expect(JSON.parse(read(s.fx.repo, '.claude/skills/spec/skill.json'))).toEqual({ specRoot: 'spec' });
  const result = wait(await next(s.fx.repo, TASK), TASK, 'sync-conflict');
  expect(printed(result)).toContain(buildCommand(s.wt, launcher));
  expect(printed(result).at(-1)).toBe(launcher + ' next ' + TASK);
  const text = await invoke(s.fx.repo, ['next', TASK]);
  expect(text.code).toBe(1);
  expect(text.stdout).toContain(buildCommand(s.wt, launcher));
  expect(text.stdout).toContain(launcher + ' next ' + TASK);
  expect(text.stdout).toMatch(/project root/i);
}, TIMEOUT);

it('CLI-009/S15 Project-generated conflicts are not hand-merged in a mixed sync', async () => {
  const baseline = syncFixture('next-sync-project-generated', { assets: true });
  const plain = wait(await next(baseline.fx.repo, TASK), TASK, 'sync-conflict');
  syncResult(plain, baseline, [ASSETS]);
  expect(printed(plain)).toContain(restoreCommand(baseline.wt, ASSETS));

  for (const mode of ['base', 'recreate', 'omit', 'fail'] as const) {
    const rebuild = mode === 'base' ? undefined : mode;
    const s = syncFixture('next-sync-generated-' + mode, { assets: true, deleted: true, index: rebuild !== undefined, ...(rebuild ? { rebuild } : {}) });
    const { wt, fx } = s;
    const result = wait(await next(fx.repo, TASK), TASK, 'sync-conflict');
    const generated = [ASSETS, OLD, ...(rebuild ? [INDEX] : [])];
    syncResult(result, s, generated);
    const commands = printed(result);
    const merge = mergeCommand(s);
    const remove = removeCommand(wt, OLD);
    const build = buildCommand(wt);
    const finish = commitCommand(s);
    inOrder(commands, [merge, finish, retryCommand()]);
    expect(commands).toContain(remove);
    expect(commands.some((command) => command.includes(' restore ') && command.includes(quote(OLD)))).toBe(false);
    const rebuilding = commands.find((command) => command.includes('sh ./rebuild.sh'));
    if (rebuild) {
      expect(rebuilding).toBeDefined();
      inOrder(commands, [merge, remove, build, rebuilding ?? '', finish]);
    } else expect(rebuilding).toBeUndefined();

    const text = await invoke(fx.repo, ['next', TASK]);
    expect(text.code).toBe(1);
    expect(text.stdout).toMatch(/resolv[^\n]*conflict/i);
    for (const path of generated) expect(text.stdout).toContain(path);
    expect(shell(fx.repo, merge).status).toBe(1);
    resolveSources(s);
    write(wt, 'src/unrelated.ts', 'unrelated, uncommitted\n');
    for (const command of commands.slice(commands.indexOf(merge) + 1, commands.indexOf(finish))) {
      if (command === build) {
        const built = await invoke(fx.repo, ['build'], { root: join(wt, 'spec') });
        expect(built.code, built.stderr).toBe(0);
      } else if (command === rebuilding && mode === 'fail') {
        const failed = shell(fx.repo, command);
        expect(failed.status).not.toBe(0);
        expect(failed.stderr).toContain('rebuild-failed');
        break;
      } else shellOk(fx.repo, command);
    }
    if (mode === 'fail') {
      expect(text.stdout).toMatch(/(?:do not commit[^.\n]*\b(?:fail|rebuild)|(?:fail|rebuild)[^.\n]*do not commit)/i);
      expect(g(wt, 'rev-parse', 'HEAD')).toBe(s.head);
      expect(mergeHead(wt)).toBe(s.tip);
      continue;
    }

    shellOk(fx.repo, finish);
    expect(g(wt, 'show', 'HEAD:' + ASSETS)).toBe(rebuild ? 'resolved src/one.ts' : 'base');
    if (mode === 'recreate') expect(g(wt, 'show', 'HEAD:' + OLD)).toBe('resolved src/two words.ts');
    else expect(git(wt, ['cat-file', '-e', 'HEAD:' + OLD]).code).not.toBe(0);
    expect(g(wt, 'status', '--porcelain', '--', 'src/unrelated.ts')).toBe('?? src/unrelated.ts');
    for (const path of SOURCES) expect(g(wt, 'show', 'HEAD:' + path)).toBe('resolved ' + path);
    if (rebuild) expect(g(wt, 'show', 'HEAD:' + INDEX)).toContain('Generated by');
  }
}, TIMEOUT);

it('CLI-009/S16 A refused restart resumes only as a restart', async () => {
  const newFile = 'src/extra.ts';
  const restart = '--restart';
  for (const clash of [false, true]) {
    const s = syncFixture('next-restart-sync-' + (clash ? 'stash-clash' : 'clean-restore'));
    const { fx, wt, sources } = s;
    const edited = clash ? sources[0] ?? '' : 'src/restart-clean.ts';
    // Start the stage on the branch's original base, then move main back to the conflicting tip.
    g(fx.repo, 'reset', '--hard', s.tip + '^');
    delegate(await next(fx.repo, TASK), TASK, 'implementer');
    g(fx.repo, 'reset', '--hard', s.tip);
    write(wt, edited, 'stage edit\n');
    write(wt, newFile, 'stage new file\n');
    saveReport(wt, TASK, 'restart must keep this report while waiting');
    bumpReportRefusal(wt, TASK, 'implementer');
    const original = ticket(wt, TASK);
    const record = stageRecordPath(fx, TASK);
    const startRecord = readFileSync(record, 'utf8');

    const held = wait(await next(fx.repo, TASK, restart), TASK, 'sync-conflict');
    syncResult(held, s);
    expect(printed(held).at(-1)).toBe(retryCommand(true));
    expect(ticket(wt, TASK)).toEqual(original);
    expect(loadReport(wt, TASK)).toBe('restart must keep this report while waiting');
    expect(loadReportRefusals(wt, TASK, 'implementer')).toBe(1);
    expect(existsSync(join(wt, newFile))).toBe(false);
    const stash = g(wt, 'stash', 'list', '--format=%H %s');
    expect(stash).toContain('TASK-101 implementer: blocked');

    manualMerge(s, false);
    const watched = [...sources, edited, newFile, ticketPath(TASK)];
    const check = async (remaining: string[]) => {
      const before = treeState(wt, watched);
      const result = wait(await next(fx.repo, TASK, restart), TASK, 'sync-conflict');
      expect(result.reason?.paths).toEqual(remaining);
      expect(result.reason?.worktree).toBe(wt);
      expect(printed(result)).not.toContain(mergeCommand(s));
      expect(treeState(wt, watched)).toEqual(before);
      expect(g(wt, 'stash', 'list', '--format=%H %s')).toBe(stash);
      expect(ticket(wt, TASK)).toEqual(original);
      expect(loadReport(wt, TASK)).toBe('restart must keep this report while waiting');
      expect(readFileSync(record, 'utf8')).toBe(startRecord);
    };
    await check(sources);
    const mergeFile = g(wt, 'rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD');
    const savedMergeHead = readFileSync(mergeFile);
    rmSync(mergeFile);
    try {
      await check(sources);
    } finally {
      writeFileSync(mergeFile, savedMergeHead);
    }
    expect(mergeHead(wt)).toBe(s.tip);
    resolveSources(s);
    g(wt, '--literal-pathspecs', 'add', '--', ...sources);
    await check([]);
    shellOk(fx.repo, commitCommand(s));
    expect(wait(await next(fx.repo, TASK), TASK, 'running').role).toBe('implementer');
    expect(existsSync(join(wt, newFile))).toBe(false);

    const resumed = await next(fx.repo, TASK, restart);
    if (!clash) {
      delegate(resumed, TASK, 'implementer');
      expect(read(wt, edited)).toBe('stage edit\n');
      expect(read(wt, newFile)).toBe('stage new file\n');
      expect(g(wt, 'stash', 'list', '--format=%H %s')).toBe('');
    } else {
      const blocked = wait(resumed, TASK, 'question');
      expect(blocked).not.toHaveProperty('task');
      expect(blocked).not.toHaveProperty('advance');
      const after = ticket(wt, TASK);
      expect(after).toMatchObject({ status: 'blocked', stage: null, history: original?.history });
      expect(after?.questions).toHaveLength((original?.questions.length ?? 0) + 1);
      expect(after?.questions.at(-1)).toMatchObject({ kind: 'blocker', answer: null, raised_by: 'implementer' });
      for (const path of [edited, newFile]) expect(after?.questions.at(-1)?.text).toContain(path);
      expect(g(wt, 'stash', 'list', '--format=%H %s')).toBe(stash);
      expect(g(wt, 'show', 'stash@{0}:' + edited)).toBe('stage edit');
      expect(g(wt, 'show', 'stash@{0}^3:' + newFile)).toBe('stage new file');
      expect(read(wt, edited)).toBe('resolved ' + edited + '\n');
      expect(existsSync(join(wt, newFile))).toBe(false);
    }
  }
}, TIMEOUT);

it('CLI-009/S17 Sync commands preserve non-ASCII names and quote apostrophes', async () => {
  const unusual = "src/owner's café.ts";
  const base = "owner's-base";
  const s = syncFixture('next-sync-shell-quoting', { base, sources: ['src/one.ts', unusual] });
  const held = wait(await next(s.fx.repo, TASK), TASK, 'sync-conflict');
  syncResult(held, s);
  const expectedMerge = mergeCommand(s);
  const expectedAdd = addCommand(s.wt, s.sources);
  const actual = printed(held);
  inOrder(actual, [expectedMerge, expectedAdd]);
  expect(printedGitArgs(actual[actual.indexOf(expectedMerge)] ?? '')).toEqual(['-C', s.wt, 'merge', '--no-ff', '--no-commit', 'refs/heads/' + base]);
  expect(printedGitArgs(actual[actual.indexOf(expectedAdd)] ?? '')).toEqual(['-C', s.wt, '--literal-pathspecs', 'add', '-A', '--', ...s.sources]);
  const text = await invoke(s.fx.repo, ['next', TASK]);
  expect(text.code).toBe(1);
  expect(text.stdout).toContain(unusual);
  expect(text.stdout).not.toMatch(/\\[0-7]{3}/);
}, TIMEOUT);

it('INS-020/S27 An overlap or sync wait denies delegation and tells the user how to resume', async () => {
  const { fx, younger } = overlapRepo('next-hook-overlap', {
    first: { status: 'in_progress', stage: 'tester', changed: [CONTRACT], history: history(PROP, 'spec-writer', 'spec-review') },
  });
  const overlapReply = await hook(fx, SECOND);
  expect(overlapReply.decision).toBe('deny');
  expect(overlapReply.reason).not.toMatch(/could not prepare/i);
  expect(overlapReply.reason).toContain(PROP);
  expect(overlapReply.reason).toMatch(/(?:wait|once)[^\n]*(?:finish|done)[^\n]*merg/i);
  noStage(younger, SECOND);

  const s = syncFixture('next-hook-sync');
  const expected = [mergeCommand(s), addCommand(s.wt, SOURCES), commitCommand(s), retryCommand()];
  const paths = [...SOURCES, ticketPath(TASK)];
  const before = treeState(s.wt, paths);
  const viaHook = await hook(s.fx, TASK);
  expect(viaHook.decision).toBe('deny');
  expect(viaHook.reason).not.toMatch(/could not prepare|ticket answer/i);
  for (const value of [...SOURCES, s.wt, ...expected]) expect(viaHook.reason).toContain(value);
  expect(expected.map((command) => viaHook.reason.indexOf(command))).toEqual(expected.map((command) => viaHook.reason.indexOf(command)).sort((a, b) => a - b));
  expect(treeState(s.wt, paths)).toEqual(before);
  noStage(s.wt, TASK);
  expect(existsSync(stageRecordPath(s.fx, TASK))).toBe(false);
  const direct = wait(await next(s.fx.repo, TASK), TASK, 'sync-conflict');
  for (const line of printed(direct)) expect(viaHook.reason).toContain(line);
}, TIMEOUT);
