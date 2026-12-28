import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as gitAdapter from '../../src/io/git';
import { loadReportRefusals } from '../../src/io/report-store';
import { report, testEdits, validTesterMutations } from '../helpers';
import { buildStage, safeJson } from './build-lane-fixture';
import {
  CONTRACTS, COVERED, DOCS, FALLBACK, FULL, INVARIANTS, PROVIDERS, approval, begin, branch, change,
  changeFallback, editBase, inspect, record, routeFixture, selectResults, stageRecord, ticket, withCoverage, writer, type RouteFixture,
} from './short-route-fixture';
import { append, commit, config, entry, failed, gitOk, passed, put, TIMEOUT } from './stage-selection-fixture';

const GATE = 'src/gate/check.ts';
const GLOBS = ['src/gate/**'];
const BUG = 'BUG-301';
const TASK = 'TASK-101';
const TESTS = 'PROP-211';
const APPROVE = 'verdict: approve';
const FINDING = 'verdict: changes\nfindings: [{ cites: [PRV-002/S2], text: Preserve the fallback delay, class: C9 }]';
const S1 = 'PRV-001/S1 Streams tokens';
const S3 = 'PRV-002/S3 Fallback provider also rate-limits';
const initialPolicy = { setup(dir: string) { put(dir, GATE, 'export const limit = 1;\n'); } };

function assertDecision(f: RouteFixture, id: string, out: { code: number | null; stdout: string; stderr: string }, risky: boolean) {
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(safeJson(out.stdout), id).toMatchObject({ status: risky ? 'open' : 'done', next: risky ? 'reviewer' : null });
  expect.soft(stageRecord(f, id), id).toHaveProperty('reviewRequired', risky);
}

async function specStages(f: RouteFixture, id: string, edit?: (dir: string) => void) {
  await begin(f, id, 'spec-writer');
  edit?.(f.fx.repo);
  const written = await record(f, id, 'spec-writer');
  expect(written.code, written.stdout + written.stderr).toBe(0);
  await begin(f, id, 'spec-review');
  const approved = await record(f, id, 'spec-review', APPROVE);
  expect(approved.code, approved.stdout + approved.stderr).toBe(0);
}

async function testerStage(f: RouteFixture, id: string, tests: string[]) {
  await begin(f, id, 'tester');
  if (tests.length) {
    append(f.fx.repo, 'tests/PRV-002.test.ts', '// Exercise the changed fallback cases\n');
  }
  selectResults(f, withCoverage(tests.map((name) => failed(name))));
  const tested = await record(f, id, 'tester', validTesterMutations(...tests.map((name) => name.split(' ')[0] ?? '')));
  expect(tested.code, tested.stdout + tested.stderr).toBe(0);
}

async function implementation(f = routeFixture(FULL), id = FULL, edit?: (dir: string) => void, tests: string[] = []) {
  branch(f, id);
  gitOk(f.fx, 'switch', '-q', 'main');
  if (id.startsWith('PROP-')) await specStages(f, id, edit);
  if (!id.startsWith('TASK-')) await testerStage(f, id, tests);
  await begin(f, id, 'implementer');
  selectResults(f, withCoverage(tests.map(passed)));
  return f;
}

const setRisk = (f: RouteFixture, globs: unknown) =>
  editBase(f, (dir) => { config(dir, (cfg) => { cfg.reviewRiskGlobs = globs; }); });

it('PIP-001/S1 A proposal reviews its spec before tests and reviews risky code', async () => {
  const f = routeFixture(FULL, { touches: ['PRV-001', 'PRV-002'] });
  const fBefore = await f.fx.spec('', 'ticket', 'start', FULL, 'tester');
  expect(fBefore.stderr).toContain(`the next stage of ${FULL} is spec-writer, not tester`);
  await implementation(f);
  append(f.fx.repo, 'src/app.ts', '// Change streaming and fallback\n');
  expect(safeJson((await record(f, FULL, 'implementer')).stdout)).toMatchObject({ next: 'reviewer' });
}, TIMEOUT);

