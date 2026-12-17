import { cpSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { safeJson } from './build-lane-fixture';
import { rawResult } from './early-run-fixture';
import {
  advance, append, check, checkJson, cli, commit, config, failed, gitOk, implemented, message, passed,
  put, reopened, reviewed, setTicket, start, testsDone, withHistory, TASK, TIMEOUT,
} from './stage-selection-fixture';
import {
  body, BRANCH, callsSince, file, FIRST, inventory, OTHER, records, runningBaseline, scenarioCommand, scenarioFixture, seed,
} from './scenario-selection-fixture';

const CODE = 'src/app.ts';
const SECOND = 'tests/second.test.ts';
const DRAFT_A = 'tests/draft-a.test.ts';
const DRAFT_B = 'tests/draft-b.test.ts';
const DRAFT = 'restores a draft';
const changed = (repo: string) => { append(repo, CODE, '\n// Work in progress.\n'); };

it.each(['identical', 'arguments differ', 'base moves', 'revision missing', 'revision differs'] as const)(
  'PIP-041/S11 Advance compares the selected arguments and config revision (%s)', async (variant) => {
    const f = scenarioFixture({ setup(dir) { put(dir, SECOND, '// Already present on both trees.\n'); } });
    await seed(f);
    const baseRoot = join(f.scratch, 'base');
    gitOk(f.fx, 'worktree', 'add', '--detach', '-q', baseRoot, 'main');
    await start(f, 'implementer');
    runningBaseline(f);
    const baseBefore = gitOk(f.fx, 'rev-parse', 'main');
    gitOk(f.fx, 'commit', '--allow-empty', '-qm', 'New config revision with identical contents');
    const secondCommit = gitOk(f.fx, 'rev-parse', 'HEAD');
    changed(f.fx.repo);
    const first = f.calls().length;
    const checked = await check(f);
    expect.soft(checkJson(checked).ok, checked.stdout + checked.stderr).toBe(true);
    callsSince(f, first, ['scenario'], [FIRST]);
    if (variant === 'arguments differ') {
      f.results('full', [], { files: [...inventory(f.rows), file(SECOND, [f.rows[0] ?? passed('PRV-002/S1')], 1000)] });
      await seed(f, baseRoot, '2026-10-27T12:00:00.002Z');
    }
    if (variant === 'base moves') gitOk(f.fx, 'update-ref', 'refs/heads/main', secondCommit);
    if (variant === 'revision missing' || variant === 'revision differs') {
      const path = f.kept(TASK);
      expect.soft(existsSync(path), 'a finished stage check writes a cache entry').toBe(true);
      if (existsSync(path)) {
        const kept = safeJson<Record<string, unknown>>(readFileSync(path, 'utf8')) ?? {};
        const context = kept['context'];
        const container = typeof context === 'object' && context !== null && Object.hasOwn(context, 'configRevision') ? context : kept;
        if (variant === 'revision missing') Reflect.deleteProperty(container, 'configRevision');
        else Object.assign(container, { configRevision: secondCommit });
        put(f.fx.repo, '.git/spec/test-runs/' + TASK + '.json', JSON.stringify(kept));
      }
    }
    const before = f.calls().length;
    const out = await advance(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(out.stdout).toContain('next: reviewer');
    if (variant === 'identical') {
      callsSince(f, before, []);
      expect.soft(out.stderr).toMatch(/^tests: reused /m);
    } else {
      expect.soft(out.stderr).not.toMatch(/^tests: reused /m);
      callsSince(f, before, ['scenario'], variant === 'arguments differ' ? [FIRST, SECOND] : [FIRST]);
    }
    expect(gitOk(f.fx, 'show', `${baseBefore}:spec/config.json`)).toBe(gitOk(f.fx, 'show', `${secondCommit}:spec/config.json`));
  }, TIMEOUT);

it('PIP-026/S8 A checked result is reused only for the same selection (scenario and fallback are distinct)', async () => {
  const f = scenarioFixture();
  await seed(f);
  await start(f, 'implementer');
  changed(f.fx.repo);
  put(f.fx.repo, 'package-trigger.json', '{}\n');
  const before = f.calls().length;
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before, ['full']);
  // Keep the stage tree constant while removing the only reason for running the full suite.
  gitOk(f.fx, 'add', 'package-trigger.json');
  gitOk(f.fx, 'commit', '-qm', 'Put the shared path into the common base');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', gitOk(f.fx, 'rev-parse', 'HEAD'));
  const after = f.calls().length;
  const out = await advance(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(out.stderr).not.toMatch(/^tests: reused /m);
  callsSince(f, after, ['scenario'], [FIRST]);
}, TIMEOUT);

function recovery(mapped: boolean, failFile: string) {
  const f = scenarioFixture({ setup(dir) {
    for (const path of [DRAFT_A, DRAFT_B]) put(dir, path, '// Draft recovery tests.\n');
    const issue = 'BUG-301';
    setTicket(dir, issue, (text) => withHistory(text, [testsDone, implemented, reviewed, reopened()]));
  } });
  f.results('full', [], { files: [...inventory(f.rows), ...(mapped ? [
    file(DRAFT_A, [passed(DRAFT)], 1000), file(DRAFT_B, [passed(DRAFT)], 1000),
  ] : [])] });
  f.results('scenario', [], { files: [file(FIRST, f.rows), file(failFile, [failed(DRAFT)])], code: 1 });
  return { ...f, issue: 'BUG-301' };
}

async function checkRecovery(path: string) {
  const f = recovery(path !== 'unmapped', path);
  await seed(f);
  await start(f, 'implementer', f.issue);
  changed(f.fx.repo);
  const before = f.calls().length;
  if (path === 'unmapped') {
    f.results('full', [], { files: [file(FIRST, f.rows), file(DRAFT_A, [passed(DRAFT)])] });
    const out = await advance(f, 'implementer', f.issue);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(out.stdout).toContain('next: reviewer');
    callsSince(f, before, ['full'], []);
  } else {
    const out = await advance(f, 'implementer', f.issue);
    expect.soft(out.code, out.stdout + out.stderr).toBe(1);
    expect.soft(out.stderr).toContain(DRAFT);
    expect.soft(out.stdout).not.toContain('next: reviewer');
    const calls = callsSince(f, before, ['scenario', 'scenario'], [FIRST, DRAFT_A, DRAFT_B]);
    expect.soft(calls[1]?.args).toEqual([path]);
  }
}

it.each([DRAFT_A, DRAFT_B, 'unmapped'])('PIP-041/S13 Recovery selects the files implicated in the failed merge (%s)', checkRecovery, TIMEOUT);

it('WSP-010/S3 Recovery checks the full suite before returning to review (scenario opt-in uses its mapped failures)', async () => {
  await checkRecovery(DRAFT_A);
}, TIMEOUT);

function expectRecord(f: ReturnType<typeof scenarioFixture>, commitId: string, title: string) {
  const retained = records(f);
  expect.soft(retained).toHaveLength(1);
  const json = JSON.stringify(retained);
  expect.soft(json).toContain(commitId);
  expect.soft(json).toContain(title);
  expect.soft(json).toContain(FIRST);
  expect.soft(json).not.toContain(join(f.fx.repo, FIRST));
  return retained;
}

async function checkFromLaterWorktree(f: ReturnType<typeof scenarioFixture>, branch = 'ticket/TASK-102') {
  const worktree = join(f.scratch, 'later-ticket');
  gitOk(f.fx, 'worktree', 'add', '-qb', branch, worktree, 'HEAD');
  const later = 'TASK-102';
  setTicket(worktree, later, (text) => text.replace(/touches: \[.*\]/, 'touches: [PRV-002]'));
  const started = await cli(worktree, 'spec', '', ['ticket', 'start', later, 'implementer']);
  expect.soft(started.code, started.stdout + started.stderr).toBe(0);
  const before = f.calls().length;
  const checked = await cli(worktree, 'spec', message('implementer', later), ['check-report', 'implementer', later, '--format', 'json']);
  expect.soft(checkJson(checked).ok, checked.stdout + checked.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
}

it.each(['standalone', 'standalone red', 'check-report', 'advance', 'stage red'] as const)(
  'PIP-041/S15 Full runs on committed trees seed the shared store (%s)', async (variant) => {
    const f = scenarioFixture();
    const failedResult = variant === 'standalone red' || variant === 'stage red';
    const title = f.rows[0]?.title ?? 'PRV-002/S1 Fallback enabled';
    if (failedResult) {
      const first = inventory([failed(title), ...f.rows.slice(1)]);
      f.sequence('full', { body: body(...first), code: 1 },
        { body: body(file(FIRST, [passed(title), passed('Rerun-only title')])), code: 0 });
    }
    const standalone = variant.startsWith('standalone');
    if (!standalone) {
      await start(f, 'implementer');
      runningBaseline(f);
    }
    const commitId = gitOk(f.fx, 'rev-parse', 'HEAD');
    const out = standalone ? await f.fx.spec('', 'test')
      : variant === 'advance' ? await advance(f) : await check(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(variant === 'standalone red' ? 1 : 0);
    if (variant === 'advance') expect(gitOk(f.fx, 'rev-parse', 'HEAD')).not.toBe(commitId);
    const retained = expectRecord(f, commitId, title);
    if (failedResult) expect.soft(JSON.stringify(retained)).toContain('"failed"');
    expect.soft(JSON.stringify(retained)).not.toContain('Rerun-only title');
    await checkFromLaterWorktree(f);
  }, TIMEOUT);

async function checkRetentionAfterConfigEdit(variant: 'removes' | 'adds') {
  const f = scenarioFixture({ configure(cfg) {
    if (variant === 'adds') delete cfg.scenarioTestCommand;
    delete cfg.fullSuiteGlobs;
  } });
  gitOk(f.fx, 'switch', '-qc', BRANCH);
  config(f.fx.repo, (cfg) => {
    if (variant === 'removes') delete cfg.scenarioTestCommand;
    else cfg.scenarioTestCommand = scenarioCommand(f.selected);
  });
  commit(f.fx, 'Ticket changes the opt-in');
  await start(f, 'implementer');
  commit(f.fx, 'Record the running ticket on its branch');
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  callsSince(f, 0, ['full'], []);
  if (variant === 'removes') expectRecord(f, gitOk(f.fx, 'rev-parse', 'HEAD'), f.rows[0]?.title ?? 'PRV-002/S1');
  else expect.soft(records(f)).toEqual([]);
}

it('PIP-041/S15 Full runs on committed trees seed the shared store (branch removes opt-in)', async () => {
  await checkRetentionAfterConfigEdit('removes');
}, TIMEOUT);

it('PIP-041/S16 Ineligible runs leave the store empty (branch adds opt-in)', async () => {
  await checkRetentionAfterConfigEdit('adds');
}, TIMEOUT);

it('PIP-041/S15 Full runs on committed trees seed the shared store (another project root cannot read the map)', async () => {
  const f = scenarioFixture();
  cpSync(join(f.fx.repo, 'spec'), join(f.fx.repo, 'nested/spec'), { recursive: true });
  for (const name of ['src', 'tests', 'tickets']) cpSync(join(f.fx.repo, name), join(f.fx.repo, 'nested', name), { recursive: true });
  commit(f.fx, 'Two projects in one repository');
  await seed(f);
  const root = join(f.fx.repo, 'nested');
  const started = await cli(root, 'spec', '', ['ticket', 'start', TASK, 'implementer']);
  expect.soft(started.code, started.stdout + started.stderr).toBe(0);
  runningBaseline(f);
  const before = f.calls().length;
  const out = await cli(root, 'spec', message('implementer'), ['check-report', 'implementer', TASK, '--format', 'json']);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(callsSince(f, before, ['full'], [])[0]?.cwd).toBe(realpathSync(root));
}, TIMEOUT);

function mergeFixture(variant: 'publish' | 'discard') {
  const f = scenarioFixture({ setup(dir) {
    const id = 'TASK-105';
    put(dir, 'tickets/' + id + '.md', `---
id: ${id}
type: task
title: Fix the provider
status: open
stage: null
touches: [PRV-002]
history: []
---
Keep provider selection working.
`);
  }, recordMergeParents: true });
  const id = 'TASK-105';
  const dir = join(f.scratch, 'ticket-worktree');
  gitOk(f.fx, 'worktree', 'add', '-qb', 'ticket/' + id, dir);
  setTicket(dir, id, (text) => withHistory(text.replace('status: open', 'status: done'), [implemented, reviewed]));
  config(dir, (cfg) => { cfg.testCommand = 'different-runner {report} {filter}'; });
  changed(dir);
  commit(f.fx, 'Done ticket with a different configured full command', dir);
  if (variant === 'discard') f.results('full', [], { code: 1, files: [file(FIRST, [failed(DRAFT)], 1000)] });
  return { ...f, id, dir };
}

it('PIP-041/S15 Full runs on committed trees seed the shared store (published merge)', async () => {
  const f = mergeFixture('publish');
  const old = gitOk(f.fx, 'rev-parse', 'HEAD');
  const merged = await f.fx.spec('', 'merge', f.id);
  expect.soft(merged.code, merged.stdout + merged.stderr).toBe(0);
  const [call] = callsSince(f, 0, ['full'], []);
  expect.soft(call?.base).toBe('');
  expect.soft(existsSync(call?.cwd ?? '')).toBe(false);
  const candidate = gitOk(f.fx, 'rev-parse', 'HEAD');
  expect.soft(candidate).not.toBe(old);
  expectRecord(f, candidate, f.rows[0]?.title ?? 'PRV-002/S1');
  // A later ticket must inherit the valid command from its own base project.
  config(f.fx.repo, (cfg) => { cfg.testCommand = f.full; });
  commit(f.fx, 'Restore the normal project test command');
  await checkFromLaterWorktree(f);
}, TIMEOUT);

it('PIP-041/S12 Partial results supply no verdict, and merge still runs the suite (merge)', async () => {
  const f = scenarioFixture();
  await seed(f);
  await start(f, 'implementer');
  changed(f.fx.repo);
  const before = f.calls().length;
  const checked = await check(f);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  callsSince(f, before, ['scenario'], [FIRST]);
  // Complete the governance history without running stage checks again.
  setTicket(f.fx.repo, TASK, (text) => text.replace('status: in_progress', 'status: done')
    .replace('stage: implementer', 'stage: null').replace(/^history:.*$/m, 'history: ' + JSON.stringify([implemented, reviewed])));
  expect(f.fx.ticket(TASK)).toMatchObject({ status: 'done', stage: null });
  config(f.fx.repo, (cfg) => { cfg.testCommand = 'wrong-full-command {report} {filter}'; });
  commit(f.fx, 'Completed ticket even with a different branch test command');
  gitOk(f.fx, 'switch', '-q', 'main');
  const after = f.calls().length;
  const merged = await f.fx.spec('', 'merge', TASK);
  expect.soft(merged.code, merged.stdout + merged.stderr).toBe(0);
  const [call] = callsSince(f, after, ['full'], []);
  expect.soft(call?.base).toBe('');
  expect.soft(call?.cwd).not.toBe(f.fx.repo);
}, TIMEOUT);

it.each(['filtered', 'staged', 'unstaged', 'untracked', 'cut off', 'runner edits', 'opted out', 'discarded merge'] as const)(
  'PIP-041/S16 Ineligible runs leave the store empty (%s)', async (variant) => {
    if (variant === 'discarded merge') {
      const f = mergeFixture('discard');
      const out = await f.fx.spec('', 'merge', f.id);
      expect.soft(out.code, out.stdout + out.stderr).toBe(1);
      expect.soft(out.stdout + out.stderr).toContain(DRAFT);
      callsSince(f, 0, ['full', 'full']);
      expect.soft(records(f)).toEqual([]);
      return;
    }
    const f = scenarioFixture({ configure(cfg) {
      if (variant === 'opted out') {
        delete cfg.scenarioTestCommand;
        delete cfg.fullSuiteGlobs;
      }
    } });
    if (variant !== 'opted out') {
      await start(f, 'implementer');
      runningBaseline(f);
    }
    if (variant === 'staged' || variant === 'unstaged') changed(f.fx.repo);
    if (variant === 'staged') gitOk(f.fx, 'add', CODE);
    if (variant === 'untracked') put(f.fx.repo, 'new.md', 'Untracked change.\n');
    if (variant === 'cut off') rawResult(f, 'full', '{"testResults":[', 1);
    if (variant === 'runner edits') f.sequence('full', { body: body(...inventory(f.rows)), code: 0, edit: CODE });
    const standalone = await f.fx.spec('', 'test', ...(variant === 'filtered' ? ['PRV-002/S1'] : []));
    expect.soft(standalone.code, standalone.stdout + standalone.stderr).toBe(variant === 'cut off' ? 1 : 0);
    callsSince(f, 0, ['full']);
    expect.soft(records(f)).toEqual([]);
    if (variant === 'cut off') f.results('full', [], { files: inventory(f.rows) });
    if (variant === 'opted out') await start(f, 'implementer');
    const before = f.calls().length;
    const out = await check(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    // The branch has a changed ticket path, so changed-path mode still applies for opt-out.
    callsSince(f, before, [variant === 'opted out' ? 'selected' : 'full']);
  }, TIMEOUT);

it('PIP-041/S16 Ineligible runs leave the store empty (flaky rerun does not add a record)', async () => {
  const f = scenarioFixture();
  await start(f, 'implementer');
  runningBaseline(f);
  const title = f.rows[0]?.title ?? 'PRV-002/S1 Fallback enabled';
  f.sequence('full', { body: body(file(FIRST, [failed(title), ...f.rows.slice(1)], 1000), file(OTHER, [passed('Unrelated')], 99000)), code: 1 },
    { body: body(file(FIRST, [passed(title), passed('Only in rerun')], 1000)), code: 0 });
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  callsSince(f, 0, ['full', 'full']);
  const retained = expectRecord(f, gitOk(f.fx, 'rev-parse', 'HEAD'), title);
  expect.soft(JSON.stringify(retained)).not.toContain('Only in rerun');
}, TIMEOUT);
