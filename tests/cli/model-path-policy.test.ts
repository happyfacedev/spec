import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { report, unlistedTests } from '../helpers';
import { safeJson } from './build-lane-fixture';
import {
  FULL, approval, branch, editBase, inspect, record, routeFixture, selectResults, stageRecord, withCoverage, writer,
} from './short-route-fixture';
import { append, checkJson, commit, config, entry, gitOk, put, TIMEOUT } from './stage-selection-fixture';

const QUINT = 'models/workspace/turns.qnt';
const GATE = 'models/workspace/turns.gate.json';
const RUNNER = 'models/run.ts';
const CHECK = 'sh check-model.sh';
const priorStages = [writer('full'), approval()];

type Role = 'spec-writer' | 'tester' | 'implementer';

function modelPolicy(cfg: Record<string, unknown>, split: boolean) {
  cfg.specGlobs = ['models/**/*.invariants.ts', ...(split ? [QUINT] : [])];
  cfg.codeGlobs = ['src/**', ...(split ? [RUNNER] : [])];
  cfg.testGlobs = ['tests/**', split ? GATE : 'models/**'];
}

function stage(role: Role, options: { split?: boolean; failCheck?: boolean; protectRunner?: boolean } = {}) {
  const history = role === 'spec-writer' ? [] : role === 'tester' ? priorStages : [...priorStages, entry('tester')];
  const f = routeFixture(FULL, { stage: role, lane: 'full', history }, {
    setup(dir) {
      put(dir, QUINT, 'module turns {}\n');
      put(dir, GATE, '{}\n');
      put(dir, RUNNER, 'export function run() {\n  return 0;\n}\n');
      if (options.failCheck) {
        put(dir, 'check-model.sh', `touch .git/model-check-ran\nprintf '%s\\n' '${RUNNER}:2: check failed'\nexit 1\n`);
      }
    },
    configure(cfg) {
      modelPolicy(cfg, false);
      if (options.failCheck) cfg.checkCommands = [CHECK];
    },
  });
  selectResults(f, withCoverage());
  branch(f, FULL);
  if (options.split) {
    // The ticket retains the fork's old policy even after main adopts the split.
    editBase(f, (dir) => {
      config(dir, (cfg) => {
        modelPolicy(cfg, true);
        if (options.protectRunner) cfg.protectedGlobs = [RUNNER];
      });
    });
  } else {
    config(f.fx.repo, (cfg) => { modelPolicy(cfg, true); });
    commit(f.fx, 'Propose the model ownership split');
  }
  return f;
}

function changeModel(repo: string, path: string) {
  if (path === RUNNER) put(repo, path, 'export function run() {\n  return 1;\n}\n');
  else if (path === QUINT) append(repo, path, '// Clarify the turn definition\n');
  else put(repo, path, '{"runs":[]}\n');
}