it('PIP-001/S2 A risky bug fix runs tester, implementer, reviewer', async () => {
  const f = await implementation(routeFixture(BUG, { violates: ['PRV-002/S3'] }, initialPolicy), BUG, undefined, [S3]);
  setRisk(f, GLOBS);
  append(f.fx.repo, GATE, '// Fix the fallback gate\n');
  const out = await record(f, BUG, 'implementer');
  expect(safeJson(out.stdout), out.stderr).toMatchObject({ next: 'reviewer' });
  await begin(f, BUG, 'reviewer');
  expect(f.fx.ticket(BUG)?.history.map(({ role }) => role)).toEqual(['tester', 'implementer']);
}, TIMEOUT);

it('PIP-043/S1 Low-risk code goes to merge', async () => {
  const f = await implementation();
  put(f.fx.repo, 'src/provider.ts', 'export const provider = "claude";\n');
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), false);
  expect.soft(f.fx.ticket(FULL)?.history.some(({ role }) => role === 'reviewer')).toBe(false);
  const start = await f.fx.spec('', 'ticket', 'start', FULL, 'reviewer');
  expect.soft(start.code).toBe(1);
  expect.soft(start.stderr).toContain(FULL + ' is done');
  if (start.code === 0) await record(f, FULL, 'reviewer', APPROVE);
  gitOk(f.fx, 'switch', '-q', 'main');
  selectResults(f, [failed('Merge candidate regresses a test')]);
  const merge = await f.fx.spec('', 'merge', FULL);
  expect.soft(merge.code).toBe(1);
  expect.soft(merge.stdout + merge.stderr).toContain('Merge candidate regresses a test');
}, TIMEOUT);

