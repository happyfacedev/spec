import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadReportRefusals } from '../../src/io/report-store';
import { validTesterMutations } from '../helpers';
import { safeJson } from './build-lane-fixture';
import {
  ADDED, CONTRACTS, COVERED, DOCS, FALLBACK, FALLBACK_TEST, INVARIANTS, PROVIDERS, REWORDED,
  addFallback, approval, baseRun, begin, branch, change, changeFallback, editBase, headings, inspect,
  record, rewordFallback, routeFixture, selectResults, stageRecord, ticket, withCoverage, type RouteFixture,
} from './short-route-fixture';
import { append, commit, config, entry, failed, gitOk, passed, pending, put, quote, TIMEOUT } from './stage-selection-fixture';

const APPROVE = 'verdict: approve';
const MISSING = 'docs lane: no complete coverage report for the resolved base';
const FAILING = `docs lane: PRV-002/S2 has a failing test: ${COVERED}`;
const UNCOVERED = ['PRV-002/S3', 'PRV-002/S9'];
const MUTATIONS = validTesterMutations('PRV-002/S2', 'PRV-002/S9');
const output = (out: { stdout: string }) => safeJson<{ ok?: boolean; problems?: string[]; status?: string; next?: string | null }>(out.stdout);
const docs = (stage?: string, history: object[] = []) => ({ lane: 'docs', stage, history });

async function initialWriter(f: RouteFixture) {
  await begin(f, DOCS, 'spec-writer');
  const written = await record(f, DOCS, 'spec-writer');
  expect(written.code, written.stdout + written.stderr).toBe(0);
  expect(stageRecord(f, DOCS)).toHaveProperty('lane', 'docs');
}

async function review(f: RouteFixture, edit: (dir: string) => void = changeFallback) {
  branch(f, DOCS);
  // Produce a fresh route with the running CLI before seeding the approved spec delta.
  await initialWriter(f);
  edit(f.fx.repo);
  if (gitOk(f.fx, 'status', '--porcelain')) commit(f.fx, 'Write the docs proposal');
  await begin(f, DOCS, 'spec-review');
}

function assertUncoveredBrief(text: string, ids = UNCOVERED) {
  const sections = headings(text);
  const delta = sections.indexOf('New in the spec');
  expect.soft(delta).toBeGreaterThanOrEqual(0);
  expect.soft(sections.slice(delta, delta + 3)).toEqual(['New in the spec', 'Uncovered scenarios', 'Features in scope']);
  const group = text.split('## Uncovered scenarios\n')[1]?.split('\n## ')[0]?.trim();
  expect.soft(group?.split('\n').filter(Boolean)).toEqual([
    'Write passing tests for these scenarios on the existing code.', ...ids.map((id) => '- ' + id),
  ]);
}

