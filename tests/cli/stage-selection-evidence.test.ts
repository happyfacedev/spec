import { readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadReportRefusals } from '../../src/io/report-store';
import { DART_PARTIAL, MISSING_DONE, NO_RESULTS, rawResult } from './early-run-fixture';
import { expect, it, vi } from 'vitest';
import {
  advance, append, check, checkJson, cli, commit, config, entry, failed, gitOk, implemented, message, missing,
  names, passed, pending, proposal, put, reopened, reviewed, selectionFixture, setTicket, start, tester, testsDone, withHistory, PROP, PRV, SET, SMOKE, TASK, TIMEOUT,
} from './stage-selection-fixture';

const required = ['PRV-001/S4', 'SET-001/S4'];
const withMutations = () => tester(PROP, ...required);
const addCode = (dir: string) => { append(dir, 'src/app.ts', '\n// A code change\n'); };
const reuse = /^tests: reused/m;
const flaky = (title: string) => `flaky: ${title} failed, then passed on the rerun`;
const jsonReport = (...rows: ReturnType<typeof passed>[]) => JSON.stringify({ testResults: [{ assertionResults: rows }] });
const checkFresh = (f: Parameters<typeof check>[0], role: Parameters<typeof check>[1] = 'implementer', id = TASK, input = message(role, id)) =>
  cli(f.fx.repo, 'spec', input, ['check-report', role, id, '--fresh', '--format', 'json']);
const freshJson = async (...args: Parameters<typeof checkFresh>) => {
  const out = await checkFresh(...args);
  expect(out.code, out.stderr).not.toBe(2);
  return checkJson(out);
};


it('PIP-026/S4 Selected results must cover the implementer\'s required scenarios', async () => {
  const f = await proposal('implementer');
  f.results('full', [passed(PRV), passed(SET)]);
  f.results('selected', [passed(PRV)]);
  const omitted = await check(f, 'implementer', PROP);
  expect(checkJson(omitted), omitted.stderr).toMatchObject({ ok: false, problems: [missing('SET-001/S4')] });
  expect(f.modes()).toEqual(['selected']);
  const refused = await advance(f, 'implementer', PROP);
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain('no test covers SET-001/S4');

  f.results('selected', [passed(PRV), passed('test_SET_001_S4_enable_gemini')]);
  expect(await freshJson(f, 'implementer', PROP)).toMatchObject({ ok: true, problems: [] });
  const name = 'tests/PRV-001.test.ts';
  const failInFile = { name, status: 'passed', message: '', assertionResults: [failed(PRV)] };
  f.sequence('selected',
    { code: 1, body: JSON.stringify({ testResults: [{ assertionResults: [passed(PRV), passed(SET)] }, failInFile] }) },
    { code: 1, body: JSON.stringify({ testResults: [failInFile] }) });
  const count = f.calls().length;
  expect(await freshJson(f, 'implementer', PROP)).toMatchObject({
    ok: false, problems: ['tests fail (exit 1): ' + PRV],
  });
  expect(f.calls().slice(count).map(({ mode }) => mode)).toEqual(['selected', 'selected']);
  expect(f.calls().at(-1)?.args).toEqual([name]);
  expect(new Set(f.modes())).toEqual(new Set(['selected']));
}, TIMEOUT);