it.each(['proposal', 'test-only bug', 'hand-off', 'approved before a merge refusal'] as const)(
  'PIP-043/S12 A test an implementer repaired always gets a review (%s)', async (variant) => {
    const id = variant === 'test-only bug' || variant === 'hand-off' ? BUG : FULL;
    const path = 'tests/fallback.test.ts';
    const scenario = 'PRV-002/S4';
    const title = `${scenario} Fallback provider not enabled`;
    const test = `import { expect, it } from 'vitest';\nimport { stop } from '../src/fallback';\n\nit('${title}', () => {\n  expect(stop).toHaveProperty('retryAfterMs', 800);\n});\n`;
    const f = await implementation(routeFixture(id, id === BUG ? { violates: [scenario] } : {}, {
      setup(dir) {
        put(dir, 'src/fallback.ts', 'export const stop = { retryAfterMs: 500, stopReason: "rate_limited" };\n');
        put(dir, path, test);
      },
    }), id, undefined, id === BUG ? [title] : []);
    if (id === FULL) put(f.fx.repo, 'src/provider.ts', 'export const provider = "claude";\n');
    change(f.fx.repo, path, "'retryAfterMs', 800", "'retryAfterMs', 500");
    const listed = testEdits([path, scenario]);

    if (variant === 'hand-off') {
      const blocked = report(`role: implementer\nticket: ${id}\nresult: blocked\nsummary: The other assertion needs repair\n`
        + `blockers: [{ text: Add the observed stop reason to the assertion, cites: [${scenario}], tests: true }]\n${listed}`);
      const handed = await f.fx.spec(blocked, 'ticket', 'advance', id, '--format', 'json');
      expect(handed.code, handed.stdout + handed.stderr).toBe(0);
      expect(safeJson(handed.stdout)).toMatchObject({ next: 'tester' });
      await begin(f, id, 'tester');
      change(f.fx.repo, path, "  expect(stop).toHaveProperty('retryAfterMs', 500);\n",
        "  expect(stop).toHaveProperty('retryAfterMs', 500);\n  expect(stop).toHaveProperty('stopReason', 'rate_limited');\n");
      selectResults(f, withCoverage([passed(title)]), path);
      const tested = await record(f, id, 'tester');
      expect.soft(stageRecord(f, id)).toHaveProperty('passed', true);
      assertDecision(f, id, tested, true);
      return;
    }

    const repaired = await record(f, id, 'implementer', listed);
    assertDecision(f, id, repaired, true);
    if (variant !== 'approved before a merge refusal' || repaired.code !== 0) return;

    await begin(f, id, 'reviewer');
    const approved = await record(f, id, 'reviewer', APPROVE);
    expect(approved.code, approved.stdout + approved.stderr).toBe(0);
    gitOk(f.fx, 'switch', '-q', 'main');
    selectResults(f, withCoverage([failed(title)]), path);
    const refused = await f.fx.spec('', 'merge', id);
    expect(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect(refused.stdout + refused.stderr).toContain(title);
    gitOk(f.fx, 'switch', '-q', `ticket/${id}`);
    await begin(f, id, 'implementer');
    append(f.fx.repo, 'src/provider.ts', '// Fix the merge check.\n');
    selectResults(f, withCoverage([passed(title)]), path);
    assertDecision(f, id, await record(f, id, 'implementer'), false);
  }, TIMEOUT,
);

it.each(['deletion', 'omitted', 'empty', 'symlink', 'wrong case'])('PIP-043/S2 A configured gate path requires review (%s)', async (variant) => {
  const f = await implementation(routeFixture(FULL, {}, variant === 'wrong case' ? {} : initialPolicy));
  if (variant !== 'omitted') setRisk(f, variant === 'empty' ? [] : GLOBS);
  if (variant === 'symlink') {
    mkdirSync(join(f.fx.repo, 'src/other'));
    symlinkSync('../gate/check.ts', join(f.fx.repo, 'src/other/check.ts'));
  } else if (variant === 'wrong case') {
    put(f.fx.repo, 'src/Gate/check.ts', 'export const enabled = true;\n');
  } else {
    rmSync(join(f.fx.repo, GATE));
    put(f.fx.repo, 'src/check.ts', 'export const limit = 1;\n');
  }
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), variant === 'deletion');
}, TIMEOUT);

it.each(['two features', 'one feature'])('PIP-043/S3 Count distinct directly affected features (%s)', async (variant) => {
  const shared = 'conversation.Message.meta';
  const f = await implementation(routeFixture(FULL, { touches: ['PRV-002'] }, {
    setup(dir) {
      change(dir, PROVIDERS, 'writes: [conversation.Message.content]', `writes: [conversation.Message.content, ${shared}]`);
      change(dir, PROVIDERS, '\n\n### S2:', `\nAnd ${shared} identifies the active provider\n\n### S2:`);
    },
  }), FULL, (dir) => {
    changeFallback(dir);
    change(dir, FALLBACK, 'only "claude" enabled', 'only "claude" enabled in this workspace');
    if (variant === 'two features') change(dir, PROVIDERS, 'is emitted twice, with "Hel" then "lo"', 'is emitted first with "Hel" then with "lo"');
    else change(dir, FALLBACK, 'with retryAfterMs 800\nThen', 'with retryAfterMs 800 on that provider\nThen');
  }, [COVERED, 'PRV-002/S4 Fallback provider not enabled', variant === 'one feature' ? S3 : S1]);
  put(f.fx.repo, 'src/provider.ts', 'export const provider = "gpt";\n');
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), variant === 'two features');
}, TIMEOUT);

it('PIP-043/S3 Two violated features on a bug require review without a spec edit', async () => {
  const f = await implementation(routeFixture(BUG, { touches: [], violates: ['PRV-001/S1', 'PRV-002/S1'] }),
    BUG, undefined, [S1, 'PRV-002/S1 Fallback enabled']);
  append(f.fx.repo, 'src/app.ts', '// Correct fallback and streaming\n');
  assertDecision(f, BUG, await record(f, BUG, 'implementer'), true);
}, TIMEOUT);

