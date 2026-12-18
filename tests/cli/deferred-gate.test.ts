import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { git } from '../../src/io/git';
import { tryLock } from '../../src/io/lock';
import { loadReport, saveReport } from '../../src/io/report-store';
import { saveStageStart } from '../../src/io/ticket-state';
import { stageRecordPath } from './model-lists-helpers';
import { APP, KEY_CONTRACT, KEY_TITLE, atRepoLock, deferredGate, gapText, stillPending, type DeferredGateFixture } from './deferred-gate-fixture';
import {
  PROP, TASK, config, delegate, entry, fixture, g, hook, invoke, mergeHead, next, read, replace, ticket, ticketPath, tree, wait, write,
} from './next-waits-fixture';
import { start } from './overlap-fixture';

const TIMEOUT = 120_000;
const FILE = ticketPath(PROP);
const fixTouches = (wt: string, id = 'SET-002') => {
  replace(wt, FILE, /^touches: .*$/m, `touches: [settings.ApiKey, ${id}]`);
};

function expectSynced(s: DeferredGateFixture, wt = s.wt, base = s.base): void {
  expect(g(wt, 'merge-base', 'HEAD', base)).toBe(base);
  expect(ticket(wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });
}

function expectLiveRepair(s: DeferredGateFixture): void {
  expectSynced(s);
  expect(ticket(s.wt, PROP)?.touches).toEqual([KEY_CONTRACT, 'SET-002']);
  expect(g(s.wt, 'diff', '--', FILE)).toContain('+touches: [settings.ApiKey, SET-002]');
  expect(g(s.wt, 'show', 'HEAD:' + FILE)).not.toContain('SET-002');
}

it('PIP-002/S35 A direct start checks scope on the synced branch', async () => {
  const s = deferredGate('direct-deferred-scope');
  const refused = await start(s.wt, PROP, 'spec-writer');
  expect.soft(refused.code).toBe(1);
  expect.soft(refused.stderr).toContain(gapText(s.wt));
  stillPending(s);
  fixTouches(s.wt);
  const retried = await start(s.wt, PROP, 'spec-writer');
  expect(retried.code, retried.stderr).toBe(0);
  expectLiveRepair(s);
}, TIMEOUT);

it('TKT-008/S16 A scope gap names the ticket file in its worktree', async () => {
  const id = 'PROP-903';
  for (const store of ['tickets', 'work/tickets']) {
    const fx = fixture('gate-worktree-path', [PROP], (dir) => {
      replace(dir, FILE, /^touches: .*$/m, 'touches: [settings.ApiKey]');
      replace(dir, FILE, 'id: PROP-201', 'id: ' + id);
      renameSync(join(dir, FILE), join(dir, ticketPath(id)));
      if (store !== 'tickets') {
        config(dir, { tickets: { adapter: 'files', dir: store } });
        mkdirSync(dirname(join(dir, store)), { recursive: true });
        renameSync(join(dir, 'tickets'), join(dir, store));
      }
    });
    const wt = tree(fx, id, join(realpathSync(fx.repo) + '.worktrees', 'chat trees', id));
    const diagnostic = gapText(wt, id, store);
    const text = await invoke(fx.repo, ['gate', id]);
    expect.soft(text.code).toBe(1);
    expect.soft(text.stdout.split('\n')).toContain('- scope_gap SET-002: ' + diagnostic);
    const json = await invoke(fx.repo, ['gate', id, '--format', 'json']);
    expect.soft(json.code).toBe(1);
    expect.soft(entry(json).blockers).toContainEqual(expect.objectContaining({ kind: 'scope_gap', id: 'SET-002', text: diagnostic }));
  }
}, TIMEOUT);

it('CLI-009/S23 Next can repair a scope gap introduced on the base', async () => {
  for (const mode of ['json', 'text', 'hook']) {
    const s = deferredGate('next-deferred-scope-' + mode);
    const diagnostic = gapText(s.wt);
    if (mode === 'json') {
      const out = await next(s.fx.repo, PROP);
      const result = entry(out);
      expect.soft(out.code).toBe(1);
      expect.soft(result).toMatchObject({ action: 'waiting', reason: { kind: 'question' } });
      expect.soft(result.blockers).toContainEqual(expect.objectContaining({ kind: 'scope_gap', id: 'SET-002', text: diagnostic }));
    } else if (mode === 'text') {
      const out = await invoke(s.fx.repo, ['next', PROP]);
      expect.soft(out.code).toBe(1);
      expect.soft(out.stdout).toContain(diagnostic);
    } else {
      const out = await hook(s.fx, PROP);
      expect.soft(out.decision).toBe('deny');
      expect.soft(out.reason).toContain(diagnostic);
    }
    stillPending(s);

    fixTouches(s.wt);
    if (mode === 'json') {
      const result = delegate(await next(s.fx.repo, PROP), PROP, 'spec-writer');
      expect(result.worktree).toBe(s.wt);
      expect(result.task).toContain(KEY_TITLE);
    } else if (mode === 'text') {
      const out = await invoke(s.fx.repo, ['next', PROP]);
      expect(out.code, out.stderr || out.stdout).toBe(0);
      expect(out.stdout).toContain(KEY_TITLE);
    } else {
      const result = await hook(s.fx, PROP);
      expect(result.decision, result.reason).toBe('allow');
      expect(result.prompt).toContain(KEY_TITLE);
    }
    expectLiveRepair(s);
    g(s.wt, 'restore', '--', FILE);
    const committedGate = await invoke(s.wt, ['gate', PROP, '--format', 'json']);
    expect(committedGate.code).toBe(1);
    expect(entry(committedGate).blockers).toContainEqual(expect.objectContaining({ kind: 'scope_gap', text: diagnostic }));
  }

  const missing = deferredGate('next-deferred-scope-missing-id');
  fixTouches(missing.wt, 'SET-099');
  const result = wait(await next(missing.fx.repo, PROP), PROP, 'question');
  expect(result.blockers).toContainEqual(expect.objectContaining({ id: 'SET-099', kind: 'unresolved' }));
  stillPending(missing);
}, TIMEOUT);

