import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { validTesterMutations } from '../helpers';
import { callsSince, CONFIG, file, FIRST, inventory, OTHER, records, scenarioFixture, seed, withScenarioCommand } from './scenario-selection-fixture';
import {
  append, cli, commit, failed, gitOk, message, names, passed, pending, proposal, put, quote,
  selectionFixture, setTicket, start, waitFor, PROP, PRV, SET, TASK, TIMEOUT, type Selection,
} from './stage-selection-fixture';

const GLOB_PATH = 'package-trigger.json';
const GLOB_REASON = 'fullSuiteGlobs match';
const CONFIG_REASON = 'config edit';
const NO_REPORT = 'no retained report';
const UNAVAILABLE = 'unavailable evidence';
const OVER_LIMIT = 'selection above maxSelectedShare';
/** The reason an older CLI kept, which is no longer recognized. */
const OLDER_REASON = 'selection above half the file time';
const RUNNING = 'tests: running the test command';
const FULL_STARTED = 'full command started';
const TRACE = 'run-order';
const notice = (tree: 'stage' | 'proof', reason: string) => `tests: full run on ${tree} tree: ${reason}`;
const stageNotice = (reason: string) => notice('stage', reason);
const proofNotice = (reason: string) => notice('proof', reason);
const editCode = (dir: string) => { append(dir, 'src/app.ts', '\n// Stage change.\n'); };

type Settings = NonNullable<Parameters<typeof selectionFixture>[0]>;
type Role = Parameters<typeof message>[0];
type KeptResult = { fullRunReason?: unknown };
type Kept = { finished: boolean; run: KeptResult; full?: KeptResult };
const kept = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Kept;
const keptProof = (f: Selection) => f.kept(PROP).replace(/\.json$/, '.proof.json');

function logFullStart(settings: Settings = {}): Settings {
  return {
    ...settings,
    configure(cfg, selected, full, scratch) {
      settings.configure?.(cfg, selected, full, scratch);
      cfg.testCommand = `printf '%s\\n' ${quote(FULL_STARTED)} >> ${quote(join(scratch, TRACE))} && ${full}`;
    },
  };
}

function trace(f: Selection) {
  const path = join(f.scratch, TRACE);
  return existsSync(path) ? readFileSync(path, 'utf8').trimEnd().split('\n') : [];
}

async function observe(
  f: Selection, entry: 'check' | 'advance', role: Role = 'implementer', ticket = TASK,
  { input = message(role, ticket), cwd = f.fx.repo, prefix = '' } = {},
) {
  let liveStderr = '';
  const command = entry === 'check' ? ['check-report', role, ticket] : ['ticket', 'advance', ticket, '--report', '-'];
  const out = await cli(cwd, 'spec', input, [...command, '--format', 'json'], {}, (chunk) => {
    liveStderr += chunk;
    for (const line of chunk.trimEnd().split('\n')) append(f.scratch, TRACE, prefix + line + '\n');
  });
  return { ...out, stderr: liveStderr + out.stderr };
}

function resetTrace(f: Selection) {
  // The stderr callback and the runner write to the same file so the order is observable.
  put(f.scratch, TRACE, '');
}

function expectOrder(f: Selection, ...events: string[]) {
  const relevant = trace(f).filter((line) => line === RUNNING || line === FULL_STARTED || line.startsWith('tests: full run on '));
  expect.soft(relevant).toEqual(events);
}

function expectReasons(stderr: string, ...notices: string[]) {
  expect.soft(stderr.split('\n').filter((line) => line.startsWith('tests: full run on '))).toEqual(notices);
}

function expectAccepted(out: Awaited<ReturnType<typeof observe>>, entry: 'check' | 'advance') {
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  const response: unknown = JSON.parse(out.stdout);
  expect.soft(response).toMatchObject(entry === 'check' ? { ok: true, problems: [] } : { next: 'reviewer' });
}