it.each(['member type', 'member description', 'remove member', 'edit invariant', 'remove invariant', 'add units', 'add citation'])(
  'PIP-043/S4 Only changes to existing contract members and invariants are risky (%s)', async (variant) => {
    const f = await implementation(routeFixture(FULL, {}, { setup(dir) {
      append(dir, CONTRACTS, '\n#### providers.FallbackTriggered.reason\nThe reason for the switch. Type: string\n');
      append(dir, INVARIANTS, '\n### INV-101: A retry delay is finite\nApplies to: providers.RateLimited.retryAfterMs\nThe delay is finite.\n');
    } }), FULL, (dir) => {
      const member = 'The reason for the switch. Type: string';
      if (variant === 'member type') change(dir, CONTRACTS, member, member.replace('string', 'number'));
      else if (variant === 'member description') change(dir, CONTRACTS, member, member.replace('switch', 'fallback'));
      else if (variant === 'remove member') change(dir, CONTRACTS, member, 'Status: removed\nFormerly described the reason for the switch.');
      else if (variant === 'edit invariant') change(dir, INVARIANTS, 'The delay is finite.', 'The delay is finite and nonnegative.');
      else if (variant === 'remove invariant') change(dir, INVARIANTS,
        '### INV-101: A retry delay is finite\n', '### INV-101: A retry delay is finite\nStatus: removed\n');
      else if (variant === 'add units') {
        append(dir, CONTRACTS, '\n#### providers.FallbackTriggered.mode\nThe fallback mode. Type: string\n');
        append(dir, INVARIANTS, '\n### INV-102: The active provider has a name\nApplies to: providers.ProviderConfig.active\nThe active provider is named.\n');
      } else change(dir, FALLBACK, 'invariants: [INV-001]', 'invariants: [INV-001, INV-101]');
    });
    put(f.fx.repo, 'src/provider.ts', 'export const provider = "gpt";\n');
    assertDecision(f, FULL, await record(f, FULL, 'implementer'), !variant.startsWith('add'));
  }, TIMEOUT);

it.each([false, true])('PIP-043/S5 A review already in progress keeps its round (legacy: %s)', async (legacy) => {
  const f = routeFixture(FULL, legacy
    ? { history: [writer(), approval(), entry('tester'), entry('implementer')], stage: 'reviewer' }
    : { touches: ['PRV-001', 'PRV-002'] });
  if (legacy) branch(f, FULL);
  else {
    await implementation(f);
    put(f.fx.repo, 'src/provider.ts', 'export const provider = "gpt";\n');
    const first = await record(f, FULL, 'implementer');
    expect.soft(stageRecord(f, FULL)).toHaveProperty('reviewRequired', true);
    expect(safeJson(first.stdout)).toMatchObject({ next: 'reviewer' });
    await begin(f, FULL, 'reviewer');
  }
  const findings = await record(f, FULL, 'reviewer', FINDING);
  expect(safeJson(findings.stdout), findings.stdout + findings.stderr).toMatchObject({ next: 'implementer' });
  await begin(f, FULL, 'implementer');
  if (legacy) put(f.fx.repo, 'src/provider.ts', 'export const provider = "claude";\n');
  else rmSync(join(f.fx.repo, 'src/provider.ts'));
  const accepted = await record(f, FULL, 'implementer');
  expect.soft(safeJson(accepted.stdout)).toMatchObject({ next: 'reviewer', status: 'open' });
  if (!legacy) expect.soft(stageRecord(f, FULL)).toHaveProperty('reviewRequired', true);
  expect.soft(f.fx.ticket(FULL)?.history.filter((stage) => stage.role === 'reviewer' && stage.verdict === 'changes')).toHaveLength(1);
}, TIMEOUT);

