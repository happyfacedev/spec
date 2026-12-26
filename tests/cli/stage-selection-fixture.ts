import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { expect, vi } from 'vitest';
import { run } from '../../src/cli/run';
import { parseSpec } from '../../src/core/parse/spec';
import { loadDir } from '../../src/io/fs';
import { gitFixture, report, tempDir, validTesterMutations } from '../helpers';

export const TASK = 'TASK-101';
export const PROP = 'PROP-201';
export const PRV = 'PRV-001/S4 Streams from gemini';
export const SET = 'SET-001/S4 Enable gemini';
export const SMOKE = 'PRV-001/S1 Streams tokens';
export const NOW = '2026-10-27T12:00:00.000Z';
export const TIMEOUT = 120_000;

export const passed = (title: string) => ({ title, status: 'passed' });
export const pending = (title: string) => ({ title, status: 'pending' });
export const failed = (title: string, name = 'AssertionError') => ({
  title, status: 'failed', failureDetails: [{ name }], failureMessages: [`${name}: fixture failure`],
});
export type Row = ReturnType<typeof passed> | ReturnType<typeof failed>;
type FileResult = { name: string; status: string; message: string; assertionResults: Row[]; startTime?: number; endTime?: number };
export type Mode = 'selected' | 'full' | 'proof' | 'scenario' | 'scenario-proof';
// The full command uses the selected command's base slot to pass its optional name filter.
export type Invocation = { mode: Mode; cwd: string; report: string; base: string; args: string[]; merge: string; shell: string; turn?: string; timeoutMs?: string; workers?: string; vitestWorkers?: string };
type Role = 'implementer' | 'tester' | 'reviewer';
type Fx = ReturnType<typeof gitFixture>;

export const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
export const checkJson = (out: { stdout: string }) => JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
export const entry = (role: string, extra = {}) => ({ at: NOW, role, result: 'done', summary: role + ' finished', verdict: null, assumed: [], ...extra });
export const missing = (id: string) => `no test covers ${id}; name it "${id} <scenario title>"`;

export function config(dir: string, edit: (cfg: Record<string, unknown>) => void) {
  const path = join(dir, 'spec/config.json');
  const cfg = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  edit(cfg);
  writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n');
}

export function put(dir: string, path: string, body: string) {
  const target = join(dir, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
}

export function gitOk(fx: Fx, ...args: string[]) {
  const out = fx.git(...args);
  expect(out.code, `git ${args.join(' ')}: ${out.stderr}`).toBe(0);
  return out.stdout.trimEnd();
}

export function commit(fx: Fx, message: string, cwd = fx.repo) {
  gitOk(fx, '-C', cwd, 'add', '-A');
  gitOk(fx, '-C', cwd, 'commit', '-qm', message);
}

export function setTicket(dir: string, id: string, edit: (text: string) => string) {
  const file = join(dir, 'tickets', id + '.md');
  writeFileSync(file, edit(readFileSync(file, 'utf8')));
}

export function withHistory(text: string, history: readonly object[]) {
  return text.replace(/^history: \[\]$/m, 'history: ' + JSON.stringify(history));
}

export function cli(cwd: string, root: string, stdin: string, argv: string[], env: NodeJS.ProcessEnv = {}, writeStderr?: (chunk: string) => void, now = NOW) {
  return run({ argv: [...argv, '--root', root], cwd, env, stdin: () => Promise.resolve(stdin), now: () => now,
    scriptPath: undefined, ...(writeStderr ? { stderr: writeStderr } : {}) });
}

export function testRunClock(options: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: ['Date', 'performance', 'hrtime', 'setTimeout', 'clearTimeout'],
}) {
  const uptimeAtStart = os.uptime();
  vi.useFakeTimers(options);
  const startedAt = Date.now();
  // Keep the estimated boot time in the real clock domain used by filesystem timestamps.
  const uptime = vi.spyOn(os, 'uptime').mockImplementation(() => uptimeAtStart + (Date.now() - startedAt) / 1000);
  syncBuiltinESMExports();
  return () => {
    uptime.mockRestore();
    syncBuiltinESMExports();
    vi.useRealTimers();
  };
}