it('PIP-026/S5 The full stage-tree run decides the tester\'s checks on that tree', async () => {
  const prepare = async (documents: string[]) => {
    const f = await proposal('tester', { documents });
    put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
    append(f.fx.repo, 'tests/SET-001.test.ts', `\nit('${SET}', () => {\n  const { app } = setup();\n  expect(app.enable('claude').ok).toBe(true);\n});\n`);
    return f;
  };
  const f = await prepare(['SET-001/S4']);
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  const red = inventory.map((name) => name === PRV ? failed(name) : passed(name));
  f.results('proof', red, { code: 1 });
  f.results('selected', red, { code: 1 });
  const test = () => freshJson(f, 'tester', PROP, withMutations());
  for (const [rows, problem] of [
    [red.filter((r) => r.title !== SET), /no test covers SET-001\/S4/],
    [[...red, passed('PRV-001/S999 Not in the spec')], /PRV-001\/S999/],
    [inventory.map(passed), /passes on the current code|should fail|test first|must fail/i],
    [red.map((r) => r.title === SET ? pending(SET) : r), /SET-001\/S4.*pass|pass.*SET-001\/S4/i],
    [[...red, failed(PRV, 'TypeError')], /fails with an error, not an assertion: TypeError: fixture failure/],
  ] as const) {
    f.results('full', [...rows], { code: rows.some((r) => r.status === 'failed') ? 1 : 0 });
    const result = await test();
    expect(result.ok, result.problems.join('\n')).toBe(false);
    expect(result.problems.join('\n')).toMatch(problem);
    expect(f.calls().filter((call) => call.mode === 'full').at(-1)).toMatchObject({ base: '', args: [] });
  }
  f.results('selected', [failed(PRV)], { code: 1 });
  f.results('full', red, { code: 1 });
  expect(await test()).toMatchObject({ ok: true, problems: [] });
  // Required passing tests come from the full command, including an eligible rerun;
  // the required red is absent on that name-filtered rerun, not replaced by it.
  const docFails = red.map((row) => row.title === SET ? failed(SET) : row);
  f.sequence('full', { code: 1, body: jsonReport(...docFails) }, { code: 0, body: jsonReport(passed(SET)) });
  f.results('selected', [failed(PRV), passed(SET)], { code: 1 });
  const checked = await checkFresh(f, 'tester', PROP, withMutations());
  expect(checked.code, checked.stderr).not.toBe(2);
  expect(checkJson(checked), checked.stderr).toMatchObject({ ok: true, problems: [] });
  expect(checked.stderr).toContain(flaky(SET));
  const filter = f.calls().filter((call) => call.mode === 'full').at(-1)?.base ?? '';
  expect(new RegExp(filter).test(SET)).toBe(true);
  expect(new RegExp(filter).test(PRV)).toBe(false);

  const accepted = await advance(f, 'tester', PROP, withMutations());
  expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
  expect(accepted.stdout).toContain('next: implementer');

  const notProved = await prepare(['SET-001/S4']);
  notProved.results('selected', red, { code: 1 });
  notProved.results('full', red, { code: 1 });
  notProved.results('proof', red.map((row) => row.title === SET ? failed(SET) : row), { code: 1 });
  const unproved = await check(notProved, 'tester', PROP, withMutations());
  expect.soft(unproved.code).toBe(1);
  expect.soft(checkJson(unproved).problems).toContainEqual(expect.stringMatching(/SET-001\/S4.*(?:proof|before the build|base code)/i));
  expect.soft(notProved.calls().filter((call) => call.mode === 'proof')).toMatchObject([{ base: '', args: [] }]);

  const shortcut = selectionFixture({ setup(dir) {
    setTicket(dir, PROP, (text) => withHistory(text.replace('status: open', 'status: open\nlane: tests'), [entry('spec-writer', { lane: 'tests' })]));
  } });
  await start(shortcut, 'tester', PROP);
  append(shortcut.fx.repo, 'tests/PRV-001.test.ts', '\n// Refresh the streaming regression\n');
  const shortcutInventory = names(shortcut.fx.repo, ['PRV-001', 'SET-001']);
  shortcut.results('selected', [passed(SMOKE)]);
  shortcut.sequence('full',
    { code: 1, body: jsonReport(...shortcutInventory.map((title) => title === SMOKE ? failed(SMOKE) : passed(title))) },
    { code: 0, body: jsonReport(passed(SMOKE)) });
  const fromFull = await advance(shortcut, 'tester', PROP, tester(PROP));
  expect.soft(fromFull.code, fromFull.stdout + fromFull.stderr).toBe(0);
  expect.soft(fromFull.stderr).toContain(flaky(SMOKE));
  expect.soft(fromFull.stdout).toContain('next: reviewer');

  const bug = selectionFixture();
  const id = 'BUG-301';
  await start(bug, 'tester', id);
  append(bug.fx.repo, 'tests/PRV-002.test.ts', '\n// Cover the violated scenario\n');
  const violated = 'PRV-002/S3 Fallback provider also rate-limits';
  const tests = names(bug.fx.repo, ['PRV-002']);
  bug.results('selected', [failed(violated)], { code: 1 });
  bug.results('full', tests.map(passed));
  const wrong = await check(bug, 'tester', id, tester(id, 'PRV-002/S3'));
  expect(checkJson(wrong).ok).toBe(false);
  expect(wrong.stdout).toContain('PRV-002/S3');
  bug.results('full', tests.map((title) => title === violated ? failed(title) : passed(title)), { code: 1 });
  expect((await freshJson(bug, 'tester', id, tester(id, 'PRV-002/S3'))).ok).toBe(true);
}, TIMEOUT);