it.each([true, false])('PIP-043/S6 A successful hand-off uses the combined ticket change (risky: %s)', async (risky) => {
  const f = await implementation(routeFixture(BUG, { violates: ['PRV-002/S3'] }, initialPolicy), BUG, undefined, [S3]);
  append(f.fx.repo, risky ? GATE : 'src/app.ts', '// Fix fallback behaviour\n');
  const blocked = report(`role: implementer\nticket: ${BUG}\nresult: blocked\nsummary: Correct the assertion\nblockers: [{ text: Check the fallback delay, cites: [PRV-002/S3], tests: true }]`);
  const handed = await f.fx.spec(blocked, 'ticket', 'advance', BUG, '--format', 'json');
  expect(safeJson(handed.stdout), handed.stderr).toMatchObject({ next: 'tester' });
  await begin(f, BUG, 'tester');
  if (risky) setRisk(f, GLOBS);
  append(f.fx.repo, 'tests/PRV-002.test.ts', '// Correct the fallback assertion\n');
  const accepted = await record(f, BUG, 'tester');
  expect.soft(stageRecord(f, BUG)).toHaveProperty('passed', true);
  assertDecision(f, BUG, accepted, risky);
  if (risky) {
    setRisk(f, []);
    const planned = await f.fx.spec('', 'plan', BUG, '--format', 'json');
    expect.soft(planned.stdout).toMatch(/"reviewer"/);
    const next = await f.fx.spec('', 'next', BUG, '--format', 'json');
    expect.soft(safeJson(next.stdout)).toMatchObject({ role: 'reviewer' });
  }
}, TIMEOUT);

it.each([true, false])('PIP-043/S6 Build and merge recovery use the final review decision (risky: %s)', async (risky) => {
  const build = await buildStage('review-risk-build', risky ? {} : { rewordOnly: true, touches: ['PRV-001'] });
  const done = await build.advance(build.implementer(risky ? {} : { mutations: null }));
  expect.soft(done.json, done.stderr).toMatchObject({ next: risky ? 'reviewer' : null, status: risky ? 'open' : 'done' });
  expect.soft(build.fx.ticket(build.id)?.history.at(-1)).toHaveProperty('reviewRequired', risky);

  const f = await implementation(routeFixture(TASK, {}, initialPolicy), TASK);
  put(f.fx.repo, 'src/provider.ts', 'export const provider = "claude";\n');
  const original = await record(f, TASK, 'implementer');
  if (safeJson<{ next: string | null }>(original.stdout)?.next === 'reviewer') {
    await begin(f, TASK, 'reviewer');
    expect((await record(f, TASK, 'reviewer', APPROVE)).code).toBe(0);
  }
  gitOk(f.fx, 'switch', '-q', 'main');
  selectResults(f, [failed('Candidate failure')]);
  expect((await f.fx.spec('', 'merge', TASK)).stdout).toContain('Candidate failure');
  gitOk(f.fx, 'switch', '-q', `ticket/${TASK}`);
  await begin(f, TASK, 'implementer');
  selectResults(f, [passed('Candidate failure')]);
  if (risky) {
    setRisk(f, GLOBS);
    append(f.fx.repo, GATE, '// Repair the gate\n');
  } else append(f.fx.repo, 'src/provider.ts', '// Repair the provider\n');
  assertDecision(f, TASK, await record(f, TASK, 'implementer'), risky);
}, TIMEOUT);