it('PIP-005/S21 The base branch decides who may edit model files', async () => {
  const edits = [
    { role: 'spec-writer', path: QUINT, split: false, allowed: false },
    { role: 'implementer', path: RUNNER, split: false, allowed: false },
    { role: 'spec-writer', path: QUINT, split: true, allowed: true },
    { role: 'implementer', path: RUNNER, split: true, allowed: true },
    { role: 'tester', path: GATE, split: true, allowed: true },
    { role: 'tester', path: QUINT, split: true, allowed: false },
    { role: 'tester', path: RUNNER, split: true, allowed: false },
    { role: 'implementer', path: GATE, split: true, allowed: false },
  ] as const;
  for (const { role, path, split, allowed } of edits) {
    const f = stage(role, { split });
    changeModel(f.fx.repo, path);
    const label = `${role} editing ${path} under the ${split ? 'new' : 'old'} base policy`;
    const checked = await inspect(f, FULL, role);
    const result = checkJson(checked);
    expect.soft(result.ok, label + '\n' + result.problems.join('\n')).toBe(allowed);
    if (role === 'implementer' && path === GATE) expect.soft(result.problems, label).toEqual([unlistedTests(GATE)]);
    else if (!allowed) expect.soft(result.problems.join('\n'), label).toContain(path);
    const advanced = await record(f, FULL, role);
    expect.soft(advanced.code, label + '\n' + advanced.stdout + advanced.stderr).toBe(allowed ? 0 : 1);
    if (allowed) {
      expect.soft(stageRecord(f, FULL), label).toMatchObject({ role, result: 'done' });
    } else {
      expect.soft(advanced.stdout + advanced.stderr, label).toContain(path);
    }
  }

  // R9 also takes protected paths from the base, even for an otherwise code-owned path.
  const protectedRunner = stage('implementer', { split: true, protectRunner: true });
  changeModel(protectedRunner.fx.repo, RUNNER);
  const protectedCheck = checkJson(await inspect(protectedRunner, FULL, 'implementer'));
  expect.soft(protectedCheck.ok).toBe(false);
  expect.soft(protectedCheck.problems.join('\n')).toMatch(/protected.*models\/run\.ts/i);
  const protectedAdvance = await record(protectedRunner, FULL, 'implementer');
  expect.soft(protectedAdvance.code).toBe(1);
  expect.soft(checkJson(protectedAdvance).problems.join('\n')).toMatch(/protected.*models\/run\.ts/i);

  for (const split of [false, true]) {
    const f = stage('tester', { split, failCheck: true });
    changeModel(f.fx.repo, GATE);
    const label = split ? 'runner is owned as code on main' : 'runner is owned as a test on main';
    const checked = await inspect(f, FULL, 'tester');
    expect.soft(existsSync(join(f.fx.repo, '.git/model-check-ran')), label).toBe(true);
    expect.soft(safeJson(checked.stdout), label).toMatchObject({ ok: split });
    const advanced = await record(f, FULL, 'tester');
    expect.soft(advanced.code, label + '\n' + advanced.stdout + advanced.stderr).toBe(split ? 0 : 1);
    if (split) {
      expect.soft(stageRecord(f, FULL), label).toMatchObject({ role: 'tester', result: 'done' });
    } else {
      for (const out of [checked, advanced]) {
        const { problems } = checkJson(out);
        const failure = problems.find((problem) => problem.includes(CHECK));
        expect.soft(failure ?? '', label).toContain(RUNNER);
      }
    }
  }

  // A blocked implementer's hand-off uses the same base policy as a done report (R9).
  const blocker = { text: 'Correct the fallback assertion', cites: ['PRV-002/S2'], tests: true };
  const blocked = report([
    'role: implementer', `ticket: ${FULL}`, 'result: blocked', 'summary: Code ready for the test fix',
    `blockers: ${JSON.stringify([blocker])}`,
  ].join('\n'));
  for (const split of [false, true]) {
    const f = stage('implementer', { split });
    changeModel(f.fx.repo, RUNNER);
    const out = await f.fx.spec(blocked, 'ticket', 'advance', FULL, '--format', 'json');
    const label = split ? 'hand-off under the new base policy' : 'hand-off under the old base policy';
    expect.soft(out.code, label + '\n' + out.stdout + out.stderr).toBe(0);
    expect.soft(safeJson(out.stdout), label).toMatchObject(split
      ? { status: 'open', next: 'tester' }
      : { status: 'blocked', next: null });
    if (!split) expect.soft(f.fx.ticket(FULL)?.questions.at(-1)?.text ?? '', label).toContain(RUNNER);
  }
}, TIMEOUT);

it('PIP-005/S22 A stage cannot use its own path policy when the base policy is unavailable', async () => {
  const pathPolicyProblem = /(?:path policy.*base|base.*path policy)/i;
  for (const unavailable of ['missing base', 'missing config', 'invalid config'] as const) {
    const f = stage('tester');
    if (unavailable === 'missing base') gitOk(f.fx, 'branch', '-D', 'main');
    else {
      editBase(f, (dir) => {
        if (unavailable === 'missing config') rmSync(join(dir, 'spec/config.json'));
        else config(dir, (cfg) => { cfg.testGlobs = 'models/**'; });
      });
    }
    changeModel(f.fx.repo, GATE);
    const before = f.fx.ticket(FULL);
    const head = gitOk(f.fx, 'rev-parse', 'HEAD');
    const attempts = loadReportRefusals(f.fx.repo, FULL, 'tester');
    const checked = await inspect(f, FULL, 'tester');
    const result = checkJson(checked);
    expect.soft(result.ok, unavailable).toBe(false);
    expect.soft(result.problems.join('\n'), unavailable).toMatch(pathPolicyProblem);
    const out = await record(f, FULL, 'tester');
    expect.soft(out.code, unavailable + '\n' + out.stdout + out.stderr).toBe(3);
    expect.soft(safeJson(out.stdout), unavailable).toMatchObject({ status: 'in_progress', next: null });
    expect.soft(checkJson(out).problems.join('\n'), unavailable).toMatch(pathPolicyProblem);
    expect.soft(f.fx.ticket(FULL), unavailable).toMatchObject({
      status: 'in_progress', stage: 'tester', questions: before?.questions, history: before?.history,
    });
    expect.soft(gitOk(f.fx, 'rev-parse', 'HEAD'), unavailable).toBe(head);
    expect.soft(loadReportRefusals(f.fx.repo, FULL, 'tester'), unavailable).toBe(attempts);
  }
}, TIMEOUT);
