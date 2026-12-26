import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { report, tempDir, trackChild, validSpecWriterChecklist, writeFixtureReport } from '../helpers';
import { JEST_INTERRUPTED, withRunLimit } from './early-run-fixture';
import { documentationStage, readCheck, SET_TITLE } from './documents-fixture';
import {
  advance, append, check, checkJson, cli, commit, config, failed, message, names, passed, pending, proposal,
  gitOk, put, quote, selectionFixture, start, tester, waitFor, PROP, PRV, SET, TASK, TIMEOUT, type Row, type Selection,
} from './stage-selection-fixture';

const SAVE = 'saves a draft';
const OPEN = 'opens a draft';
const LIST = 'lists drafts';
const SAVE_FILE = 'tests/save.test.ts';
const OTHER_FILE = 'tests/archive.test.ts';
const lines = (out: { stderr: string }) => out.stderr.split('\n').filter((line) => line.startsWith('flaky: '));
const notice = (name: string) => `flaky: ${name} failed, then passed on the rerun`;
const testProblem = (name: string) => 'tests fail (exit 1): ' + name;
const jest = (...testResults: object[]) => JSON.stringify({ testResults });
const file = (name: string | undefined, assertionResults: Row[], status = 'passed', message = '') =>
  ({ name, assertionResults, status, message });
const result = (code: number, ...rows: Row[]) => ({ code, body: jest(file(undefined, rows)) });
const raw = (code: number, body: string) => ({ code, body });
const checkFresh = (f: Selection) =>
  cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK, '--fresh', '--format', 'json']);

async function stage(opts: Parameters<typeof selectionFixture>[0] = { select: false, configure(cfg, _selected, full) {
  cfg.testCommand = full.replace(" '{filter}'", '');
} }) {
  const f = selectionFixture({ ...opts, setup(dir) {
    for (const path of [SAVE_FILE, OTHER_FILE]) put(dir, path, '// fixture\n');
    opts.setup?.(dir);
  } });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Save drafts\n');
  return f;
}

function checkAccepted(out: Awaited<ReturnType<typeof check>>, flakes: string[]) {
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(checkJson(out)).toMatchObject({ ok: true, problems: [] });
  expect(lines(out).sort()).toEqual(flakes.map(notice).sort());
}

function rejects(out: Awaited<ReturnType<typeof check>>, name = SAVE, flakes: string[] = []) {
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(checkJson(out).problems.join('\n')).toContain(name);
  expect(lines(out).sort()).toEqual(flakes.map(notice).sort());
}

function expectSelection(filter: string | undefined, matches: string[], misses: string[]) {
  expect(filter).toBeTruthy();
  const pattern = new RegExp(filter ?? '');
  for (const name of matches) expect(pattern.test(name), name).toBe(true);
  for (const name of misses) expect(pattern.test(name), name).toBe(false);
}

const invocationCount = (f: Selection, after: number, count: number) => {
  expect(f.calls().slice(after)).toHaveLength(count);
};

it('PIP-032/S1 Several failing tests pass a single name-filtered rerun', async () => {
  for (const reuse of [false, true]) {
    const f = await stage({ select: false, configure(cfg) { cfg.flakyRerun = false; } });
    const base = join(f.scratch, 'base');
    gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
    config(base, (cfg) => { delete cfg.flakyRerun; });
    commit(f.fx, 'The base tip enables the default rerun policy', base);
    f.sequence('full', result(1, failed(OPEN), failed(SAVE), passed(LIST)), result(0, passed(OPEN), passed(SAVE)));
    if (reuse) {
      // The finish hook checks the report-file form before advance reads the kept evidence.
      const path = join(f.scratch, 'final.md');
      put(f.scratch, 'final.md', message('implementer'));
      const checked = await cli(f.fx.repo, 'spec', '', ['check-report', 'implementer', TASK, '--report-file', path]);
      expect(checked.stdout, checked.stderr).toBe('report ok\n');
      expect(lines(checked).sort()).toEqual([notice(OPEN), notice(SAVE)]);
      expect(existsSync(f.kept(TASK))).toBe(true);
    }
    const before = f.fx.ticket(TASK)?.history.length ?? 0;
    const out = await advance(f);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(out.stdout).toContain('next: reviewer');
    expect(lines(out).sort()).toEqual([notice(OPEN), notice(SAVE)]);
    if (reuse) expect(out.stderr.split('\n')[0]).toMatch(/^tests: reused the test run made at .* on this tree$/);
    expect(f.modes()).toEqual(['full', 'full']);
    const [first, retry] = f.calls();
    expect(first).toMatchObject({ base: '', args: [] });
    expect(retry?.cwd).toBe(first?.cwd);
    expect(retry?.report).not.toBe(first?.report);
    expect(retry?.args).toEqual([]);
    expectSelection(retry?.base, [OPEN, SAVE], [LIST, 'reopens a draft again', 'autosaves a draft']);
    const records = f.fx.ticket(TASK)?.history.slice(before);
    expect(records).toHaveLength(1);
    const recorded = records?.[0];
    expect(recorded).toMatchObject({ role: 'implementer', result: 'done' });
    const recordedFlakes = (recorded as { flakyTests?: string[] } | undefined)?.flakyTests;
    expect(recordedFlakes?.toSorted()).toEqual([OPEN, SAVE]);
    expect(records?.[0]).not.toHaveProperty('refusals');
  }
}, TIMEOUT);