it('PIP-043/S7 Test-only work finishes without a final reviewer', async () => {
  const f = routeFixture(TESTS, { lane: 'tests', touches: ['PRV-001', 'PRV-002'] });
  branch(f, TESTS);
  await begin(f, TESTS, 'spec-writer');
  expect((await record(f, TESTS, 'spec-writer')).code).toBe(0);
  await begin(f, TESTS, 'tester');
  for (const id of ['PRV-001', 'PRV-002']) append(f.fx.repo, `tests/${id}.test.ts`, '// Exercise both features\n');
  selectResults(f, withCoverage());
  const testsOnly = await record(f, TESTS, 'tester');
  expect.soft(safeJson(testsOnly.stdout), testsOnly.stderr).toMatchObject({ next: null, status: 'done' });

  const task = await implementation(routeFixture(TASK, { touches: ['PRV-001', 'PRV-002'] }), TASK);
  append(task.fx.repo, 'tests/PRV-002.test.ts', '// Check the fallback path\n');
  assertDecision(task, TASK, await record(task, TASK, 'implementer'), false);
}, TIMEOUT);

it('PIP-043/S8 Review policy and diff use one comparison even when the base moves', async () => {
  const f = await implementation(routeFixture(TASK, {}, initialPolicy), TASK);
  const firstBase = gitOk(f.fx, 'rev-parse', 'main');
  const laterBase = setRisk(f, GLOBS);
  gitOk(f.fx, 'update-ref', 'refs/heads/main', firstBase);
  append(f.fx.repo, GATE, '// Change the gate\n');
  const resolveCommit = gitAdapter.resolveCommit;
  let moved = false;
  const spy = vi.spyOn(gitAdapter, 'resolveCommit').mockImplementation((cwd, ref) => {
    const resolved = resolveCommit(cwd, ref);
    if (resolved === firstBase && !moved) {
      moved = true;
      gitOk(f.fx, 'update-ref', 'refs/heads/main', laterBase, firstBase);
    }
    return resolved;
  });
  try {
    assertDecision(f, TASK, await record(f, TASK, 'implementer'), false);
    expect.soft(moved, 'base moves after the original commit has been resolved').toBe(true);
  } finally {
    spy.mockRestore();
  }
  const fresh = await implementation(routeFixture(TASK, {}, initialPolicy), TASK);
  setRisk(fresh, GLOBS);
  append(fresh.fx.repo, GATE, '// Change the gate\n');
  assertDecision(fresh, TASK, await record(fresh, TASK, 'implementer'), true);
}, TIMEOUT);

it.each(['missing config', 'malformed globs', 'missing base', 'missing comparison'])(
  'PIP-043/S8 Unreadable risk classification leaves the implementer running (%s)', async (variant) => {
    const f = await implementation(routeFixture(TASK, {}, initialPolicy), TASK);
    if (variant === 'missing config') editBase(f, (dir) => { rmSync(join(dir, 'spec/config.json')); });
    else if (variant === 'malformed globs') setRisk(f, ['../src/gate/**']);
    else if (variant === 'missing base') gitOk(f.fx, 'branch', '-D', 'main');
    else {
      const unrelated = gitOk(f.fx, 'commit-tree', 'HEAD^{tree}', '-m', 'Unrelated root');
      gitOk(f.fx, 'update-ref', 'refs/heads/main', unrelated);
    }
    append(f.fx.repo, GATE, '// Change the gate\n');
    const before = f.fx.ticket(TASK);
    const attempts = loadReportRefusals(f.fx.repo, TASK, 'implementer');
    const calls = f.calls().length;
    const checked = await inspect(f, TASK, 'implementer');
    const finalReviewProblem = /^final review: cannot determine ticket changes: .+/;
    const stageBaseProblem = variant === 'missing base'
      ? 'base ref main does not exist'
      : 'cannot read stage policy from committed config spec/config.json on main';
    const problems: unknown = expect.arrayContaining([
      expect.stringMatching(finalReviewProblem),
      ...(variant === 'missing comparison' ? [] : [stageBaseProblem]),
    ]);
    expect.soft(checked.code).toBe(1);
    expect.soft(safeJson(checked.stdout)).toMatchObject({ ok: false, problems });
    const out = await record(f, TASK, 'implementer');
    expect.soft(out.code, out.stdout + out.stderr).toBe(3);
    expect.soft(safeJson(out.stdout)).toMatchObject({ problems });
    expect.soft(f.fx.ticket(TASK)).toEqual(before);
    expect.soft(loadReportRefusals(f.fx.repo, TASK, 'implementer')).toBe(attempts);
    if (variant !== 'missing comparison') expect(f.calls()).toHaveLength(calls);
  }, TIMEOUT);