it('PIP-026/S6 A build still checks the full inventory and its proof', async () => {
  const f = await proposal('implementer', { lane: 'build' });
  f.fx.apply('reference/PROP-201.tester.patch');
  f.fx.apply('reference/PROP-201.implementer.patch');
  put(f.scratch, 'use-proof', '');
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  const input = withMutations().replace('role: tester', 'role: implementer');
  const doCheck = () => freshJson(f, 'implementer', PROP, input);
  f.results('selected', inventory.map(passed));
  f.results('full', inventory.filter((title) => title !== SET).map(passed));
  expect((await doCheck()).problems).toContain(missing('SET-001/S4'));
  expect(f.modes().sort()).toEqual(['full', 'selected']);
  f.results('full', [...inventory.map(passed), passed('PRV-001/S999 No such scenario')]);
  expect((await doCheck()).problems.join('\n')).toContain('PRV-001/S999');
  expect(f.modes()).not.toContain('proof');

  f.results('full', inventory.map(passed));
  f.results('selected', [passed(PRV)]);
  f.results('proof', inventory.map((title) => title === PRV ? failed(title) : passed(title)), { code: 1 });
  const proof = await doCheck();
  expect(proof.ok).toBe(false);
  expect(proof.problems.join('\n')).toMatch(/SET-001\/S4.*fail|fail.*SET-001\/S4/i);
  expect(f.modes().slice(-3, -1).sort()).toEqual(['full', 'selected']);
  expect(f.modes().at(-1)).toBe('proof');
  expect(f.calls().at(-1)).toMatchObject({ mode: 'proof', base: '', args: [] });

  f.results('proof', inventory.map((title) => title === PRV || title === SET ? failed(title) : passed(title)), { code: 1 });
  expect(await doCheck()).toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);

it('PIP-034/S2 Stage checks use the same limit for selected, full and proof runs', async () => {
  const limits = (cfg: Record<string, unknown>) => Object.assign(cfg, { testTimeout: 1200, mergeTestTimeout: 1800 });
  for (const [command, branchEdit] of [['check-report', false], ['advance', false], ['check-report', true]] as const) {
    const f = await proposal('implementer', { lane: 'build', setup: { configure(cfg) { cfg.testTimeout = 60; } } });
    const baseRoot = join(f.scratch, 'base');
    gitOk(f.fx, 'worktree', 'add', '-q', baseRoot, 'main');
    config(baseRoot, limits);
    commit(f.fx, 'Set new stage time limits at the base tip', baseRoot);
    if (branchEdit) {
      config(f.fx.repo, (cfg) => { cfg.testTimeout = 75; });
      commit(f.fx, 'Ticket also edits its test timeout');
    }
    f.fx.apply('reference/PROP-201.tester.patch');
    f.fx.apply('reference/PROP-201.implementer.patch');
    put(f.scratch, 'use-proof', '');
    const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
    f.results('selected', [passed(PRV)]);
    f.results('full', inventory.map(passed));
    f.results('proof', inventory.map((name) => name === PRV || name === SET ? failed(name) : passed(name)), { code: 1 });
    const input = withMutations().replace('role: tester', 'role: implementer');
    const out = await (command === 'check-report' ? check : advance)(f, 'implementer', PROP, input);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(f.modes().sort()).toEqual(branchEdit ? ['full', 'proof'] : ['full', 'proof', 'selected']);
    expect.soft(f.calls().map(({ timeoutMs }) => timeoutMs)).toEqual(Array<string>(branchEdit ? 2 : 3).fill('1200000'));
    const proof = f.calls().find(({ mode }) => mode === 'proof');
    if (proof) expect(proof.cwd).not.toBe(realpathSync(f.fx.repo));
  }

  for (const [fromPrimary, baseHasLimit] of [[false, true], [true, true], [true, false]] as const) {
    const f = selectionFixture({ configure(cfg) {
      if (baseHasLimit) limits(cfg);
      else delete cfg.testTimeout;
    } });
    gitOk(f.fx, 'switch', '-qc', 'ticket/' + TASK);
    config(f.fx.repo, (cfg) => { cfg.testTimeout = 60; });
    commit(f.fx, 'Configure a different timeout in the ticket');
    gitOk(f.fx, 'switch', '-q', 'main');
    const next = await f.fx.spec('', 'next', TASK, '--format', 'json');
    expect(next.code, next.stdout + next.stderr).toBe(0);
    const { worktree } = JSON.parse(next.stdout) as { worktree: string };
    try {
      addCode(worktree);
      const cwd = fromPrimary ? f.fx.repo : worktree;
      const out = await cli(cwd, 'spec', message('implementer'), ['ticket', 'advance', TASK, '--report', '-']);
      expect.soft(out.code, out.stdout + out.stderr).toBe(0);
      expect.soft(f.calls()).toMatchObject([{ mode: 'full', cwd: realpathSync(worktree), timeoutMs: baseHasLimit ? '1200000' : '600000' }]);
    } finally {
      gitOk(f.fx, 'worktree', 'remove', '--force', worktree);
      rmSync(f.fx.repo + '.worktrees', { recursive: true, force: true });
    }
  }
}, TIMEOUT);

function commitObject(f: ReturnType<typeof selectionFixture>, tree: string, text: string, ...parents: string[]) {
  return gitOk(f.fx, 'commit-tree', tree, '-m', text, ...parents.flatMap((parent) => ['-p', parent]));
}

it('PIP-026/S7 Unavailable or unusable evidence cannot pass a check', async () => {
  for (const kind of ['unrelated', 'ambiguous', 'paths', 'config', 'unavailable policy']) {
    const f = selectionFixture();
    await start(f, 'implementer');
    const commitTree = gitOk(f.fx, 'rev-parse', 'HEAD^{tree}');
    const head = gitOk(f.fx, 'rev-parse', 'HEAD');
    if (kind === 'unrelated') {
      gitOk(f.fx, 'update-ref', 'refs/heads/main', commitObject(f, commitTree, 'Unrelated history'));
    } else if (kind === 'ambiguous') {
      const a = commitObject(f, commitTree, 'A', head);
      const b = commitObject(f, commitTree, 'B', head);
      gitOk(f.fx, 'update-ref', 'refs/heads/main', commitObject(f, commitTree, 'Merge A then B', a, b));
      gitOk(f.fx, 'reset', '--soft', commitObject(f, commitTree, 'Merge B then A', b, a));
      expect(gitOk(f.fx, 'merge-base', '--all', 'HEAD', 'main').split('\n').sort()).toEqual([a, b].sort());
    } else if (kind === 'config') {
      config(f.fx.repo, (cfg) => { cfg.stageTestCommand = 'run-tests "{report}"'; });
      commit(f.fx, 'Invalid selection configuration');
    } else if (kind === 'unavailable policy') {
      const base = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
      rmSync(join(base, 'spec/config.json'));
      commit(f.fx, 'The stage policy was removed from the base', base);
    }
    addCode(f.fx.repo);
    const index = join(f.fx.repo, '.git/index');
    const savedIndex = readFileSync(index);
    if (kind === 'paths') writeFileSync(index, 'unreadable Git index');
    try {
      const out = await check(f);
      expect(out.code).toBe(1);
      const problem = kind === 'config' ? /stageTestCommand/ : kind === 'paths' ? /changed paths|path list|index/i
        : kind === 'unavailable policy' ? /cannot read stage policy from committed config/ : /merge.base/i;
      expect(out.stdout + out.stderr).toMatch(problem);
      expect(f.modes()).toEqual([]);
      expect(f.checkCount()).toBe(0);
      if (kind === 'ambiguous') {
        const refused = await advance(f);
        expect(refused.code, refused.stdout + refused.stderr).toBe(1);
        expect(refused.stderr).toContain('report refused (attempt 1 of 3)');
        expect(refused.stderr).toMatch(problem);
        expect(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(1);
        expect(f.fx.ticket(TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
        expect(f.modes()).toEqual([]);
        expect(f.checkCount()).toBe(0);
      }
    } finally {
      if (kind === 'paths') writeFileSync(index, savedIndex);
    }
  }

  const f = await proposal('tester');
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  const red = inventory.map((name) => name === PRV ? failed(name) : passed(name));
  const snapshot = f.fx.ticket(PROP);
  const attempts = loadReportRefusals(f.fx.repo, PROP, 'tester');
  for (const mode of ['selected', 'full'] as const) {
    for (const broken of [{ report: 'none' }, { report: 'bad' }, { timeout: true }] as const) {
      f.results('selected', red, { code: 1 });
      f.results('full', red, { code: 1 });
      f.results(mode, red, broken);
      const count = f.calls().length;
      vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '1200');
      try {
        const out = await advance(f, 'tester', PROP, withMutations());
        expect(out.code, out.stdout + out.stderr).toBe(3);
        expect(out.stderr).toMatch(/check could not run[\s\S]*no refusal was counted[\s\S]*again/i);
        expect(f.fx.ticket(PROP)).toEqual(snapshot);
        expect(loadReportRefusals(f.fx.repo, PROP, 'tester')).toBe(attempts);
        expect(f.modes().slice(count), JSON.stringify(broken)).toContain(mode);
      } finally {
        vi.unstubAllEnvs();
      }
    }
  }

  const repair = await proposal('implementer', { history: [testsDone, implemented, reviewed, reopened()] });
  const repairBefore = repair.fx.ticket(PROP);
  const repairAttempts = () => loadReportRefusals(repair.fx.repo, PROP, 'implementer');
  for (const [body, exit, reason] of [['{"testResults":[]}', 143, /143/], [DART_PARTIAL, 0, MISSING_DONE]] as const) {
    rawResult(repair, 'selected', body, exit);
    repair.results('full', [passed(PRV), passed(SET)]);
    const out = await advance(repair, 'implementer', PROP);
    expect(out.code, out.stdout + out.stderr).toBe(3);
    expect(out.stderr).toMatch(new RegExp('^the check could not run: ' + NO_RESULTS + '.*(?:' + reason.source + ')', 'im'));
    expect(out.stderr).not.toMatch(/no test covers|tests fail \(exit/);
    expect(repair.modes().slice(-2).sort()).toEqual(['full', 'selected']);
    expect(repair.fx.ticket(PROP)).toEqual(repairBefore);
    expect(repairAttempts()).toBe(0);
  }
  repair.results('full', [failed(PRV), passed(SET)], { code: 1 });
  const checked = await check(repair, 'implementer', PROP);
  expect(checkJson(checked).problems).toEqual([
    expect.stringMatching(/^the test command gave no results: .*\bdone\b/i),
    'tests fail (exit 1): ' + PRV,
  ]);
  const refused = await advance(repair, 'implementer', PROP);
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(refused.stderr).toMatch(/report refused \(attempt 1 of 3\):\n- the test command gave no results: [^\n]*\bdone\b[^\n]*\n- tests fail \(exit 1\): PRV-001\/S4/i);
  expect(repairAttempts()).toBe(1);
}, TIMEOUT);

it('PIP-026/S8 A checked result is reused only for the same selection', async () => {
  for (const change of ['none', 'command', 'tree', 'cache', 'missing full', 'old cache', 'opt-in', 'opt-out']) {
    const f = await proposal('tester', { setup: { select: change !== 'opt-in' } });
    const red = names(f.fx.repo, ['PRV-001', 'SET-001']).map((name) => name === PRV ? failed(name) : passed(name));
    f.results('selected', [failed(PRV)], { code: 1 });
    f.results('full', red, { code: 1 });
    const first = await check(f, 'tester', PROP, withMutations());
    expect(checkJson(first), first.stderr).toMatchObject({ ok: true });
    const initial = change === 'opt-in' ? ['full'] : ['full', 'selected'];
    expect(f.modes().sort()).toEqual(initial);
    expect(new Set(f.calls().map((call) => call.report)).size).toBe(initial.length);
    const commands = f.checkCount();

    if (change === 'cache') writeFileSync(f.kept(PROP), 'unreadable kept results');
    if (change === 'missing full' || change === 'old cache' || change === 'none') {
      const kept = JSON.parse(readFileSync(f.kept(PROP), 'utf8')) as { finished?: boolean; full?: object };
      if (change === 'none') expect(kept.finished).toBe(true);
      else {
        if (change === 'missing full') delete kept.full;
        else delete kept.finished;
        writeFileSync(f.kept(PROP), JSON.stringify(kept));
      }
    }
    if (change === 'tree') put(f.fx.repo, 'tests/new.test.ts', '// A different path to select\n');
    if (change === 'command' || change === 'opt-in' || change === 'opt-out') {
      const base = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
      config(base, (cfg) => {
        if (change === 'opt-out') delete cfg.stageTestCommand;
        else cfg.stageTestCommand = f.selected + (change === 'command' ? ' changed-command' : '');
      });
      commit(f.fx, 'Change the mode or configured command at the base tip', base);
    }
    const out = await advance(f, 'tester', PROP, withMutations());
    expect(out.code, out.stdout + out.stderr).toBe(0);
    const changedCheckInputs = change === 'tree' || change === 'command' || change === 'opt-in' || change === 'opt-out';
    expect(f.checkCount()).toBe(commands + Number(changedCheckInputs));
    if (change === 'none') {
      expect(out.stderr).toMatch(reuse);
      expect(f.modes().sort()).toEqual([...initial].sort());
    } else {
      expect(out.stderr).not.toMatch(reuse);
      expect(f.modes().slice(initial.length).sort()).toEqual(
        change === 'opt-out' ? ['full'] : ['full', 'selected'],
      );
      if (change === 'command') expect(f.calls().findLast(({ mode }) => mode === 'selected')?.args).toContain('changed-command');
    }
  }
}, TIMEOUT);

it('PIP-008/S26 Anything that differs runs the tests again', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  addCode(f.fx.repo);
  commit(f.fx, 'First ticket commit');
  const newBase = gitOk(f.fx, 'rev-parse', 'HEAD');
  put(f.fx.repo, 'src/new.ts', 'export const n = 1;\n');
  expect(checkJson(await check(f))).toMatchObject({ ok: true });
  const original = f.calls()[0];
  expect(original).toMatchObject({ mode: 'selected' });
  expect(original?.args).toContain('src/app.ts');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', newBase);
  const out = await advance(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stderr).not.toMatch(reuse);
  expect(f.modes()).toEqual(['selected', 'selected']);
  expect(f.calls()[1]).toMatchObject({ base: newBase, args: ['src/new.ts'] });
}, TIMEOUT);

it('PIP-026/S11 An empty selected report cannot show a changed task is green', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  addCode(f.fx.repo);
  f.results('selected', []);
  expect(checkJson(await check(f))).toMatchObject({ ok: true, problems: [] });
  expect(f.modes()).toEqual(['selected', 'full']);
  f.results('selected', [pending(SMOKE)]);
  f.results('full', [failed(SMOKE)], { code: 1 });
  expect(await freshJson(f)).toMatchObject({ ok: false, problems: ['tests fail (exit 1): ' + SMOKE] });
  expect(f.modes()).toEqual(['selected', 'full', 'selected', 'full', 'full']);
}, TIMEOUT);

it('PIP-006/S8 The implementer cannot finish on a failed required run', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  addCode(f.fx.repo);
  const failures = [SMOKE, 'One', 'Two', 'Three', 'Four', 'Five'];
  const path = 'tests/PRV-001.test.ts';
  const entries = (titles: string[]) => [{ name: path, status: 'passed', message: '', assertionResults: titles.map((title) => failed(title)) }];
  f.results('selected', [], { code: 1, files: entries([SMOKE]) });
  expect(checkJson(await check(f))).toMatchObject({ ok: false, problems: ['tests fail (exit 1): ' + SMOKE] });
  f.results('selected', [], { code: 1, files: entries(failures) });
  expect(checkJson(await check(f))).toMatchObject({ ok: false, problems: ['tests fail (exit 1): ' + failures.slice(0, 5).join('; ')] });
  expect(f.modes()).toEqual(['selected', 'selected', 'selected', 'selected']);
}, TIMEOUT);

it('PIP-006/S9 The test command gave no results', async () => {
  const f = await proposal('tester');
  const red = names(f.fx.repo, ['PRV-001', 'SET-001']).map((name) => name === PRV ? failed(name) : passed(name));
  for (const mode of ['selected', 'full'] as const) {
    f.results('selected', red, { code: 1 });
    f.results('full', red, { code: 1 });
    f.results(mode, [], { report: 'none' });
    const out = checkJson(await check(f, 'tester', PROP, withMutations()));
    expect(out).toMatchObject({ ok: false, problems: [expect.stringMatching(/^the test command gave no results: .+/)] });
    expect(f.modes()).toContain(mode);
  }
}, TIMEOUT);

it('PIP-006/S38 A documented test left failing cannot pass the implementer', async () => {
  const f = await proposal('implementer', {
    documents: required,
    history: [testsDone, implemented, entry('reviewer', { verdict: 'changes' }), testsDone],
  });
  f.results('full', [passed(PRV), passed(SET)]);
  f.results('selected', [failed(PRV), passed(SET)], { code: 1 });
  expect(checkJson(await check(f, 'implementer', PROP))).toMatchObject({
    ok: false, problems: ['tests fail (exit 1): ' + PRV],
  });
  expect(f.modes()).toEqual(['selected']);
}, TIMEOUT);

it('PIP-008/S29 The tester after a hand-off records whether the tests pass', async () => {
  const handoff = entry('implementer', {
    result: 'blocked', blockers: [{ text: 'Fix the expected status', cites: ['PRV-001/S4'], tests: true }],
  });
  const options = { history: [testsDone, handoff], handoffCode: true };
  const f = await proposal('tester', options);
  const inventory = names(f.fx.repo, ['PRV-001', 'SET-001']);
  f.results('selected', inventory.map(passed));
  f.results('full', inventory.map((name) => name === PRV ? failed(name) : passed(name)), { code: 1 });
  const out = await advance(f, 'tester', PROP, withMutations());
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout.split('\n')[1]).toBe('next: implementer');
  expect(f.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', passed: false });
  expect(f.modes().sort()).toEqual(['full', 'full', 'selected']);

  const recovered = await proposal('tester', options);
  recovered.results('selected', inventory.map(passed));
  recovered.sequence('full',
    { code: 1, body: jsonReport(...inventory.map((name) => name === PRV ? failed(name) : passed(name))) },
    { code: 0, body: jsonReport(passed(PRV)) });
  const accepted = await advance(recovered, 'tester', PROP, withMutations());
  expect(accepted.code, accepted.stdout + accepted.stderr).toBe(0);
  expect(accepted.stdout.split('\n')[1]).toBe('next: reviewer');
  expect(accepted.stderr).toContain(flaky(PRV));
  expect(recovered.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', passed: true, flakyTests: [PRV] });
  expect(recovered.modes().sort()).toEqual(['full', 'full', 'selected']);
}, TIMEOUT);

it('PIP-021/S5 A tests-lane tester is checked as any tester first, then against the implementer\'s checks', async () => {
  const f = selectionFixture({ setup(dir) {
    put(dir, 'tickets/' + PROP + '.md', `---
id: ${PROP}
type: proposal
title: Test the stream
status: open
stage: null
lane: tests
touches: [PRV-001]
history: ${JSON.stringify([entry('spec-writer', { lane: 'tests' })])}
---
Add tests only.
`);
  } });
  await start(f, 'tester', PROP);
  append(f.fx.repo, 'tests/PRV-001.test.ts', '\n// Test the stream\n');
  const inventory = names(f.fx.repo, ['PRV-001']);
  f.results('selected', inventory.map(passed));
  f.results('full', inventory.map((name) => name === SMOKE ? failed(name) : passed(name)), { code: 1 });
  const out = await advance(f, 'tester', PROP, tester(PROP));
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(out.stdout).toContain('next: implementer');
  expect(f.fx.ticket(PROP)?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', lane: 'full' });
  expect(f.modes().sort()).toEqual(['full', 'full', 'selected']);
  await start(f, 'implementer', PROP);
  f.results('full', inventory.map(passed));
  expect((await advance(f, 'implementer', PROP, message('implementer', PROP))).stdout).toContain('next: reviewer');
}, TIMEOUT);
