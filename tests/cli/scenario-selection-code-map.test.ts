import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { callsSince, file, FIRST, OTHER, scenarioFixture, seed } from './scenario-selection-fixture';
import { append, check, checkJson, commit, config, gitOk, passed, put, quote, start, TASK, TIMEOUT } from './stage-selection-fixture';

const BRIEF = 'src/cli/brief.ts';
const CODE_MAP = 'traceability/code-map.json';
const BRIEF_TEST = 'tests/cli/brief.test.ts';
const RECOVERY_TEST = 'tests/cli/merge-recovery-brief.test.ts';
const UNMAPPED = 'src/cli/unmapped.ts';

function briefSpec(dir: string, extraFeatures = false) {
  const module = 'spec/modules/pipeline';
  put(dir, `${module}/_module.md`, `---
id: pipeline
prefix: PIP
domain: tooling
status: active
---
Prepares stage briefs.

## Owns
- The contents of a brief

## Non-goals
- Running the stages
`);
  put(dir, `${module}/contracts.md`, `# pipeline contracts

### pipeline.Brief
Kind: operation · Status: active
Prepares the brief for a ticket.
Output: string

#### pipeline.Brief.ticket
The ticket to brief. Type: string
`);
  const feature = (id: string, title: string, scenarios: number[], provides = false) => {
    put(dir, `${module}/features/${id}-brief.md`, `---
id: ${id}
title: ${title}
module: pipeline
status: active${provides ? '\nprovides: [pipeline.Brief]' : ''}
---
## Intent
${title}.

## Behaviour
${scenarios.map((n) => `### S${n}: ${title} (${n})
Given a ticket
When pipeline.Brief runs
Then the brief is printed
`).join('\n')}
## Rules
None

## Out of scope
None
`);
  };
  feature('PIP-012', 'Brief a role', [2, 29], true);
  if (extraFeatures) {
    feature('PIP-013', 'Budget brief text', [11, 12]);
    feature('PIP-016', 'Include the reviewer diff', [5]);
  }
  put(dir, BRIEF, 'export function cmdBrief() { return "Stage brief"; }\n');
}

function putMap(dir: string, contract?: string) {
  const contracts = contract === undefined ? {} : { [contract]: { symbol: 'cmdBrief', file: BRIEF } };
  put(dir, CODE_MAP, JSON.stringify({ formatVersion: 1, contracts }));
}

async function forkStage(f: ReturnType<typeof scenarioFixture>) {
  await seed(f);
  gitOk(f.fx, 'switch', '-qc', 'ticket/' + TASK);
  await start(f, 'implementer');
}

it('PIP-059/S1 A brief code change selects tests across brief features', async () => {
  const linked = [
    file(BRIEF_TEST, [passed('PIP-016/S5 Include the reviewer diff')], 3000),
    file('tests/cli/brief-spec-review.test.ts', [passed('PIP-012 S29 Brief the spec review')], 3000),
    file('tests/cli/brief-changed.test.ts', [passed('test_PIP_013_S11_budget_changed_briefs')], 3000),
    file(RECOVERY_TEST, [passed('PIP-012/S2 Brief merge recovery')], 3000),
    file('tests/cli/brief-budget.test.ts', [passed('PIP-013/S12 Another budget case')], 3000),
  ];
  const f = scenarioFixture({
    setup(dir) {
      briefSpec(dir, true);
      for (const { name } of linked) put(dir, name, '// Test inventory for the brief.\n');
    },
    configure(cfg) { cfg.codeGlobs = ['src/providers/**']; },
  });
  f.results('full', [], { files: [
    file(FIRST, [...f.rows, passed('PIP-012/S2 Brief merge recovery in a shared file')], 30000),
    ...linked,
    file(OTHER, [passed('CNV-002/S1 Stop a reply')], 55000),
  ] });
  await forkStage(f);

  const base = join(f.scratch, 'base');
  const usedBaseCommand = join(f.scratch, 'used-base-scenario-command');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => {
    cfg.codeGlobs = ['src/providers/**', BRIEF];
    cfg.scenarioTestCommand = `touch ${quote(usedBaseCommand)} && ${String(cfg.scenarioTestCommand)}`;
  });
  commit(f.fx, 'Add the brief code glob and update the scenario command at the base tip', base);
  append(f.fx.repo, BRIEF, '// Edited by the stage outside its feature scope.\n');
  putMap(f.fx.repo, 'pipeline.Brief');

  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST, ...linked.map(({ name }) => name)].sort());
  expect(existsSync(usedBaseCommand)).toBe(true);
}, TIMEOUT);

it('PIP-059/S2 A code path without a mapping adds no test files', async () => {
  for (const map of ['base only', 'missing', 'unreadable'] as const) {
    const f = scenarioFixture({ setup(dir) {
      briefSpec(dir);
      put(dir, RECOVERY_TEST, '// Historically linked to the brief.\n');
      put(dir, UNMAPPED, '// Unmapped source.\n');
      if (map === 'base only') putMap(dir, 'pipeline.Brief.ticket');
      if (map === 'unreadable') put(dir, CODE_MAP, '{');
    } });
    f.results('full', [], { files: [
      file(FIRST, f.rows, 1000),
      file(RECOVERY_TEST, [passed('PIP-012/S2 Brief merge recovery')], 1000),
      file(OTHER, [passed('CNV-002/S1 Stop a reply')], 98000),
    ] });
    await forkStage(f);
    rmSync(join(f.fx.repo, BRIEF));
    append(f.fx.repo, UNMAPPED, '// Stage edit.\n');
    if (map === 'base only') putMap(f.fx.repo);
    if (map === 'unreadable') put(f.fx.repo, CODE_MAP, '{"contracts":');

    const before = f.calls().length;
    const out = await check(f);
    expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
    expect.soft(f.calls().slice(before).map(({ mode, args }) => ({ mode, args })), map).toEqual([
      { mode: 'scenario', args: map === 'base only' ? [FIRST, RECOVERY_TEST] : [FIRST] },
    ]);
  }
}, TIMEOUT);

it('PIP-059/S3 Code-linked tests count toward the time limit', async () => {
  const f = scenarioFixture({ setup(dir) {
    briefSpec(dir);
    putMap(dir, 'pipeline.Brief');
    put(dir, RECOVERY_TEST, '// Historically linked to the brief.\n');
  } });
  // The usual selection is at the default limit of 0.8; the code-linked file puts it over.
  f.results('full', [], { files: [
    file(FIRST, f.rows, 80000),
    file(RECOVERY_TEST, [passed('PIP-012/S2 Brief merge recovery')], 1),
    file(OTHER, [passed('CNV-002/S1 Stop a reply')], 19999),
  ] });
  await forkStage(f);

  const base = join(f.scratch, 'base');
  const usedBaseCommand = join(f.scratch, 'used-base-full-command');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => {
    cfg.testCommand = `touch ${quote(usedBaseCommand)} && ${String(cfg.testCommand)}`;
  });
  commit(f.fx, 'Update the full command at the base tip', base);
  append(f.fx.repo, BRIEF, '// Stage edit.\n');

  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  const invocations = callsSince(f, before, ['full'], []);
  expect.soft(invocations[0]?.base).toBe('');
  expect.soft(existsSync(usedBaseCommand)).toBe(true);
  expect(out.stderr).toContain('tests: full run on stage tree: selection above maxSelectedShare');
}, TIMEOUT);