it.each(['specGlobs', 'testGlobs'])('PIP-043/S10 A ticket cannot hide a gate path using its own %s', async (key) => {
  const f = await implementation(routeFixture(FULL, {}, initialPolicy));
  setRisk(f, GLOBS);
  append(f.fx.repo, GATE, '// Ticket changes the actual gate\n');
  // The ticket omits reviewRiskGlobs, so its effective risk list is empty.
  config(f.fx.repo, (cfg) => { cfg[key] = GLOBS; });
  // The writer's shared config edit is part of the ticket, rather than a new implementer edit.
  gitOk(f.fx, 'add', '--', 'spec/config.json');
  gitOk(f.fx, 'commit', '-qm', 'Writer changes shared classification policy');
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), true);
}, TIMEOUT);

it.each(['specGlobs', 'testGlobs'])('PIP-043/S10 Policy inherited from the fork does not override base %s', async (key) => {
  const f = routeFixture(FULL, {}, {
    setup(dir) {
      initialPolicy.setup(dir);
      config(dir, (cfg) => { cfg[key] = [...(key === 'testGlobs' ? ['tests/**'] : []), ...GLOBS]; });
    },
  });
  await implementation(f);
  editBase(f, (dir) => { config(dir, (cfg) => {
    cfg.reviewRiskGlobs = GLOBS;
    if (key === 'testGlobs') cfg.testGlobs = ['tests/**'];
    else delete cfg.specGlobs;
  }); });
  append(f.fx.repo, GATE, '// Change the gate on the ticket\n');
  // The net ticket delta includes the gate and no edit to config.
  gitOk(f.fx, 'add', '--', GATE);
  gitOk(f.fx, 'commit', '-qm', 'Ticket code at the inherited policy');
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), true);
}, TIMEOUT);

it('PIP-043/S10 Editing shared config alone requires review with no configured risks', async () => {
  const f = await implementation(routeFixture(FULL), FULL, (dir) => { config(dir, (cfg) => { cfg.maxParallel = 2; }); });
  assertDecision(f, FULL, await record(f, FULL, 'implementer'), true);
}, TIMEOUT);

it.each(['test', 'spec', 'generated', 'ticket'])('PIP-043/S10 Base-classified %s paths do not count as code', async (kind) => {
  const f = routeFixture(kind === 'test' ? TASK : FULL, {}, initialPolicy);
  const id = kind === 'test' ? TASK : FULL;
  await implementation(f, id, kind === 'spec' ? (dir) => { append(dir, 'spec/core/overview.md', '\nCheck the fallback.\n'); } : undefined);
  const path = kind === 'test' ? 'tests/PRV-002.test.ts' : kind === 'spec' ? 'spec/core/overview.md' :
    kind === 'generated' ? 'src/generated/derived.ts' : `tickets/${id}.md`;
  editBase(f, (dir) => { config(dir, (cfg) => {
    cfg.codeGlobs = ['**'];
    cfg.reviewRiskGlobs = [path];
    if (kind === 'generated') cfg.generated = { globs: ['src/generated/**'] };
  }); });
  if (kind === 'test') append(f.fx.repo, path, '// Only test code changes\n');
  else if (kind === 'generated') {
    put(f.fx.repo, path, 'export const derived = true;\n');
    commit(f.fx, 'Only generated output changes');
  }
  assertDecision(f, id, await record(f, id, 'implementer'), false);
}, TIMEOUT);