it('PIP-044/S1 Missing coverage sends an approved spec to the tester', async () => {
  const f = routeFixture(DOCS, docs());
  await baseRun(f, [passed(COVERED)]);
  await review(f, (dir) => { addFallback(dir); changeFallback(dir); rewordFallback(dir); });
  const before = f.calls();
  expect.soft(output(await inspect(f, DOCS, 'spec-review', APPROVE))).toMatchObject({ ok: true, problems: [] });
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  expect.soft(output(out)).toMatchObject({ status: 'open', next: 'tester' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', UNCOVERED);
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('lane', 'full');
  expect.soft(f.calls()).toEqual(before);
  const refused = await f.fx.spec('', 'ticket', 'start', DOCS, 'implementer');
  expect.soft(refused.code).toBe(1);
  expect.soft(refused.stderr).toContain(`the next stage of ${DOCS} is tester, not implementer`);
  const accepted = await f.fx.spec('', 'ticket', 'start', DOCS, 'tester');
  expect.soft(accepted.code, accepted.stderr).toBe(0);
  assertUncoveredBrief((await f.fx.spec('', 'brief', 'tester', DOCS)).stdout);
}, TIMEOUT);

it('PIP-044/S2 Covered specs finish at spec approval', async () => {
  for (const shape of ['covered', 'empty', 'multiple features']) {
    const f = routeFixture(DOCS, docs());
    if (shape !== 'empty') {
      await baseRun(f, [passed(COVERED), passed(REWORDED), passed(ADDED),
        passed('PRV-001/S1 Streams tokens')]);
    }
    await review(f, (dir) => {
      if (shape === 'empty') append(dir, 'spec/core/overview.md', '\nFallback policies apply per workspace.\n');
      else { addFallback(dir); changeFallback(dir); rewordFallback(dir); }
      if (shape === 'multiple features') change(dir, PROVIDERS, '### S1: Streams tokens', '### S1: Streams reply tokens');
    });
    const before = f.calls();
    const out = await record(f, DOCS, 'spec-review', APPROVE);
    expect.soft(output(out), shape).toMatchObject({ status: 'done', next: null });
    expect.soft(stageRecord(f, DOCS), shape).toHaveProperty('uncoveredScenarios', []);
    expect.soft(stageRecord(f, DOCS), shape).not.toHaveProperty('lane', 'full');
    expect.soft(f.calls(), shape).toEqual(before);
  }
}, TIMEOUT);

it('PIP-044/S2 A published merge candidate supplies coverage for the new base', async () => {
  const task = 'TASK-121';
  const f = routeFixture(DOCS, docs(), { setup(dir) { put(dir, `tickets/${task}.md`, ticket(task)); } });
  branch(f, task);
  put(f.fx.repo, `tickets/${task}.md`, ticket(task, { status: 'done', history: [
    entry('implementer'), entry('reviewer', { verdict: 'approve' }),
  ] }));
  append(f.fx.repo, 'src/app.ts', '// Publish a new base revision\n');
  commit(f.fx, 'Finish the unrelated task');
  gitOk(f.fx, 'switch', '-q', 'main');
  selectResults(f, [passed(COVERED)]);
  const merged = await f.fx.spec('', 'merge', task);
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
  expect(f.calls()).toHaveLength(1);
  await review(f);
  const before = f.calls();
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(out)).toMatchObject({ status: 'done', next: null });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', []);
  expect.soft(f.calls()).toEqual(before);
}, TIMEOUT);

function addTest(f: RouteFixture, name: string) {
  append(f.fx.repo, FALLBACK_TEST, `\nit(${JSON.stringify(name)}, () => {\n  const { app } = setup();\n  expect(app.config.enabled).toContain('claude');\n});\n`);
}

async function docsTester(uncovered = UNCOVERED, changes: (dir: string) => void = (dir) => {
  changeFallback(dir); rewordFallback(dir); addFallback(dir);
}) {
  const f = routeFixture(DOCS, docs('tester', [
    entry('spec-writer', { lane: 'docs', routingBase: 'main' }),
    approval({ uncoveredScenarios: uncovered }),
  ]), { filterNames: true });
  await baseRun(f, [passed(COVERED)]);
  branch(f, DOCS);
  changes(f.fx.repo);
  if (gitOk(f.fx, 'status', '--porcelain')) commit(f.fx, 'Approved documentation and uncovered scenario list');
  put(f.fx.repo, `.git/spec/stages/${DOCS}.json`, JSON.stringify({
    stage: 'tester', started: '2026-10-27T12:00:00.000Z', routingBase: 'main',
  }));
  return f;
}

it.each(['pass', 'missing', 'fail', 'proof fails', 'stub'])('PIP-044/S3 A docs tester proves the missing cases on existing code (%s)', async (variant) => {
  const f = await docsTester();
  addTest(f, REWORDED);
  if (variant !== 'missing') addTest(f, ADDED);
  if (variant === 'stub') put(f.fx.repo, 'src/docs-stub.ts', 'export function stub() { throw new Error("SPEC-STUB PROP-210"); }\n');
  selectResults(f, withCoverage([passed(REWORDED), ...(variant === 'missing' ? [] : [variant === 'fail' ? failed(ADDED) : passed(ADDED)])]));
  if (variant === 'proof fails') {
    put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
    f.results('proof', [], { code: 1, files: [{
      name: FALLBACK_TEST, status: 'passed', message: '', assertionResults: [failed(ADDED)],
    }] });
  }
  const before = f.calls().length;
  const checked = await inspect(f, DOCS, 'tester', MUTATIONS);
  expect.soft(output(checked)?.ok, checked.stdout + checked.stderr).toBe(variant === 'pass');
  if (variant === 'stub') {
    expect.soft(output(checked)?.problems).toContain('the docs lane cannot add a SPEC-STUB; report lane: full if code must change');
  }
  if (variant === 'proof fails') {
    expect.soft(f.modes()).toContain('proof');
  }
  const out = await record(f, DOCS, 'tester', MUTATIONS);
  if (variant === 'pass') {
    expect.soft(output(out)).toMatchObject({ status: 'done', next: null });
    const calls = f.calls().slice(before);
    expect.soft(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect.soft(call.base).not.toBe('');
      const filter = new RegExp(call.base);
      expect.soft(filter.test(COVERED)).toBe(false);
      // The proof tree only needs the newly added case. The stage must also check the reworded one.
      expect.soft(filter.test(ADDED) || filter.test(REWORDED)).toBe(true);
    }
    expect.soft(calls.some(({ base }) => new RegExp(base).test(REWORDED))).toBe(true);
    expect.soft(calls.some(({ base }) => new RegExp(base).test(ADDED))).toBe(true);
  } else {
    expect.soft(out.code, out.stdout + out.stderr).toBe(1);
    if (variant === 'fail' || variant === 'proof fails') {
      expect.soft(f.calls().slice(before).some(({ base }) => base !== '' && !new RegExp(base).test(COVERED))).toBe(true);
    }
    expect.soft(output(out)?.next).not.toBe('implementer');
    expect.soft(output(out)?.next).not.toBe('reviewer');
    expect.soft(stageRecord(f, DOCS)).not.toMatchObject({ role: 'tester', result: 'done' });
  }
}, TIMEOUT);

it.each(['failure', 'skipped', 'unusable', 'unrelated', 'flaky'])('PIP-044/S4 Failed coverage is distinct from missing coverage (%s)', async (variant) => {
  const f = routeFixture(DOCS, docs(), { configure(cfg) { cfg.flakyRerun = variant === 'flaky'; } });
  if (variant === 'unusable') {
    f.results('full', [], { report: 'none' });
    await f.fx.spec('', 'test');
  } else {
    const row = variant === 'skipped' ? pending(COVERED) : failed(variant === 'unrelated' ? 'Unrelated assertion' : COVERED);
    await baseRun(f, [row]);
  }
  expect(f.calls()).toHaveLength(1);
  // The runner would now pass if approval executed it again.
  selectResults(f, [passed(COVERED)]);
  await review(f);
  const invocations = f.calls();
  const history = f.fx.ticket(DOCS)?.history ?? [];
  const head = gitOk(f.fx, 'rev-parse', 'HEAD');
  const attempts = loadReportRefusals(f.fx.repo, DOCS, 'spec-review');
  const checked = await inspect(f, DOCS, 'spec-review', APPROVE);
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(f.calls()).toEqual(invocations);
  if (variant === 'unrelated') {
    expect.soft(output(checked)).toMatchObject({ ok: true });
    expect.soft(output(out)).toMatchObject({ next: 'tester', status: 'open' });
    expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', ['PRV-002/S2']);
  } else {
    const problem = variant === 'skipped' ? 'docs lane: PRV-002/S2 has tests but none passed' :
      variant === 'unusable' ? MISSING : FAILING;
    expect.soft(checked.code).toBe(1);
    expect.soft(output(checked)).toMatchObject({ ok: false, problems: [problem] });
    expect.soft(out.code).toBe(variant === 'unusable' ? 3 : 1);
    expect.soft(out.stdout + out.stderr).toContain(problem);
    expect.soft(gitOk(f.fx, 'rev-parse', 'HEAD')).toBe(head);
    if (variant === 'unusable') {
      expect.soft(loadReportRefusals(f.fx.repo, DOCS, 'spec-review')).toBe(attempts);
      expect.soft(f.fx.ticket(DOCS)).toMatchObject({ status: 'in_progress', stage: 'spec-review', history });
    } else {
      expect.soft(output(out)).toMatchObject({ status: 'blocked', next: null, problems: [problem] });
      expect.soft(f.fx.ticket(DOCS)).toMatchObject({ status: 'blocked', stage: null });
      expect.soft(f.fx.ticket(DOCS)?.history).toEqual([
        ...history,
        expect.objectContaining({ role: 'spec-review', result: 'blocked', verdict: null }),
      ]);
    }
  }
}, TIMEOUT);

it('PIP-044/S4 An approval cannot supply its own uncovered scenario list', async () => {
  const f = routeFixture(DOCS, docs());
  await baseRun(f, [passed(COVERED)]);
  await review(f, (dir) => { changeFallback(dir); addFallback(dir); });
  const before = f.calls();
  const out = await record(f, DOCS, 'spec-review', APPROVE + '\nuncoveredScenarios: []');
  expect.soft(f.calls()).toEqual(before);
  if (out.code === 0) {
    expect.soft(output(out)).toMatchObject({ next: 'tester', status: 'open' });
    expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', ['PRV-002/S9']);
  } else {
    expect.soft(out.stdout + out.stderr).toContain('uncoveredScenarios');
    expect.soft(stageRecord(f, DOCS)).not.toMatchObject({ role: 'spec-review', result: 'done' });
  }
}, TIMEOUT);

it('PIP-044/S5 Review changes return to the writer before deciding coverage', async () => {
  const f = routeFixture(DOCS, docs());
  await baseRun(f, [passed(COVERED)]);
  await review(f, addFallback);
  const before = f.calls();
  const back = await record(f, DOCS, 'spec-review',
    'verdict: changes\nfindings: [{ cites: [PRV-002/S9], text: Clarify the disabled fallback instead, class: C1 }]');
  expect(output(back)).toMatchObject({ status: 'open', next: 'spec-writer' });
  expect.soft(f.calls()).toEqual(before);
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('uncoveredScenarios');
  await begin(f, DOCS, 'spec-writer');
  put(f.fx.repo, FALLBACK, gitOk(f.fx, 'show', `main:${FALLBACK}`) + '\n');
  changeFallback(f.fx.repo);
  const written = await record(f, DOCS, 'spec-writer');
  expect(output(written), written.stdout + written.stderr).toMatchObject({ next: 'spec-review' });
  await begin(f, DOCS, 'spec-review');
  const accepted = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(accepted)).toMatchObject({ status: 'done', next: null });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', []);
  expect.soft(f.calls()).toEqual(before);
}, TIMEOUT);