it('PIP-032/S2 A command without name selection reruns only the failing files', async () => {
  const f = await stage({});
  const paths = ['tests/My Drafts.test.ts', SAVE_FILE, 'tests/list.test.ts'] as const;
  for (const path of paths) put(f.fx.repo, path, '// fixture\n');
  f.sequence('selected',
    raw(1, jest(file(join(realpathSync(f.fx.repo), paths[0]), [failed(OPEN)]),
      file(paths[1], [failed(SAVE)]), file(paths[2], [passed(LIST)]))),
    raw(0, jest(file(paths[0], [passed(OPEN)]), file(paths[1], [passed(SAVE)]))));
  checkAccepted(await check(f), [OPEN, SAVE]);
  expect(f.modes()).toEqual(['selected', 'selected']);
  expect(f.calls()[0]?.args).toContain('src/app.ts');
  expect(f.calls()[1]?.args.toSorted()).toEqual(paths.slice(0, 2).sort());
  expect(new Set(f.calls().map(({ report }) => report)).size).toBe(2);
}, TIMEOUT);

it('PIP-032/S3 A second failure still refuses', async () => {
  const f = await stage();
  const before = f.fx.ticket(TASK)?.history;
  f.sequence('full', result(1, failed(SAVE), failed(OPEN)), result(1, failed(SAVE), passed(OPEN)));
  const out = await advance(f);
  expect(out.code).toBe(1);
  expect(out.stderr.split('\n').filter((line) => line.includes('tests fail ('))).toEqual(['- ' + testProblem(SAVE)]);
  expect(lines(out)).toEqual([notice(OPEN)]);
  expect(f.modes()).toEqual(['full', 'full']);
  expect(f.fx.ticket(TASK)?.history).toEqual(before);

  for (const independent of ['suite', 'check command', 'lint'] as const) {
    // A refusing check command skips a full run (PIP-037/R1), so its case uses a selected run and rerun.
    const retryStage = independent === 'check command' ? await stage({
      configure(cfg) { cfg.checkCommands = ['printf "types broke"; exit 1']; },
    }) : f;
    const mode = independent === 'check command' ? 'selected' : 'full';
    const count = retryStage.calls().length;
    const f1 = file(SAVE_FILE, [failed(SAVE)]);
    const f2 = file(SAVE_FILE, [passed(SAVE)]);
    if (independent === 'lint') {
      const path = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
      const source = readFileSync(join(f.fx.repo, path), 'utf8');
      put(f.fx.repo, path, source.replace('\n---\n', '\nrequires: [BET-001]\n---\n'));
    }
    const suite = independent === 'suite' ? [file(OTHER_FILE, [], 'failed', 'cannot initialize fixture')] : [];
    retryStage.sequence(mode, raw(1, jest(f1, ...suite)), raw(0, jest(f2, ...suite)));
    const problem = { suite: 'cannot initialize fixture', 'check command': 'types broke', lint: 'unknown field requires in feature' }[independent];
    const out = await check(retryStage);
    rejects(out, problem, [SAVE]);
    invocationCount(retryStage, count, 2);
    expect(retryStage.calls().slice(count).map((call) => call.mode)).toEqual([mode, mode]);
    if (independent === 'check command') {
      // No full run was due, so the refusing check carries no skipped-run notice (PIP-037/R1).
      expect(checkJson(out).problems).toEqual(['printf "types broke"; exit 1 fails (exit 1): types broke']);
    }
  }
}, TIMEOUT);

