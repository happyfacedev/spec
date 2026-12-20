import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import type { Role } from '../../src/core/schemas';
import * as fsOps from '../../src/io/fs';
import { loadReportRefusals } from '../../src/io/report-store';
import { REPO, report, validSpecWriterChecklist } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { configured } from './model-lists-helpers';
import { tree } from './next-waits-fixture';
import {
  approved, cli, commit, config, entry, gitOk, message, names, passed, PROP, put, quote, selectionFixture,
  setTicket, TASK, testsDone, TIMEOUT, type Selection,
} from './stage-selection-fixture';

const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;
const recordPath = (f: Selection, id: string) => join(f.fx.repo, '.git/spec/stages', id + '.json');
const routingPath = (f: Selection, id: string) => join(f.fx.repo, '.git/spec/stages', id + '.routing');
const startRecord = (f: Selection, id: string) => {
  const file = recordPath(f, id);
  return existsSync(file) ? safeJson<Record<string, unknown>>(readFileSync(file, 'utf8')) : undefined;
};
const routingEvidence = (f: Selection, id: string) => {
  const file = routingPath(f, id);
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
};
const ticket = (dir: string, id: string) => {
  const path = `tickets/${id}.md`;
  return parseTicket(path, readFileSync(join(dir, path), 'utf8')).ticket?.data;
};
const inspect = (dir: string, id = TASK, role = 'implementer', input = message('implementer', id)) =>
  cli(dir, 'spec', input, ['check-report', role, id, '--format', 'json']);
const advance = (dir: string, id = TASK, input = message('implementer', id)) =>
  cli(dir, 'spec', input, ['ticket', 'advance', id, '--report', '-', '--format', 'json']);
const start = (dir: string, id: string, role: string) => cli(dir, 'spec', '', ['ticket', 'start', id, role]);

function history(dir: string, id: string, entries: readonly object[]) {
  setTicket(dir, id, (text) => text.replace(/^history:.*(?:\n +[^\n]*)*/m, 'history: ' + JSON.stringify(entries)));
}

function routingFixture(divergeTicket = false) {
  const f = selectionFixture({
    select: false,
    setup: configured({ 'claude-code': { 'spec-writer': 'sonnet', implementer: 'sonnet' } }, { only: [PROP] }),
    configure(cfg) { cfg.baseBranch = 'release'; },
  });
  gitOk(f.fx, 'branch', 'release');
  const wt = tree(f.fx, PROP);
  gitOk(f.fx, 'branch', 'side');
  if (divergeTicket) {
    config(wt, (cfg) => { cfg.baseBranch = 'side'; cfg.testCommand = sideCommand(f); });
    commit(f.fx, 'Ticket config diverts checks to side', wt);
    gitOk(f.fx, 'update-ref', 'refs/heads/side', gitOk(f.fx, '-C', wt, 'rev-parse', 'HEAD'));
  }
  return { ...f, wt };
}

function sideCommand(f: Selection) {
  return `touch ${quote(join(f.scratch, 'side-ran'))} && ${f.full}`;
}

async function firstWriter(f: ReturnType<typeof routingFixture>, viaNext = false) {
  const out = viaNext
    ? await cli(f.wt, 'spec', '', ['next', '--start', '--format', 'json'])
    : await start(f.wt, PROP, 'spec-writer');
  expect(out.code, output(out)).toBe(0);
  expect.soft(startRecord(f, PROP)).toMatchObject({ stage: 'spec-writer', routingBase: 'release' });
}

const writerReport = report([
  'role: spec-writer', `ticket: ${PROP}`, 'result: done', 'summary: Add gemini', 'changed: [PRV-001/S4, SET-001/S4]',
  validSpecWriterChecklist('PRV-001/S4', 'PRV-001/S1'),
].join('\n'));

async function recordWriter(f: ReturnType<typeof routingFixture>) {
  gitOk(f.fx, '-C', f.wt, 'apply', join(REPO, 'evals/reference/PROP-201.spec-writer.patch'));
  const out = await advance(f.wt, PROP, writerReport);
  expect(out.code, output(out)).toBe(0);
  expect(ticket(f.wt, PROP)?.history[0]?.role).toBe('spec-writer');
}

async function laterImplementer(f: ReturnType<typeof routingFixture>) {
  const first = ticket(f.wt, PROP)?.history[0];
  if (!first) throw new Error('The spec-writer must have recorded the first stage');
  history(f.wt, PROP, [first, approved, testsDone]);
  commit(f.fx, 'Record the approved review and tester fixtures', f.wt);
  const out = await start(f.wt, PROP, 'implementer');
  expect(out.code, output(out)).toBe(0);
}