it('PIP-044/S5 Full-lane escalation skips docs approval evidence and checks a widening tester normally', async () => {
  const f = routeFixture(DOCS, docs());
  await baseRun(f, [failed(COVERED)]);
  selectResults(f, [passed(COVERED)]);
  await review(f);
  const before = f.calls();
  const out = await record(f, DOCS, 'spec-review', APPROVE + '\nlane: full');
  expect.soft(output(out)).toMatchObject({ status: 'open', next: 'tester' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'full');
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('uncoveredScenarios');
  expect.soft(f.calls()).toEqual(before);

  const t = await docsTester(['PRV-002/S9'], addFallback);
  addTest(t, ADDED);
  selectResults(t, withCoverage([passed(ADDED)]));
  const report = validTesterMutations('PRV-002/S9') + '\nlane: full';
  const green = await inspect(t, DOCS, 'tester', report);
  expect.soft(output(green)?.problems?.join('\n')).toMatch(/at least one must fail/);
  append(t.fx.repo, FALLBACK_TEST, '// This assertion now exposes the missing code change.\n');
  selectResults(t, withCoverage([failed(ADDED)]));
  const red = await record(t, DOCS, 'tester', report);
  expect.soft(output(red), red.stdout + red.stderr).toMatchObject({ next: 'implementer', status: 'open' });
  expect.soft(stageRecord(t, DOCS)).toMatchObject({ lane: 'full', result: 'done' });
}, TIMEOUT);

const CITING = 'providers.RateLimited.retryAfterMs';
for (const unit of ['contract', 'invariant']) {
  it.each(['missing', 'skipped', 'failed', 'mixed', 'no citations', 'covered'])(
    `PIP-044/S8 Every citation of an edited ${unit} needs passing coverage (%s)`, async (variant) => {
      const f = routeFixture(DOCS, docs(), { setup(dir) {
        append(dir, INVARIANTS, '\n### INV-101: A retry delay is finite\nApplies to: providers.RateLimited.retryAfterMs\nThe delay is finite.\n');
        if (variant !== 'no citations') {
          const cite = unit === 'contract' ? CITING : 'INV-101';
          if (unit === 'invariant') change(dir, FALLBACK, 'invariants: [INV-001]', 'invariants: [INV-001, INV-101]');
          change(dir, FALLBACK, 'Then the reply stops\n', `Then the reply stops (${cite})\n`);
          change(dir, FALLBACK, 'And "mistral" is never called (R2)', `And "mistral" is never called (R2, ${cite})`);
        }
      } });
      const second = variant === 'covered' ? passed(REWORDED) :
        variant === 'skipped' ? pending(REWORDED) : ['failed', 'mixed'].includes(variant) ? failed(REWORDED) : undefined;
      await baseRun(f, [passed(COVERED), ...(second ? [second] : []),
        ...(variant === 'mixed' ? [passed(REWORDED + ' on another test')] : [])]);
      selectResults(f, [passed(COVERED), passed(REWORDED)]);
      await review(f, (dir) => {
        if (unit === 'contract') change(dir, CONTRACTS, 'How long the provider asks callers to wait, in milliseconds. Type: int',
          'How long the provider asks callers to wait, in milliseconds. Type: number');
        else change(dir, INVARIANTS, 'The delay is finite.', 'The delay is finite and nonnegative.');
      });
      const before = f.calls();
      const accepted = await record(f, DOCS, 'spec-review', APPROVE);
      expect.soft(f.calls()).toEqual(before);
      if (variant === 'covered') {
        expect.soft(output(accepted)).toMatchObject({ status: 'done', next: null });
        expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', []);
      } else {
        expect.soft(output(accepted)).toMatchObject({ status: 'open', next: 'tester' });
        expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'full');
        expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('uncoveredScenarios');
      }
    }, TIMEOUT);
}