it('PIP-032/S4 The required red result is not retried as a flake', async () => {
  const f = await proposal('tester', { documents: ['SET-001/S4'], setup: { select: false, configure(cfg, _selected, full) {
    cfg.testCommand = full.replace(" '{filter}'", '');
  } } });
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  const requiredRed = 'PRV-001/S4 does not lose a draft';
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  const rows = inventory.filter((name) => name !== PRV && name !== SET).map(passed);
  const input = tester(PROP, 'PRV-001/S4', 'SET-001/S4');
  const sameFile = 'tests/PRV-001.test.ts';
  const documentedTest = `it('${SET}', () => {
  const { app } = setup({ enabled: [] });
  expect(app.enable('claude').ok).toBe(true);
  expect(app.config.enabled).toContain('claude');
});`;
  append(f.fx.repo, sameFile, `\n\n${documentedTest}\n`);
  expect(readFileSync(join(f.fx.repo, sameFile), 'utf8')).toContain(documentedTest);
  const red = raw(1, jest(file(sameFile, [...rows, failed(requiredRed), passed(SET)])));
  const green = raw(0, jest(file(sameFile, [...rows, passed(requiredRed), passed(SET)])));
  f.results('proof', [...rows, failed(requiredRed), passed(SET)], { code: 1 });
  f.sequence('full', red, green);
  checkAccepted(await check(f, 'tester', PROP, input), []);
  expect(f.modes().filter((mode) => mode === 'full')).toEqual(['full']);

  f.sequence('full', raw(1, jest(file(sameFile, [...rows, failed(requiredRed), failed(SET)]))), green);
  const checked = await cli(f.fx.repo, 'spec', input, ['check-report', 'tester', PROP, '--fresh', '--format', 'json']);
  expect(checked.code, checked.stderr).toBe(1);
  expect(checkJson(checked).problems.join('\n')).toMatch(/(?:test.first|required red|pass.*rerun|rerun.*pass)/i);
  expect(checkJson(checked).problems.join('\n')).toContain('PRV-001/S4');
  expect(lines(checked)).not.toContain(notice(requiredRed));
  expect(f.modes().filter((mode) => mode === 'full')).toEqual(['full', 'full', 'full']);

  const claimed = await documentationStage({ writer: ['PRV-001/S4', 'SET-001/S4'], flakyRerun: true });
  claimed.results('proof', claimed.rowsWithFailure(SET_TITLE));
  const proofFailed = await claimed.check();
  expect.soft(proofFailed.code).toBe(1);
  expect.soft(readCheck(proofFailed).problems).toContainEqual(expect.stringMatching(/SET-001\/S4.*fail|fail.*SET-001\/S4/i));
  expect.soft(lines(proofFailed)).toEqual([]);
  expect.soft(claimed.calls().map(({ tree }) => tree)).toEqual(['stage', 'proof']);
}, TIMEOUT);