it('PIP-026/S15 A full stage run shows and keeps its reason', async () => {
  const cases = [
    { reason: CONFIG_REASON, configEdit: true, glob: true },
    { reason: GLOB_REASON, glob: true },
    { reason: NO_REPORT, sibling: true },
    { reason: OVER_LIMIT, times: [80001, 19999] },
    { reason: UNAVAILABLE, times: [undefined, 50000] },
    { reason: null, times: [80000, 20000] },
  ];
  for (const entry of ['check', 'advance'] as const) {
    for (const { reason, configEdit, glob, sibling, times } of cases) {
      const f = scenarioFixture(logFullStart());
      if (sibling) {
        const fork = join(f.scratch, 'sibling');
        gitOk(f.fx, 'worktree', 'add', '-qb', 'sibling', fork, 'main');
        put(fork, 'sibling.md', 'This commit is absent on the ticket branch.\n');
        commit(f.fx, 'Create a sibling revision', fork);
        const siblingCommit = gitOk(f.fx, '-C', fork, 'rev-parse', 'HEAD');
        await seed(f, fork);
        expect(records(f)).toMatchObject([{ commit: siblingCommit }]);
      }
      if (times) {
        f.results('full', [], { files: [file(FIRST, f.rows, times[0]), file(OTHER, [passed('Unrelated')], times[1])] });
        await seed(f);
        expect(records(f)).toMatchObject([{ commit: gitOk(f.fx, 'rev-parse', 'main') }]);
      }
      await start(f, 'implementer');
      editCode(f.fx.repo);
      if (glob) put(f.fx.repo, GLOB_PATH, '{}\n');
      if (configEdit) {
        append(f.fx.repo, CONFIG, '\n');
        commit(f.fx, 'Edit the ticket config without changing its test policy');
      }
      const claimed = reason === NO_REPORT ? CONFIG_REASON : NO_REPORT;
      f.sequence('full', { body: JSON.stringify({ testResults: inventory(f.rows), fullRunReason: claimed }), code: 0 });
      const input = message('implementer').replace('Finished the stage', `The full run reason was ${claimed}`);
      resetTrace(f);
      const before = f.calls().length;
      const out = await observe(f, entry, 'implementer', TASK, { input });
      expectAccepted(out, entry);
      expect.soft(out.stderr.split('\n')[0]).toBe(RUNNING);
      const result = kept(f.kept(TASK));
      expect.soft(result.finished).toBe(true);
      if (reason) {
        const [call] = callsSince(f, before, ['full'], []);
        expect.soft(call?.base).toBe('');
        expectReasons(out.stderr, stageNotice(reason));
        expectOrder(f, RUNNING, stageNotice(reason), FULL_STARTED);
        expect.soft(result.run.fullRunReason, `${entry}: ${reason}`).toBe(reason);
      } else {
        callsSince(f, before, ['scenario'], [FIRST]);
        expectReasons(out.stderr);
        expectOrder(f, RUNNING);
        expect.soft(result.run).not.toHaveProperty('fullRunReason');
      }
    }
  }
}, TIMEOUT);

it('PIP-026/S16 A full fallback can follow a finished selected run', async () => {
  for (const outcome of ['missing coverage', 'nothing executed', 'ends early'] as const) {
    const f = scenarioFixture(logFullStart());
    await seed(f);
    await start(f, 'implementer');
    editCode(f.fx.repo);
    const selected = outcome === 'missing coverage' ? f.rows.slice(1)
      : outcome === 'nothing executed' ? f.rows.map(({ title }) => pending(title)) : f.rows;
    f.results('scenario', [], { files: [file(FIRST, selected)], code: outcome === 'ends early' ? 143 : 0 });
    const before = f.calls().length;
    const ticket = f.fx.ticket(TASK);
    resetTrace(f);
    const out = await observe(f, 'advance');
    if (outcome === 'ends early') {
      callsSince(f, before, ['scenario'], [FIRST]);
      expectReasons(out.stderr);
      expectOrder(f, RUNNING);
      expect.soft(out.code, out.stdout + out.stderr).toBe(3);
      expect.soft(JSON.parse(out.stdout)).toMatchObject({
        status: 'in_progress', next: null, problems: [expect.stringMatching(/^the test command gave no results: .+143/)],
      });
      expect.soft(f.fx.ticket(TASK)).toEqual(ticket);
      expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
      expect.soft(existsSync(f.kept(TASK))).toBe(false);
    } else {
      expectAccepted(out, 'advance');
      const [, full] = callsSince(f, before, ['scenario', 'full'], [FIRST]);
      expect.soft(full).toMatchObject({ args: [], base: '' });
      expectReasons(out.stderr, stageNotice(UNAVAILABLE));
      expectOrder(f, RUNNING, stageNotice(UNAVAILABLE), FULL_STARTED);
      const result = kept(f.kept(TASK));
      expect.soft(result.finished).toBe(true);
      expect.soft(result.run).not.toHaveProperty('fullRunReason');
      expect.soft(result.full?.fullRunReason).toBe(UNAVAILABLE);
    }
  }
}, TIMEOUT);