async function unavailable(f: Selection, dir: string, problem: string, id = TASK, caller = dir, role: Role = 'implementer',
  input = message('implementer', id)) {
  const snapshot = () => ({
    ticket: ticket(dir, id),
    head: gitOk(f.fx, '-C', dir, 'rev-parse', 'HEAD'),
    stashes: gitOk(f.fx, 'stash', 'list'),
    refusals: loadReportRefusals(dir, id, role),
    checks: f.checkCount(),
    tests: f.calls().length,
  });
  const before = snapshot();
  expect(before.ticket).toMatchObject({ stage: role, status: 'in_progress' });
  const checked = await inspect(caller, id, role, input);
  expect.soft(checked.code, output(checked)).toBe(1);
  expect.soft(safeJson(checked.stdout), output(checked)).toMatchObject({ ok: false });
  expect.soft(safeJson<{ problems: string[] }>(checked.stdout)?.problems, output(checked)).toContain(problem);
  const advanced = await advance(caller, id, input);
  expect.soft(advanced.code, output(advanced)).toBe(3);
  expect.soft(safeJson(advanced.stdout), output(advanced)).toMatchObject({ ticket: id, status: 'in_progress', next: null });
  expect.soft(safeJson<{ problems: string[] }>(advanced.stdout)?.problems, output(advanced)).toContain(problem);
  expect.soft(snapshot()).toEqual(before);
  expect.soft(existsSync(join(f.scratch, 'side-ran'))).toBe(false);
  return { checked, advanced };
}

it.each(['ticket start', 'next --start', 'legacy'] as const)('PIP-046/S1 A ticket cannot redirect its stage comparison (%s)', async (variant) => {
  if (variant !== 'legacy') {
    const viaNext = variant === 'next --start';
    const f = routingFixture(true);
    config(f.fx.repo, (cfg) => { cfg.baseBranch = 'side'; });
    await firstWriter(f, viaNext);
    expect.soft(routingEvidence(f, PROP)).toBe('');
    await recordWriter(f);
    expect.soft(routingEvidence(f, PROP)).toBe('recorded\n');
    commit(f.fx, 'The primary branch now advertises side');
    await laterImplementer(f);
    expect.soft(routingEvidence(f, PROP)).toBe('recorded\n');
    expect.soft(ticket(f.wt, PROP)?.history[0]?.routingBase).toBe('release');
    expect.soft(startRecord(f, PROP)).toMatchObject({ stage: 'implementer', routingBase: 'release' });
    const restarted = await cli(f.wt, 'spec', '', ['next', PROP, '--restart', '--format', 'json']);
    expect.soft(restarted.code, output(restarted)).toBe(0);
    expect.soft(routingEvidence(f, PROP)).toBe('recorded\n');
    expect.soft(ticket(f.wt, PROP)?.history[0]?.routingBase).toBe('release');
    expect.soft(startRecord(f, PROP)).toMatchObject({ stage: 'implementer', routingBase: 'release' });
    await refusesMissingWork(f, viaNext ? f.fx.repo : f.wt);
    return;
  }

  const legacy = routingFixture(true);
  gitOk(legacy.fx, '-C', legacy.wt, 'apply', join(REPO, 'evals/reference/PROP-201.spec-writer.patch'));
  setTicket(legacy.wt, PROP, (text) => text.replace('status: open', 'status: in_progress').replace('stage: null', 'stage: implementer'));
  history(legacy.wt, PROP, [entry('spec-writer', { routingBase: 'side' }), approved, testsDone]);
  commit(legacy.fx, 'Legacy stage with history naming side', legacy.wt);
  expect(startRecord(legacy, PROP)).toBeUndefined();
  expect(routingEvidence(legacy, PROP)).toBeUndefined();
  await refusesMissingWork(legacy, legacy.fx.repo);
}, TIMEOUT);

