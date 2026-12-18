// PIP-021 (light lanes) with PIP-001/S34, PIP-012/S30 and PIP-020/S7 (PROP-092), through the CLI in real
// git copies of chat-mini. Tickets are written in the setup, with their earlier stages seeded as YAML;
// the test command copies a report this file writes, so a run's results are the file's to decide.
import { appendFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { partitionedDescribe } from './partitioned-it';
const describe = partitionedDescribe(2);
import { gitFixture, loadFixture, report, validSpecWriterChecklist, tempDir } from '../helpers';

type Fx = ReturnType<typeof gitFixture>;
type Built = Fx & { reportFile: string; failFlag: string; calls: string };
const made: Fx[] = [];
const scratch = tempDir('spec-lanes-');
afterAll(() => {
  for (const fx of made) fx.cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

/** The name of every test a run of chat-mini holds: one per scenario. */
const ALL_TESTS = loadFixture().spec.features.flatMap((f) => f.scenarios.map((s) => `${s.id} ${s.title}`));
/** A vitest JSON report: every scenario's test passes, except the scenarios in `failing`, and none for those in `omit`. */
const results = (o: { failing?: string[]; omit?: string[] } = {}): string => {
  const has = (list: string[] | undefined, title: string) => (list ?? []).some((id) => title.startsWith(`${id} `));
  const rows = ALL_TESTS.filter((title) => !has(o.omit, title)).map((title) =>
    has(o.failing, title) ? { title, status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2'] } : { title, status: 'passed' },
  );
  return JSON.stringify({ testResults: [{ assertionResults: rows }] });
};

const AT = '2026-10-28T10:00:00.000Z';
/** One history record as YAML; `extra` is added after assumed, as `, lane: docs`. */
const rec = (role: string, o: { extra?: string; result?: string; verdict?: string } = {}): string =>
  `  - { at: "${AT}", role: ${role}, result: ${o.result ?? 'done'}, summary: x, verdict: ${o.verdict ?? (role === 'spec-review' ? 'approve' : 'null')}, assumed: []${o.extra ?? ''} }`;
const FINDING = (flag: 'tests' | 'spec' | null) => `{ cites: [PRV-002/S1], text: "a finding", class: C9${flag === null ? '' : `, ${flag}: true`} }`;
/** A reviewer record asking for changes, with one finding marked `flag`; `lane` is the lane it records. */
const changes = (flag: 'tests' | 'spec' | null, lane: 'full' | null): string =>
  rec('reviewer', { verdict: 'changes', extra: `${lane === null ? '' : `, lane: ${lane}`}, findings: [${FINDING(flag)}]` });

/** A proposal file touching PRV-002, with the given lane line (none when null) and history lines. */
const proposal = (id: string, lane: string | null, history: readonly string[] = []): string =>
  `---\nid: ${id}\ntype: proposal\ntitle: A lane proposal\nstatus: open\nstage: null\n${lane === null ? '' : `lane: ${lane}\n`}touches: [PRV-002]\nviolates: []\nchanged: []\nquestions: []\n${history.length === 0 ? 'history: []' : `history:\n${history.join('\n')}`}\n---\nA proposal for the lane tests.\n`;

let counter = 0;
/** A chat-mini copy holding `tickets`, whose test command copies this file's report and fails while `failFlag` exists. */
function build(prefix: string, tickets: Record<string, string>, o: { checkCommands?: string[]; flakyOnce?: boolean; flakyRerun?: boolean } = {}): Built {
  const n = counter++;
  const reportFile = join(scratch, `report-${n}.json`);
  const failFlag = join(scratch, `fail-${n}.flag`);
  const calls = join(scratch, `calls-${n}`);
  const failedReport = join(scratch, `failed-${n}.json`);
  if (o.flakyOnce) writeFileSync(failedReport, results({ failing: ['PRV-002/S1'] }));
  writeFileSync(reportFile, results());
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = o.flakyOnce
        ? `printf x >> '${calls}'; if [ -f '${failFlag}' ]; then rm '${failFlag}'; cp '${failedReport}' "{report}"; exit 1; fi; cp '${reportFile}' "{report}"`
        : `cp '${reportFile}' "{report}" && [ ! -f '${failFlag}' ]`;
      if (o.flakyRerun !== undefined) cfg.flakyRerun = o.flakyRerun;
      if (o.checkCommands) cfg.checkCommands = o.checkCommands;
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
      for (const [id, text] of Object.entries(tickets)) writeFileSync(join(dir, 'tickets', `${id}.md`), text);
    },
  });
  made.push(fx);
  return Object.assign(fx, { reportFile, failFlag, calls });
}

interface Advanced {
  ticket: string;
  next: string | null;
  status: string;
  problems: string[];
}
const start = async (fx: Fx, id: string, role: string) => {
  const out = await fx.spec('', 'ticket', 'start', id, role);
  expect(out.code, out.stderr).toBe(0);
};
const advance = async (fx: Fx, id: string, message: string): Promise<Advanced> => {
  const out = await fx.spec(message, 'ticket', 'advance', id, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  return JSON.parse(out.stdout) as Advanced;
};
const records = (fx: Fx, id: string) => (fx.ticket(id)?.history ?? []) as unknown as Record<string, unknown>[];
const lanesOf = (fx: Fx, id: string) => records(fx, id).map((r) => r.lane);

const swReport = (id: string) => report(`role: spec-writer\nticket: ${id}\nresult: done\nsummary: Aligned the scenarios\n${validSpecWriterChecklist()}`);
const approval = (id: string, extra = '') => report(`role: spec-review\nticket: ${id}\nresult: done\nsummary: The delta covers its cases\nverdict: approve${extra}`);
const reviewerApproval = (id: string) => report(`role: reviewer\nticket: ${id}\nresult: done\nsummary: The change matches its scenarios\nverdict: approve`);
const testerReport = (id: string) => report(`role: tester\nticket: ${id}\nresult: done\nsummary: Stronger tests for the fallback`);
const implementation = (id: string) => report(`role: implementer\nticket: ${id}\nresult: done\nsummary: Finish the fallback`);

/** The stage every ready ticket runs next, as `spec queue` reads the tickets of this tree. */
async function nextOf(fx: Fx, ids: readonly string[]): Promise<Record<string, string | null>> {
  const out = await fx.spec('', 'queue', '--format', 'json');
  const queue = JSON.parse(out.stdout) as { ready: { id: string; stage: string | null }[] };
  return Object.fromEntries(ids.map((id) => [id, queue.ready.find((e) => e.id === id)?.stage ?? null]));
}

/** The next stage of tickets seeded with a lane and a history: one fixture, one queue. */
async function ordersOf(prefix: string, seeded: Record<string, { lane: string | null; history: readonly string[] }>): Promise<Record<string, string | null>> {
  const fx = build(prefix, Object.fromEntries(Object.entries(seeded).map(([id, s]) => [id, proposal(id, s.lane, s.history)])));
  return nextOf(fx, Object.keys(seeded));
}

describe('PIP-001/S34 A proposal with no lane takes the same route as the full lane', () => {
  it('PIP-001/S34 A proposal with no lane, or the full lane, runs every stage', async () => {
    for (const [id, lane] of [['PROP-213', null], ['PROP-214', 'full']] as const) {
      const fx = build(`lane-s34-${id}`, { [id]: proposal(id, lane).replace('touches: [PRV-002]', 'touches: [PRV-001, PRV-002]') });
      const nexts: (string | null)[] = [];
      await start(fx, id, 'spec-writer');
      nexts.push((await advance(fx, id, swReport(id))).next);
      await start(fx, id, 'spec-review');
      nexts.push((await advance(fx, id, approval(id))).next);
      await start(fx, id, 'tester');
      nexts.push((await advance(fx, id, testerReport(id))).next);
      await start(fx, id, 'implementer');
      appendFileSync(join(fx.repo, 'src/app.ts'), '// the code\n');
      nexts.push((await advance(fx, id, report(`role: implementer\nticket: ${id}\nresult: done\nsummary: The code`))).next);
      expect(nexts, id).toEqual(['spec-review', 'tester', 'implementer', 'reviewer']);
      await start(fx, id, 'reviewer');
      const last = await advance(fx, id, reviewerApproval(id));
      expect(last).toMatchObject({ next: null, status: 'done' });
      expect(records(fx, id).map((r) => r.role), id).toEqual(['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']);
      expect(lanesOf(fx, id).every((l) => l === undefined), `${id} records no lane`).toBe(true);
    }
  }, 300_000);
});

describe('PIP-021 A proposal in a light lane', () => {
  it.each([false, true])('PIP-021/S2 A tests-only proposal finishes after its tester (flaky: %s)', async (flakyOnce) => {
    const fx = build('lane-s2', { 'PROP-211': proposal('PROP-211', 'tests'), 'PROP-216': proposal('PROP-216', 'tests') }, { checkCommands: ['echo checked'], flakyOnce });
    const refused = await fx.spec('', 'ticket', 'start', 'PROP-216', 'spec-review');
    expect(refused.code).toBe(1);
    expect.soft(refused.stderr).toContain('spec-review is not a stage of a proposal in the tests lane: spec-writer → tester');
    // The spec-writer changes no file in the spec folder.
    await start(fx, 'PROP-211', 'spec-writer');
    const afterWriter = await advance(fx, 'PROP-211', swReport('PROP-211'));
    expect(afterWriter.problems).toEqual([]);
    expect(afterWriter.next).toBe('tester');
    // The tester's tests pass, the check command exits 0 and no SPEC-STUB line is left.
    await start(fx, 'PROP-211', 'tester');
    appendFileSync(join(fx.repo, 'tests/PRV-002.test.ts'), '// a stronger test\n');
    if (flakyOnce) writeFileSync(fx.failFlag, '');
    const afterTester = await advance(fx, 'PROP-211', testerReport('PROP-211'));
    expect(afterTester.problems).toEqual([]);
    expect.soft(afterTester).toMatchObject({ next: null, status: 'done' });
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', undefined]);
    if (flakyOnce) {
      expect(readFileSync(fx.calls, 'utf8')).toBe('xx');
      expect(records(fx, 'PROP-211').at(-1)?.flakyTests).toEqual(['PRV-002/S1 Fallback enabled']);
    } else expect(records(fx, 'PROP-211').at(-1)).not.toHaveProperty('flakyTests');
  }, 180_000);

});

describe('PIP-021/S4 A tests-lane spec-writer that changes the spec sends the proposal to the spec review', () => {
  it('PIP-021/S4 A tests-lane spec-writer that changes the spec sends the proposal to the spec review', async () => {
    const fx = build('lane-s4', { 'PROP-211': proposal('PROP-211', 'tests') });
    await start(fx, 'PROP-211', 'spec-writer');
    appendFileSync(join(fx.repo, 'spec/core/overview.md'), '\nA sentence the spec-writer added.\n');
    const out = await advance(fx, 'PROP-211', swReport('PROP-211'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-211')).toEqual(['full']);
    expect(out.next).toBe('spec-review');
    await start(fx, 'PROP-211', 'spec-review');
    expect((await advance(fx, 'PROP-211', approval('PROP-211'))).next).toBe('tester');
    await start(fx, 'PROP-211', 'tester');
    expect((await advance(fx, 'PROP-211', testerReport('PROP-211'))).next).toBe('implementer');
    await start(fx, 'PROP-211', 'implementer');
    appendFileSync(join(fx.repo, 'src/app.ts'), '// A single-feature fallback change\n');
    expect(await advance(fx, 'PROP-211', implementation('PROP-211'))).toMatchObject({ next: null, status: 'done' });
  }, 180_000);
});

describe('PIP-021/S5 A tests-lane tester is checked as any tester first, then against the implementer\'s checks', () => {
  const OUTSIDE = "echo 'src/app.ts:3 no-unused-vars'; exit 1";
  const ON_TESTS = "echo 'tests/PRV-002.test.ts:12 no-unused-vars'; exit 1";
  /** A tests-lane PROP-211 whose spec-writer is recorded and whose tester stage is running with a test change. */
  async function atTester(prefix: string, checkCommands?: string[]): Promise<Built> {
    const fx = build(prefix, { 'PROP-211': proposal('PROP-211', 'tests') }, { checkCommands });
    await start(fx, 'PROP-211', 'spec-writer');
    await advance(fx, 'PROP-211', swReport('PROP-211'));
    await start(fx, 'PROP-211', 'tester');
    appendFileSync(join(fx.repo, 'tests/PRV-002.test.ts'), '// a stronger test\n');
    return fx;
  }
  const afterTester = async (fx: Fx) => {
    const out = await advance(fx, 'PROP-211', testerReport('PROP-211'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', 'full']);
    expect(out.next).toBe('implementer');
  };

  it('PIP-021/S5 a failing test widens to full and a low-risk implementer finishes the ticket', async () => {
    const fx = await atTester('lane-s5-test');
    writeFileSync(fx.reportFile, results({ failing: ['PRV-002/S1'] }));
    await afterTester(fx);
    writeFileSync(fx.reportFile, results());
    await start(fx, 'PROP-211', 'implementer');
    appendFileSync(join(fx.repo, 'src/app.ts'), '// Fix fallback behaviour\n');
    expect(await advance(fx, 'PROP-211', implementation('PROP-211'))).toMatchObject({ next: null, status: 'done' });
  }, 180_000);

  it('PIP-021/S5 a check command failing on a file outside testGlobs moves the ticket to the full lane', async () => {
    const fx = await atTester('lane-s5-command', [OUTSIDE]);
    await afterTester(fx);
  }, 180_000);

  it('PIP-021/S5 a SPEC-STUB line the branch added moves the ticket to the full lane', async () => {
    const fx = await atTester('lane-s5-stub');
    appendFileSync(join(fx.repo, 'src/app.ts'), "// SPEC-STUB PROP-211: throw new Error('not yet')\n");
    await afterTester(fx);
  }, 180_000);

  it('PIP-021/S5 a lint error in the tester\'s own test file refuses the report as on any tester stage, and records no lane', async () => {
    const fx = await atTester('lane-s5-lint', [ON_TESTS]);
    const out = await fx.spec(testerReport('PROP-211'), 'ticket', 'advance', 'PROP-211', '--format', 'json');
    expect(out.stdout + out.stderr).toContain('tests/PRV-002.test.ts');
    const last = records(fx, 'PROP-211').at(-1);
    expect(last).toMatchObject({ role: 'tester', result: 'blocked' });
    expect(lanesOf(fx, 'PROP-211')).toEqual(['tests', undefined]);
    // The tester runs again once the question is answered.
    expect((await fx.spec('', 'ticket', 'answer', 'PROP-211', 'Q1', 'fixed')).code).toBe(0);
    expect((await nextOf(fx, ['PROP-211']))['PROP-211']).toBe('tester');
  }, 180_000);
});

describe('PIP-021/S6 Any stage can move its ticket to the full lane, and none can make it lighter', () => {
  const docsSw = rec('spec-writer', { extra: ', lane: docs' });

  it('PIP-021/S6 a spec review that approves with lane full moves a docs ticket to the full lane', async () => {
    const fx = build('lane-s6', { 'PROP-210': proposal('PROP-210', 'docs', [docsSw]) });
    await start(fx, 'PROP-210', 'spec-review');
    const out = await advance(fx, 'PROP-210', approval('PROP-210', '\nlane: full'));
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-210')).toEqual(['docs', 'full']);
    expect(out.next).toBe('tester');
  }, 120_000);

  it('PIP-021/S6 a report with lane docs is refused with a problem starting "report lane: "', async () => {
    const fx = build('lane-s6-lighter', { 'PROP-210': proposal('PROP-210', 'docs', [docsSw]) });
    await start(fx, 'PROP-210', 'spec-review');
    const out = await fx.spec(approval('PROP-210', '\nlane: docs'), 'check-report', 'spec-review', 'PROP-210', '--format', 'json');
    const check = JSON.parse(out.stdout) as { ok: boolean; problems: string[] };
    expect(check.ok).toBe(false);
    expect(check.problems.some((p) => p.startsWith('report lane: '))).toBe(true);
  }, 120_000);

  it('PIP-021/S6 on a proposal in the full lane, a report with lane full changes no stage', async () => {
    const fx = build('lane-s6-full', { 'PROP-213': proposal('PROP-213', null, [rec('spec-writer')]) });
    await start(fx, 'PROP-213', 'spec-review');
    const out = await advance(fx, 'PROP-213', approval('PROP-213', '\nlane: full'));
    expect(out.problems).toEqual([]);
    expect(out.next).toBe('tester');
    expect(lanesOf(fx, 'PROP-213')).toEqual([undefined, undefined]);
  }, 120_000);
});

describe('PIP-021/S7 A build review finding that needs an earlier stage takes the proposal to the full order', () => {
  const light = [rec('spec-writer', { extra: ', lane: build' }), rec('spec-review'), rec('implementer', { extra: ', reviewRequired: true' })];
  const findingYaml = (flag: 'tests' | 'spec' | null) => `[{ cites: [PRV-002/S1], text: "a finding", class: C9${flag === null ? '' : `, ${flag}: true`} }]`;
  async function review(prefix: string, flag: 'tests' | 'spec' | null) {
    const fx = build(prefix, { 'PROP-215': proposal('PROP-215', 'build', light) });
    await start(fx, 'PROP-215', 'reviewer');
    const message = report(`role: reviewer\nticket: PROP-215\nresult: done\nsummary: One thing to fix\nverdict: changes\nfindings: ${findingYaml(flag)}`);
    return { fx, out: await advance(fx, 'PROP-215', message) };
  }

  it('PIP-021/S7 a finding marked tests moves the ticket to the full lane: tester, implementer, reviewer', async () => {
    const { fx, out } = await review('lane-s7-tests', 'tests');
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, 'full']);
    expect(out.next).toBe('tester');
    const rest = [...light, changes('tests', 'full')];
    const orders = await ordersOf('lane-s7-tests-orders', {
      'PROP-401': { lane: 'build', history: [...rest, rec('tester')] },
      'PROP-402': { lane: 'build', history: [...rest, rec('tester'), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'implementer', 'PROP-402': 'reviewer' });
  }, 180_000);

  it('PIP-021/S7 a finding marked spec moves the ticket to the full lane: spec-writer, then the full order', async () => {
    const { fx, out } = await review('lane-s7-spec', 'spec');
    expect(out.problems).toEqual([]);
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, 'full']);
    expect(out.next).toBe('spec-writer');
    const rest = [...light, changes('spec', 'full'), rec('spec-writer')];
    const orders = await ordersOf('lane-s7-spec-orders', {
      'PROP-401': { lane: 'build', history: rest },
      'PROP-402': { lane: 'build', history: [...rest, rec('spec-review')] },
      'PROP-403': { lane: 'build', history: [...rest, rec('spec-review'), rec('tester')] },
      'PROP-404': { lane: 'build', history: [...rest, rec('spec-review'), rec('tester'), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'spec-review', 'PROP-402': 'tester', 'PROP-403': 'implementer', 'PROP-404': 'reviewer' });
  }, 180_000);

  it('PIP-021/S7 findings marked neither way: the implementer, then the reviewer, and the record has no lane', async () => {
    const { fx, out } = await review('lane-s7-neither', null);
    expect(out.problems).toEqual([]);
    expect(out.next).toBe('implementer');
    expect(lanesOf(fx, 'PROP-215')).toEqual(['build', undefined, undefined, undefined]);
    const orders = await ordersOf('lane-s7-neither-orders', {
      'PROP-401': { lane: 'build', history: [...light, changes(null, null), rec('implementer')] },
    });
    expect(orders).toEqual({ 'PROP-401': 'reviewer' });
  }, 180_000);
});

describe('PIP-021/S8 The lane is fixed once the first stage is recorded', () => {
  it('PIP-021/S8 The lane is fixed once the first stage is recorded', async () => {
    const fx = build('lane-s8', { 'PROP-212': proposal('PROP-212', null) });
    const file = join(fx.repo, 'tickets/PROP-212.md');
    const refuse = async (role: string) => {
      const out = await fx.spec('', 'ticket', 'start', 'PROP-212', role);
      expect(out.code).toBe(1);
      return out.stderr;
    };
    // A done spec-writer that changed the spec has no lane on its record; the ticket's lane is then set to "tests".
    writeFileSync(file, proposal('PROP-212', 'tests', [rec('spec-writer')]));
    expect(await refuse('tester')).toContain('the next stage of PROP-212 is spec-review, not tester');
    // With the lane set to "docs" after the spec review approved, the next stage is the tester, not the reviewer.
    writeFileSync(file, proposal('PROP-212', 'docs', [rec('spec-writer'), rec('spec-review')]));
    expect(await refuse('reviewer')).toContain('the next stage of PROP-212 is tester, not reviewer');
    // A history recorded before lanes existed, in a ticket with no lane key, runs the full order.
    writeFileSync(file, proposal('PROP-212', null, [rec('spec-writer'), rec('spec-review')]));
    expect(await refuse('reviewer')).toContain('the next stage of PROP-212 is tester, not reviewer');
    // A first record with lane docs runs the docs lane though the ticket's lane is later set to "full" or "tests".
    const docs = [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { extra: ', uncoveredScenarios: [PRV-002/S2]' })];
    const later = await ordersOf('lane-s8-later', {
      'PROP-401': { lane: 'full', history: docs },
      'PROP-402': { lane: 'tests', history: docs },
      'PROP-403': { lane: null, history: docs },
    });
    expect(later).toEqual({ 'PROP-401': 'tester', 'PROP-402': 'tester', 'PROP-403': 'tester' });
  }, 180_000);

  it('PIP-021/S8 an edit of the lane while the first stage is running is the lane the first record keeps, and the guards use it', async () => {
    /** A docs-lane PROP-210 whose spec-writer stage is running, its lane edited to `edited`; `change` is made to the tree before the report. */
    async function firstStage(prefix: string, edited: string, change?: (fx: Built) => void) {
      const fx = build(prefix, { 'PROP-210': proposal('PROP-210', 'docs') });
      await start(fx, 'PROP-210', 'spec-writer');
      const file = join(fx.repo, 'tickets/PROP-210.md');
      const text = readFileSync(file, 'utf8');
      expect(text).toContain('lane: docs');
      writeFileSync(file, text.replace('lane: docs', `lane: ${edited}`));
      change?.(fx);
      const out = await advance(fx, 'PROP-210', swReport('PROP-210'));
      expect(out.problems).toEqual([]);
      return { fx, out };
    }
    // Edited to tests, with no spec file changed: the first record keeps tests and the tester runs next.
    const toTests = await firstStage('lane-s8-edit-tests', 'tests');
    expect(lanesOf(toTests.fx, 'PROP-210')).toEqual(['tests']);
    expect(toTests.out.next).toBe('tester');
    // Edited to tests, with a spec file changed: the tests-lane guard of the lane the record keeps moves it to the full lane.
    const changed = await firstStage('lane-s8-edit-guard', 'tests', (fx) => { appendFileSync(join(fx.repo, 'spec/core/overview.md'), '\nA sentence the spec-writer added.\n'); });
    expect(lanesOf(changed.fx, 'PROP-210')).toEqual(['full']);
    expect(changed.out.next).toBe('spec-review');
    // Edited to full: no light lane is kept, and the first record has no lane.
    const toFull = await firstStage('lane-s8-edit-full', 'full');
    expect(lanesOf(toFull.fx, 'PROP-210')).toEqual([undefined]);
    expect(toFull.out.next).toBe('spec-review');
    // Once recorded, the lane is the record's: a later edit changes nothing.
    const file = join(toTests.fx.repo, 'tickets/PROP-210.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('lane: tests', 'lane: docs'));
    expect((await nextOf(toTests.fx, ['PROP-210']))['PROP-210']).toBe('tester');
  }, 300_000);
});

describe('PIP-012/S30 The rule for a proposal in a light lane', () => {
  const DOCS = 'Type proposal, docs lane: the spec changes to describe existing behaviour and always gets spec review. The tester adds passing tests only for scenarios without coverage. There is no implementer or final reviewer in this lane. If code must change, put lane: full in your report.';
  const TESTS = 'Type proposal, tests lane: only tests change. A successful tester stage finishes the ticket. If the spec or code must change, put lane: full in your report.';
  const FULL = 'Type proposal: the spec changes first; then tests are written against the new spec, and fail; then the code changes until they pass.';

  it('PIP-012/S30 The rule for a proposal in a light lane', async () => {
    const fx = build('lane-s30', {
      'PROP-210': proposal('PROP-210', 'docs'),
      'PROP-211': proposal('PROP-211', 'tests'),
      'PROP-217': proposal('PROP-217', 'docs', [rec('spec-writer', { extra: ', lane: full' })]),
      'PROP-218': proposal('PROP-218', 'tests', [rec('spec-writer', { extra: ', lane: full' })]),
    });
    const brief = async (role: string, id: string) => (await fx.spec('', 'brief', role, id)).stdout;
    for (const role of ['spec-writer', 'tester', 'reviewer']) {
      const docs = await brief(role, 'PROP-210');
      expect.soft(docs, `${role} docs`).toContain(DOCS);
      expect(docs, `${role} docs`).not.toContain(FULL);
      const tests = await brief(role, 'PROP-211');
      expect.soft(tests, `${role} tests`).toContain(TESTS);
      expect(tests, `${role} tests`).not.toContain(FULL);
    }
    // Once a record has moved either to the full lane, its rule is the proposal's rule of S4.
    for (const id of ['PROP-217', 'PROP-218']) {
      const text = await brief('tester', id);
      expect(text, id).toContain(FULL);
      expect(text, id).not.toContain('docs lane');
      expect(text, id).not.toContain('tests lane');
    }
  }, 120_000);
});

describe('PIP-020/S7 A proposal in a light lane', () => {
  it('PIP-020/S7 A proposal that finished on a legacy light route', async () => {
    const fx = build('lane-stats', {
      'PROP-210': proposal('PROP-210', 'docs', [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review'), rec('reviewer', { verdict: 'approve' })]),
      'PROP-211': proposal('PROP-211', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester'), rec('reviewer', { verdict: 'approve' })]),
      'PROP-212': proposal('PROP-212', 'docs', [rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { verdict: 'changes' }), rec('spec-writer', { extra: ', lane: full' })]),
    });
    const json = await fx.spec('', 'stats', 'PROP-210', 'PROP-211', 'PROP-212', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; minimum: number }[] };
    expect(stats.tickets.map((t) => [t.id, t.minimum])).toEqual([['PROP-210', 3], ['PROP-211', 3], ['PROP-212', 5]]);
    const text = await fx.spec('', 'stats', 'PROP-210', 'PROP-211', 'PROP-212');
    const row = (id: string) => (text.stdout.split('\n').find((l) => l.startsWith(id)) ?? '').trim().split(/\s{2,}/).slice(0, 2);
    expect(row('PROP-210')).toEqual(['PROP-210', '3/3']);
    expect(row('PROP-211')).toEqual(['PROP-211', '3/3']);
  }, 120_000);

  it('PIP-020/S7 a tests-lane proposal that left its lane at the tester has the minimum 5, not the legacy 4', async () => {
    const fx = build('lane-stats-widened', {
      'PROP-219': proposal('PROP-219', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester', { extra: ', lane: full' })]),
    });
    const json = await fx.spec('', 'stats', 'PROP-219', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; stages: number; minimum: number }[] };
    expect(stats.tickets.map((t) => [t.id, t.stages, t.minimum])).toEqual([['PROP-219', 2, 5]]);
    const text = await fx.spec('', 'stats', 'PROP-219');
    const row = (text.stdout.split('\n').find((l) => l.startsWith('PROP-219')) ?? '').trim().split(/\s{2,}/).slice(0, 2);
    expect(row).toEqual(['PROP-219', '2/5']);
  }, 120_000);

  it('PIP-020/S19 A completed short route measures only the stages it needed', async () => {
    const task = proposal('TASK-120', null, [rec('implementer', { extra: ', reviewRequired: false' })]).replace('type: proposal', 'type: task');
    const done = (source: string) => source.replace('status: open', 'status: done');
    const fx = build('lane-stats-short', {
      'PROP-220': done(proposal('PROP-220', 'docs', [
        rec('spec-writer', { extra: ', lane: docs' }), rec('spec-review', { extra: ', uncoveredScenarios: []' }),
      ])),
      'PROP-221': done(proposal('PROP-221', 'tests', [rec('spec-writer', { extra: ', lane: tests' }), rec('tester')])),
      'TASK-120': done(task),
    });
    const ids = ['PROP-220', 'PROP-221', 'TASK-120'];
    const json = await fx.spec('', 'stats', ...ids, '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const stats = JSON.parse(json.stdout) as { tickets: { id: string; minimum: number }[] };
    expect.soft(stats.tickets.map(({ id, minimum }) => [id, minimum])).toEqual([['PROP-220', 2], ['PROP-221', 2], ['TASK-120', 1]]);
    const text = await fx.spec('', 'stats', ...ids);
    expect.soft(text.stdout).toMatch(/^PROP-220\s+2\/2\b/m);
    expect.soft(text.stdout).toMatch(/^PROP-221\s+2\/2\b/m);
    expect.soft(text.stdout).toMatch(/^TASK-120\s+1\/1\b/m);
  }, 120_000);
});