it('PIP-032/S5 A rerun without trustworthy passing evidence cannot clear a failure', async () => {
  const f = await stage();
  for (const retry of [result(0, passed(LIST)), result(0, pending(SAVE)),
    raw(0, jest(file(OTHER_FILE, [passed(SAVE)]))), result(1, passed(SAVE))]) {
    const count = f.calls().length;
    f.sequence('full', result(1, failed(SAVE)), retry);
    const out = await check(f);
    // A nonzero retry refuses even if it supplies a matching pass, which may be reported flaky.
    if (retry.code === 1) {
      expect(out.code).toBe(1);
      expect(checkJson(out).ok).toBe(false);
    } else rejects(out);
    invocationCount(f, count, 2);
  }

  const fileOnly = await stage({});
  fileOnly.sequence('selected', result(1, failed(SAVE)), result(0, passed(SAVE)));
  rejects(await check(fileOnly));
  expect(fileOnly.modes()).toEqual(['selected']);

  const nameOnly = await stage({ select: false });
  nameOnly.sequence('full',
    raw(1, jest(file(SAVE_FILE, [failed(SAVE)]), file(OTHER_FILE, [passed(SAVE)]))),
    raw(0, jest(file(SAVE_FILE, [passed(SAVE)]))));
  rejects(await check(nameOnly));
  expect(nameOnly.modes()).toEqual(['full']);

  const turnless = await stage();
  put(turnless.fx.repo, '.git/spec-test-runs', 'not a directory');
  turnless.sequence('full', result(1, failed(SAVE)), result(0, passed(SAVE)));
  const out = await check(turnless);
  rejects(out);
  expect(out.stderr).toContain('running without one');
  expect(turnless.modes()).toEqual(['full']);
}, TIMEOUT);

it('PIP-032/S6 The stage keeps its turn across both commands', async () => {
  for (const mode of ['pass', 'fail', 'interrupted', 'nested'] as const) {
    const f = await stage();
    const repository = realpathSync(join(f.fx.repo, '.git'));
    const turns = join(repository, 'spec-test-runs');
    const waitingTree = join(f.scratch, 'waiting-tree');
    gitOk(f.fx, 'worktree', 'add', '--detach', waitingTree, 'main');
    const holdWaiter = join(f.scratch, 'waiting-gate');
    const ran = join(f.scratch, 'waiting-ran');
    put(f.scratch, 'waiting-gate', '');
    config(waitingTree, (cfg) => {
      cfg.testCommand = `touch ${quote(ran)}; while [ -f ${quote(holdWaiter)} ]; do sleep 0.05; done; printf '%s' ${quote(result(0, passed(LIST)).body)} > "{report}"`;
    });
    const retry = mode === 'pass' || mode === 'nested' ? result(0, passed(SAVE))
      : mode === 'fail' ? result(1, failed(SAVE)) : raw(143, JEST_INTERRUPTED);
    f.sequence('full', { ...result(1, failed(SAVE)), hold: 'first' }, { ...retry, hold: 'retry' });
    for (const hold of ['first', 'retry']) put(f.scratch, hold, '');
    const nested = mode === 'nested';
    // A nested parent is always another process, so its record sits under a separate live helper's pid.
    const parent = nested ? trackChild(spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { stdio: 'ignore' })) : undefined;
    const parentPid = parent?.pid ?? process.pid;
    const record = join(turns, String(parentPid));
    if (nested) put(turns, String(parentPid), JSON.stringify({
      pid: parentPid, command: 'spec test', ticket: null, location: 'main', startedAt: new Date().toISOString(),
    }));
    let running: Promise<Awaited<ReturnType<typeof check>>> | undefined;
    let waiting: typeof running;
    let fd: number | undefined;
    try {
      if (nested) vi.stubEnv('SPEC_TEST_RUN_PARENT', JSON.stringify({ pid: parentPid, repository }));
      running = check(f);
      await waitFor(() => f.calls().length === 1, running, 'first stage command starts');
      if (nested) vi.unstubAllEnvs();
      const marker = f.calls()[0]?.turn;
      expect(marker).toBeTruthy();
      const holder = JSON.parse(marker ?? '') as { pid: number; repository: string };
      expect(holder.repository).toBe(repository);
      const held = join(turns, String(holder.pid));
      fd = openSync(held, 'r');
      const originalTurn = fstatSync(fd).ino;
      let waitingStderr = '';
      waiting = cli(waitingTree, 'spec', '', ['test'], {}, (chunk) => { waitingStderr += chunk; });
      await waitFor(() => waitingStderr.includes(`(pid ${holder.pid})\n`), waiting, 'other worktree waits for the stage');
      const description = nested ? '"spec test" in the main checkout' : `"spec check-report" on ${TASK}`;
      expect(waitingStderr).toContain(`spec test: waiting for a test run to finish: ${description} (pid ${holder.pid})\n`);
      rmSync(join(f.scratch, 'first'));
      await waitFor(() => f.calls().length === 2, running, 'rerun starts under the stage turn');
      expect(f.calls()[1]?.turn).toBe(marker);
      expect(statSync(held).ino).toBe(originalTurn);
      expect(readdirSync(turns).filter((name) => /^\d+$/.test(name))).toEqual([String(holder.pid)]);
      expect(existsSync(ran)).toBe(false);
      rmSync(join(f.scratch, 'retry'));
      const out = await running;
      if (mode === 'pass' || nested) checkAccepted(out, [SAVE]);
      else rejects(out);
      if (nested) {
        expect(statSync(record).ino).toBe(originalTurn);
        expect(existsSync(ran)).toBe(false);
        rmSync(record);
      }
      await waitFor(() => existsSync(ran), waiting, 'other worktree starts after the turn is released');
      rmSync(holdWaiter);
      expect((await waiting).code).toBe(0);
    } finally {
      if (nested) vi.unstubAllEnvs();
      if (fd !== undefined) closeSync(fd);
      for (const hold of ['first', 'retry', 'waiting-gate']) rmSync(join(f.scratch, hold), { force: true });
      if (nested) rmSync(record, { force: true });
      parent?.kill();
      await Promise.allSettled([running, waiting]);
    }
  }
}, TIMEOUT);

