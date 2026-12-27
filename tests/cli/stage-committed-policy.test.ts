import { spawn } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as gitAdapter from '../../src/io/git';
import { REPO, report, tempDir, trackChild, validSpecWriterChecklist } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { writeLocalConfig } from './config-set-helpers';
import { testGitEnv } from '../git-environment';
import { asPerson } from '../person-terminal-helpers';
import { g, merge, otherCommit, project, ticketTree } from './merge-candidate-fixture';
import { tree } from './next-waits-fixture';
import { file, scenarioCommand, scenarioFixture, seed } from './scenario-selection-fixture';
import {
  append, cli, commit, config, gitOk, message, names, passed, PROP, put, quote, selectionFixture, setTicket, TASK, TIMEOUT, waitFor,
} from './stage-selection-fixture';
import { childLoad, loadNotice, loadPoll } from './test-load-fixture';

const output = (out: { stdout: string; stderr: string }) => out.stdout + out.stderr;
const CODE = 'src/app.ts';
const changeSource = (dir: string) => { append(dir, CODE, '\n// Ticket work\n'); };
const check = (dir: string, id = TASK, root = 'spec', flags: string[] = []) =>
  cli(dir, root, message('implementer', id), ['check-report', 'implementer', id, ...flags, '--format', 'json']);
const advance = (dir: string, id = TASK) =>
  cli(dir, 'spec', message('implementer', id), ['ticket', 'advance', id, '--report', '-', '--format', 'json']);
async function start(dir: string, id = TASK, role = 'implementer') {
  const out = await cli(dir, 'spec', '', ['ticket', 'start', id, role]);
  expect(out.code, output(out)).toBe(0);
}

it('PIP-046/S3 Stage policy is fixed for one invocation', async () => {
  for (const changesPolicy of [true, false]) {
    const f = project({ configure(cfg) { cfg.reviewRiskGlobs = []; } });
    g(f.repo, 'branch', 'ticket/TASK-101');
    const wt = ticketTree(f);
    await start(wt);
    changeSource(wt);
    const before = g(f.repo, 'rev-parse', 'main');
    const after = changesPolicy ? (() => {
      config(f.repo, (cfg) => {
        cfg.testCommand = f.tests.replace(' tests ', ' tests-new ');
        cfg.reviewRiskGlobs = [CODE];
      });
      g(f.repo, 'add', 'spec/config.json');
      g(f.repo, 'commit', '-qm', 'Change the full command and match the changed code');
      return g(f.repo, 'rev-parse', 'main');
    })() : otherCommit(f, 'Unrelated base change\n');
    g(f.repo, 'update-ref', 'refs/heads/main', before, after);
    const resolveCommit = gitAdapter.resolveCommit;
    let moved = false;
    const spy = vi.spyOn(gitAdapter, 'resolveCommit').mockImplementation((cwd, ref) => {
      const revision = resolveCommit(cwd, ref);
      if (!moved && revision === before && (ref === 'main' || ref === 'refs/heads/main')) {
        moved = true;
        g(f.repo, 'update-ref', 'refs/heads/main', after, before);
      }
      return revision;
    });
    try {
      const checked = await check(wt);
      expect.soft(checked.code, output(checked)).toBe(0);
      expect(moved).toBe(true);
    } finally {
      spy.mockRestore();
    }
    expect.soft(f.events()).toMatchObject([{ label: 'tests', cwd: realpathSync(wt) }]);
    expect.soft(existsSync(join(f.repo, '.git/spec/test-runs/TASK-101.json'))).toBe(true);

    const result = await advance(wt);
    expect.soft(result.code, output(result)).toBe(0);
    expect.soft(f.events().map(({ label }) => label)).toEqual(changesPolicy ? ['tests', 'tests-new'] : ['tests']);
    expect.soft(safeJson(result.stdout), output(result)).toMatchObject({
      next: changesPolicy ? 'reviewer' : null,
      status: changesPolicy ? 'open' : 'done',
    });
  }
}, TIMEOUT);

const quickTurn = { SPEC_TEST_RUN_NOTICE_INTERVAL_MS: '50', SPEC_TEST_RUN_POLL_INTERVAL_MS: '10' };
function runChild(dir: string, env: NodeJS.ProcessEnv, ...argv: string[]) {
  const child = trackChild(spawn(process.execPath, [
    join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'), ...argv, '--root', join(dir, 'spec'),
  ], { cwd: dir, env: testGitEnv({ ...process.env, ...quickTurn, ...env }), stdio: ['ignore', 'pipe', 'pipe'] }));
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data: Buffer) => { stdout += data.toString(); });
  child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
  return {
    stderr: () => stderr,
    done: new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code) => { resolve({ code, stdout, stderr }); });
    }),
  };
}