const STAGE_ONLY = 'src/stage-only.test.ts';
const PROOF_TEST = 'tests/full-proof.test.ts';
const DUTIES = ['PRV-001', 'SET-001'];
const MUTATIONS = validTesterMutations('PRV-001/S4', 'SET-001/S4');

/**
 * A build stage and what its proof can do. After a glob match forced the full stage run, the proof selects its
 * files ('selected'), cannot select one that is on its tree ('unlocated') or selects and misses the required
 * tests ('missed'). With 'absent' the stage is selected and none of its files is on the proof tree.
 */
type Proof = 'selected' | 'unlocated' | 'missed' | 'absent';

async function buildFixture(proof: Proof) {
  const glob = proof !== 'absent';
  const f = await proposal('implementer', {
    lane: 'build',
    setup: withScenarioCommand(logFullStart({
      setup(dir) {
        put(dir, OTHER, '// Other tests have most of the historical duration.\n');
        put(dir, PROOF_TEST, [
          `it('${PRV}', () => { expect(provider()).toBe('gemini'); });`,
          `it('${SET}', () => { expect(settings()).toContain('gemini'); });`,
        ].join('\n'));
      },
    })),
  });
  const rows = names(f.fx.repo, DUTIES).map(passed);
  const red = rows.map(({ title }) => title === PRV || title === SET ? failed(title) : passed(title));
  if (glob) {
    put(f.fx.repo, GLOB_PATH, '{}\n');
  } else {
    // The historical run is on a clean ticket revision. Its selected file is outside the proof test overlay.
    put(f.fx.repo, STAGE_ONLY, '// Scenario tests on a stage-only path.\n');
    commit(f.fx, 'Record the stage-only path before retaining the selection report');
    f.results('full', [], { files: [file(STAGE_ONLY, rows, 1000), file(OTHER, [passed('Unrelated')], 99000)] });
    await seed(f);
    f.results('scenario', [], { files: [file(STAGE_ONLY, rows)] });
  }
  editCode(f.fx.repo);
  if (proof === 'unlocated') put(f.fx.repo, STAGE_ONLY, '// Scenario tests on a stage-only path.\n');
  f.results('full', [], { files: [file(proof === 'unlocated' ? STAGE_ONLY : PROOF_TEST, rows)] });
  f.results('proof', [], { files: [file(PROOF_TEST, red)], code: 1 });
  const selected = proof === 'missed' ? [passed('Another test')] : red;
  f.results('scenario-proof', [], { files: [file(PROOF_TEST, selected)], code: proof === 'missed' ? 0 : 1 });
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  resetTrace(f);
  return { ...f, input: message('implementer', PROP, MUTATIONS) };
}