it('PIP-032/S7 Disabling the policy leaves the first result in force', async () => {
  const f = selectionFixture({
    select: false,
    configure(cfg, _selected, full) { cfg.testCommand = full.replace(" '{filter}'", ''); },
  });
  await start(f, 'implementer');
  append(f.fx.repo, 'src/app.ts', '\n// Save drafts\n');
  f.sequence('full', result(1, failed(SAVE)), result(0, passed(SAVE)));
  checkAccepted(await check(f), [SAVE]);
  expect(f.modes()).toEqual(['full', 'full']);
  expect(existsSync(f.kept(TASK))).toBe(true);
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => { cfg.flakyRerun = false; });
  commit(f.fx, 'Disable the rerun policy on the base tip', base);
  f.sequence('full', result(1, failed(SAVE)), result(0, passed(SAVE)));
  const before = f.fx.ticket(TASK)?.history;
  const out = await advance(f);
  expect(out.code).toBe(1);
  expect(out.stderr).toContain(testProblem(SAVE));
  expect(out.stderr).not.toContain('tests: reused');
  expect(lines(out)).toEqual([]);
  expect(f.modes()).toEqual(['full', 'full', 'full']);
  expect(f.fx.ticket(TASK)?.history).toEqual(before);
}, TIMEOUT);

it('PIP-032/S8 Selection and display treat runner names as data', async () => {
  const f = await stage({ select: false, configure(cfg, _selected, full) { cfg.testCommand = full.replace("'{filter}'", '"{filter}"'); } });
  const sideEffect = join(f.scratch, 'executed');
  const suffix = `;$(touch ${sideEffect})\r\nretry\x1b\x7f\x9b`;
  const name = `saves [a] draft${suffix}`;
  const lookalike = `saves a draft${suffix}`;
  const escape = /^(?:flaky: saves \[a\] draft).*(?:\\r|\\x0d|\\u000d|\\u\{d\})(?:\\n|\\x0a|\\u000a|\\u\{a\})retry(?:\\x1b|\\u001b|\\u\{1b\})(?:\\x7f|\\u007f|\\u\{7f\})(?:\\x9b|\\u009b|\\u\{9b\}) failed, then passed on the rerun$/i;
  for (const format of ['text', 'json']) {
    f.sequence('full', result(1, failed(name), passed(lookalike)), result(0, passed(name)));
    const out = await cli(f.fx.repo, 'spec', message('implementer'),
      ['check-report', 'implementer', TASK, '--fresh', ...(format === 'json' ? ['--format', format] : [])]);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    if (format === 'json') expect(checkJson(out)).toMatchObject({ ok: true });
    else expect(out.stdout).toBe('report ok\n');
    expect(lines(out)).toEqual([expect.stringMatching(escape)]);
    expectSelection(f.calls().at(-1)?.base, [name], [lookalike]);
    expect(existsSync(sideEffect)).toBe(false);
  }
  expect(f.modes()).toEqual(['full', 'full', 'full', 'full']);
}, TIMEOUT);

