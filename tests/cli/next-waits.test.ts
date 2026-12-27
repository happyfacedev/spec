import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { expect, it, vi } from 'vitest';
import { git } from '../../src/io/git';
import * as gitModule from '../../src/io/git';
import * as locks from '../../src/io/lock';
import { bumpReportRefusal, loadReport, loadReportRefusals, saveReport } from '../../src/io/report-store';
import { VERSION_OK, cli, fakeClaude, stageRecord, stageRecordPath, worktreeOf, writeLocal } from './model-lists-helpers';
import { APP, KEY_FEATURE, KEY_TITLE, deferredGate, gapText, stillPending } from './deferred-gate-fixture';
import {
  FEATURE, FEATURE_TITLE, JSON_ARGS, MARKS, PROP, SECOND, TASK, blocker, branchSpec, commit, delegate, entries, entry,
  config, fixture, g, historyEntry, hook, invoke, liveBrief, next, noStage, pinnedLayout, rebuiltRunning, replace,
  taskBrief, ticket, ticketPath, tree, treeState, wait, write,
} from './next-waits-fixture';
import { CONTRACT, DEP, finishedHistory, history, overlapRepo, start } from './overlap-fixture';
import { raceAtAdmission } from './start-barrier';

const TIMEOUT = 180_000;
const specRoot = (dir: string) => join(dir, 'spec');