it('PIP-026/S17 A stage distinguishes its full proof from its stage-tree run', async () => {
  for (const variant of ['selected', 'unlocated', 'missed', 'absent'] as const) {
    const f = await buildFixture(variant);
    const glob = variant !== 'absent';
    const before = f.calls().length;
    const out = await observe(f, 'check', 'implementer', PROP, { input: f.input });
    expectAccepted(out, 'check');
    const proofModes = variant === 'selected' ? ['scenario-proof'] as const
      : variant === 'missed' ? ['scenario-proof', 'proof'] as const : ['proof'] as const;
    const [stage, ...proofs] = callsSince(f, before, [glob ? 'full' : 'scenario', ...proofModes], glob ? [] : [STAGE_ONLY]);
    expect.soft(stage?.cwd).toBe(realpathSync(f.fx.repo));
    for (const proof of proofs) expect.soft(proof.cwd).not.toBe(stage?.cwd);
    if (glob) expect.soft(kept(f.kept(PROP)).run.fullRunReason).toBe(GLOB_REASON);
    else expect.soft(kept(f.kept(PROP)).run).not.toHaveProperty('fullRunReason');
    const proofEntry = kept(keptProof(f));
    if (variant === 'selected') {
      expectReasons(out.stderr, stageNotice(GLOB_REASON));
      expectOrder(f, RUNNING, stageNotice(GLOB_REASON), FULL_STARTED);
      expect.soft(proofEntry.run).not.toHaveProperty('fullRunReason');
    } else {
      expect.soft(proofs.at(-1)).toMatchObject({ args: [], base: '' });
      const stageLines = glob ? [stageNotice(GLOB_REASON), FULL_STARTED] : [];
      expectReasons(out.stderr, ...(glob ? [stageNotice(GLOB_REASON)] : []), proofNotice(UNAVAILABLE));
      expectOrder(f, RUNNING, ...stageLines, proofNotice(UNAVAILABLE), FULL_STARTED);
      expect.soft((proofEntry.full ?? proofEntry.run).fullRunReason, variant).toBe(UNAVAILABLE);
    }
  }

  const f = await proposal('tester', { documents: ['SET-001/S4'], setup: logFullStart() });
  put(f.fx.repo, PROOF_TEST, `it('${SET}', () => { expect(settings()).toContain('gemini'); });\n`);
  const rows = names(f.fx.repo, DUTIES).map((title) => title === PRV ? failed(title) : passed(title));
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  for (const mode of ['selected', 'full', 'proof'] as const) {
    f.results(mode, [], { files: [file(PROOF_TEST, rows)], code: 1 });
  }
  resetTrace(f);
  const out = await observe(f, 'check', 'tester', PROP, { input: message('tester', PROP, MUTATIONS) });
  expectAccepted(out, 'check');
  callsSince(f, 0, ['selected', 'full', 'proof']);
  expectReasons(out.stderr, stageNotice(UNAVAILABLE), proofNotice(UNAVAILABLE));
  expectOrder(f, RUNNING, stageNotice(UNAVAILABLE), FULL_STARTED, proofNotice(UNAVAILABLE), FULL_STARTED);
  const result = kept(f.kept(PROP));
  expect.soft(result.run).not.toHaveProperty('fullRunReason');
  expect.soft(result.full?.fullRunReason).toBe(UNAVAILABLE);
  expect.soft(kept(keptProof(f)).run.fullRunReason).toBe(UNAVAILABLE);
}, TIMEOUT);

function replaceKeptReason(path: string, reason: string | undefined) {
  const result = kept(path);
  if (reason === undefined) delete result.run.fullRunReason;
  else result.run.fullRunReason = reason;
  writeFileSync(path, JSON.stringify(result));
}