it('PIP-043/S9 Work in flight keeps its route at rollout', async () => {
  const legacy = [
    [FULL, { history: [writer(), approval(), entry('tester'), entry('implementer')] }, 'reviewer'],
    [TESTS, { lane: 'tests', history: [writer('tests'), entry('tester')] }, 'reviewer'],
    [BUG, { history: [entry('tester'), entry('implementer', { result: 'blocked', blockers: [{ text: 'Correct the test', cites: ['PRV-002/S3'], tests: true }] }), entry('tester', { passed: true })] }, 'reviewer'],
    ['PROP-215', { lane: 'build', history: [writer('build'), approval(), entry('implementer')] }, 'reviewer'],
    [DOCS, { lane: 'docs', history: [writer('docs'), approval()] }, 'reviewer'],
    ['PROP-212', { lane: 'docs', history: [writer('docs'), approval(), entry('reviewer', { verdict: 'changes', findings: [{ cites: ['PRV-002/S2'], class: 'C9', text: 'Restore the delay' }] })] }, 'implementer'],
  ] as const;
  for (const [id, source, role] of legacy) {
    const f = routeFixture(id, { ...source, history: [...source.history], violates: id === BUG ? ['PRV-002/S3'] : [] });
    const next = await f.fx.spec('', 'next', id, '--format', 'json');
    expect.soft(safeJson(next.stdout), id + ': ' + next.stderr).toMatchObject({ role });
  }
  for (const [id, lane, recorded] of [
    [DOCS, 'docs', [approval()]],
    [TESTS, 'tests', [entry('tester')]],
  ] as const) {
    const f = routeFixture(id, { lane, history: [{ ...writer(lane), routingBase: 'main' }, ...recorded] });
    const next = await f.fx.spec('', 'next', id, '--format', 'json');
    expect.soft(next.code, next.stderr || next.stdout).toBe(0);
    expect.soft(safeJson(next.stdout), id).toMatchObject({ ticket: id, action: 'delegate', role: 'reviewer' });
  }
  const running = routeFixture(FULL, { stage: 'implementer', history: [writer(), approval(), entry('tester')] });
  branch(running, FULL);
  append(running.fx.repo, 'src/app.ts', '// Existing low-risk implementation\n');
  expect.soft(safeJson((await record(running, FULL, 'implementer')).stdout)).toMatchObject({ next: 'reviewer' });

  const finished = routeFixture(DOCS, { lane: 'docs' });
  branch(finished, DOCS);
  put(finished.fx.repo, `tickets/${DOCS}.md`, ticket(DOCS, { status: 'done', lane: 'docs', history: [
    writer('docs'), approval(), entry('reviewer', { verdict: 'approve' }),
  ] }));
  commit(finished.fx, 'Record the completed legacy review');
  const next = await finished.fx.spec('', 'next', DOCS, '--format', 'json');
  expect.soft(next.code, next.stderr || next.stdout).toBe(0);
  expect.soft(safeJson(next.stdout)).toMatchObject({ ticket: DOCS, action: 'merge' });

  const build = await buildStage('review-risk-rollout', { rewordOnly: true, touches: ['PRV-001'] });
  const completed = await build.advance(build.implementer({ mutations: null }));
  expect.soft(completed.json, completed.stderr).toMatchObject({ next: null, status: 'done' });
}, TIMEOUT);

it('PIP-044/S7 Older docs proposals keep their route', async () => {
  const history = [writer('docs'), approval()];
  const f = routeFixture(DOCS, { lane: 'docs', history });
  const next = await f.fx.spec('', 'next', DOCS, '--format', 'json');
  // The next role remains "reviewer" under the in-flight routing exception (PIP-043/R3, INV-013): not the implementer.
  expect(safeJson(next.stdout), next.stderr).toMatchObject({ role: 'reviewer' });
  expect(safeJson(next.stdout), next.stderr).not.toMatchObject({ role: 'implementer' });
  expect((await record(f, DOCS, 'reviewer', APPROVE)).code).toBe(0);
  const out = await f.fx.spec('', 'merge', DOCS);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
}, TIMEOUT);