async function refusesMissingWork(f: ReturnType<typeof routingFixture>, caller: string) {
  const path = 'src/unremoved.ts';
  put(f.wt, path, 'export function unremoved(): never { throw new Error("SPEC-STUB PROP-201"); }\n');
  commit(f.fx, 'Keep the unremoved stub on the ticket', f.wt);
  gitOk(f.fx, 'update-ref', 'refs/heads/side', gitOk(f.fx, '-C', f.wt, 'rev-parse', 'HEAD'));
  f.results('full', names(f.fx.repo, ['PRV-001', 'SET-001']).map(passed));
  const stub = await inspect(caller, PROP);
  expect.soft(stub.code, output(stub)).toBe(1);
  expect.soft(stub.stdout).toMatch(/(?:stub|SPEC-STUB).*src\/unremoved\.ts|src\/unremoved\.ts.*(?:stub|SPEC-STUB)/i);
  const refused = await advance(caller, PROP);
  expect(refused.code, output(refused)).toBe(1);
  expect.soft(output(refused)).toContain(path);
  put(f.wt, path, 'export const implemented = true;\n');
  const missing = await inspect(caller, PROP);
  expect.soft(missing.code, output(missing)).toBe(1);
  expect.soft(missing.stdout).toContain('no test covers PRV-001/S4');
  const noCoverage = await advance(caller, PROP);
  expect.soft(noCoverage.code, output(noCoverage)).toBe(1);
  expect.soft(output(noCoverage)).toContain('no test covers PRV-001/S4');
  expect.soft(existsSync(join(f.scratch, 'side-ran'))).toBe(false);
}