it('PIP-026/S18 Reuse shows the reason recorded with that run', async () => {
  const reusedStage = expect.stringMatching(/^tests: reused the test run made at .+ on this tree$/) as unknown;
  const reusedProof = expect.stringMatching(/^tests: reused the proof run made at .+ on this tree$/) as unknown;
  const shown = (stderr: string) => stderr.split('\n').filter((line) => /^tests: (reused|full run)/.test(line));
  const replaced = {
    'recognized': [OVER_LIMIT, NO_REPORT],
    'missing': [undefined, undefined],
    'unrecognized': ['wrong stage reason', 'wrong proof reason'],
    'older CLI': [OLDER_REASON, OLDER_REASON],
  } as const;
  for (const variant of ['recognized', 'missing', 'unrecognized', 'older CLI'] as const) {
    const f = await buildFixture('unlocated');
    expectAccepted(await observe(f, 'check', 'implementer', PROP, { input: f.input }), 'check');
    // Both otherwise eligible records are full runs. Use different labels for the two caches.
    replaceKeptReason(f.kept(PROP), replaced[variant][0]);
    replaceKeptReason(keptProof(f), replaced[variant][1]);
    const before = f.calls().length;
    resetTrace(f);
    const out = await observe(f, 'advance', 'implementer', PROP, { input: f.input });
    expectAccepted(out, 'advance');
    if (variant === 'recognized') {
      callsSince(f, before, []);
      expectReasons(out.stderr, stageNotice(OVER_LIMIT), proofNotice(NO_REPORT));
      expect.soft(shown(out.stderr)).toEqual([reusedStage, stageNotice(OVER_LIMIT), reusedProof, proofNotice(NO_REPORT)]);
    } else {
      expect.soft(out.stderr, variant).not.toMatch(/^tests: reused /m);
      callsSince(f, before, ['full', 'proof'], []);
      expectReasons(out.stderr, stageNotice(GLOB_REASON), proofNotice(UNAVAILABLE));
      expectOrder(f, RUNNING, stageNotice(GLOB_REASON), FULL_STARTED, proofNotice(UNAVAILABLE), FULL_STARTED);
    }
  }

  // A full stage run is reused with a selected proof, which has no reason, and with a proof that fell back.
  for (const variant of ['selected', 'missed'] as const) {
    const f = await buildFixture(variant);
    expectAccepted(await observe(f, 'check', 'implementer', PROP, { input: f.input }), 'check');
    const before = f.calls().length;
    const out = await observe(f, 'advance', 'implementer', PROP, { input: f.input });
    expectAccepted(out, 'advance');
    callsSince(f, before, []);
    expect.soft(shown(out.stderr), variant).toEqual([
      reusedStage, stageNotice(GLOB_REASON), reusedProof, ...(variant === 'missed' ? [proofNotice(UNAVAILABLE)] : []),
    ]);
  }

  const f = scenarioFixture(logFullStart());
  await seed(f);
  await start(f, 'implementer');
  editCode(f.fx.repo);
  const beforeCheck = f.calls().length;
  expectAccepted(await observe(f, 'check'), 'check');
  callsSince(f, beforeCheck, ['scenario'], [FIRST]);
  replaceKeptReason(f.kept(TASK), undefined);
  const before = f.calls().length;
  const out = await observe(f, 'advance');
  expectAccepted(out, 'advance');
  callsSince(f, before, []);
  expect.soft(out.stderr).toMatch(/^tests: reused the test run made at .+ on this tree$/m);
  expectReasons(out.stderr);
}, TIMEOUT);

it('PIP-026/S19 The reason survives an early end in the stage output', async () => {
  for (const timeout of [false, true]) {
    const f = scenarioFixture(logFullStart());
    await start(f, 'implementer');
    append(f.fx.repo, CONFIG, '\n');
    commit(f.fx, 'Edit ticket config without changing the base-selected command');
    f.results('full', f.rows, timeout ? { timeout: true } : { report: 'none' });
    const ticket = f.fx.ticket(TASK);
    const head = gitOk(f.fx, 'rev-parse', 'HEAD');
    resetTrace(f);
    vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '2000');
    const out = await observe(f, 'advance').finally(() => { vi.unstubAllEnvs(); });
    const reasons = Array.from({ length: timeout ? 2 : 1 }, () => stageNotice(CONFIG_REASON));
    callsSince(f, 0, timeout ? ['full', 'full'] : ['full'], []);
    expectReasons(out.stderr, ...reasons);
    expectOrder(f, RUNNING, ...reasons.flatMap((line) => [line, FULL_STARTED]));
    expect.soft(out.code, out.stdout + out.stderr).toBe(3);
    expect.soft(JSON.parse(out.stdout)).toMatchObject({
      status: 'in_progress', next: null,
      problems: [expect.stringContaining(timeout ? 'the test command timed out after 2s' : 'the test command wrote no report')],
    });
    expect.soft(existsSync(f.kept(TASK))).toBe(false);
    expect.soft(f.fx.ticket(TASK)).toEqual(ticket);
    expect.soft(gitOk(f.fx, 'rev-parse', 'HEAD')).toBe(head);
    expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(0);
  }
}, TIMEOUT);

const MAPPED_A = 'tests/a.test.ts';
const MAPPED_B = 'tests/b.test.ts';
const MANY = Array.from({ length: 12 }, (_, i) => `tests/many/f${String(i + 1).padStart(2, '0')}.test.ts`);
const WOULD_RUN = 'tests: a selection would run ';
const TWO_FILES = `${WOULD_RUN}2 files: ${MAPPED_A}, ${MAPPED_B}`;