it('PIP-032/S9 A command with no selection reruns in full once', async () => {
  const f = await stage();
  for (const retry of [result(0, passed(SAVE), passed(LIST)), result(1, failed(SAVE), passed(LIST)), result(0, passed(LIST))]) {
    const count = f.calls().length;
    f.sequence('full', result(1, failed(SAVE), passed(LIST)), retry);
    const out = await checkFresh(f);
    if (count === 0) checkAccepted(out, [SAVE]);
    else rejects(out);
    expect(f.calls().slice(count).map(({ args }) => args)).toEqual([[], []]);
  }
}, TIMEOUT);

it('PIP-032/S10 A failed Jest file clears when the same file passes', async () => {
  const f = await stage();
  const first = raw(1, jest(file(SAVE_FILE, [failed(SAVE)], 'failed', '● drafts › saves a draft\n\n    Expected: token')));
  for (const rows of [[passed(SAVE)], [pending(SAVE)], []]) {
    const count = f.calls().length;
    f.sequence('full', first, raw(0, jest(file(SAVE_FILE, rows))));
    const out = await checkFresh(f);
    if (count === 0) checkAccepted(out, [SAVE]);
    else {
      rejects(out);
      expect(checkJson(out).problems.join('\n')).not.toContain('● drafts');
    }
    invocationCount(f, count, 2);
  }
}, TIMEOUT);

it('PIP-032/S11 Runner paths resolve against the real project root', async () => {
  const f = await stage({});
  const app = realpathSync(f.fx.repo);
  const link = join(f.scratch, 'linked-app');
  symlinkSync(app, link, 'dir');
  const path = 'tests/Save.test.ts';
  put(app, path, '// fixture\n');
  const other = tempDir('spec-outside-root-');
  put(other, 'Save.test.ts', '// other\n');
  symlinkSync(join(other, 'Save.test.ts'), join(app, 'tests/linked.test.ts'));
  const checkLink = () => cli(link, join(link, 'spec'), message('implementer'), ['check-report', 'implementer', TASK, '--fresh', '--format', 'json']);
  for (const name of [path, join(link, path), join(app, path)]) {
    const count = f.calls().length;
    f.sequence('selected', raw(1, jest(file(name, [failed(SAVE)]))), raw(0, jest(file(path, [passed(SAVE)]))));
    checkAccepted(await checkLink(), [SAVE]);
    invocationCount(f, count, 2);
    expect(f.calls().at(-1)?.args).toEqual([path]);
  }
  const caseMismatch = f.calls().length;
  f.sequence('selected', raw(1, jest(file(path, [failed(SAVE)]))),
    raw(0, jest(file(path.replace('Save', 'save'), [passed(SAVE)]))));
  rejects(await checkLink());
  invocationCount(f, caseMismatch, 2);
  for (const outside of ['../other/Save.test.ts', 'tests/linked.test.ts']) {
    const count = f.calls().length;
    f.sequence('selected', raw(1, jest(file(outside, [failed(SAVE)]))), raw(0, jest(file(path, [passed(SAVE)]))));
    rejects(await checkLink());
    invocationCount(f, count, 1);
  }
}, TIMEOUT);

it('PIP-032/S12 A rerun that ends early uses a report attempt', async () => {
  const f = await stage();
  const arm = () => {
    const partialPass = { ...result(0, passed(SAVE)), timeout: true };
    f.sequence('full', result(1, failed(SAVE)), partialPass, partialPass);
  };
  arm();
  const checked = await withRunLimit('2000', () => check(f));
  expect(checked.code).toBe(1);
  expect(checkJson(checked)).toMatchObject({ ok: false, problems: [testProblem(SAVE)] });
  expect(f.modes()).toEqual(['full', 'full', 'full']);
  arm();
  const before = f.fx.ticket(TASK)?.history;
  const out = await withRunLimit('2000', () => advance(f));
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^report refused \(attempt 1 of 3\):/m);
  expect(out.stderr).toContain(testProblem(SAVE));
  expect(out.stderr).not.toContain('the check could not run');
  expect(lines(out)).toEqual([]);
  expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);
  expect(existsSync(f.kept(TASK))).toBe(false);
  expect(f.fx.ticket(TASK)?.history).toEqual(before);
  expect(f.modes().slice(3)).toEqual(['full', 'full', 'full']);
}, TIMEOUT);