it('CLI-009/S24 A sync conflict takes precedence over a stale scope refusal', async () => {
  const s = deferredGate('next-deferred-conflict', { conflict: APP, touchesFeature: true });
  const out = await next(s.fx.repo, PROP);
  const result = entry(out);
  expect.soft(out.code).toBe(1);
  expect.soft(result).toMatchObject({ action: 'waiting', reason: { kind: 'sync-conflict', paths: [APP] } });
  const diagnostic = 'syncing ticket/PROP-201 with main conflicts in src/app.ts; a person must merge';
  expect.soft(result.blockers?.map(({ text }) => text).join('\n')).toContain(diagnostic);
  expect.soft(result.blockers?.map(({ kind }) => kind)).not.toContain('scope_gap');
  expect.soft(result.blockers?.map(({ kind }) => kind)).not.toContain('unresolved');
  stillPending(s);

  const source = 'src/conversation/export.ts';
  const directRepo = deferredGate('direct-deferred-conflict', { id: TASK, conflict: source, touchesFeature: true });
  const direct = await start(directRepo.wt, TASK, 'implementer');
  const directDiagnostic = 'syncing ticket/TASK-101 with main conflicts in ' + source + '; a person must merge';
  expect.soft(direct.code).toBe(1);
  expect.soft(direct.stderr.trim()).toBe(directDiagnostic + '. TASK-101 is blocked; ticket/TASK-101 is as it was.');
  expect.soft(ticket(directRepo.wt, TASK)).toMatchObject({
    status: 'blocked', stage: null,
    questions: [expect.objectContaining({ kind: 'blocker', raised_by: 'implementer', text: directDiagnostic })],
  });
  expect(g(directRepo.wt, 'rev-parse', 'HEAD')).toBe(directRepo.before);
  expect(mergeHead(directRepo.wt)).toBeNull();
  expect(g(directRepo.wt, 'status', '--porcelain')).toBe(' M ' + ticketPath(TASK));
}, TIMEOUT);

it('CLI-009/S25 A question introduced by sync holds admission', async () => {
  const s = deferredGate('next-deferred-question', { question: true, touchesFeature: true });
  const result = wait(await next(s.fx.repo, PROP), PROP, 'question');
  expect.soft(result.reason?.questions).toContain('SET-002#Q1');
  stillPending(s);
}, TIMEOUT);

async function moveBaseBeforeAdmission(s: DeferredGateFixture, run: () => ReturnType<typeof next>) {
  let newBase: string | undefined;
  const spy = atRepoLock(s, () => {
    expect(newBase).toBeUndefined();
    expect(g(s.fx.repo, 'merge-base', s.branch, s.base)).toBe(s.base);
    const tree = g(s.fx.repo, 'rev-parse', 'main^{tree}');
    newBase = g(s.fx.repo, 'commit-tree', tree, '-p', s.base, '-m', 'Another ticket lands on main');
    g(s.fx.repo, 'update-ref', 'refs/heads/main', newBase, s.base);
  });
  try {
    const out = await run();
    expect.soft(newBase, 'the request must reach the repository admission lock').toBeDefined();
    return { out, newBase };
  } finally {
    spy.mockRestore();
  }
}