interface Forced {
  readonly reason: string;
  /** The line naming the files, or null when it is absent. */
  readonly line: string | null;
  readonly entry?: 'check' | 'advance';
  readonly glob?: boolean;
  readonly configEdit?: boolean;
  readonly over?: boolean;
  readonly files?: 'one' | 'twelve';
  /** The ticket also touches ADR-002, a decision with no scenario of its own. PIP-069/S5: this forces no full run. */
  readonly touchesDecision?: boolean;
  /** What else leaves no selection to name, or forces the full run too. */
  readonly without?: 'report' | 'mapped file';
}

/** A retained report from which the stage would select MAPPED_A and MAPPED_B, unless `forced` says otherwise. */
async function forcedStage({ over, files, without, touchesDecision, configEdit, glob }: Forced) {
  const f = scenarioFixture(logFullStart({
    configure(cfg) { if (files === 'twelve') cfg.alwaysRunTestGlobs = ['tests/many/*.test.ts']; },
    setup(dir) {
      for (const path of [MAPPED_A, MAPPED_B, ...MANY]) put(dir, path, '// Scenario tests.\n');
      if (touchesDecision) {
        setTicket(dir, TASK, (text) => text.replace('touches: [PRV-002]', 'touches: [PRV-002, ADR-002]'));
      }
    },
  }));
  const rows = without === 'mapped file' ? f.rows.slice(0, -1) : f.rows;
  const [first, ...rest] = rows;
  expect(first).toBeDefined();
  const mapped = files === 'one' ? [file(MAPPED_A, rows, 1000)]
    : files === 'twelve' ? MANY.map((path, i) => file(path, i === 0 ? rows : [passed('Unrelated ' + String(i))], 100))
    : [file(MAPPED_A, first ? [first] : [], over ? 50000 : 1000), file(MAPPED_B, rest, over ? 40000 : 1000)];
  f.results('full', [], { files: [...mapped, file(OTHER, [passed('Unrelated')], over ? 10000 : 98000)] });
  if (without !== 'report') await seed(f);
  await start(f, 'implementer');
  editCode(f.fx.repo);
  if (glob) put(f.fx.repo, GLOB_PATH, '{}\n');
  if (configEdit) {
    append(f.fx.repo, CONFIG, '\n');
    commit(f.fx, 'Edit the ticket config without changing its test policy');
  }
  return f;
}

const wouldRun = (stderr: string) => stderr.split('\n').filter((line) => line.startsWith(WOULD_RUN));

function expectRunOrder(f: Selection, ...events: string[]) {
  const relevant = trace(f).filter((line) => line === RUNNING || line === FULL_STARTED
    || line.startsWith('tests: full run on ') || line.startsWith(WOULD_RUN));
  expect.soft(relevant).toEqual(events);
}

it('PIP-026/S21 A forced full run names the files a selection would have run', async () => {
  const twelve = `${WOULD_RUN}12 files: ${MANY.slice(0, 10).join(', ')}, and 2 more`;
  const cases: Forced[] = [
    { glob: true, reason: GLOB_REASON, line: TWO_FILES },
    { glob: true, reason: GLOB_REASON, line: TWO_FILES, entry: 'advance' },
    { configEdit: true, reason: CONFIG_REASON, line: TWO_FILES },
    { over: true, reason: OVER_LIMIT, line: TWO_FILES, entry: 'advance' },
    { glob: true, configEdit: true, over: true, reason: CONFIG_REASON, line: TWO_FILES },
    { glob: true, files: 'twelve', reason: GLOB_REASON, line: twelve },
    { glob: true, files: 'one', reason: GLOB_REASON, line: `${WOULD_RUN}1 file: ${MAPPED_A}` },
    { glob: true, without: 'report', reason: GLOB_REASON, line: null },
    { glob: true, touchesDecision: true, reason: GLOB_REASON, line: TWO_FILES },
    { glob: true, without: 'mapped file', reason: GLOB_REASON, line: null },
  ];
  for (const forced of cases) {
    const label = JSON.stringify(forced);
    const { reason, line, entry = 'check' } = forced;
    const f = await forcedStage(forced);
    resetTrace(f);
    const before = f.calls().length;
    const out = await observe(f, entry);
    expectAccepted(out, entry);
    callsSince(f, before, ['full'], []);
    expect.soft(wouldRun(out.stderr), label).toEqual(line === null ? [] : [line]);
    expectRunOrder(f, RUNNING, stageNotice(reason), ...(line === null ? [] : [line]), FULL_STARTED);
  }

  // A timeout retries the full command; the files are named once, before the first invocation.
  const f = await forcedStage({ configEdit: true, reason: CONFIG_REASON, line: TWO_FILES });
  f.results('full', f.rows, { timeout: true });
  resetTrace(f);
  vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '2000');
  const out = await observe(f, 'advance').finally(() => { vi.unstubAllEnvs(); });
  expect.soft(out.code, out.stdout + out.stderr).toBe(3);
  expectRunOrder(f, RUNNING, stageNotice(CONFIG_REASON), TWO_FILES, FULL_STARTED, stageNotice(CONFIG_REASON), FULL_STARTED);
}, TIMEOUT * 2);