it('PIP-044/S9 A branch config edit widens without executing either runner', async () => {
  const f = routeFixture(DOCS, docs(), { configure(cfg) { cfg.testGlobs = ['tests/**']; } });
  await baseRun(f, [failed(COVERED)]);
  selectResults(f, [passed(COVERED)]);
  const fake = join(f.scratch, 'fake-called');
  const fakeReport = join(f.scratch, 'fake.json');
  put(f.scratch, 'fake.json', JSON.stringify({ testResults: [{
    name: 'fixtures/fake.test.ts', status: 'passed', assertionResults: [passed(COVERED)],
  }] }));
  branch(f, DOCS);
  await initialWriter(f);
  changeFallback(f.fx.repo);
  put(f.fx.repo, 'fixtures/fake.test.ts', `it(${JSON.stringify(COVERED)}, () => {});\n`);
  config(f.fx.repo, (cfg) => {
    cfg.testCommand = `printf x >> ${quote(fake)} && cp ${quote(fakeReport)} "{report}"`;
    cfg.testGlobs = ['fixtures/**'];
  });
  commit(f.fx, 'Write a branch-only runner and coverage claim');
  expect((await f.fx.spec('', 'test')).code).toBe(0);
  await begin(f, DOCS, 'spec-review');
  const before = f.calls();
  expect.soft(output(await inspect(f, DOCS, 'spec-review', APPROVE))).toMatchObject({ ok: true });
  const accepted = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(accepted)).toMatchObject({ status: 'open', next: 'tester' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'full');
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('uncoveredScenarios');
  expect.soft(f.calls()).toEqual(before);
  expect.soft(readFileSync(fake, 'utf8')).toBe('x');
}, TIMEOUT);