it('PIP-046/S5 Ticket edits cannot change the run inputs or widen cache reuse', async () => {
  const f = selectionFixture({ select: false, configure(cfg) {
    cfg.checkCache = 'strict';
    cfg.maxTestRuns = 1;
    cfg.testLoad = { max1m: 1, maxWaitSeconds: 30 };
  } });
  const wt = tree(f.fx, TASK);
  await start(wt);
  config(wt, (cfg) => {
    cfg.checkCache = 'tickets-excluded';
    cfg.maxTestRuns = 2;
    cfg.testLoad = { max1m: 1, maxWaitSeconds: 0 };
  });
  commit(f.fx, 'Ticket attempts to relax the turn, load wait and cache policy', wt);
  changeSource(wt);
  const load = childLoad([0, 0, 0]);
  const setLoad = (one: number, five: number) => {
    const newSample = load.file + '.next';
    writeFileSync(newSample, JSON.stringify([one, five, 0]));
    renameSync(newSample, load.file);
  };
  const env = { ...load.env, [loadPoll]: '10', [loadNotice]: '50' };
  const gate = join(f.scratch, 'holder');
  const reportPath = join(f.scratch, 'agent.md');
  put(f.scratch, 'agent.md', message('implementer'));
  put(f.scratch, 'holder', '');
  f.sequence('full', { body: JSON.stringify({ testResults: [{ assertionResults: [passed('A passing test')] }] }),
    code: 0, hold: 'holder' });
  const holder = runChild(f.fx.repo, env, 'test');
  let direct: ReturnType<typeof runChild> | undefined;
  try {
    await waitFor(() => f.calls().length === 1, holder.done, 'the standalone run holds the test turn');
    setLoad(5, 4);
    direct = runChild(wt, env, 'check-report', 'implementer', TASK, '--report-file', reportPath, '--format', 'json');
    const waitsForTurn = () => /waiting for a test run to finish/.test(direct?.stderr() ?? '');
    await waitFor(() => waitsForTurn() || f.calls().length > 1, direct.done, 'the stage reaches the occupied test turn');
    expect.soft(waitsForTurn()).toBe(true);
    expect.soft(f.calls()).toHaveLength(1);
    rmSync(gate);
    expect((await holder.done).code).toBe(0);
    const waitsForLoad = () => /waiting for load/.test(direct?.stderr() ?? '');
    await waitFor(() => waitsForLoad() || f.calls().length > 1, direct.done, 'the direct check reaches the base load gate');
    expect.soft(waitsForLoad()).toBe(true);
    expect.soft(f.calls()).toHaveLength(1);
  } finally {
    setLoad(0, 0);
    rmSync(gate, { force: true });
    await Promise.all([holder.done, direct?.done]);
  }
  expect.soft(await direct.done).toMatchObject({ code: 0 });
  expect.soft(f.calls()).toMatchObject([{ cwd: realpathSync(f.fx.repo) }, { cwd: realpathSync(wt) }]);
  expect.soft(existsSync(f.kept(TASK))).toBe(true);

  setTicket(wt, TASK, (text) => text.replace('This is a refactor.', 'This remains a refactor.'));
  const advanced = await runChild(wt, env, 'ticket', 'advance', TASK, '--report-file', reportPath).done;
  expect.soft(advanced.code, output(advanced)).toBe(0);
  expect.soft(f.calls().slice(1)).toMatchObject([{ mode: 'full', cwd: realpathSync(wt) }, { mode: 'full', cwd: realpathSync(wt) }]);
}, TIMEOUT);

it('PIP-046/S7 A nested project reads its own committed base policy', async () => {
  const nested = 'apps/example';
  const f = project({ nested });
  const stock = readFileSync(join(f.root, 'spec/config.json'), 'utf8');
  put(f.repo, 'spec/config.json', stock.replace(' tests ', ' tests-outer '));
  g(f.repo, 'add', 'spec/config.json');
  g(f.repo, 'commit', '-qm', 'Add a different top-level policy');
  g(f.repo, 'branch', 'ticket/TASK-101');
  const wt = ticketTree(f);
  const projectRoot = join(wt, nested);
  await start(projectRoot);
  changeSource(projectRoot);
  config(f.root, (cfg) => { cfg.testCommand = f.tests.replace(' tests ', ' tests-nested-base '); });
  g(f.repo, 'add', nested + '/spec/config.json');
  g(f.repo, 'commit', '-qm', 'The nested base command changes after the fork');
  writeLocalConfig(f.repo, { maxWorkers: 6 });
  writeLocalConfig(f.repo, { maxWorkers: 2 }, nested + '/spec/config.local.json');
  const symlink = join(tempDir('spec-nested-policy-alias-'), 'checkout');
  symlinkSync(wt, symlink, 'dir');

  for (const root of [nested + '/spec', join(projectRoot, 'spec'), join(symlink, nested, 'spec')]) {
    const out = await check(wt, TASK, root, ['--fresh']);
    expect.soft(out.code, output(out)).toBe(0);
  }
  expect(f.events()).toMatchObject(Array.from({ length: 3 }, () => ({
    label: 'tests-nested-base', cwd: realpathSync(projectRoot), app: 'base app\n\n// Ticket work\n', workers: '2',
  })));
}, TIMEOUT);