it('PIP-026/S20 Simultaneous checks report the reasons for their own runs', async () => {
  const secondId = 'TASK-102';
  const wait = 'waiting for a test run to finish:';
  const f = scenarioFixture(logFullStart({
    configure(cfg) { cfg.maxTestRuns = 1; },
    setup(dir) {
      setTicket(dir, secondId, (text) => text.replace(/touches: \[.*\]/, 'touches: [PRV-002]'));
    },
  }));
  const secondTree = join(f.scratch, 'second');
  gitOk(f.fx, 'worktree', 'add', '-qb', 'ticket/' + secondId, secondTree, 'main');
  await start(f, 'implementer', secondId, secondTree);
  await start(f, 'implementer');
  append(f.fx.repo, CONFIG, '\n');
  commit(f.fx, 'Force the first ticket to check the full suite');
  editCode(secondTree);
  resetTrace(f);
  put(f.scratch, 'full-gate', '');
  const first = observe(f, 'check', 'implementer', TASK, { prefix: 'first: ' });
  let second: ReturnType<typeof observe> | undefined;
  try {
    await waitFor(() => f.calls().length === 1, first, 'The first test command takes the turn');
    second = observe(f, 'check', 'implementer', secondId, { cwd: secondTree, prefix: 'second: ' });
    await waitFor(() => trace(f).some((line) => line.startsWith('second: spec check-report: ' + wait)), second, 'The second check waits for the turn');
    callsSince(f, 0, ['full'], []);
  } finally {
    rmSync(join(f.scratch, 'full-gate'), { force: true });
    await Promise.allSettled([first, second]);
  }
  const [firstOut, secondOut] = await Promise.all([first, second]);
  expectAccepted(firstOut, 'check');
  expectAccepted(secondOut, 'check');
  expectReasons(firstOut.stderr, stageNotice(CONFIG_REASON));
  expectReasons(secondOut.stderr, stageNotice(NO_REPORT));
  const events = trace(f);
  const firstRunning = events.indexOf('first: ' + RUNNING);
  const secondRunning = events.indexOf('second: ' + RUNNING);
  const secondNotice = events.indexOf('second: ' + stageNotice(NO_REPORT));
  expect.soft(firstRunning).toBeGreaterThanOrEqual(0);
  expect.soft(secondRunning).toBeGreaterThanOrEqual(0);
  expect.soft(firstRunning).toBeLessThan(events.indexOf('first: ' + stageNotice(CONFIG_REASON)));
  expect.soft(events.indexOf('first: ' + stageNotice(CONFIG_REASON))).toBeLessThan(events.indexOf(FULL_STARTED));
  expect.soft(secondRunning).toBeLessThan(secondNotice);
  expect.soft(events.findLastIndex((line) => line.startsWith('second: spec check-report: ' + wait))).toBeLessThan(secondNotice);
  expect.soft(secondNotice).toBeLessThan(events.lastIndexOf(FULL_STARTED));
  const invocations = callsSince(f, 0, ['full', 'full'], []);
  expect.soft(invocations.map(({ cwd }) => cwd)).toEqual([realpathSync(f.fx.repo), realpathSync(secondTree)]);
  expect.soft(kept(f.kept(TASK)).run.fullRunReason).toBe(CONFIG_REASON);
  expect.soft(kept(f.kept(secondId)).run.fullRunReason).toBe(NO_REPORT);
}, TIMEOUT);