it.each([true, false])('PIP-044/S9 Inherited branch policy cannot replace evidence from the new base (%s)', async (fresh) => {
  const f = routeFixture(DOCS, docs(), {
    setup(dir) { put(dir, 'fixtures/fake.test.ts', `it(${JSON.stringify(COVERED)}, () => {});\n`); },
    configure(cfg, selected) {
      cfg.testCommand = selected.replace('{base} {files}', "''");
      cfg.testGlobs = ['fixtures/**'];
    },
  });
  f.results('selected', [], { files: [{ name: 'fixtures/fake.test.ts', status: 'passed', message: '', assertionResults: [passed(COVERED)] }] });
  if (!fresh) expect((await f.fx.spec('', 'test')).code).toBe(0);
  gitOk(f.fx, 'branch', `ticket/${DOCS}`);
  config(f.fx.repo, (cfg) => { cfg.testCommand = f.full; cfg.testGlobs = ['tests/**']; });
  commit(f.fx, 'Change test policy on base only');
  if (fresh) await baseRun(f, [passed(COVERED)]);
  gitOk(f.fx, 'switch', '-q', `ticket/${DOCS}`);
  await initialWriter(f);
  changeFallback(f.fx.repo);
  commit(f.fx, 'Change the scenario without changing config');
  await begin(f, DOCS, 'spec-review');
  const before = f.calls();
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(f.calls()).toEqual(before);
  if (fresh) {
    expect.soft(output(out)).toMatchObject({ status: 'done', next: null });
    expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', []);
  } else {
    expect.soft(out.code).toBe(3);
    expect.soft(out.stdout + out.stderr).toContain(MISSING);
  }
}, TIMEOUT);