it('CLI-009/S1 A dependency waits until its ticket is merged', async () => {
  const dep = 'TASK-102';
  const done = 'TASK-103';
  const fx = fixture('next-dependencies', [TASK, dep, done], (dir) => {
    replace(dir, ticketPath(TASK), 'history: []', 'history: []\ndepends_on: [' + dep + ', ' + done + ']');
    replace(dir, ticketPath(dep), /^touches: .*$/m, 'touches: [SET-001]');
    replace(dir, ticketPath(done), 'status: open', 'status: done');
  });
  const running = tree(fx, dep);
  const pending = tree(fx, done);
  write(pending, 'src/dependency.ts', 'export {};\n');
  commit(pending, 'Finish the dependency', 'src/dependency.ts');
  const started = await invoke(running, ['ticket', 'start', dep, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  const held = wait(await next(fx.repo, TASK), TASK, 'depends_on');
  expect(held.reason).toEqual({ kind: 'depends_on', tickets: [dep, done] });

  const text = await invoke(fx.repo, ['next', TASK]);
  expect(text.code).toBe(1);
  for (const value of ['depends_on', dep, done]) expect(text.stdout).toContain(value);

  g(fx.repo, 'merge', '--ff-only', 'ticket/' + done);
  expect(wait(await next(fx.repo, TASK), TASK, 'depends_on').reason?.tickets).toEqual([dep]);
  replace(fx.repo, ticketPath(TASK), 'questions: []', blocker('Q3'));
  const question = wait(await next(fx.repo, TASK), TASK, 'question');
  expect(question.reason).toEqual({ kind: 'question', tickets: [dep], questions: [TASK + '#Q3'] });
  noStage(fx.repo, TASK);
  expect(git(fx.repo, ['show-ref', '--verify', 'refs/heads/ticket/' + TASK]).code).not.toBe(0);

  const behind = deferredGate('next-dependency-before-sync', {
    id: TASK, touchesFeature: true, conflict: APP, dependency: true,
  });
  writeLocal(behind.fx, { unavailableModels: { sonnet: true } });
  const pendingDep = wait(await next(behind.fx.repo, TASK, '--harness', 'claude-code'), TASK, 'depends_on');
  expect(pendingDep.reason?.tickets).toEqual([done]);
  stillPending(behind);
}, TIMEOUT);

it('CLI-009/S2 An overlap is a wait only while the other ticket is done and not merged', async () => {
  const { fx, younger: second } = overlapRepo('next-overlap', {
    secondEdits: true,
    first: { status: 'done', changed: [CONTRACT], history: finishedHistory(SECOND) },
    second: { history: history(PROP, 'spec-writer', 'spec-review') },
    dependency: true,
  });
  const testerModel = { delegation: { 'claude-code': { tester: [{ model: 'opus' }, { model: 'haiku' }] } } };
  writeLocal(fx, testerModel);
  write(second, 'src/collision.ts', 'ticket\n');
  commit(second, 'Ticket source', 'src/collision.ts');
  const expectOverlap = async () => {
    const result = wait(await next(fx.repo, SECOND, '--harness', 'claude-code'), SECOND, 'overlap');
    expect(result.reason).toEqual({ kind: 'overlap', tickets: [PROP] });
    expect(result.blockers?.map((item) => item.text)).toContain('PROP-201 is done; merge ticket/PROP-201 first');
    noStage(second, SECOND);
  };
  await expectOverlap();
  const text = await invoke(fx.repo, ['next', SECOND]);
  expect(text.code).toBe(1);
  expect(text.stdout).toContain('overlap');
  expect(text.stdout).toContain(PROP);
  const denied = await hook(fx, SECOND);
  expect(denied.decision).toBe('deny');
  expect(denied.reason).toContain(PROP);

  replace(second, ticketPath(SECOND), 'questions: []', blocker('Q3'));
  expect(wait(await next(fx.repo, SECOND), SECOND, 'question').reason?.questions).toEqual([SECOND + '#Q3']);
  noStage(second, SECOND);
  g(second, 'restore', '--', ticketPath(SECOND));

  replace(second, ticketPath(SECOND), /^depends_on: .*$/m, 'depends_on: [' + DEP + ']');
  expect(wait(await next(fx.repo, SECOND), SECOND, 'depends_on').reason?.tickets).toEqual([DEP]);
  noStage(second, SECOND);
  g(second, 'restore', '--', ticketPath(SECOND));

  writeLocal(fx, { ...testerModel, ...MARKS });
  const modeled = () => next(fx.repo, SECOND, '--harness', 'claude-code');
  expect(wait(await modeled(), SECOND, 'models-unavailable').reason?.models).toEqual(['opus', 'haiku']);
  noStage(second, SECOND);
  writeLocal(fx, testerModel);
  // Ordinary dirt, not a stopped Git operation or unmerged index, takes precedence over overlap.
  const dirty = 'src/collision.ts';
  write(second, dirty, 'uncommitted\n');
  expect(g(second, 'diff', '--name-only', '--diff-filter=U')).toBe('');
  expect(wait(await modeled(), SECOND, 'question').reason?.paths).toEqual([dirty]);
  noStage(second, SECOND);
  writeLocal(fx, { ...testerModel, ...MARKS });
  wait(await modeled(), SECOND, 'models-unavailable');
  noStage(second, SECOND);
  writeLocal(fx, testerModel);
  g(second, 'restore', '--', dirty);

  write(fx.repo, 'src/collision.ts', 'base\n');
  commit(fx.repo, 'Divergent base source', 'src/collision.ts');
  const before = treeState(second, ['src/collision.ts']);
  await expectOverlap();
  expect(treeState(second, ['src/collision.ts'])).toEqual(before);
  expect(ticket(second, SECOND)?.questions.some((q) => q.kind === 'blocker')).toBe(false);

  const behind = overlapRepo('next-overlap-before-base-only-id', {
    secondEdits: true,
    first: { status: 'done', changed: [CONTRACT], history: finishedHistory(SECOND) },
    second: { history: history(PROP, 'spec-writer', 'spec-review') },
  });
  writeLocal(behind.fx, testerModel);
  const baseOnly = KEY_FEATURE.replace('SET-002-manage-api-keys', 'SET-009-base-only');
  replace(behind.younger, ticketPath(SECOND), /^touches: .*$/m, 'touches: [providers.ProviderId, SET-009]');
  const ticketTip = commit(behind.younger, 'Name the new base ID', ticketPath(SECOND));
  write(behind.fx.repo, baseOnly, readFileSync(join(behind.fx.repo, KEY_FEATURE), 'utf8').replace('id: SET-002', 'id: SET-009'));
  commit(behind.fx.repo, 'Add a unit on main', baseOnly);
  const baseOnlyId = () => next(behind.fx.repo, SECOND, '--harness', 'claude-code');
  expect(wait(await baseOnlyId(), SECOND, 'overlap').reason?.tickets).toEqual([PROP]);
  expect(g(behind.younger, 'rev-parse', 'HEAD')).toBe(ticketTip);
  writeLocal(behind.fx, { ...testerModel, ...MARKS });
  wait(await baseOnlyId(), SECOND, 'models-unavailable');
  expect(g(behind.younger, 'rev-parse', 'HEAD')).toBe(ticketTip);
  noStage(behind.younger, SECOND);

  for (const status of ['in_progress', 'open'] as const) {
    for (const [firstStart, secondStart] of [[PROP, SECOND], [SECOND, PROP]] as const) {
      const pair = overlapRepo('next-overlap-active', {
        secondEdits: true,
        first: {
          status, ...(status === 'in_progress' ? { stage: 'tester' } : {}),
          changed: [CONTRACT], history: history(firstStart, 'spec-writer', 'spec-review'),
        },
        second: { history: history(secondStart, 'spec-writer', 'spec-review') },
      });
      const result = delegate(await next(pair.fx.repo, SECOND), SECOND, 'tester');
      expect(result).toMatchObject({ notes: [{ id: PROP, reason: 'both change ' + CONTRACT }] });
      expect(ticket(pair.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'tester' });
      expect(ticket(pair.older, PROP)).toMatchObject({ status, stage: status === 'in_progress' ? 'tester' : null });
    }
  }
}, TIMEOUT);

it("CLI-009/S3 The named ticket's branch supplies its spec", async () => {
  const baseline = branchSpec('next-branch-selected-root');
  const gate = await invoke(baseline.fx.repo, ['gate', PROP]);
  expect(gate.code).toBe(1);
  expect(gate.stdout + gate.stderr).toContain('PRV-009 does not exist');
  for (const flags of [[], ['--summary'], ['--start']]) {
    const out = await invoke(baseline.fx.repo, ['next', ...flags, ...JSON_ARGS]);
    expect(out.code, out.stderr).toBe(0);
    expect(entries(out).map((item) => item.ticket)).not.toContain(PROP);
    noStage(baseline.wt, PROP);
  }

  for (const from of ['main', 'other', 'relative', 'absolute', 'symlink']) {
    const { fx, wt } = branchSpec('next-branch-' + from);
    const other = from === 'other' ? tree(fx, SECOND) : undefined;
    const caller = other ?? fx.repo;
    const alias = join(fx.repo, '.git/spec-alias');
    if (from === 'symlink') symlinkSync(specRoot(wt), alias, 'dir');
    const root = from === 'relative' ? relative(caller, specRoot(wt))
      : from === 'absolute' ? specRoot(wt)
      : from === 'symlink' ? alias : specRoot(caller);
    const branch = g(caller, 'branch', '--show-current');
    const before = treeState(caller, []);
    const out = await invoke(caller, ['next', PROP, ...JSON_ARGS], { root });
    const result = delegate(out, PROP, 'spec-review');
    expect(realpathSync(result.worktree ?? ''), from).toBe(wt);
    expect(result.task, from).toContain('PRV-009: ' + FEATURE_TITLE);
    expect(g(caller, 'branch', '--show-current')).toBe(branch);
    expect(treeState(caller, [])).toEqual(before);
    expect(ticket(wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });
  }

  const viaHook = branchSpec('next-branch-hook');
  const decision = await hook(viaHook.fx, PROP);
  expect(decision.decision).toBe('allow');
  expect(decision.prompt).toContain('PRV-009: ' + FEATURE_TITLE);
  expect(ticket(viaHook.wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });
}, TIMEOUT);

it('CLI-009/S4 Branch gate failures use the ticket spec', async () => {
  const active = 'spec/modules/settings/features/SET-002-manage-api-keys.md';
  const make = (prefix: string) => {
    const fx = fixture(prefix, [PROP], (dir) => {
      replace(dir, ticketPath(PROP), /^touches: .*$/m, 'touches: [SET-002]');
    });
    return { fx, wt: tree(fx, PROP) };
  };
  for (const kind of ['removed', 'draft', 'schema', 'absorbed'] as const) {
    const { fx, wt } = make('next-preflight-' + kind);
    const path = kind === 'removed' || kind === 'draft' ? active : ticketPath(PROP);
    if (kind === 'removed') replace(wt, path, 'status: active', 'status: removed');
    if (kind === 'draft') replace(wt, path, 'status: active', 'status: active\ndraft: true\nsources: [README.md]');
    if (kind === 'schema') replace(wt, path, /^touches: .*$/m, 'touches: 42');
    if (kind === 'absorbed') replace(wt, path, 'status: open', 'status: absorbed\nabsorbed_into: PROP-202');
    write(wt, 'src/app.ts', 'ticket\n');
    const before = commit(wt, 'Introduce the committed preflight blocker', 'src/app.ts', path);
    write(fx.repo, 'src/app.ts', 'base\n');
    commit(fx.repo, 'Create a conflicting base tip', 'src/app.ts');
    writeLocal(fx, MARKS);
    const blocked = wait(await next(fx.repo, PROP, '--harness', 'claude-code'), PROP, 'question');
    const reason = blocked.blockers?.find((b) => b.kind === kind);
    expect.soft(reason?.text).toMatch(kind === 'schema' ? /touches/ : new RegExp(kind));
    if (kind === 'removed' || kind === 'draft') expect.soft(reason?.id).toBe('SET-002');
    expect(g(wt, 'rev-parse', 'HEAD')).toBe(before);
    expect(existsSync(stageRecordPath(fx, PROP))).toBe(false);
  }

  for (const touches of ['settings.ApiKey', 'SET-099']) {
    const { fx, wt } = make('next-full-preflight-current-tip');
    replace(wt, ticketPath(PROP), /^touches: .*$/m, 'touches: [' + touches + ']');
    writeLocal(fx, MARKS);
    const blocked = wait(await next(fx.repo, PROP, '--harness', 'claude-code'), PROP, 'question');
    expect(blocked.blockers).toContainEqual(expect.objectContaining(
      touches === 'settings.ApiKey' ? { id: 'SET-002', kind: 'scope_gap' } : { id: 'SET-099', kind: 'unresolved' },
    ));
    noStage(wt, PROP);
  }

  const broken = make('next-unreadable-branch');
  g(broken.wt, 'rm', '-r', '--', 'spec');
  // A committed non-directory at the spec root cannot be read as a spec, even by the owner.
  write(broken.wt, 'spec', 'not a spec directory\n');
  const tip = commit(broken.wt, 'Replace spec directory with a file', 'spec');
  const out = await next(broken.fx.repo, PROP);
  expect(out.code).not.toBe(0);
  const error = entry(out);
  expect(error).toMatchObject({ ticket: PROP, action: 'error' });
  expect(error.blockers?.map((b) => b.text).join('\n')).toMatch(/spec/i);
  expect(error).not.toHaveProperty('reason');
  noStage(broken.wt, PROP);
  expect(g(broken.wt, 'rev-parse', 'HEAD')).toBe(tip);

  for (const mode of ['next', 'direct']) {
    const s = deferredGate('next-lost-spec-read-' + mode, { touchesFeature: true });
    const filesAt = gitModule.filesAt;
    const reads: string[] = [];
    const spy = vi.spyOn(gitModule, 'filesAt').mockImplementation((cwd, ref, dir) => {
      if (dir !== 'spec') return filesAt(cwd, ref, dir);
      const current = g(s.fx.repo, 'rev-parse', s.branch);
      const target = git(cwd, ['rev-parse', '--verify', ref]);
      if (target.code !== 0 || target.stdout.trim() !== current) return filesAt(cwd, ref, dir);
      if (current !== s.before) {
        expect(g(s.wt, 'merge-base', 'HEAD', s.base)).toBe(s.base);
        reads.push('synced');
        return null;
      }
      const files = filesAt(cwd, ref, dir);
      if (files && files.length > 0) reads.push('pre-sync');
      return files;
    });
    try {
      const failed = await (mode === 'next' ? next(s.fx.repo, PROP) : start(s.wt, PROP, 'spec-writer'));
      expect.soft(reads).toContain('pre-sync');
      expect.soft(reads.at(-1)).toBe('synced');
      expect.soft(failed.code).toBe(1);
      if (mode === 'next') {
        expect.soft(entry(failed)).toMatchObject({ action: 'error' });
        expect.soft(entry(failed)).not.toHaveProperty('reason');
        expect.soft(entry(failed)).not.toHaveProperty('task');
        expect.soft(entry(failed).blockers?.map((b) => b.text).join('\n')).toMatch(/spec.*PROP-201/i);
      } else {
        expect.soft(failed.stderr).toMatch(/spec.*PROP-201/i);
      }
      stillPending(s);
    } finally {
      spy.mockRestore();
    }
  }
}, TIMEOUT);

it('CLI-009/S5 A running answer rebuilds the current entry without starting again', async () => {
  const fx = fixture('next-running-live', [TASK], (dir) => {
    pinnedLayout(dir);
    config(dir, { delegation: { 'claude-code': { implementer: [{ model: 'opus', effort: 'medium' }, { model: 'haiku' }] } } });
  });
  const originalTree = tree(fx, TASK);
  const started = delegate(await cli(fx, { claude: fakeClaude(VERSION_OK) }, 'next', TASK, '--harness', 'claude-code', ...JSON_ARGS), TASK, 'implementer');
  expect(started).toMatchObject({ model: 'opus', effort: 'medium' });

  const feature = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
  const newTitle = 'Stream a reply with the updated provider';
  replace(fx.repo, feature, /^title: .*$/m, 'title: ' + newTitle);
  commit(fx.repo, 'Update the spec on main', feature);
  g(originalTree, 'merge', '--ff-only', 'main');
  write(originalTree, 'src/partial.ts', 'work in progress\n');
  saveReport(originalTree, TASK, 'kept report text');
  bumpReportRefusal(originalTree, TASK, 'implementer');

  const wt = join(dirname(originalTree), 'relocated checkout', TASK);
  mkdirSync(dirname(wt), { recursive: true });
  g(fx.repo, 'worktree', 'move', originalTree, wt);
  writeLocal(fx, { delegation: { 'claude-code': { implementer: 'haiku' } } });
  const brief = await liveBrief(wt, TASK, 'implementer');
  expect(brief).toContain(newTitle);
  expect(taskBrief(started.task)).not.toContain(newTitle);
  expect(brief).not.toBe(taskBrief(started.task));
  const dirtyTitle = 'An edit to the provider feature still in progress';
  replace(wt, feature, /^title: .*$/m, 'title: ' + dirtyTitle);
  expect(await liveBrief(wt, TASK, 'implementer')).toContain(dirtyTitle);

  const record = stageRecordPath(fx, TASK);
  const startRecord = readFileSync(record, 'utf8');
  const paths = ['src/partial.ts', ticketPath(TASK), feature];
  const before = treeState(wt, paths);
  const worktrees = g(fx.repo, 'worktree', 'list', '--porcelain');
  const fromMain = rebuiltRunning(await next(fx.repo, TASK, '--harness', 'claude-code'), wt, TASK, 'implementer', 'opus', brief);
  expect(fromMain.task).not.toContain(dirtyTitle);
  rebuiltRunning(await next(wt, TASK), wt, TASK, 'implementer', 'opus', brief);

  const plain = await invoke(fx.repo, ['next', TASK]);
  expect(plain.code).toBe(1);
  for (const value of ['waiting', 'running', fromMain.task?.trimEnd(), fromMain.advance]) {
    expect(value).toBeTypeOf('string');
    expect(plain.stdout).toContain(value ?? '');
  }
  expect(treeState(wt, paths)).toEqual(before);

  replace(wt, ticketPath(TASK), 'questions: []', blocker('Q2'));
  const withQuestion = treeState(wt, paths);
  expect(wait(await next(fx.repo, TASK), TASK, 'running').reason?.tickets).toEqual([TASK]);
  writeLocal(fx, { ...MARKS, delegation: { 'claude-code': { implementer: [{ model: 'opus' }, { model: 'haiku' }] } } });
  const marked = wait(await next(fx.repo, TASK, '--harness', 'claude-code'), TASK, 'running');
  expect(marked).toMatchObject({ model: 'opus', effort: null });
  const result = await hook(fx, TASK);
  expect(result.decision).toBe('deny');
  expect(result.reason).toMatch(/implementer stage running.*do not delegate/i);
  expect(result.prompt).toBeUndefined();
  expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(treeState(wt, paths)).toEqual(withQuestion);
  expect(g(fx.repo, 'worktree', 'list', '--porcelain')).toBe(worktrees);
  expect(readFileSync(record, 'utf8')).toBe(startRecord);
  expect(loadReport(wt, TASK)).toBe('kept report text');
  expect(loadReportRefusals(wt, TASK, 'implementer')).toBe(1);
}, TIMEOUT);

it('CLI-009/S6 Concurrent calls cannot delegate the same stage twice', async () => {
  const fx = fixture('next-concurrent-start', [TASK], pinnedLayout);
  const wt = tree(fx, TASK);
  const lock = join(realpathSync(fx.repo), '.git/spec/start', TASK + '.lock');
  const race = await raceAtAdmission(fx.repo, TASK,
    () => next(fx.repo, TASK, '--harness', 'astro'),
    () => next(fx.repo, TASK, '--harness', 'claude-code'));
  delegate(race.winner, TASK, 'implementer');
  const held = wait(race.contender, TASK, 'running');
  expect(held.reason?.tickets).toEqual([TASK]);
  expect.soft(held.blockers).toContainEqual(expect.objectContaining({
    text: `another start of ${TASK} (pid ${process.pid}) holds ${lock}; try again once it ends`,
  }));
  expect.soft(race.busyWaits).toBe(0);
  expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  const record = stageRecordPath(fx, TASK);
  const before = readFileSync(record, 'utf8');
  const brief = await liveBrief(wt, TASK, 'implementer');
  rebuiltRunning(await next(fx.repo, TASK), wt, TASK, 'implementer', 'original-builder', brief);
  expect(readFileSync(record, 'utf8')).toBe(before);
}, TIMEOUT);

it('CLI-009/S6 A busy contender can retry after the lock is released', async () => {
  const fx = fixture('next-retry-after-busy', [TASK]);
  const wt = tree(fx, TASK);
  const path = join(realpathSync(fx.repo), '.git/spec/start', TASK + '.lock');
  const lock = locks.tryLock(path);
  expect(lock.ok).toBe(true);
  if (!lock.ok) return;
  const waitLock = locks.waitForLock;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation((file, ms) => waitLock(file, file === path ? 0 : ms));
  const before = treeState(wt, [ticketPath(TASK)]);
  try {
    expect(wait(await next(fx.repo, TASK), TASK, 'running').reason?.tickets).toEqual([TASK]);
    const denied = await hook(fx, TASK);
    expect(denied.decision).toBe('deny');
    expect(denied.prompt).toBeUndefined();
    expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
    expect(existsSync(stageRecordPath(fx, TASK))).toBe(false);
  } finally {
    lock.release();
    spy.mockRestore();
  }

  const dirty = 'src/dirty-after-refusal.ts';
  write(wt, dirty, 'uncommitted\n');
  expect(wait(await next(fx.repo, TASK), TASK, 'question').reason?.paths).toEqual([dirty]);
  rmSync(join(wt, dirty));
  const hooked = await hook(fx, TASK);
  expect(hooked.decision, hooked.reason).toBe('allow');
  expect(hooked.prompt).toContain('role: implementer');
  expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
}, TIMEOUT);

it('CLI-009/S7 A direct start also has a rebuilt running entry', async () => {
  const fx = fixture('next-running-direct', [TASK], pinnedLayout);
  const wt = tree(fx, TASK);
  const started = await invoke(wt, ['ticket', 'start', TASK, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  expect(stageRecord(fx, TASK)).not.toHaveProperty('model');

  const record = stageRecordPath(fx, TASK);
  const startRecord = readFileSync(record, 'utf8');
  const before = treeState(wt, [ticketPath(TASK)]);
  const brief = await liveBrief(wt, TASK, 'implementer');
  rebuiltRunning(await next(fx.repo, TASK, '--harness', 'astro'), wt, TASK, 'implementer', null, brief);
  expect(treeState(wt, [ticketPath(TASK)])).toEqual(before);
  expect(readFileSync(record, 'utf8')).toBe(startRecord);
  expect(ticket(wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
}, TIMEOUT);

it('CLI-009/S7 A running ticket without a checkout does not invent a task', async () => {
  const fx = fixture('next-running-no-checkout', [TASK]);
  const wt = tree(fx, TASK);
  const started = await invoke(wt, ['ticket', 'start', TASK, 'implementer']);
  expect(started.code, started.stderr).toBe(0);
  const tip = commit(wt, 'Record the running ticket before removing its checkout', ticketPath(TASK));
  g(fx.repo, 'worktree', 'remove', wt);
  const worktrees = g(fx.repo, 'worktree', 'list', '--porcelain');

  const running = wait(await next(fx.repo, TASK), TASK, 'running');
  expect(running).toMatchObject({ role: 'implementer', effort: null });
  expect(running).not.toHaveProperty('task');
  expect(running).not.toHaveProperty('advance');
  expect(g(fx.repo, 'worktree', 'list', '--porcelain')).toBe(worktrees);
  expect(g(fx.repo, 'rev-parse', 'ticket/' + TASK)).toBe(tip);
}, TIMEOUT);

it('CLI-009/S9 Unknown tickets are errors, not waits', async () => {
  const missing = 'TASK-999';
  const fx = fixture('next-unknown', [TASK]);
  const worktrees = g(fx.repo, 'worktree', 'list', '--porcelain');
  const state = treeState(fx.repo, [ticketPath(TASK)]);
  const json = await next(fx.repo, missing);
  expect(json.code).toBe(2);
  expect(entry(json)).toMatchObject({ ticket: missing, action: 'error', blockers: [{ text: 'Unknown TASK-999.' }] });
  expect(entry(json)).not.toHaveProperty('reason');
  const text = await invoke(fx.repo, ['next', missing]);
  expect(text.code).toBe(2);
  expect(text.stderr).toContain('Unknown TASK-999.');
  expect(text.stderr).toContain('usage:');
  expect(treeState(fx.repo, [ticketPath(TASK)])).toEqual(state);
  expect(g(fx.repo, 'worktree', 'list', '--porcelain')).toBe(worktrees);
  expect(existsSync(stageRecordPath(fx, missing))).toBe(false);
}, TIMEOUT);

it('CLI-009/S11 The ticket branch can supply its spec even without a checkout', async () => {
  const { fx, wt } = branchSpec('next-unchecked');
  const tip = g(wt, 'rev-parse', 'HEAD');
  g(fx.repo, 'worktree', 'remove', wt);
  const result = delegate(await next(fx.repo, PROP), PROP, 'spec-review');
  expect(result.task).toContain('PRV-009: ' + FEATURE_TITLE);
  expect(g(result.worktree ?? '', 'rev-parse', 'HEAD')).toBe(tip);
  expect(g(result.worktree ?? '', 'branch', '--show-current')).toBe('ticket/' + PROP);
  expect(ticket(result.worktree ?? '', PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });

  const absent = branchSpec('next-branch-absent');
  g(absent.fx.repo, 'worktree', 'remove', absent.wt);
  g(absent.fx.repo, 'branch', '-D', 'ticket/' + PROP);
  const trees = g(absent.fx.repo, 'worktree', 'list', '--porcelain');
  const result2 = wait(await next(absent.fx.repo, PROP), PROP, 'question');
  expect(result2.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'PRV-009' })]));
  expect(git(absent.fx.repo, ['show-ref', '--verify', 'refs/heads/ticket/' + PROP]).code).not.toBe(0);
  expect(g(absent.fx.repo, 'worktree', 'list', '--porcelain')).toBe(trees);
  noStage(absent.fx.repo, PROP);

  const repaired = deferredGate('next-unchecked-sync', { baseTouchesFeature: true, unchecked: true });
  const synced = delegate(await next(repaired.fx.repo, PROP), PROP, 'spec-writer');
  const checkout = synced.worktree ?? '';
  expect(g(checkout, 'branch', '--show-current')).toBe(repaired.branch);
  expect(g(checkout, 'merge-base', 'HEAD', repaired.base)).toBe(repaired.base);
  expect(synced.task).toContain(KEY_TITLE);
  expect(ticket(checkout, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });

  const scope = deferredGate('next-unchecked-scope', { unchecked: true });
  const scopeCheckout = worktreeOf(scope.fx, PROP);
  const result3 = wait(await next(scope.fx.repo, PROP), PROP, 'question');
  expect(g(scopeCheckout, 'branch', '--show-current')).toBe(scope.branch);
  expect(result3.blockers).toContainEqual(expect.objectContaining({ kind: 'scope_gap', text: gapText(realpathSync(scopeCheckout)) }));
  stillPending(scope, scopeCheckout);

  const direct = deferredGate('direct-unchecked-sync', { touchesFeature: true, unchecked: true });
  const started = await start(direct.fx.repo, PROP, 'spec-writer');
  expect(started.code, started.stderr).toBe(0);
  expect(g(direct.fx.repo, 'branch', '--show-current')).toBe(direct.branch);
  expect(g(direct.fx.repo, 'merge-base', 'HEAD', direct.base)).toBe(direct.base);
  expect(ticket(direct.fx.repo, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });

  const refused = deferredGate('direct-unchecked-scope', { unchecked: true });
  const denied = await start(refused.fx.repo, PROP, 'spec-writer');
  expect(denied.code).toBe(1);
  expect(denied.stderr).toContain(gapText(realpathSync(refused.fx.repo)));
  expect(g(refused.fx.repo, 'branch', '--show-current')).toBe(refused.branch);
  stillPending(refused, refused.fx.repo);

  const dependency = deferredGate('next-unchecked-dependency', { touchesFeature: true, unchecked: true, dependency: true });
  const before = g(dependency.fx.repo, 'worktree', 'list', '--porcelain');
  expect(wait(await next(dependency.fx.repo, PROP), PROP, 'depends_on').reason?.tickets).toEqual([DEP]);
  expect(g(dependency.fx.repo, 'worktree', 'list', '--porcelain')).toBe(before);
  stillPending(dependency, dependency.fx.repo);
}, TIMEOUT);

it('CLI-009/S13 Rebuild a running entry after a wave start', async () => {
  const third = 'TASK-103';
  const fx = fixture('next-running-wave', [TASK, third], (dir) => {
    pinnedLayout(dir);
    replace(dir, ticketPath(third), 'history: []', 'history:\n' + historyEntry('implementer', '2026-10-29T12:00:00.000Z'));
  });
  const taskTree = tree(fx, TASK);
  const otherTree = tree(fx, third);
  const wave = await invoke(fx.repo, ['next', '--start', '--harness', 'astro', ...JSON_ARGS]);
  expect(wave.code, wave.stderr).toBe(0);
  const all = entries(wave);
  expect(all.map((result) => [result.ticket, result.action]).sort()).toEqual([[TASK, 'delegate'], [third, 'delegate']]);
  expect(all.find((result) => result.ticket === TASK)?.model).toBe('original-builder');
  expect(all.find((result) => result.ticket === third)?.model).toBe('astro-reviewer');

  const feature = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
  const committedTitle = 'Send a message from the current branch';
  const dirtyTitle = 'An uncommitted change to the feature title';
  replace(taskTree, feature, /^title: .*$/m, 'title: ' + committedTitle);
  commit(taskTree, 'Update the ticket branch brief', feature);
  const brief = await liveBrief(taskTree, TASK, 'implementer');
  expect(brief).toContain(committedTitle);
  expect(taskBrief(all.find((result) => result.ticket === TASK)?.task)).not.toContain(committedTitle);
  replace(taskTree, feature, /^title: .*$/m, 'title: ' + dirtyTitle);
  expect(await liveBrief(taskTree, TASK, 'implementer')).toContain(dirtyTitle);
  writeLocal(fx, { delegation: { astro: { implementer: 'different-builder' } } });

  const records = [TASK, third].map((id) => readFileSync(stageRecordPath(fx, id), 'utf8'));
  const before = treeState(taskTree, [ticketPath(TASK), feature]);
  const otherBefore = treeState(otherTree, [ticketPath(third)]);
  const current = rebuiltRunning(await next(fx.repo, TASK, '--harness', 'astro'), taskTree, TASK, 'implementer', 'original-builder', brief);
  expect(current.task).not.toContain(dirtyTitle);
  expect([TASK, third].map((id) => readFileSync(stageRecordPath(fx, id), 'utf8'))).toEqual(records);
  expect(treeState(taskTree, [ticketPath(TASK), feature])).toEqual(before);
  expect(treeState(otherTree, [ticketPath(third)])).toEqual(otherBefore);
  expect(ticket(taskTree, TASK)?.stage).toBe('implementer');
  expect(ticket(otherTree, third)?.stage).toBe('reviewer');
}, TIMEOUT);

it('CLI-009/S18 A running answer shows only a bounded model from the current start', async () => {
  const fx = fixture('next-running-model-bounds', [TASK], (dir) => {
    config(dir, { delegation: { astro: { implementer: 'worker-model' } } });
    const prior = [
      historyEntry('implementer', '2026-10-27T12:00:00.000Z'),
      historyEntry('reviewer', '2026-10-28T12:00:00.000Z', 'changes'),
    ];
    replace(dir, ticketPath(TASK), 'history: []', 'history:\n' + prior.join('\n'));
  });
  const wt = tree(fx, TASK);
  const started = delegate(await next(fx.repo, TASK, '--harness', 'astro'), TASK, 'implementer');
  expect(started.model).toBe('worker-model');
  const current = stageRecord(fx, TASK);
  expect(ticket(wt, TASK)?.history).toHaveLength(2);
  expect(current).toMatchObject({ stage: 'implementer', model: 'worker-model', entries: 2 });

  const path = stageRecordPath(fx, TASK);
  const before = readFileSync(path, 'utf8');
  const stage = treeState(wt, [ticketPath(TASK)]);
  expect(wait(await next(fx.repo, TASK), TASK, 'running')).toMatchObject({ model: 'worker-model', effort: null });
  expect(readFileSync(path, 'utf8')).toBe(before);
  expect(treeState(wt, [ticketPath(TASK)])).toEqual(stage);

  const longest = 'm'.repeat(100);
  const cases = [
    { name: 'a different bounded value in the matching record', patch: { model: longest }, model: longest },
    { name: 'empty model', patch: { model: '' }, model: null },
    { name: 'over the length bound', patch: { model: longest + 'm' }, model: null },
    { name: 'control character', patch: { model: 'one\ntwo' }, model: null },
    { name: 'non-ASCII character', patch: { model: 'modèle' }, model: null },
    { name: 'earlier start', patch: { entries: 0 }, model: null },
    { name: 'another role', patch: { stage: 'reviewer' }, model: null },
    { name: 'no recorded model', patch: { model: undefined }, model: null },
  ];
  for (const { name, patch, model } of cases) {
    const contents = JSON.stringify({ ...current, ...patch }) + '\n';
    writeFileSync(path, contents);
    const running = wait(await next(fx.repo, TASK, '--harness', 'astro'), TASK, 'running');
    expect.soft(running, name).toMatchObject({ role: 'implementer', model, effort: null });
    expect(readFileSync(path, 'utf8'), name).toBe(contents);
    expect(treeState(wt, [ticketPath(TASK)]), name).toEqual(stage);
  }
}, TIMEOUT);

it('CLI-007/S25 Restart a spec review whose feature is committed only on the ticket branch', async () => {
  const { fx, wt } = branchSpec('next-restart-branch-local-feature');
  expect(existsSync(join(fx.repo, FEATURE))).toBe(false);
  const started = await invoke(wt, ['ticket', 'start', PROP, 'spec-review']);
  expect(started.code, started.stderr).toBe(0);
  const restarted = delegate(await next(fx.repo, PROP, '--restart'), PROP, 'spec-review');
  expect(restarted.task).toContain('PRV-009: ' + FEATURE_TITLE);
  expect(restarted.task).not.toContain('PRV-009 does not exist');
  expect(ticket(wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });
}, TIMEOUT);