it('PIP-032/S13 The failed test itself needs a matching pass', async () => {
  const f = await stage();
  const one = (path: string | undefined) => file(path, [failed(SAVE)]);
  const green = (path: string | undefined, rows = [passed(SAVE)]) => file(path, rows);
  const cases = [
    [one(SAVE_FILE), green(SAVE_FILE), true],
    [one(SAVE_FILE), green(OTHER_FILE), false],
    [one(SAVE_FILE), green(undefined), false],
    [one(undefined), green(SAVE_FILE), false],
    [one(undefined), green(undefined), true],
    [file(undefined, [failed(SAVE), passed(SAVE)]), green(undefined), false],
    [one(undefined), green(undefined, [passed(SAVE), passed(SAVE)]), false],
    [one(undefined), green(undefined, [passed(LIST)]), false],
    [file(SAVE_FILE, [failed(SAVE), failed(SAVE)]), green(SAVE_FILE), false],
  ] as const;
  for (const [first, retry, ok] of cases) {
    const count = f.calls().length;
    f.sequence('full', raw(1, jest(first)), raw(0, jest(retry)));
    const out = await checkFresh(f);
    if (ok) checkAccepted(out, [SAVE]);
    else rejects(out);
    invocationCount(f, count, 2);
  }
}, TIMEOUT);

it('PIP-032/S14 A Jest file still marked failed refuses', async () => {
  const f = await stage();
  for (const phase of ['afterAll', 'beforeAll']) {
    const count = f.calls().length;
    const failure = `${phase} fixture broke`;
    f.sequence('full', raw(1, jest(file(SAVE_FILE, [failed(SAVE)], 'failed', failure))),
      raw(1, jest(file(SAVE_FILE, phase === 'afterAll' ? [passed(SAVE)] : [], 'failed', failure))));
    rejects(await check(f), `${SAVE_FILE}: ${failure}`, phase === 'afterAll' ? [SAVE] : []);
    invocationCount(f, count, 2);
  }
}, TIMEOUT);

it('PIP-032/S15 A file missing from the rerun does not clear', async () => {
  const f = await stage();
  f.sequence('full', raw(1, jest(file(SAVE_FILE, [failed(SAVE)], 'failed', '● drafts › saves a draft'))),
    raw(0, jest(file(OTHER_FILE, [passed(SAVE)]))));
  rejects(await check(f), `${SAVE_FILE}: ● drafts › saves a draft`);
  expect(f.modes()).toEqual(['full', 'full']);
}, TIMEOUT);

const junit = (suite: string | undefined, testcase: 'failed' | 'passed' | 'missing', error = '') => {
  const name = suite ? ` name="${suite}"` : '';
  const failure = testcase === 'failed' ? '<failure message="assertion broke"/>' : '';
  const test = testcase === 'missing' ? '' : `<testcase name="${SAVE}">${failure}</testcase>`;
  return `<testsuites><testsuite${name}>${error}${test}</testsuite></testsuites>`;
};

it('PIP-032/S16 A JUnit suite clears only on a matching non-failed result', async () => {
  const f = await stage();
  const first = raw(1, junit('Drafts', 'failed', '<error message="setup broke"/>'));
  for (const [retry, diagnostic, flakes] of [
    [raw(0, junit('Drafts', 'passed')), '', [SAVE]],
    [raw(0, junit('Drafts', 'missing')), SAVE, []],
    [raw(0, junit('Archive', 'passed')), 'Drafts: setup broke', []],
    [raw(0, junit('Drafts', 'passed', '<failure message="setup still broken"/>')), 'Drafts:', [SAVE]],
  ] as const) {
    const count = f.calls().length;
    f.sequence('full', first, retry);
    const out = await checkFresh(f);
    if (diagnostic) rejects(out, diagnostic, [...flakes]);
    else checkAccepted(out, [...flakes]);
    invocationCount(f, count, 2);
  }
}, TIMEOUT);