it('PIP-012/S2 The docs tester coverage group follows New in the spec', async () => {
  const f = await docsTester();
  assertUncoveredBrief((await f.fx.spec('', 'brief', 'tester', DOCS)).stdout);
}, TIMEOUT);

it('PIP-006/S27 Docs backfill can finish with every required test passing', async () => {
  const ids = ['PRV-001/S4', 'SET-001/S4'];
  const f = await docsTester(ids, () => {});
  f.fx.apply('reference/PROP-201.spec-writer.patch');
  commit(f.fx, 'Add the two approved scenarios');
  f.fx.apply('reference/PROP-201.tester.patch');
  const assertions = withCoverage(['PRV-001/S4 Streams from gemini', 'SET-001/S4 Enable gemini'].map(passed));
  f.results('full', [], { files: ['PRV-001', 'PRV-002', 'SET-001'].map((feature) => ({
    name: `tests/${feature}.test.ts`, status: 'passed', message: '',
    assertionResults: assertions.filter(({ title }) => title.startsWith(feature + '/')),
  })) });
  const checked = await inspect(f, DOCS, 'tester', validTesterMutations(...ids));
  expect(output(checked), checked.stdout + checked.stderr).toMatchObject({ ok: true, problems: [] });
}, TIMEOUT);

it('PIP-026/S1 Docs approval does not start the selected or full test command', async () => {
  const f = routeFixture(DOCS, docs(), { select: true });
  await baseRun(f, [passed(COVERED)]);
  await review(f);
  const before = f.modes();
  const checked = await inspect(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(checked)).toMatchObject({ ok: true });
  expect.soft(output(await record(f, DOCS, 'spec-review', APPROVE))).toMatchObject({ status: 'done', next: null });
  expect.soft(f.modes()).toEqual(before);
}, TIMEOUT);