const RUNNER = `
import { appendFileSync, existsSync, readFileSync, copyFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
const [scratch, requestedMode, shell, ...inputs] = process.argv.slice(2);
const scenario = requestedMode === 'scenario';
const report = scenario ? inputs.at(-1).slice('--outputFile='.length) : inputs[0];
const base = scenario ? '' : inputs[1];
const args = scenario ? inputs.slice(0, -1) : inputs.slice(2);
const proofMarker = join(scratch, 'use-proof');
const stageRoot = existsSync(proofMarker) ? readFileSync(proofMarker, 'utf8').trim() : undefined;
const proof = ['full', 'scenario'].includes(requestedMode) && stageRoot !== undefined
  && (stageRoot ? realpathSync(process.cwd()) !== stageRoot
    : !readFileSync('src/providers/config.ts', 'utf8').includes('gemini'));
const mode = proof ? (requestedMode === 'scenario' ? 'scenario-proof' : 'proof') : requestedMode;
let merge = '';
if (existsSync(join(scratch, 'record-merge-parents'))) {
  merge = execFileSync('git', ['log', '-1', '--format=%P'], { encoding: 'utf8' }).trim();
}
const sequence = join(scratch, mode + '-steps');
const steps = existsSync(sequence) ? JSON.parse(readFileSync(sequence, 'utf8')) : [];
const next = steps.shift();
appendFileSync(join(scratch, 'calls'), JSON.stringify({ mode, cwd: realpathSync(process.cwd()), report, base, args, merge, shell, timeoutMs: process.env.SPEC_TEST_TIMEOUT_MS,
  workers: process.env.SPEC_TEST_MAX_WORKERS, vitestWorkers: process.env.VITEST_MAX_WORKERS,
  ...(next?.hold ? { turn: process.env.SPEC_TEST_RUN_PARENT } : {}) }) + '\\n');
const gate = join(scratch, mode + '-gate');
const held = () => existsSync(gate) || (next?.hold && existsSync(join(scratch, next.hold)));
for (let n = 0; held() && n < 1000; n++) await setTimeout(20);
if (next) writeFileSync(sequence, JSON.stringify(steps));
const state = next ?? JSON.parse(readFileSync(join(scratch, mode + '-state'), 'utf8'));
const stall = async () => {
  appendFileSync(join(scratch, 'timeout-ready'), 'ready\\n');
  await setTimeout(20000);
};
if (state.timeout && !next) await stall();
if (state.edit) appendFileSync(state.edit, '\\n// Changed by the runner\\n');
if (state.body !== undefined) writeFileSync(report, state.body);
else if (state.report === 'bad') writeFileSync(report, 'not a report');
else if (state.report !== 'none') copyFileSync(join(scratch, mode + '.json'), report);
if (existsSync(join(scratch, 'filter-names')) && base && existsSync(report)) {
  const data = JSON.parse(readFileSync(report, 'utf8'));
  const filter = new RegExp(base);
  for (const file of data.testResults) {
    file.assertionResults = file.assertionResults.filter(({ title }) => filter.test(title));
  }
  writeFileSync(report, JSON.stringify(data));
}
if (state.timeout && next) await stall();
if (state.flipTo) {
  copyFileSync(join(scratch, mode + '-rerun.json'), join(scratch, mode + '.json'));
  writeFileSync(join(scratch, mode + '-state'), JSON.stringify({ code: 0 }));
}
process.exitCode = state.code;
`;

export function selectionFixture(opts: {
  setup?: (repo: string) => void;
  select?: boolean;
  recordMergeParents?: boolean;
  filterNames?: boolean;
  configure?: (cfg: Record<string, unknown>, selected: string, full: string, scratch: string) => void;
} = {}) {
  const scratch = realpathSync(tempDir('spec-stage-selection-'));
  const script = join(scratch, 'runner.mjs');
  writeFileSync(script, RUNNER);
  if (opts.recordMergeParents) writeFileSync(join(scratch, 'record-merge-parents'), '');
  if (opts.filterNames) writeFileSync(join(scratch, 'filter-names'), '');
  const command = (mode: string) => `${quote(process.execPath)} ${quote(script)} ${quote(scratch)} ${mode} "$0"`;
  const selected = `${command('selected')} {report} {base} {files}`;
  const full = `${command('full')} "{report}" '{filter}'`;
  const fx = gitFixture('spec-stage-selection', {
    setup(dir) {
      opts.setup?.(dir);
      config(dir, (cfg) => {
        cfg.testCommand = full;
        cfg.checkCommands = [`printf x >> ${quote(join(scratch, 'checks'))}`];
        if (opts.select !== false) cfg.stageTestCommand = selected;
        opts.configure?.(cfg, selected, full, scratch);
      });
    },
  });
  const fixture = {
    fx, scratch, selected, full,
    calls(): Invocation[] {
      const log = join(scratch, 'calls');
      if (!existsSync(log)) return [];
      // A poll can see a newly created file or an append in progress. Only a newline completes a record.
      return readFileSync(log, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as Invocation);
    },
    modes() { return fixture.calls().map((call) => call.mode); },
    checkCount() {
      const log = join(scratch, 'checks');
      return existsSync(log) ? readFileSync(log, 'utf8').length : 0;
    },
    results(mode: Mode, rows: Row[], opts: { code?: number; report?: 'none' | 'bad'; timeout?: boolean; files?: FileResult[]; flipTo?: boolean } = {}) {
      const { files = [], ...state } = opts;
      const output = { testResults: [{ assertionResults: rows }, ...files] };
      writeFileSync(join(scratch, mode + '.json'), JSON.stringify(output));
      writeFileSync(join(scratch, mode + '-state'), JSON.stringify({ code: 0, ...state }));
    },
    sequence(mode: Mode, ...steps: { body: string; code: number; timeout?: boolean; hold?: string; edit?: string }[]) {
      writeFileSync(join(scratch, mode + '-steps'), JSON.stringify(steps));
    },
    // The rerun reads a prewritten passing report when the first execution flips its exit status.
    flaky(title: string) {
      fixture.results('full', [failed(title)], { code: 1, flipTo: true });
      writeFileSync(join(scratch, 'full-rerun.json'), JSON.stringify({ testResults: [{ assertionResults: [passed(title)] }] }));
    },
    kept(id: string) { return join(fx.repo, '.git/spec/test-runs', id + '.json'); },
  };
  fixture.results('selected', [passed(SMOKE)]);
  fixture.results('full', [passed(SMOKE)]);
  return fixture;
}
export type Selection = ReturnType<typeof selectionFixture>;