const dart = (path: string | undefined, suiteID: number, status: 'failed' | 'passed') => [
  { type: 'start', protocolVersion: '0.1.1' },
  { type: 'suite', suite: { path, id: suiteID } },
  { type: 'testStart', test: { name: SAVE, id: 8, suiteID } },
  { type: 'testDone', testID: 8, result: status === 'failed' ? 'failure' : 'success', hidden: false, skipped: false },
  { type: 'done', success: status === 'passed' },
].map((event) => JSON.stringify(event)).join('\n');

it('PIP-010/S22 The report supplies identity for rerun matching', async () => {
  const f = await stage();
  const formats = [
    (path: string | undefined, isPass: boolean) => jest(file(path, [isPass ? passed(SAVE) : failed(SAVE)])),
    (path: string | undefined, isPass: boolean) => dart(path, isPass ? 11 : 7, isPass ? 'passed' : 'failed'),
    (path: string | undefined, isPass: boolean) => junit(path, isPass ? 'passed' : 'failed'),
  ];
  for (const serialize of formats) {
    for (const [first, retry, clears] of [[SAVE_FILE, OTHER_FILE, false], [undefined, undefined, true], [SAVE_FILE, SAVE_FILE, true]] as const) {
      const count = f.calls().length;
      f.sequence('full', raw(1, serialize(first, false)), raw(0, serialize(retry, true)));
      const out = await checkFresh(f);
      if (clears) checkAccepted(out, [SAVE]);
      else rejects(out);
      invocationCount(f, count, 2);
    }
  }
  f.sequence('full', raw(1, jest(file(SAVE_FILE, [failed(SAVE)], 'failed', 'beforeAll failed'))),
    raw(0, jest(file(SAVE_FILE, [passed(SAVE)], 'failed', 'afterAll failed'))));
  rejects(await checkFresh(f), SAVE_FILE, [SAVE]);
}, TIMEOUT);

it('PIP-022/S4 A run that gave results, or a report with another problem, is still refused', async () => {
  const f = await stage();
  const reportPath = join(f.scratch, 'report.md');
  writeFixtureReport(reportPath, message('implementer'));
  f.sequence('full', result(1, failed(SAVE)), raw(1, JEST_INTERRUPTED));
  const out = await f.fx.spec('', 'ticket', 'advance', TASK, '--report-file', reportPath);
  expect(out.code).toBe(1);
  expect(out.stderr).toMatch(/^report refused \(attempt 1 of 3\):/m);
  expect(out.stderr).toContain(testProblem(SAVE));
  expect(lines(out)).toEqual([]);
  expect(f.modes()).toEqual(['full', 'full']);

  const missing = selectionFixture({ select: false });
  const writer = report(`role: spec-writer\nticket: ${PROP}\nresult: done\nsummary: Finished\n${validSpecWriterChecklist()}`);
  const started = await missing.fx.spec('', 'ticket', 'start', PROP, 'spec-writer');
  expect(started.code, started.stderr).toBe(0);
  rmSync(join(missing.fx.repo, 'spec/config.json'));
  const lint = await missing.fx.spec(writer, 'ticket', 'advance', PROP, '--report', '-');
  expect.soft(lint.code, lint.stdout + lint.stderr).toBe(1);
  expect.soft(lint.stderr).toContain('report refused (attempt 1 of 3):');
  expect.soft(lint.stderr).toMatch(/L001.*the spec has no config\.json/);
  expect.soft(missing.calls()).toEqual([]);
  expect.soft(missing.checkCount()).toBe(0);
  expect.soft(loadReportRefusals(missing.fx.repo, PROP, 'spec-writer')).toBe(1);

  const unavailable = await stage({ select: false });
  const base = join(unavailable.scratch, 'base');
  gitOk(unavailable.fx, 'worktree', 'add', '-q', base, 'main');
  rmSync(join(base, 'spec/config.json'));
  commit(unavailable.fx, 'Remove committed base policy', base);
  const held = await advance(unavailable);
  expect.soft(held.code, held.stdout + held.stderr).toBe(3);
  expect.soft(held.stderr).toContain('cannot read stage policy from committed config spec/config.json on main');
  expect.soft(unavailable.fx.ticket(TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect.soft(loadReportRefusals(unavailable.fx.repo, TASK, 'implementer')).toBe(0);
  expect.soft(unavailable.calls()).toEqual([]);
  expect(unavailable.checkCount()).toBe(0);
}, TIMEOUT);