it('PIP-046/S8 A config edit cannot remove a required generated-files check', async () => {
  const f = selectionFixture({
    select: false,
    setup(dir) { put(dir, 'bundle.txt', 'committed bundle\n'); },
    configure(cfg, _selected, _full, scratch) {
      cfg.generated = { globs: ['bundle.txt'], command: `touch ${quote(join(scratch, 'generated'))} && cat ${CODE} > bundle.txt` };
    },
  });
  const command = `touch ${quote(join(f.scratch, 'generated'))} && cat ${CODE} > bundle.txt`;
  const wt = tree(f.fx, TASK);
  await start(wt);
  config(wt, (cfg) => { delete cfg.generated; });
  commit(f.fx, 'Ticket deletes the generator and its output glob', wt);
  changeSource(wt);
  put(wt, 'bundle.txt', 'staged bundle\n');
  gitOk(f.fx, '-C', wt, 'add', 'bundle.txt');
  put(wt, 'bundle.txt', 'working bundle\n');

  const out = await check(wt);
  expect.soft(out.code, output(out)).toBe(1);
  expect.soft(safeJson<{ problems: string[] }>(out.stdout)?.problems, output(out)).toContain(`generated files are stale: bundle.txt; run ${command}`);
  expect.soft(existsSync(join(f.scratch, 'generated'))).toBe(true);
  expect.soft(readFileSync(join(wt, 'bundle.txt'), 'utf8')).toBe('working bundle\n');
  expect.soft(gitOk(f.fx, '-C', wt, 'show', ':bundle.txt')).toBe('staged bundle');
  expect.soft(f.checkCount()).toBe(0);
  expect(f.calls()).toEqual([]);
}, TIMEOUT);

it('PIP-046/S10 A branch cannot raise the stage\'s lint budget', async () => {
  const path = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
  const f = selectionFixture({ select: false, configure(cfg) { cfg.budgets = { 'size.feature': 100 }; } });
  const wt = tree(f.fx, PROP);
  await start(wt, PROP, 'spec-writer');
  config(wt, (cfg) => { cfg.budgets = { 'size.feature': 200 }; });
  const original = readFileSync(join(wt, path), 'utf8').trimEnd();
  const padding = '\n'.repeat(110 - original.split('\n').length);
  put(wt, path, original.replace('\n\n## Behaviour', ' The fallback handles one reply at a time.' + padding + '\n\n## Behaviour') + '\n');
  const input = report([
    'role: spec-writer', `ticket: ${PROP}`, 'result: done', 'summary: Explain the fallback', 'changed: [PRV-002]',
    validSpecWriterChecklist('PRV-002/S1'),
  ].join('\n'));
  const attempts = [
    await cli(wt, 'spec', input, ['check-report', 'spec-writer', PROP, '--format', 'json']),
    await cli(wt, 'spec', input, ['ticket', 'advance', PROP, '--report', '-', '--format', 'json']),
  ];
  for (const out of attempts) {
    expect.soft(out.code, output(out)).toBe(1);
    expect.soft(output(out)).toContain('L011');
    expect.soft(output(out)).toContain('PRV-002');
    expect.soft(output(out)).toContain('110 lines, over its 100-line budget');
  }
  const lint = await cli(wt, 'spec', '', ['lint', '--format', 'json']);
  const findings = safeJson<{ findings: { rule: string; id: string }[] }>(lint.stdout)?.findings;
  expect.soft(lint.code, output(lint)).toBe(0);
  expect(findings).not.toContainEqual(expect.objectContaining({ rule: 'L011', id: 'PRV-002' }));
}, TIMEOUT);

