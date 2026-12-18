import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { matchesAny } from '../../src/core/glob';
import { parseConfig } from '../../src/core/parse/tickets';
import { testGitEnv } from '../git-environment';
import { REPO } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { begin, branch, inspect, record, routeFixture, stageRecord } from './short-route-fixture';
import { append, put, TASK, TIMEOUT } from './stage-selection-fixture';

const tooling = [
  'models/behaviour-diff.ts', 'models/guard.ts', 'models/hand-mutants.ts', 'models/impact.ts',
  'models/mutation-summary.ts', 'models/quint.ts', 'models/run.ts', 'models/stryker.config.mjs', 'models/tsconfig.json',
  'models/explore/index.ts', 'models/completeness/ast.ts', 'models/completeness/code-map.ts',
  'models/completeness/coverage.ts', 'models/completeness/exports.ts', 'models/completeness/paths.ts',
  'models/completeness/surface.ts', 'models/workspace/bench.sh', 'models/workspace/check.sh',
  'models/workspace/check.ts', 'models/workspace/run.sh',
];
const intentData = ['models/known-gaps.json', 'models/approvals.json', 'models/completeness/known-unspecified.json'];
const testerInputs = [
  'models/pipeline/stage_order.explore.ts', 'models/pipeline/stage_order.faults.ts', 'models/pipeline/stage_order.inputs.ts',
  'models/workspace/trace.py', 'models/_generated/stats-baseline.json',
];
const unmatched = [
  'models/.gitignore', 'models/APPROVALS.md', 'models/DIFF-EXAMPLE.md', 'models/FINDINGS.md', 'models/MUTATION.md',
  'models/ORACLE-AUDIT.md', 'models/ROUNDS.md', 'models/completeness/REPORT.md',
  'models/completeness/protocol-controls.json', 'models/workspace/README.md',
];

function projectPolicy() {
  const file = 'spec/config.json';
  const { config } = parseConfig(file, readFileSync(join(REPO, file), 'utf8'));
  if (!config) throw new Error(`Could not read the project's ${file}`);
  const { codeGlobs, specGlobs, testGlobs, protectedGlobs, reviewRiskGlobs } = config;
  return { codeGlobs, specGlobs, testGlobs, protectedGlobs, reviewRiskGlobs };
}

function modelFixture(paths: readonly string[], policy: ReturnType<typeof projectPolicy>) {
  return routeFixture(TASK, { touches: ['PRV-002'], lane: 'full' }, {
    setup(dir) { for (const path of paths) put(dir, path, 'Original text\n'); },
    configure(cfg) { Object.assign(cfg, policy); },
  });
}

it('FMT-002/S32 This project assigns model files by their purpose', async () => {
  const policy = projectPolicy();
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'models'], {
    cwd: REPO, env: testGitEnv(), encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const categories = [
    { globs: policy.codeGlobs, paths: tooling },
    { globs: policy.specGlobs, paths: [...intentData, ...tracked.filter((path) => /(?:\.qnt|\.invariants\.ts)$/.test(path))] },
    {
      globs: policy.testGlobs,
      paths: [...testerInputs, ...tracked.filter((path) => /(?:^models\/(?:bench|repro|rounds)\/|\.gate\.json$)/.test(path))],
    },
  ];
  expect([...categories.flatMap(({ paths }) => paths), ...unmatched].sort()).toEqual([...tracked].sort());
  for (const { globs, paths } of categories) {
    expect.soft(tracked.filter((path) => matchesAny(path, globs)).sort()).toEqual([...paths].sort());
  }
  for (const path of tracked.filter((file) => matchesAny(file, policy.codeGlobs))) {
    expect.soft(matchesAny(path, policy.reviewRiskGlobs), path).toBe(true);
  }

  const f = modelFixture(unmatched, policy);
  for (const path of unmatched) {
    const payload = JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: join(f.fx.repo, path) }, cwd: f.fx.repo });
    expect.soft(await f.fx.spec(payload, 'hook', 'claude-code', 'before-edit'), path)
      .toEqual({ stdout: '', stderr: '', code: 0 });
  }
  branch(f, TASK);
  await begin(f, TASK, 'implementer');
  for (const path of unmatched) append(f.fx.repo, path, 'Updated text\n');
  const checked = await inspect(f, TASK, 'implementer');
  expect.soft(safeJson(checked.stdout), checked.stdout + checked.stderr).toMatchObject({ ok: true });
}, TIMEOUT);

it('PIP-043/S11 Model tooling edits require final review', async () => {
  const policy = projectPolicy();
  const cases = [
    ['models/run.ts', true],
    ['models/guard.ts', true],
    ['models/workspace/check.ts', true],
    ['models/completeness/surface.ts', true],
    ['models/workspace/turns.gate.json', false],
    ['models/pipeline/stage_order.faults.ts', false],
  ] as const;
  for (const [path, reviewRequired] of cases) {
    const f = modelFixture([path], policy);
    branch(f, TASK);
    await begin(f, TASK, 'implementer');
    append(f.fx.repo, path, 'Updated text\n');
    const out = await record(f, TASK, 'implementer');
    expect.soft(out.code, path + '\n' + out.stdout + out.stderr).toBe(0);
    expect.soft(safeJson(out.stdout), path).toMatchObject(reviewRequired
      ? { next: 'reviewer', status: 'open' }
      : { next: null, status: 'done' });
    expect.soft(stageRecord(f, TASK), path).toMatchObject({ role: 'implementer', reviewRequired });
  }
}, TIMEOUT);