it('CLI-009/S26 The base advances while start waits for admission', async () => {
  const diagnostic = 'main moved before admission; run it again';
  for (const mode of ['next', 'direct']) {
    const s = deferredGate('base-moves-' + mode, { touchesFeature: true });
    const run = () => mode === 'next' ? next(s.fx.repo, PROP) : start(s.wt, PROP, 'spec-writer');
    const { out, newBase } = await moveBaseBeforeAdmission(s, run);
    expect.soft(out.code).toBe(1);
    if (mode === 'next') {
      expect.soft(entry(out)).toMatchObject({ action: 'error' });
      expect.soft(entry(out).blockers?.map(({ text }) => text).join('\n')).toContain(diagnostic);
      expect.soft(entry(out)).not.toHaveProperty('reason');
      expect.soft(entry(out)).not.toHaveProperty('task');
    } else {
      expect.soft(out.stderr).toContain(diagnostic);
    }
    stillPending(s);
    expect(g(s.fx.repo, 'rev-parse', 'main')).toBe(newBase);
    expect(git(s.wt, ['merge-base', '--is-ancestor', 'main', 'HEAD']).code).toBe(1);

    const retry = await run();
    if (mode === 'next') delegate(retry, PROP, 'spec-writer');
    else {
      expect(retry.code, retry.stderr).toBe(0);
      expect(retry.stdout.trim()).toBe('PROP-201: stage spec-writer on ticket/PROP-201');
    }
    expectSynced(s, s.wt, newBase);
  }
}, TIMEOUT);

it('CLI-009/S27 The checkout after a refused start', async () => {
  const gap = deferredGate('direct-no-checkout-gap', { unchecked: true });
  const scope = await start(gap.fx.repo, PROP, 'spec-writer');
  expect.soft(scope.code).toBe(1);
  expect.soft(scope.stderr).toContain(gapText(realpathSync(gap.fx.repo)));
  expect.soft(g(gap.fx.repo, 'branch', '--show-current')).toBe(gap.branch);
  stillPending(gap, gap.fx.repo);

  const stale = deferredGate('direct-no-checkout-stale', { unchecked: true, touchesFeature: true });
  const { out, newBase } = await moveBaseBeforeAdmission(stale, () => start(stale.fx.repo, PROP, 'spec-writer'));
  expect.soft(out.code).toBe(1);
  expect.soft(out.stderr).toContain('main moved before admission; run it again');
  expect.soft(g(stale.fx.repo, 'branch', '--show-current')).toBe('main');
  expect.soft(g(stale.fx.repo, 'rev-parse', 'HEAD')).toBe(newBase);
  stillPending(stale, stale.fx.repo);

  const timed = deferredGate('direct-no-checkout-timeout', { unchecked: true, touchesFeature: true });
  const path = join(timed.fx.repo, '.git/spec/start.lock');
  const lock = tryLock(path);
  if (!lock.ok) throw new Error('test could not acquire ' + path);
  let reached = false;
  const spy = atRepoLock(timed, () => {
    reached = true;
    expect(g(timed.fx.repo, 'branch', '--show-current')).toBe(timed.branch);
    expect(g(timed.fx.repo, 'merge-base', timed.branch, timed.base)).toBe(timed.base);
  });
  try {
    const result = await start(timed.fx.repo, PROP, 'spec-writer');
    expect.soft(reached).toBe(true);
    expect.soft(result.code).toBe(1);
    expect.soft(result.stderr).toContain('another stage start');
    expect.soft(g(timed.fx.repo, 'branch', '--show-current')).toBe('main');
    stillPending(timed, timed.fx.repo);
  } finally {
    spy.mockRestore();
    lock.release();
  }
}, TIMEOUT);

it('CLI-007/S26 Restart can repair a scope gap introduced on the base', async () => {
  const s = deferredGate('restart-deferred-scope', { running: true });
  const partial = 'src/partial.ts';
  const edit = 'the uncommitted spec-writer edit\n';
  write(s.wt, partial, edit);
  saveStageStart(s.wt, PROP, 'spec-writer', '2026-10-28T08:00:00.000Z');
  const record = stageRecordPath(s.fx, PROP);
  const started = readFileSync(record, 'utf8');
  const runningTicket = read(s.wt, FILE);
  saveReport(s.wt, PROP, 'kept report');

  const result = wait(await next(s.fx.repo, PROP, '--restart'), PROP, 'question');
  expect.soft(result.blockers).toContainEqual(expect.objectContaining({ kind: 'scope_gap', text: gapText(s.wt) }));
  expect.soft(g(s.wt, 'rev-parse', 'HEAD')).toBe(s.before);
  expect.soft(g(s.wt, 'stash', 'list', '--format=%s')).toContain('PROP-201 spec-writer: blocked');
  expect.soft(g(s.wt, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').split('\n')).toContain(partial);
  expect.soft(existsSync(join(s.wt, partial))).toBe(false);
  expect.soft(read(s.wt, FILE)).toBe(runningTicket);
  expect.soft(readFileSync(record, 'utf8')).toBe(started);
  expect.soft(loadReport(s.wt, PROP)).toBe('kept report');

  fixTouches(s.wt);
  const retried = delegate(await next(s.fx.repo, PROP, '--restart'), PROP, 'spec-writer');
  expect(retried.task).toContain(KEY_TITLE);
  expect(read(s.wt, partial)).toBe(edit);
  expectLiveRepair(s);
}, TIMEOUT);