it('PIP-046/S6 A base that cannot be resolved gives no stage evidence', async () => {
  const recorded = selectionFixture({ select: false, configure(cfg) { cfg.baseBranch = 'release'; } });
  gitOk(recorded.fx, 'branch', 'release');
  gitOk(recorded.fx, 'branch', 'side');
  const wt = tree(recorded.fx, TASK);
  expect((await start(wt, TASK, 'implementer')).code).toBe(0);
  config(wt, (cfg) => { cfg.baseBranch = 'side'; cfg.testCommand = sideCommand(recorded); });
  commit(recorded.fx, 'Ticket config still has a usable side branch', wt);
  gitOk(recorded.fx, 'branch', '-D', 'release');
  await unavailable(recorded, wt, 'base ref release does not exist');

  for (const source of ['detached', 'ticket branch', 'bad config']) {
    const f = selectionFixture({ select: false });
    gitOk(f.fx, 'branch', 'side');
    gitOk(f.fx, 'update-ref', 'refs/remotes/origin/side', 'side');
    gitOk(f.fx, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/side');
    const running = tree(f.fx, TASK);
    const ready = tree(f.fx, 'TASK-103');
    setTicket(running, TASK, (text) => text.replace('status: open', 'status: in_progress').replace('stage: null', 'stage: implementer'));
    history(running, TASK, [entry('implementer', { routingBase: 'side' })]);
    config(running, (cfg) => { cfg.baseBranch = 'side'; });
    commit(f.fx, 'Legacy stage with a usable side branch', running);
    let problem: string;
    if (source === 'detached') {
      gitOk(f.fx, 'switch', '--detach');
      problem = 'the primary checkout is detached';
    } else if (source === 'ticket branch') {
      gitOk(f.fx, 'switch', '-qc', 'ticket/TASK-102');
      problem = 'the primary checkout is on ticket branch ticket/TASK-102';
    } else {
      config(f.fx.repo, (cfg) => { cfg.scenarioTestCommand = ''; });
      commit(f.fx, 'Invalid committed primary configuration');
      problem = 'cannot read committed config spec/config.json on primary checkout branch main';
    }
    await unavailable(f, running, problem);
    const refused = await start(ready, 'TASK-103', 'implementer');
    expect.soft(refused.code, output(refused)).not.toBe(0);
    expect.soft(output(refused)).toContain(problem);
    expect.soft(ticket(ready, 'TASK-103')).toMatchObject({ status: 'open', stage: null });
    expect.soft(startRecord(f, 'TASK-103')?.routingBase).toBeUndefined();
  }

  const direct = selectionFixture({ select: false, configure(cfg) { cfg.baseBranch = 'main'; } });
  gitOk(direct.fx, 'branch', 'ticket/TASK-101');
  gitOk(direct.fx, 'switch', '-qc', 'ticket/TASK-102');
  const problem = 'the primary checkout is on ticket branch ticket/TASK-102';
  const refused = await start(direct.fx.repo, TASK, 'implementer');
  expect.soft(refused.code, output(refused)).toBe(3);
  expect.soft(output(refused)).toContain(problem);
  expect.soft(gitOk(direct.fx, 'branch', '--show-current')).toBe('ticket/TASK-102');
  expect.soft(ticket(direct.fx.repo, TASK)).toMatchObject({ status: 'open', stage: null });
  expect.soft(startRecord(direct, TASK)?.routingBase).toBeUndefined();
  expect.soft(direct.calls()).toEqual([]);
  expect.soft(direct.checkCount()).toBe(0);

  for (const surface of ['check-report', 'advance'] as const) {
    const f = selectionFixture({ select: false, setup(dir) {
      setTicket(dir, TASK, (text) => text.replace('status: open', 'status: in_progress').replace('stage: null', 'stage: implementer'));
    } });
    gitOk(f.fx, 'branch', 'ticket/TASK-101');
    gitOk(f.fx, 'switch', '-qc', 'ticket/TASK-102');
    // Reproduce the checkout and ticket left by a direct start from the older CLI.
    gitOk(f.fx, 'switch', 'ticket/TASK-101');
    expect(startRecord(f, TASK)?.routingBase).toBeUndefined();
    const out = await (surface === 'check-report' ? inspect(f.fx.repo) : advance(f.fx.repo));
    expect.soft(out.code, output(out)).toBe(surface === 'check-report' ? 1 : 3);
    expect.soft(safeJson<{ problems: string[] }>(out.stdout)?.problems, output(out)).toContain(problem);
    expect.soft(gitOk(f.fx, 'branch', '--show-current')).toBe('ticket/TASK-102');
    expect.soft(ticket(f.fx.repo, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
    expect.soft(f.calls()).toEqual([]);
    expect.soft(f.checkCount()).toBe(0);
  }
}, TIMEOUT);

it('PIP-046/S13 Editing the history copy cannot redirect a check', async () => {
  const f = routingFixture();
  await firstWriter(f);
  await recordWriter(f);
  await laterImplementer(f);
  config(f.fx.repo, (cfg) => { cfg.testCommand = sideCommand(f); });
  commit(f.fx, 'Side has a different runnable command');
  gitOk(f.fx, 'update-ref', 'refs/heads/side', 'main');
  const first = ticket(f.wt, PROP)?.history[0];
  if (!first) throw new Error('The first history entry must exist');
  const { routingBase: original, ...withoutRoutingBase } = first;
  expect.soft(original).toBe('release');
  for (const [copy, problem] of [
    [{ ...withoutRoutingBase, routingBase: 'side' }, 'stage-start routingBase release disagrees with first history routingBase side'],
    [withoutRoutingBase, 'first history entry is missing routingBase release recorded at stage start'],
  ] as const) {
    history(f.wt, PROP, [copy, approved, testsDone]);
    commit(f.fx, 'The ticket history no longer matches admission', f.wt);
    await unavailable(f, f.wt, problem, PROP);
  }
}, TIMEOUT);

it('PIP-046/S14 An older pin cannot turn a recorded base into a legacy ticket', async () => {
  for (const afterFirstRecord of [false, true]) {
    const f = routingFixture();
    await firstWriter(f);
    if (afterFirstRecord) {
      await recordWriter(f);
      await laterImplementer(f);
      expect.soft(ticket(f.wt, PROP)?.history[0]?.routingBase).toBe('release');
    } else {
      expect.soft(ticket(f.wt, PROP)?.history).toHaveLength(0);
      gitOk(f.fx, '-C', f.wt, 'apply', join(REPO, 'evals/reference/PROP-201.spec-writer.patch'));
    }
    const phase = afterFirstRecord ? 'recorded\n' : '';
    expect.soft(routingEvidence(f, PROP)).toBe(phase);
    config(f.fx.repo, (cfg) => { cfg.baseBranch = 'side'; });
    commit(f.fx, 'The primary config now points to a different usable base');
    const role = afterFirstRecord ? 'implementer' : 'spec-writer';
    // An older pin replaces the JSON record using its older shape. Any independent evidence remains untouched.
    const { routingBase, ...oldShape } = startRecord(f, PROP) ?? {};
    expect.soft(routingBase).toBe('release');
    put(f.fx.repo, `.git/spec/stages/${PROP}.json`, JSON.stringify(oldShape));
    const input = afterFirstRecord ? message('implementer', PROP) : writerReport;
    const problem = `the stage-start record for ${PROP} is missing routingBase (sync the ticket worktree with main to update its pinned CLI)`;
    await unavailable(f, f.wt, problem, PROP, f.wt, role, input);
    expect.soft(routingEvidence(f, PROP)).toBe(phase);
  }
}, TIMEOUT);

it('PIP-046/S15 Invalid checked-tree config is a lint refusal after base validation', async () => {
  const f = selectionFixture({ select: false, configure(cfg) { cfg.baseBranch = 'release'; } });
  gitOk(f.fx, 'branch', 'release');
  const wt = tree(f.fx, TASK);
  expect((await start(wt, TASK, 'implementer')).code).toBe(0);
  config(wt, (cfg) => { cfg.scenarioTestCommand = ''; });
  commit(f.fx, 'The implementer tree alone has invalid config', wt);
  const checked = await inspect(wt);
  const lint = /L001.*(?:spec\/)?config\.json.*scenarioTestCommand|L001.*scenarioTestCommand.*(?:spec\/)?config\.json/;
  expect.soft(checked.code, output(checked)).toBe(1);
  expect.soft(output(checked)).toMatch(lint);
  const refused = await advance(wt);
  expect.soft(refused.code, output(refused)).toBe(1);
  expect.soft(output(refused)).toMatch(lint);
  expect.soft(loadReportRefusals(wt, TASK, 'implementer')).toBe(1);
  expect.soft(f.calls()).toEqual([]);
  expect.soft(f.checkCount()).toBe(0);

  gitOk(f.fx, 'switch', 'release');
  config(f.fx.repo, (cfg) => { cfg.scenarioTestCommand = ''; });
  commit(f.fx, 'Base config becomes invalid too');
  gitOk(f.fx, 'switch', 'main');
  const problem = 'cannot read stage policy from committed config spec/config.json on release';
  const unable = await unavailable(f, wt, problem);
  for (const out of [unable.checked, unable.advanced]) {
    expect.soft(safeJson<{ problems: string[] }>(out.stdout)?.problems[0], output(out)).toBe(problem);
    expect.soft(output(out)).not.toMatch(lint);
  }
}, TIMEOUT);

it('PIP-046/S16 A direct start from main records main as its routing base', async () => {
  const f = selectionFixture({ select: false, configure(cfg) { cfg.baseBranch = 'main'; } });
  gitOk(f.fx, 'branch', 'side');
  gitOk(f.fx, 'switch', '-qc', 'ticket/TASK-101');
  config(f.fx.repo, (cfg) => { cfg.baseBranch = 'side'; });
  commit(f.fx, 'Ticket config names a different usable base');
  gitOk(f.fx, 'switch', 'main');
  put(f.fx.repo, 'src/base-note.ts', 'export const fromMain = true;\n');
  commit(f.fx, 'Unrelated main commit after the ticket fork');
  const main = gitOk(f.fx, 'rev-parse', 'HEAD');
  expect(f.fx.git('merge-base', '--is-ancestor', main, 'ticket/TASK-101').code).toBe(1);

  const out = await start(f.fx.repo, TASK, 'implementer');
  expect.soft(out.code, output(out)).toBe(0);
  expect.soft(gitOk(f.fx, 'branch', '--show-current')).toBe('ticket/TASK-101');
  expect.soft(f.fx.git('merge-base', '--is-ancestor', main, 'HEAD').code).toBe(0);
  expect.soft(ticket(f.fx.repo, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(startRecord(f, TASK)).toMatchObject({ stage: 'implementer', routingBase: 'main' });
}, TIMEOUT);

it('PIP-046/S21 A failed routing write leaves a stage start retryable', async () => {
  for (const blocked of ['record', 'marker'] as const) {
    const f = routingFixture();
    const record = recordPath(f, PROP);
    const marker = routingPath(f, PROP);
    const blockedPath = blocked === 'record' ? record : marker;
    const replace = fsOps.replaceFileSync;
    let injected = false;
    const write = vi.spyOn(fsOps, 'replaceFileSync').mockImplementation((path, ...args) => {
      if (basename(path) === basename(blockedPath) && fsOps.realPath(dirname(path)) === fsOps.realPath(dirname(blockedPath))) {
        injected = true;
        throw new Error(`injected stage-start ${blocked} write failure`);
      }
      return replace(path, ...args);
    });
    const failed = await start(f.wt, PROP, 'spec-writer').finally(() => { write.mockRestore(); });

    expect(injected, output(failed)).toBe(true);
    expect.soft(failed.code, output(failed)).not.toBe(0);
    if (blocked === 'record') {
      expect.soft(existsSync(record), 'stage-start record after its failed write').toBe(false);
    } else {
      expect.soft(startRecord(f, PROP), 'stage-start record after the failed marker write').toMatchObject({ routingBase: 'release' });
    }
    expect.soft(existsSync(marker), `routing marker after the failed ${blocked} write`).toBe(false);

    const retried = ticket(f.wt, PROP)?.status === 'in_progress'
      ? await cli(f.wt, 'spec', '', ['next', PROP, '--restart', '--format', 'json'])
      : await start(f.wt, PROP, 'spec-writer');
    expect.soft(retried.code, output(retried)).toBe(0);
    expect.soft(startRecord(f, PROP)).toMatchObject({ routingBase: 'release' });
    expect.soft(routingEvidence(f, PROP)).toBe('');
  }
}, TIMEOUT);