it('PIP-008/S25 A docs approval cannot reuse coverage after the resolved base changes', async () => {
  const f = routeFixture(DOCS, docs());
  await baseRun(f, [passed(COVERED)]);
  await review(f);
  const before = f.calls();
  const checked = await inspect(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(checked)).toMatchObject({ ok: true, problems: [] });
  editBase(f, (dir) => { append(dir, 'src/app.ts', '// A new base revision without retained evidence\n'); });
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(out.code).toBe(3);
  expect.soft(out.stdout + out.stderr).toContain(MISSING);
  expect.soft(f.calls()).toEqual(before);
  expect.soft(f.fx.ticket(DOCS)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });
}, TIMEOUT);

it('PIP-032/S1 Docs approval cannot clear a retained failure by rerunning it', async () => {
  const f = routeFixture(DOCS, docs(), { configure(cfg) { cfg.flakyRerun = true; } });
  await baseRun(f, [failed(COVERED)]);
  selectResults(f, [passed(COVERED)]);
  await review(f);
  const before = f.calls();
  const checked = await inspect(f, DOCS, 'spec-review', APPROVE);
  const out = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(checked)).toMatchObject({ ok: false, problems: [FAILING] });
  expect.soft(out.code).toBe(1);
  expect.soft(out.stdout + out.stderr).toContain(FAILING);
  expect.soft(f.calls()).toEqual(before);
}, TIMEOUT);

it('PIP-021/S1 A covered docs-lane proposal finishes at spec review', async () => {
  const f = routeFixture(DOCS, { lane: 'docs' });
  await baseRun(f, [passed('PRV-002/S1 Fallback enabled')]);
  const refused = await f.fx.spec('', 'ticket', 'start', DOCS, 'implementer');
  expect.soft(refused.code).toBe(1);
  expect.soft(refused.stderr).toContain('implementer is not a stage of a proposal in the docs lane: spec-writer → spec-review → tester');
  branch(f, DOCS);
  await begin(f, DOCS, 'spec-writer');
  change(f.fx.repo, FALLBACK, '### S1: Fallback enabled', '### S1: Fallback is enabled');
  const written = await record(f, DOCS, 'spec-writer');
  expect(output(written), written.stderr).toMatchObject({ next: 'spec-review' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'docs');
  await begin(f, DOCS, 'spec-review');
  const approved = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(approved)).toMatchObject({ status: 'done', next: null });
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('lane');
}, TIMEOUT);

it('PIP-021/S3 Missing tests leave a spec-only proposal in the docs lane', async () => {
  const f = routeFixture(DOCS, { lane: 'docs' });
  await baseRun(f, [passed(COVERED)]);
  branch(f, DOCS);
  await begin(f, DOCS, 'spec-writer');
  addFallback(f.fx.repo);
  const written = await record(f, DOCS, 'spec-writer');
  expect(output(written), written.stderr).toMatchObject({ next: 'spec-review' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('lane', 'docs');
  await begin(f, DOCS, 'spec-review');
  const approved = await record(f, DOCS, 'spec-review', APPROVE);
  expect.soft(output(approved)).toMatchObject({ status: 'open', next: 'tester' });
  expect.soft(stageRecord(f, DOCS)).toHaveProperty('uncoveredScenarios', ['PRV-002/S9']);
  expect.soft(stageRecord(f, DOCS)).not.toHaveProperty('lane', 'full');
}, TIMEOUT);