it('PIP-046/S11 Selection uses the commands and file globs at the base tip', async () => {
  for (const scenario of [true, false]) {
    const scope = 'tests/scope.test.ts';
    const smoke = 'tests/smoke.test.ts';
    const other = 'tests/unrelated.test.ts';
    const f = scenarioFixture({ setup(dir) {
      put(dir, scope, '// Scenario tests.\n');
      put(dir, smoke, '// Required smoke tests.\n');
    } });
    const old = join(f.scratch, 'old-selected');
    const current = join(f.scratch, 'new-selected');
    f.results('full', [], { files: [file(scope, f.rows, 100), file(smoke, [passed('smoke')], 100), file(other, [passed('other')], 1000)] });
    await seed(f);
    config(f.fx.repo, (cfg) => {
      delete cfg.scenarioTestCommand;
      cfg.stageTestCommand = `touch ${quote(old)} && ${f.selected}`;
    });
    commit(f.fx, 'Fork configuration has only an older changed-path command');
    const wt = tree(f.fx, TASK);
    await start(wt);
    config(f.fx.repo, (cfg) => {
      cfg.stageTestCommand = `touch ${quote(current)} && ${f.selected}`;
      if (scenario) {
        cfg.scenarioTestCommand = scenarioCommand(f.selected);
        cfg.alwaysRunTestGlobs = [smoke];
      }
    });
    commit(f.fx, 'Install the current policy on the base only');
    changeSource(wt);
    f.results('scenario', [], { files: [file(scope, f.rows), file(smoke, [passed('smoke')])] });
    f.results('selected', f.rows);
    const out = await check(wt);
    expect.soft(out.code, output(out)).toBe(0);
    expect.soft(f.calls().slice(1)).toMatchObject([{
      mode: scenario ? 'scenario' : 'selected', args: scenario ? [scope, smoke] : [CODE, `tickets/${TASK}.md`],
    }]);
    expect.soft(existsSync(old)).toBe(false);
    expect.soft(existsSync(current)).toBe(!scenario);
  }
}, TIMEOUT);

it('PIP-046/S12 A config edit takes effect after publication', async () => {
  const f = project({ configure(cfg, { scratch }) {
    cfg.scenarioTestCommand = `printf '%s\\n' {testFiles} >> ${quote(join(scratch, 'scenario-calls'))} && cp ${quote(join(scratch, 'report-1'))} "{report}"`;
    cfg.fullSuiteGlobs = ['package*.json'];
    cfg.reviewRiskGlobs = [CODE];
  } });
  put(f.root, 'tests/scope.test.ts', '// Scenario scope.\n');
  put(f.root, 'tests/slow.test.ts', '// An unrelated slow file.\n');
  setTicket(f.root, TASK, (text) => text.replace('touches: [CNV-003]', 'touches: [CNV-001]'));
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Scenario selection fixture');
  f.state('report-1', JSON.stringify({ testResults: [
    file('tests/scope.test.ts', names(f.root, ['CNV-001']).map(passed), 10),
    file('tests/slow.test.ts', [passed('slow test')], 100),
  ] }));
  const seedRun = await f.spec(['test']);
  expect(seedRun.code, output(seedRun)).toBe(0);
  g(f.repo, 'branch', 'ticket/TASK-101');
  const wt = ticketTree(f);
  const stageDirectory = realpathSync(wt);
  await start(wt);
  const commandB = f.tests.replace(' tests ', ' tests-B ');
  config(wt, (cfg) => { cfg.testCommand = commandB; });
  g(wt, 'add', 'spec/config.json');
  g(wt, 'commit', '-qm', 'Propose command B in the ticket config');
  changeSource(wt);
  const stage = await advance(wt);
  expect(stage.code, output(stage)).toBe(0);
  expect(safeJson(stage.stdout)).toMatchObject({ next: 'reviewer' });
  const approved = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Approved\nverdict: approve');
  await start(wt, TASK, 'reviewer');
  const reviewed = await cli(wt, 'spec', approved, ['ticket', 'advance', TASK, '--report', '-', '--format', 'json']);
  expect(reviewed.code, output(reviewed)).toBe(0);
  expect(safeJson(reviewed.stdout)).toMatchObject({ status: 'done' });
  const merged = await asPerson(() => merge(f));
  expect(merged.code, output(merged)).toBe(0);
  expect.soft(g(f.repo, 'show', 'main:spec/config.json')).toContain('tests-B');
  expect.soft(f.events()).toMatchObject([
    { label: 'tests', cwd: realpathSync(f.root) },
    { label: 'tests', cwd: stageDirectory },
    { label: 'tests', app: 'base app\n\n// Ticket work\n' },
  ]);
  expect.soft(f.events()[2]?.parents.split(' ')).toHaveLength(2);
  expect.soft(g(f.repo, 'show', `${f.events()[2]?.head ?? 'missing'}:spec/config.json`)).toContain('tests-B');

  g(f.repo, 'branch', 'ticket/TASK-102');
  const later = ticketTree(f, 'TASK-102');
  await start(later, 'TASK-102');
  put(later, 'package.json', readFileSync(join(later, 'package.json'), 'utf8') + '\n');
  const checked = await check(later, 'TASK-102');
  expect.soft(checked.code, output(checked)).toBe(0);
  expect.soft(f.events().slice(3)).toMatchObject([{ label: 'tests-B', cwd: realpathSync(later) }]);
  expect(existsSync(join(f.scratch, 'scenario-calls'))).toBe(false);
}, TIMEOUT);