export function message(role: Role, id = TASK, extra = '') {
  return report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: Finished the stage\n${extra}`);
}
export const tester = (id = PROP, ...changes: string[]) => message('tester', id, validTesterMutations(...changes));

export async function start(f: Selection, role: Role, id = TASK, dir = f.fx.repo) {
  const out = await cli(dir, 'spec', '', ['ticket', 'start', id, role]);
  expect(out.code, out.stdout + out.stderr).toBe(0);
}

export const check = (f: Selection, role: Role = 'implementer', id = TASK, input = message(role, id), env: NodeJS.ProcessEnv = {}) =>
  cli(f.fx.repo, 'spec', input, ['check-report', role, id, '--format', 'json'], env);
export const advance = (f: Selection, role: Role = 'implementer', id = TASK, input = message(role, id), env: NodeJS.ProcessEnv = {}) =>
  cli(f.fx.repo, 'spec', input, ['ticket', 'advance', id, '--report', '-'], env);

export const approved = entry('spec-review', { verdict: 'approve' });
export const testsDone = entry('tester');
export const implemented = entry('implementer');
export const reviewed = entry('reviewer', { verdict: 'approve' });
export const reopened = (failures = ['restores a draft']) => entry('implementer', { result: 'reopened', summary: 'Merge tests failed', mergeFailures: failures });

export async function proposal(role: Role, opts: {
  documents?: string[]; lane?: string; history?: object[];
  setup?: Parameters<typeof selectionFixture>[0];
  handoffCode?: boolean;
  /** A further edit the spec-writer's commit holds, made before the stage starts. */
  writerEdit?: (repo: string) => void;
} = {}) {
  const writer = entry('spec-writer', {
    routingBase: 'main',
    ...(opts.documents ? { documents: opts.documents } : {}),
    ...(opts.lane ? { lane: opts.lane } : {}),
  });
  const f = selectionFixture({
    ...opts.setup,
    setup(dir) {
      setTicket(dir, PROP, (text) => withHistory(
        text.replace(/^changed: \[\]$/m, 'changed: [PRV-001, SET-001]'),
        [writer, approved, ...(opts.history ?? (role === 'implementer' && opts.lane !== 'build' ? [testsDone] : []))],
      ));
      opts.setup?.setup?.(dir);
    },
  });
  gitOk(f.fx, 'switch', '-qc', 'ticket/' + PROP);
  put(f.fx.repo, `.git/spec/stages/${PROP}.json`, JSON.stringify({
    stage: 'spec-writer', started: NOW, routingBase: 'main',
  }));
  f.fx.apply('reference/PROP-201.spec-writer.patch');
  opts.writerEdit?.(f.fx.repo);
  commit(f.fx, 'Spec approved');
  if (opts.handoffCode) {
    append(f.fx.repo, 'src/app.ts', '\n// Code changed by the implementer before hand-off\n');
    commit(f.fx, 'Record the code change from the hand-off');
  }
  await start(f, role, PROP);
  return f;
}

export function names(dir: string, features: string[]) {
  return parseSpec(loadDir(join(dir, 'spec'))).features
    .filter((f) => features.includes(f.id)).flatMap((f) => f.scenarios.map((s) => `${s.id} ${s.title}`));
}

export async function waitFor(ready: () => boolean, orFinished: Promise<unknown>, what: string, timeout = 10_000) {
  const stop = orFinished.then(() => true, () => true);
  for (let i = 0; !ready() && i < timeout / 20; i++) {
    if (await Promise.race([stop, setTimeout(20, false)])) break;
  }
  expect(ready(), what).toBe(true);
}

export function append(dir: string, path: string, text: string) {
  appendFileSync(join(dir, path), text);
}
