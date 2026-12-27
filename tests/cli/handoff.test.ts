// PROP-076: an implementer blocked only on tests hands its committed work to the tester (PIP-008/R13,
// R14, R15). Through the CLI in real git repositories: chat-mini's PROP-201 with its earlier stages
// seeded in the ticket file, and a test command that copies a report this file writes.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { expandRole } from '../../src/core/roles';
import { inScopeScenarios } from '../../src/core/report';
import type { Config } from '../../src/core/schemas';
import { REPO, gitFixture, loadFixture, report, ticketOf, tempDir, unlistedTests } from '../helpers';
import { rec, ticketText } from './build-lane-fixture';
import { taskBrief } from './next-waits-fixture';
import { checkJson, commit, config, gitOk, put, quote } from './stage-selection-fixture';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
const worktrees: { fx: Fx; path: string }[] = [];
const scratch = tempDir('spec-handoff-');
afterAll(() => {
  for (const { fx, path } of worktrees) fx.git('worktree', 'remove', '--force', path);
  for (const fx of made) fx.cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

const loaded = loadFixture();
const inScope = new Set(inScopeScenarios(loaded.spec, ticketOf(loaded.tickets, 'PROP-201')));
/** The names a test run holds for PROP-201: one test per in-scope scenario. */
const NAMES = loaded.spec.features.flatMap((f) => f.scenarios.filter((s) => inScope.has(s.id)).map((s) => `${s.id} ${s.title}`));
const results = (failing: string[] = []) =>
  JSON.stringify({
    testResults: [{ assertionResults: NAMES.map((title) => (failing.includes(title) ? { title, status: 'failed', failureMessages: ['AssertionError: expected 200 to be 201'] } : { title, status: 'passed' })) }],
  });

const S3_NAME = NAMES.find((n) => n.startsWith('PRV-001/S3 ')) ?? '';
const SUMMARY = 'Code done; one test is wrong';
const TEST_BLOCKER = { text: 'The test for PRV-001/S3 expects status 200; the scenario says 201', cites: ['PRV-001/S3'], tests: true };
const OTHER_BLOCKER = { text: 'Which name does the new provider take?', cites: ['PRV-001/S3'] };

const line = (role: string, result: string, extra = '', verdict = role === 'spec-review' ? 'approve' : 'null') => `  - { at: "2026-10-28T10:00:00.000Z", role: ${role}, result: ${result}, summary: x, verdict: ${verdict}, assumed: []${extra} }`;
const handoffLine = line('implementer', 'blocked', `, blockers: [{ text: "The test expects 200", cites: [PRV-001/S3], tests: true }]`);
const BEFORE = [line('spec-writer', 'done'), line('spec-review', 'done'), line('tester', 'done')];
/** A fix stage comes next: the reviewer asked for changes and no implementer stage has ended done since (PIP-001/R3). */
const IN_REVIEW_ROUND = [...BEFORE, line('implementer', 'done'),
  line('reviewer', 'done', ', findings: [{ cites: [PRV-001/S3], text: "the reply loses its text", class: C9 }]', 'changes')];
const afterHandoffs = (count: number, before = BEFORE, handoff = handoffLine) => [
  ...before, ...Array.from({ length: count }, () => [handoff, line('tester', 'done', ', passed: false')]).flat(),
];
const blockedReport = (blockers: object[], summary = SUMMARY) => report(`role: implementer\nticket: PROP-201\nresult: blocked\nsummary: ${summary}\nblockers: ${JSON.stringify(blockers)}`);
const testerReport = report('role: tester\nticket: PROP-201\nresult: done\nsummary: Fixed the PRV-001/S3 test\nchanged: [PRV-001/S3]');

let counter = 0;
interface Setup {
  history?: string[];
  checkCommands?: Config['checkCommands'];
  generated?: { globs: string[]; command: string };
  setup?: (dir: string) => void;
  branchLimit?: number;
}
type Staged = Fx & { reportFile: string; marker: string };
/** PROP-201 with `history` seeded, its `role` stage started, and a test run that passes. */
async function atStage(prefix: string, role: string, o: Setup = {}): Promise<Staged> {
  const reportFile = join(scratch, `report-${counter}.json`);
  const marker = join(scratch, `ran-${counter++}.marker`);
  writeFileSync(reportFile, results());
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = `echo ran >> '${marker}' && cp '${reportFile}' "{report}"`;
      if (o.checkCommands) cfg.checkCommands = o.checkCommands;
      if (o.generated) cfg.generated = o.generated;
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
      o.setup?.(dir);
      const file = join(dir, 'tickets/PROP-201.md');
      writeFileSync(file, readFileSync(file, 'utf8').replace(/^history: \[\]$/m, `history:\n${(o.history ?? BEFORE).join('\n')}`));
    },
  });
  made.push(fx);
  if (o.branchLimit !== undefined) {
    gitOk(fx, 'switch', '-qc', 'ticket/PROP-201');
    config(fx.repo, (cfg) => { cfg.maxHandoffs = o.branchLimit; });
    commit(fx, 'PROP-201 spec-writer: Raise the hand-off limit');
    gitOk(fx, 'switch', '-q', 'main');
  }
  const started = await fx.spec('', 'ticket', 'start', 'PROP-201', role);
  expect(started.code, started.stderr).toBe(0);
  return Object.assign(fx, { reportFile, marker });
}
const atImplementer = (prefix: string, o: Setup = {}): Promise<Staged> => atStage(prefix, 'implementer', o);

/** The code the implementer wrote: src/app.ts changed, src/extra.ts new. */
function work(fx: Fx): void {
  appendFileSync(join(fx.repo, 'src/app.ts'), '// code done\n');
  writeFileSync(join(fx.repo, 'src/extra.ts'), 'export const extra = 1;\n');
}

/** What the "<ID> implementer: blocked" stash holds: [tracked changes, new files]. */
function stashHolds(fx: Fx): [string[], string[]] {
  const sha = fx.git('stash', 'list', '--format=%H %gs').stdout.split('\n').find((l) => l.endsWith(': PROP-201 implementer: blocked'))?.split(' ')[0] ?? '';
  expect(sha, 'the stash PROP-201 implementer: blocked').not.toBe('');
  const tracked = fx.git('diff', '--name-only', `${sha}^1`, sha).stdout.trim().split('\n').filter(Boolean).sort();
  const third = fx.git('rev-parse', '--verify', '--quiet', `${sha}^3`);
  const added = third.code === 0 ? fx.git('ls-tree', '-r', '--name-only', `${sha}^3`).stdout.trim().split('\n').filter(Boolean).sort() : [];
  return [tracked, added];
}

const last = (fx: Fx) => fx.ticket('PROP-201')?.history.at(-1) as Record<string, unknown> | undefined;
const committed = (fx: Fx) => fx.git('show', '--name-only', '--format=', 'HEAD').stdout.trim().split('\n').filter(Boolean).sort();
const clean = (fx: Fx) => fx.git('status', '--porcelain', '--untracked-files=all').stdout;
const tscError = (path: string, line = 1) => `${path}(${line},7): error TS2322: Type 'string' is not assignable to type 'number'.`;
const print = (output: string) => `printf '%s\\n' ${quote(output)}`;

describe('PIP-008/S28 An implementer blocked only on tests hands its work to the tester', () => {
  const blocker = { text: 'The test for PRV-001/S4 expects status 200; the scenario says 201', cites: ['PRV-001/S4'], tests: true };
  const atS28 = (prefix: string, count: number, baseLimit?: number, branchLimit?: number) => atImplementer(prefix, {
    history: afterHandoffs(count),
    ...(branchLimit === undefined ? {} : { branchLimit }),
    setup(dir) {
      const feature = join(dir, 'spec/modules/providers/features/PRV-001-stream-a-reply.md');
      writeFileSync(feature, readFileSync(feature, 'utf8').replace('## Rules',
        '### S4: Streams from gemini\nGiven gemini is active\nWhen the provider receives a message\nThen the response has status 201\n\n## Rules'));
      config(dir, (cfg) => { cfg.maxHandoffs = baseLimit; });
    },
  });

  it('PIP-008/S28 An implementer blocked only on tests hands its work to the tester', async () => {
    const fx = await atS28('handoff-s28', 1);
    const questions = fx.ticket('PROP-201')?.questions;
    work(fx);
    const out = await fx.spec(blockedReport([blocker]), 'ticket', 'advance', 'PROP-201');
    expect(out.code, out.stderr).toBe(0);
    expect.soft(out.stdout.trimEnd().split('\n')).toEqual([`PROP-201 implementer: ${SUMMARY}`, 'next: tester', 'hand-off 2 of 4']);
    expect(out.stdout).not.toContain('stash:');
    // The stage's commit holds the code and the ticket file; nothing is left, nothing is stashed.
    expect(committed(fx)).toEqual(['src/app.ts', 'src/extra.ts', 'tickets/PROP-201.md']);
    expect(fx.git('log', '-1', '--format=%s').stdout.trim()).toBe(`PROP-201 implementer: ${SUMMARY}`);
    expect(fx.git('log', '-1', '--format=%B').stdout.trimEnd().endsWith('\n\nSpec-Ticket: PROP-201')).toBe(true);
    expect(clean(fx)).toBe('');
    expect(fx.git('stash', 'list').stdout).toBe('');
    // The ticket: no new question, open, and the record keeps the blocker whole.
    const t = fx.ticket('PROP-201');
    expect(t?.questions).toEqual(questions);
    expect(t).toMatchObject({ status: 'open', stage: null });
    expect(last(fx)).toMatchObject({ role: 'implementer', result: 'blocked' });
    expect(last(fx)?.blockers).toEqual([blocker]);
    // The test command did not run: the tests are known to be wrong.
    expect(existsSync(fx.marker)).toBe(false);
    // The record's blockers are a key of the stage record, not one a newer spec added (lint would warn of it).
    const lint = await fx.spec('', 'lint');
    expect(lint.stdout + lint.stderr).not.toMatch(/history\[\d+\]\.blockers/);
  }, 120_000);

  it('PIP-008/S28 with --format json the Advanced has next tester, status open and no stash', async () => {
    const fx = await atS28('handoff-s28-json', 1);
    work(fx);
    const out = await fx.spec(blockedReport([blocker]), 'ticket', 'advance', 'PROP-201', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({ ticket: 'PROP-201', next: 'tester', status: 'open', problems: [] });
    expect(fx.git('stash', 'list').stdout).toBe('');
  }, 120_000);

  it('PIP-008/S28 a bug hands off the same way', async () => {
    const fx = gitFixture('handoff-s28-bug', {
      setup: (dir) => {
        const file = join(dir, 'tickets/BUG-301.md');
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^history: \[\]$/m, `history:\n${line('tester', 'done')}`));
      },
    });
    made.push(fx);
    expect((await fx.spec('', 'ticket', 'start', 'BUG-301', 'implementer')).code).toBe(0);
    work(fx);
    const msg = report(`role: implementer\nticket: BUG-301\nresult: blocked\nsummary: ${SUMMARY}\nblockers: ${JSON.stringify([{ ...TEST_BLOCKER, cites: ['PRV-002/S3'] }])}`);
    const out = await fx.spec(msg, 'ticket', 'advance', 'BUG-301', '--format', 'json');
    expect(JSON.parse(out.stdout)).toEqual({ ticket: 'BUG-301', next: 'tester', status: 'open', problems: [] });
    expect(fx.git('stash', 'list').stdout).toBe('');
    expect(clean(fx)).toBe('');
  }, 120_000);

  it('PIP-008/S28 a second blocker with no tests mark is recorded as a block: both files stashed, a question each', async () => {
    const fx = await atS28('handoff-s28-mixed', 1);
    work(fx);
    const out = await fx.spec(blockedReport([blocker, OTHER_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout.split('\n').slice(0, 3)).toEqual([`PROP-201 implementer: ${SUMMARY}`, 'status: blocked', 'stash: PROP-201 implementer: blocked']);
    expect(stashHolds(fx)).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(committed(fx)).toEqual(['tickets/PROP-201.md']);
    const t = fx.ticket('PROP-201');
    expect(t?.status).toBe('blocked');
    expect(t?.questions.map((q) => ({ kind: q.kind, raised_by: q.raised_by }))).toEqual([
      { kind: 'blocker', raised_by: 'implementer' },
      { kind: 'blocker', raised_by: 'implementer' },
    ]);
    expect(last(fx)).not.toHaveProperty('blockers');
  }, 120_000);

  it.each([
    { policy: 'omitted base limit', base: undefined, branch: undefined, limit: 4 },
    { policy: 'base limit of two with a branch limit of ten', base: 2, branch: 10, limit: 2 },
  ])('PIP-008/S28 enforces the $policy', async ({ policy, base, branch, limit }) => {
    const allowed = await atS28('handoff-s28-at-limit', limit - 1, base, branch);
    work(allowed);
    const accepted = await allowed.spec(blockedReport([blocker]), 'ticket', 'advance', 'PROP-201');
    expect(accepted.code, accepted.stderr).toBe(0);
    expect.soft(accepted.stdout.trimEnd().split('\n'), policy).toEqual([
      `PROP-201 implementer: ${SUMMARY}`, 'next: tester', `hand-off ${limit} of ${limit}`,
    ]);
    expect.soft(allowed.ticket('PROP-201')?.status).toBe('open');
    expect.soft(allowed.git('stash', 'list').stdout).toBe('');

    const exhausted = await atS28('handoff-s28-over-limit', limit, base, branch);
    work(exhausted);
    const blocked = await exhausted.spec(blockedReport([blocker]), 'ticket', 'advance', 'PROP-201');
    expect(blocked.code, blocked.stderr).toBe(0);
    expect(blocked.stdout.trimEnd().split('\n')).toEqual([
      `PROP-201 implementer: ${SUMMARY}`, 'status: blocked', 'stash: PROP-201 implementer: blocked',
    ]);
    expect(stashHolds(exhausted)).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(committed(exhausted)).toEqual(['tickets/PROP-201.md']);
    expect(clean(exhausted)).toBe('');
    expect(exhausted.ticket('PROP-201')).toMatchObject({
      status: 'blocked',
      questions: [{
        kind: 'blocker',
        raised_by: 'implementer',
        text: `${blocker.text}. Its changes are kept in git stash "PROP-201 implementer: blocked"; the next implementer stage gets them back.`,
        cites: blocker.cites,
      }],
    });
    expect(last(exhausted)).not.toHaveProperty('blockers');
  }, 180_000);

  it('PIP-008/S28 an unmarked blocker alone still stashes, as before', async () => {
    const fx = await atImplementer('handoff-s28-unmarked');
    work(fx);
    const out = await fx.spec(blockedReport([OTHER_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(out.stdout.split('\n').slice(0, 3)).toEqual([`PROP-201 implementer: ${SUMMARY}`, 'status: blocked', 'stash: PROP-201 implementer: blocked']);
    expect(fx.ticket('PROP-201')?.status).toBe('blocked');
    expect(last(fx)).not.toHaveProperty('blockers');
  }, 120_000);
});

describe('PIP-008/S31 A hand-off whose code fails an implementer check is an ordinary block', () => {
  const NOT_HANDED = 'not handed to the tester: ';
  const TESTS_PROBLEM = unlistedTests('tests/PRV-001.test.ts');
  const SOURCE_ERROR = tscError('src/app.ts', 3);
  const CMD = `${print(SOURCE_ERROR)}; exit 1`;

  /** Runs a hand-off report over a tree `mutate` leaves, and checks it was recorded as an ordinary block for `problem`. */
  async function refused(prefix: string, problem: string, mutate: (fx: Fx) => void, o: Setup = {}): Promise<{ fx: Staged; out: { stdout: string } }> {
    const fx = await atImplementer(prefix, o);
    work(fx);
    mutate(fx);
    const out = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout.split('\n').slice(0, 4)).toEqual([`PROP-201 implementer: ${SUMMARY}`, 'status: blocked', `${NOT_HANDED}${problem}`, 'stash: PROP-201 implementer: blocked']);
    const t = fx.ticket('PROP-201');
    expect(t?.status).toBe('blocked');
    const q = t?.questions.at(-1);
    expect(q).toMatchObject({ kind: 'blocker', raised_by: 'implementer' });
    expect(q?.text.endsWith(` Not handed to the tester: ${problem}`)).toBe(true);
    expect(last(fx)).not.toHaveProperty('blockers');
    expect(committed(fx)).toEqual(['tickets/PROP-201.md']);
    expect(clean(fx)).toBe('');
    return { fx, out };
  }

  it('PIP-008/S31 a changed test file the report does not list is refused, and the stash holds it with the code', async () => {
    const { fx } = await refused('handoff-s31-tests', TESTS_PROBLEM, (f) => {
      appendFileSync(join(f.repo, 'tests/PRV-001.test.ts'), '// fixed by the implementer\n');
    });
    expect(stashHolds(fx)).toEqual([['src/app.ts', 'tests/PRV-001.test.ts'], ['src/extra.ts']]);
  }, 120_000);

  it('PIP-008/S31 A hand-off whose code fails an implementer check is an ordinary block (source diagnostic)', async () => {
    const { fx } = await refused('handoff-s31-command', `${CMD} fails (exit 1): ${SOURCE_ERROR}`, () => undefined, { checkCommands: [CMD] });
    expect(stashHolds(fx)).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(existsSync(fx.marker)).toBe(false);
  }, 120_000);

  it('PIP-008/S31 stale generated outputs refuse a hand-off before the check commands', async () => {
    const command = 'cp src/app.ts bundle.txt';
    const { fx } = await refused('handoff-s31-generated', `generated files are stale: bundle.txt; run ${command}`, () => undefined, {
      checkCommands: ['touch .git/handoff-gate-ran'],
      generated: { globs: ['bundle.txt'], command },
    });
    expect(stashHolds(fx)).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(existsSync(join(fx.repo, '.git/handoff-gate-ran'))).toBe(false);
  }, 120_000);

  it('PIP-008/S31 a SPEC-STUB line the branch added, left in src/app.ts, is refused', async () => {
    const { fx } = await refused('handoff-s31-stub', 'SPEC-STUB is still in src/app.ts; replace every stub with the real code', (f) => {
      appendFileSync(join(f.repo, 'src/app.ts'), "// SPEC-STUB PROP-201: throw new Error('not yet')\n");
    });
    expect(stashHolds(fx)).toEqual([['src/app.ts'], ['src/extra.ts']]);
  }, 120_000);

  it('INV-003 a hand-off over spec files is refused, not committed', async () => {
    const { fx } = await refused('handoff-s31-spec', 'the implementer never changes spec files; revert spec/core/overview.md', (f) => {
      appendFileSync(join(f.repo, 'spec/core/overview.md'), '\nAn edit the implementer may not make.\n');
    });
    expect(stashHolds(fx)).toEqual([['spec/core/overview.md', 'src/app.ts'], ['src/extra.ts']]);
  }, 120_000);

  it('INV-003 a hand-off over a protected file is refused, with the protected-file problem among its problems', async () => {
    const fx = await atImplementer('handoff-s31-protected');
    work(fx);
    appendFileSync(join(fx.repo, 'tests/SET-002.test.ts'), '// forged\n');
    const out = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(out.code, out.stderr).toBe(0);
    const lines = out.stdout.split('\n');
    expect(lines.slice(0, 2)).toEqual([`PROP-201 implementer: ${SUMMARY}`, 'status: blocked']);
    expect(lines[2]?.startsWith(NOT_HANDED)).toBe(true);
    expect(lines[2]).toContain('protected files may not change: revert tests/SET-002.test.ts');
    expect(lines[3]).toBe('stash: PROP-201 implementer: blocked');
    expect(committed(fx)).toEqual(['tickets/PROP-201.md']);
    expect(last(fx)).not.toHaveProperty('blockers');
  }, 120_000);
});

describe('PIP-008/S29 The tester after a hand-off records whether the tests pass', () => {
  /** A hand-off recorded, then the tester stage started on the committed code, with a tests change of its own. */
  async function atTester(prefix: string, o: Setup = {}): Promise<Staged> {
    const fx = await atImplementer(prefix, o);
    work(fx);
    const handed = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(handed.stdout.split('\n')[1], handed.stderr).toBe('next: tester');
    const started = await fx.spec('', 'ticket', 'start', 'PROP-201', 'tester');
    expect(started.code, started.stderr).toBe(0);
    // The tester starts on a tree with no change but the ticket file, and no stash to restore (PIP-002/S19, S20).
    expect(clean(fx).split('\n').filter((l) => l !== '' && !l.includes('tickets/'))).toEqual([]);
    expect(fx.git('stash', 'list').stdout).toBe('');
    appendFileSync(join(fx.repo, 'tests/PRV-001.test.ts'), '// the corrected test\n');
    return fx;
  }
  const advance = async (fx: Fx) => {
    const out = await fx.spec(testerReport, 'ticket', 'advance', 'PROP-201');
    expect(out.code, out.stderr).toBe(0);
    return out;
  };

  it('PIP-008/S29 a passing tester hand-off on a two-feature change goes to review', async () => {
    const fx = await atTester('handoff-s29-pass');
    const out = await advance(fx);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual([`PROP-201 tester: Fixed the PRV-001/S3 test`, 'next: reviewer']);
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done', passed: true });
    // The test command ran for this stage.
    expect(existsSync(fx.marker)).toBe(true);
    const lint = await fx.spec('', 'lint');
    expect(lint.stdout + lint.stderr).not.toMatch(/history\[\d+\]\.(blockers|passed)/);
  }, 180_000);

  it('PIP-008/S29 a failing test gives passed false and the implementer next', async () => {
    const fx = await atTester('handoff-s29-fail');
    writeFileSync(fx.reportFile, results([S3_NAME]));
    const out = await advance(fx);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual([`PROP-201 tester: Fixed the PRV-001/S3 test`, 'next: implementer']);
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done', passed: false });
  }, 180_000);

  it('PIP-008/S29 every test passing but a check command exiting 1 gives passed false', async () => {
    const flag = join(scratch, 'fail-checks.flag');
    const calls = join(scratch, 'handoff-command-calls');
    const cmd = `if [ -f '${flag}' ]; then echo checked >> '${calls}'; echo 'src/app.ts:3 type error'; exit 1; fi`;
    const fx = await atTester('handoff-s29-command', { checkCommands: [cmd] });
    writeFileSync(flag, 'now');
    const out = await advance(fx);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual([`PROP-201 tester: Fixed the PRV-001/S3 test`, 'next: implementer']);
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done', passed: false });
    expect(readFileSync(calls, 'utf8')).toBe('checked\n');
  }, 180_000);

  it('PIP-008/S29 every test passing but a SPEC-STUB line the branch added still in src/app.ts gives passed false', async () => {
    const fx = await atTester('handoff-s29-stub');
    appendFileSync(join(fx.repo, 'src/app.ts'), "// SPEC-STUB PROP-201: throw new Error('not yet')\n");
    const out = await advance(fx);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual([`PROP-201 tester: Fixed the PRV-001/S3 test`, 'next: implementer']);
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done', passed: false });
  }, 180_000);

  it('PIP-008/S29 every check passing after a hand-off that a fix stage made gives passed false', async () => {
    const fx = await atTester('handoff-s29-fix', { history: IN_REVIEW_ROUND });
    const out = await advance(fx);
    expect(out.stdout.split('\n').slice(0, 2)).toEqual([`PROP-201 tester: Fixed the PRV-001/S3 test`, 'next: implementer']);
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done', passed: false });
    expect(existsSync(fx.marker)).toBe(true);
  }, 180_000);

  it('PIP-008/S29 a tester stage that does not follow a hand-off records no passed', async () => {
    // The last implementer stage is done, and a person sent the ticket back to the tester.
    const fx = await atStage('handoff-s29-none', 'tester', { history: [...BEFORE, line('implementer', 'done'), line('tester', 'reopened')] });
    appendFileSync(join(fx.repo, 'tests/PRV-001.test.ts'), '// a stronger test\n');
    const out = await advance(fx);
    expect(out.stdout.split('\n')[1]).toBe('next: implementer');
    expect(last(fx)).toMatchObject({ role: 'tester', result: 'done' });
    expect(last(fx)).not.toHaveProperty('passed');
  }, 120_000);
});

const PROVIDER_TEST = 'tests/provider.test.ts';
const PROVIDER_FIXTURE = 'fixtures/provider.ts';
const PROVIDER_HARNESS = 'models/provider.explore.ts';
const VERIFY_A = 'npm run --silent verify-a';
const VERIFY_B = 'npm run --silent verify-b';

function stylish(files: string[], severity: 'error' | 'warning' = 'error', count = files.length): string {
  const rows = files.map((file) => `${file}\n  2:7  ${severity}  'status' is assigned a value but never used  @typescript-eslint/no-unused-vars`);
  const errors = severity === 'error' ? count : 0;
  const warnings = severity === 'warning' ? count : 0;
  return `\n${rows.join('\n\n')}\n\n✖ ${count} problems (${errors} errors, ${warnings} warnings)\n`;
}

function failWith(stdout: string, stderr?: string): string {
  return [print(stdout), ...(stderr === undefined ? [] : [print(stderr) + ' >&2']), 'exit 1', ''].join('\n');
}

interface DiagnosticChecks {
  lint?: (dir: string) => string;
  types?: (dir: string) => string;
  nonSilent?: boolean;
  linkedTest?: boolean;
  commands?: Config['checkCommands'];
  setup?: Setup['setup'];
  history?: string[];
}

async function atDiagnosticHandoff(prefix: string, options: DiagnosticChecks = {}) {
  const log = join(scratch, `checks-${counter}.log`);
  const fx = await atImplementer(prefix, {
    ...(options.history ? { history: options.history } : {}),
    checkCommands: options.commands ?? [
      options.nonSilent ? 'npm run verify-a' : VERIFY_A,
      { command: options.nonSilent ? 'npm run verify-b' : VERIFY_B, stages: 'all' },
    ],
    setup(dir) {
      config(dir, (cfg) => { cfg.testGlobs = ['tests/**', 'fixtures/**', 'models/**/*.explore.ts']; });
      if (options.linkedTest) symlinkSync('../src/app.ts', join(dir, PROVIDER_TEST));
      else put(dir, PROVIDER_TEST, 'export {};\n');
      put(dir, PROVIDER_FIXTURE, 'export {};\n');
      put(dir, PROVIDER_HARNESS, 'export {};\n');
      put(dir, 'package.json', JSON.stringify({
        name: 'chat-mini', version: '1.0.0',
        scripts: { 'verify-a': 'sh verify-a.sh', 'verify-b': 'sh verify-b.sh' },
      }));
      put(dir, 'verify-a.sh', `${print('verify-a')} >> ${quote(log)}\n${options.lint?.(dir) ?? failWith(stylish([PROVIDER_TEST, PROVIDER_FIXTURE]))}`);
      put(dir, 'verify-b.sh', `${print('verify-b')} >> ${quote(log)}\n${options.types?.(dir) ?? failWith(tscError(PROVIDER_HARNESS))}`);
      options.setup?.(dir);
    },
  });
  work(fx);
  return { fx, log };
}

it('PIP-057/S1 File diagnostics the tester can fix allow a hand-off', async () => {
  const continuation = `${PROVIDER_HARNESS}(1,7): error TS2322: Type '{ status: string; }' is not assignable to type '{ status: number; }'.\n`
    + "  Types of property 'status' are incompatible.\n    Type 'string' is not assignable to type 'number'.";
  const variants: [string, DiagnosticChecks][] = [
    ['relative paths and a continuation', { types: () => failWith(continuation) }],
    ['absolute paths', {
      lint: (dir) => failWith(stylish([join(dir, PROVIDER_TEST), join(dir, PROVIDER_FIXTURE)])),
      types: (dir) => failWith(tscError(join(dir, PROVIDER_HARNESS))),
    }],
    ['only typecheck fails', { lint: () => 'exit 0\n' }],
    ['only lint fails', { types: () => 'exit 0\n' }],
    ['warning limit', {
      lint: () => failWith(stylish([PROVIDER_TEST, PROVIDER_FIXTURE], 'warning'), 'ESLint found too many warnings (maximum: 0).'),
    }],
    ['summary count mismatch', { lint: () => failWith(stylish([PROVIDER_TEST, PROVIDER_FIXTURE], 'error', 4)) }],
    ['npm script banners', { nonSilent: true }],
    ['tester-owned symlink to code', {
      linkedTest: true, lint: () => 'exit 0\n', types: () => failWith(tscError(PROVIDER_TEST)),
    }],
  ];
  for (const [label, options] of variants) {
    const { fx, log } = await atDiagnosticHandoff('handoff-file-checks', options);
    const questions = fx.ticket('PROP-201')?.questions;
    const out = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201', '--format', 'json');
    expect(out.code, `${label}: ${out.stderr}`).toBe(0);
    const outcome: unknown = JSON.parse(out.stdout);
    expect.soft(outcome, label).toEqual({ ticket: 'PROP-201', next: 'tester', status: 'open', problems: [] });
    expect(readFileSync(log, 'utf8'), label).toBe('verify-a\nverify-b\n');
    expect(existsSync(fx.marker), label).toBe(false);
    if (fx.ticket('PROP-201')?.status !== 'open') continue;
    expect(committed(fx), label).toEqual(['src/app.ts', 'src/extra.ts', 'tickets/PROP-201.md']);
    expect(clean(fx), label).toBe('');
    expect(fx.git('stash', 'list').stdout, label).toBe('');
    expect(fx.ticket('PROP-201')?.questions, label).toEqual(questions);
    expect(last(fx), label).toMatchObject({ role: 'implementer', result: 'blocked', blockers: [TEST_BLOCKER] });
  }
}, 180_000);

it('PIP-057/S2 A failing check must account for every error in a tester-owned file', async () => {
  const fiveErrors = Array.from({ length: 5 }, (_, i) => tscError(PROVIDER_HARNESS, i + 1)).join('\n');
  const prettyError = `\x1b[96m${PROVIDER_HARNESS}\x1b[0m:\x1b[93m1\x1b[0m:\x1b[93m7\x1b[0m - \x1b[91merror\x1b[0m\x1b[90m TS2322: \x1b[0mType 'string' is not assignable to type 'number'.`;
  const interrupted = `${print(tscError(PROVIDER_HARNESS))}; kill -TERM $$`;
  const variants: { label: string; checks: DiagnosticChecks; refusing?: string; branchWidens?: boolean }[] = [
    { label: 'a source diagnostic past the fifth line', checks: { types: () => failWith(fiveErrors, tscError('src/app.ts')) } },
    { label: 'unattributed output before a diagnostic', checks: { types: () => failWith(`Cannot open project for ${PROVIDER_TEST}\n${fiveErrors}`) } },
    { label: 'tsc pretty output', checks: { types: () => failWith(`${fiveErrors}\n${prettyError}`) } },
    { label: 'no diagnostic', checks: { types: () => failWith('') } },
    { label: 'missing tester file', checks: { types: () => failWith(tscError('tests/missing.test.ts')) } },
    { label: 'interrupted check', checks: { commands: [interrupted] }, refusing: interrupted },
    { label: 'only the ticket lets the tester edit the source', checks: { types: () => failWith(fiveErrors, tscError('src/app.ts')) }, branchWidens: true },
    { label: 'spec-owned model harness', checks: {
      setup(dir) { config(dir, (cfg) => { cfg.specGlobs = [PROVIDER_HARNESS]; }); },
    } },
    { label: 'protected test', checks: {
      types: () => failWith(tscError(PROVIDER_TEST)),
      setup(dir) { config(dir, (cfg) => { cfg.protectedGlobs = [PROVIDER_TEST]; }); },
    } },
    ...(['protocol', 'intent'] as const).map((stages) => ({
      label: `${stages} check names a tester-owned file`,
      checks: {
        commands: [{ command: VERIFY_B, stages, protocolGlobs: ['src/**'] }],
        types: () => failWith(tscError(PROVIDER_TEST)),
      },
    })),
  ];
  for (const { label, checks, refusing = VERIFY_B, branchWidens } of variants) {
    const { fx } = await atDiagnosticHandoff('handoff-refusing-check', checks);
    if (branchWidens) {
      config(fx.repo, (cfg) => { cfg.testGlobs = ['tests/**', 'fixtures/**', 'models/**/*.explore.ts', 'src/app.ts']; });
      gitOk(fx, 'add', '--', 'spec/config.json');
      gitOk(fx, 'commit', '-qm', 'Widen tester ownership on the ticket branch');
    }
    const out = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(out.code, `${label}: ${out.stderr}`).toBe(0);
    const lines = out.stdout.trimEnd().split('\n');
    expect(lines[0], label).toBe(`PROP-201 implementer: ${SUMMARY}`);
    expect(lines[1], label).toBe('status: blocked');
    expect(lines[2], label).toMatch(/^not handed to the tester: /);
    expect(lines[2], label).toContain(`${refusing} fails (exit `);
    expect(lines[3], label).toBe('stash: PROP-201 implementer: blocked');
    expect(stashHolds(fx), label).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(committed(fx), label).toEqual(['tickets/PROP-201.md']);
    const ticket = fx.ticket('PROP-201');
    expect(ticket?.status, label).toBe('blocked');
    expect(ticket?.questions.at(-1), label).toMatchObject({ kind: 'blocker', raised_by: 'implementer' });
    expect(ticket?.questions.at(-1)?.text, label).toContain(`${refusing} fails (exit `);
    expect(last(fx), label).not.toHaveProperty('blockers');
    expect(existsSync(fx.marker), label).toBe(false);
  }
}, 180_000);

it('PIP-057/S3 The tester checks its repair with the code from the hand-off', async () => {
  function checkHarness(oldLine: string, newLine: string, failure: string): (dir: string) => string {
    return () => `if grep -Fq "providerStatus(): string" src/app.ts; then
  grep -Fq ${quote(newLine)} ${PROVIDER_HARNESS} && exit 0
else
  grep -Fq ${quote(oldLine)} ${PROVIDER_HARNESS} && exit 0
fi
${failWith(failure)}`;
  }
  const oldLint = 'providerStatus().toFixed(0)';
  const newLint = 'providerStatus().toUpperCase()';
  const oldType = 'const status: number = providerStatus();';
  const newType = 'const status: string = providerStatus();';
  const harness = (lint: string, type: string) => `import { providerStatus } from '../src/app';\nexport ${type}\nexport const label = ${lint};\n`;
  // With only the full command, a refusing check skips it. With changed-path selection the tester's
  // selected run is still due and only its full inventory is skipped (PIP-037/R1, PIP-026/R4).
  // After a hand-off of a fix stage, the reviewer's changes still await a done implementer stage.
  for (const { selection, fix } of [{ selection: false, fix: false }, { selection: true, fix: false }, { selection: false, fix: true }]) {
    const selectedReport = join(scratch, `selected-report-${counter}.json`);
    const selectedMarker = join(scratch, `selected-ran-${counter}.marker`);
    writeFileSync(selectedReport, results());
    const { fx } = await atDiagnosticHandoff('handoff-repaired-harness', {
      ...(fix ? { history: IN_REVIEW_ROUND } : {}),
      lint: checkHarness(oldLint, newLint, `\n${PROVIDER_HARNESS}\n  3:36  error  Unsafe call of a type that could not be resolved  @typescript-eslint/no-unsafe-call\n\n✖ 1 problem (1 error, 0 warnings)\n`),
      types: checkHarness(oldType, newType, tscError(PROVIDER_HARNESS, 2)),
      setup(dir) {
        appendFileSync(join(dir, 'src/app.ts'), 'export function providerStatus(): number { return 200; }\n');
        put(dir, PROVIDER_HARNESS, harness(oldLint, oldType));
        if (selection) config(dir, (cfg) => { cfg.stageTestCommand = `echo ran >> ${quote(selectedMarker)} && cp ${quote(selectedReport)} {report}`; });
      },
    });
    const label = (selection ? 'changed-path selection' : 'full command only') + (fix ? ' after a fix stage' : '');
    const app = join(fx.repo, 'src/app.ts');
    writeFileSync(app, readFileSync(app, 'utf8').replace('providerStatus(): number { return 200; }', "providerStatus(): string { return 'created'; }"));
    const handed = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    expect(handed.code, handed.stderr).toBe(0);
    expect(handed.stdout.split('\n')[1], handed.stdout).toBe('next: tester');
    expect(existsSync(fx.marker)).toBe(false);
    const started = await fx.spec('', 'ticket', 'start', 'PROP-201', 'tester');
    expect(started.code, started.stderr).toBe(0);
    rmSync(selectedMarker, { force: true });

    for (const { lint, type, command } of [
      { lint: oldLint, type: newType, command: VERIFY_A },
      { lint: newLint, type: oldType, command: VERIFY_B },
    ]) {
      put(fx.repo, PROVIDER_HARNESS, harness(lint, type));
      const checked = await fx.spec(testerReport, 'check-report', 'tester', 'PROP-201', '--format', 'json');
      expect(checked.code, checked.stdout + checked.stderr).toBe(1);
      const result = checkJson(checked);
      expect(result.ok).toBe(false);
      const refusing = result.problems.filter((problem) => problem.startsWith(`${command} fails`));
      expect(refusing).toContainEqual(expect.stringContaining(PROVIDER_HARNESS));
      const notice = selection ? ' (full tests did not run because this check failed)' : ' (tests did not run because this check failed)';
      expect.soft((refusing.at(0) ?? '').endsWith(notice), `${label}: ${refusing.at(0) ?? ''} ends with${notice}`).toBe(true);
      expect.soft(existsSync(fx.marker), `${label}: the full run is skipped`).toBe(false);
      expect.soft(existsSync(selectedMarker), `${label}: the selected run is still due`).toBe(selection);
      rmSync(fx.marker, { force: true });
      rmSync(selectedMarker, { force: true });
    }

    put(fx.repo, PROVIDER_HARNESS, harness(newLint, newType));
    const checked = await fx.spec(testerReport, 'check-report', 'tester', 'PROP-201', '--format', 'json');
    expect(checked.code, checked.stdout + checked.stderr).toBe(0);
    expect(checkJson(checked).ok).toBe(true);
    const advanced = await fx.spec(testerReport, 'ticket', 'advance', 'PROP-201');
    expect(advanced.code, advanced.stdout + advanced.stderr).toBe(0);
    expect(last(fx), label).toMatchObject({ role: 'tester', result: 'done', passed: !fix });
    if (fix) expect(advanced.stdout.split('\n')[1]).toBe('next: implementer');
    expect(existsSync(fx.marker)).toBe(true);
    expect(existsSync(selectedMarker), label).toBe(selection);
  }
}, 360_000);

it('PIP-057/S4 Dart and Flutter analyze diagnostics are judged by their own path', async () => {
  const bin = join(scratch, 'analyzers');
  const log = join(scratch, 'analyzer-calls.log');
  mkdirSync(bin);
  vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`);
  onTestFinished(() => { vi.unstubAllEnvs(); });

  // Output as the analyzers print it when piped: flutter pads its first line and sums up on stderr.
  const flutter = (...rows: string[]) => ['Analyzing app...'.padEnd(64), '', ...rows, ''];
  const dart = (...rows: string[]) => ['Analyzing app...', '', ...rows, ''];
  const testError = "  error • The function 'two' isn't defined • test/a_test.dart:5:3 • undefined_function";
  const testOverride = "  error - test/a_test.dart:5:8 - 'B.go' isn't a valid override of 'A.go'. - invalid_override";
  interface Analysis { label: string; command: string; status: number; stdout: string[]; stderr?: string }
  const flutterRun = (label: string, stdout: string[], count = '1 issue found.'): Analysis => (
    { label, command: 'flutter analyze --no-pub', status: 1, stdout, stderr: `${count} (ran in 0.3s)` });
  const dartRun = (label: string, rows: string[], count = '1 issue found.'): Analysis => (
    { label, command: 'dart analyze', status: 3, stdout: [...dart(...rows), count] });

  const accepted = [
    flutterRun('flutter analyze, one error', flutter(testError)),
    flutterRun('flutter analyze, a warning and an info', flutter(
      "warning • The value of the local variable 's' isn't used • test/a_test.dart:5:9 • unused_local_variable",
      '   info • Unnecessary use of double quotes • test/a_test.dart:5:13 • prefer_single_quotes',
    ), '2 issues found.'),
    dartRun('dart analyze, a context line naming lib', [testOverride, '           - The member being overridden at lib/a.dart:4:8.']),
    dartRun('dart analyze, every severity', [
      "  error - test/a_test.dart:6:7 - Undefined name 'two'. Try correcting the name to one that is defined, or defining the name. - undefined_identifier",
      "warning - test/a_test.dart:7:7 - The value of the local variable 's' isn't used. Try removing the variable or using it. - unused_local_variable",
      '   info - test/a_test.dart:8:11 - Unnecessary use of double quotes. Try using single quotes unless the string contains single quotes. - prefer_single_quotes',
    ], '3 issues found.'),
  ];
  const refused: Analysis[] = [
    flutterRun('flutter: an info in lib whose message quotes a test diagnostic', flutter(testError,
      '   info • Moved • test/a_test.dart:5:3 • see • lib/a.dart:1:5 • prefer_single_quotes'), '2 issues found.'),
    dartRun('dart: a warning in lib whose message quotes a test diagnostic', [testOverride,
      'warning - lib/a.dart:1:5 - Moved - test/a_test.dart:5:3 - see - unused_element'], '2 issues found.'),
    flutterRun('flutter: a path that names no file', flutter(testError,
      "  error • Undefined name 'two' • a_test.dart:6:7 • undefined_identifier"), '2 issues found.'),
    dartRun('dart: a path that names no file', [testOverride,
      "  error - a_test.dart:6:7 - Undefined name 'two'. Try correcting the name to one that is defined, or defining the name. - undefined_identifier"], '2 issues found.'),
    { ...flutterRun('a pub get line', ['Resolving dependencies...', ...flutter(testError)]), command: 'flutter analyze' },
    flutterRun('no diagnostic', flutter()),
  ];

  const handOff = async ({ command, status, stdout, stderr }: Analysis) => {
    const script = [
      '#!/bin/sh',
      `echo "\${0##*/} $*" >> ${quote(log)}`,
      '[ "$*" = "pub get" ] && exit 0',
      print(stdout.join('\n')),
      ...(stderr === undefined ? [] : [`${print(stderr)} >&2`]),
      `exit ${status}`,
      '',
    ].join('\n');
    for (const tool of ['flutter', 'dart']) writeFileSync(join(bin, tool), script, { mode: 0o755 });
    rmSync(log, { force: true });
    const fx = await atImplementer('handoff-analyzers', {
      checkCommands: ['flutter pub get', command],
      setup(dir) {
        config(dir, (cfg) => { cfg.testGlobs = ['test/**']; });
        put(dir, 'test/a_test.dart', 'void main() {}\n');
        put(dir, 'lib/a.dart', 'int one() => 1;\n');
      },
    });
    work(fx);
    const questions = fx.ticket('PROP-201')?.questions;
    const out = await fx.spec(blockedReport([TEST_BLOCKER]), 'ticket', 'advance', 'PROP-201');
    return { fx, out, questions };
  };

  for (const analysis of accepted) {
    const { label, command } = analysis;
    const { fx, out, questions } = await handOff(analysis);
    expect(out.code, `${label}: ${out.stderr}`).toBe(0);
    expect.soft(out.stdout.split('\n')[1], `${label}: ${out.stdout}`).toBe('next: tester');
    expect(readFileSync(log, 'utf8'), label).toBe(`flutter pub get\n${command}\n`);
    expect(existsSync(fx.marker), label).toBe(false);
    if (fx.ticket('PROP-201')?.status !== 'open') continue;
    expect(committed(fx), label).toEqual(['src/app.ts', 'src/extra.ts', 'tickets/PROP-201.md']);
    expect(clean(fx), label).toBe('');
    expect(fx.git('stash', 'list').stdout, label).toBe('');
    expect(fx.ticket('PROP-201')?.questions, label).toEqual(questions);
    expect(last(fx), label).toMatchObject({ role: 'implementer', result: 'blocked', blockers: [TEST_BLOCKER] });
  }

  for (const analysis of refused) {
    const { label, command, status } = analysis;
    const { fx, out } = await handOff(analysis);
    expect(out.code, `${label}: ${out.stderr}`).toBe(0);
    const lines = out.stdout.trimEnd().split('\n');
    expect.soft(lines[1], `${label}: ${out.stdout}`).toBe('status: blocked');
    if (fx.ticket('PROP-201')?.status !== 'blocked') continue;
    const problem = `${command} fails (exit ${status}): `;
    expect(lines[2], label).toContain(`not handed to the tester: ${problem}`);
    expect(stashHolds(fx), label).toEqual([['src/app.ts'], ['src/extra.ts']]);
    expect(committed(fx), label).toEqual(['tickets/PROP-201.md']);
    expect(fx.ticket('PROP-201')?.questions.at(-1)?.text, label).toContain(problem);
    expect(last(fx), label).not.toHaveProperty('blockers');
    expect(existsSync(fx.marker), label).toBe(false);
  }
}, 180_000);

describe('Hand-off role prompts', () => {
  type Entry = { role: string; worktree: string; task: string };
  const handoffOpening = 'When your code is done and the remaining fixes belong to the tester';
  const handoffInstructions = [
    `${handoffOpening}, report blocked with each such blocker marked \`tests: true\`.`,
    'Cite the affected scenario and name the wrong assertion or the file and diagnostic.',
    'Lint and typecheck failures qualify when every diagnostic from the failed check is in a tester-owned file (PIP-057/R1) and the other hand-off checks pass (PIP-008/R13).',
    'commits your code for an eligible hand-off.',
    'the configured limit (default four)',
    'After that limit, a tests-only block is stashed for a person.',
  ];
  const blockerComment = '# tests: true only when a tester stage exists, the code is done and the remaining fixes belong to the tester';
  const buildApproved = [rec('spec-writer', { extra: ', lane: build' }), rec('spec-review')];

  async function task(id: string, history: string[], role: 'implementer' | 'tester') {
    const fx = gitFixture(`handoff-s30-${id.toLowerCase()}-${role}`, {
      setup: (dir) => {
        config(dir, (cfg) => { delete cfg.maxHandoffs; });
        const shared = readFileSync(join(REPO, 'roles/_shared.md'), 'utf8');
        for (const role of ['implementer', 'tester']) {
          const prompt = expandRole(readFileSync(join(REPO, `roles/${role}.md`), 'utf8'), shared);
          if (prompt === null) throw new Error(`roles/${role}.md does not expand`);
          writeFileSync(join(dir, `spec/roles/${role}.md`), prompt);
        }
        const source = id === 'BUG-201' ? 'BUG-301' : id;
        const ticket = id === 'PROP-215'
          ? ticketText(id, 'build', history)
          : readFileSync(join(dir, `tickets/${source}.md`), 'utf8')
            .replace(`id: ${source}`, `id: ${id}`)
            .replace(/^history: \[\]$/m, history.length === 0 ? 'history: []' : `history:\n${history.join('\n')}`);
        put(dir, `tickets/${id}.md`, ticket);
      },
    });
    made.push(fx);
    const brief = await fx.spec('', 'brief', role, id);
    expect(brief.code, brief.stderr).toBe(0);
    const out = await fx.spec('', 'next', id, '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    const entry = JSON.parse(out.stdout) as Entry;
    worktrees.push({ fx, path: entry.worktree });
    expect(entry.role, id).toBe(role);
    return { entry, brief: brief.stdout };
  }
  const prose = (entry: Entry) => (entry.task.split('\n## Working folder\n')[0] ?? '').split('```report')[0] ?? '';
  const blockerExample = (text: string) => {
    const form = /```report\n([\s\S]*?)\n```/.exec(text)?.[1] ?? '';
    return /^blockers:.*$/m.exec(form)?.[0] ?? '';
  };

  it("PIP-008/S30 The implementer's and tester's prompts say how to hand off a test fix", async () => {
    const cases = [
      { id: 'PROP-201', history: afterHandoffs(1), progress: 'Tests-only hand-off 2 of 4' },
      { id: 'PROP-201', history: afterHandoffs(4), progress: '0 hand-offs remaining' },
      ...[1, 4].map((used) => ({
        id: 'BUG-201', history: afterHandoffs(used, [line('tester', 'done')], handoffLine.replace('PRV-001/S3', 'PRV-002/S3')),
        progress: used === 1 ? 'Tests-only hand-off 2 of 4' : '0 hand-offs remaining',
      })),
      { id: 'TASK-101', history: [], progress: null },
      { id: 'PROP-215', history: buildApproved, progress: null },
      {
        id: 'PROP-215', history: [...buildApproved, rec('implementer', { extra: ', lane: full' }), rec('tester', { extra: ', passed: false' })],
        progress: 'Tests-only hand-off 1 of 4',
      },
    ];
    for (const { id, history, progress } of cases) {
      const { entry, brief } = await task(id, history, 'implementer');
      const label = `${id} (${progress ?? 'no tester stage'})`;
      for (const [where, text] of [['direct', brief], ['inlined', taskBrief(entry.task) ?? '']] as const) {
        expect(text, `${label} ${where} brief`).toContain('## Ticket');
        const lines = text.split('\n').filter((line) => line.startsWith('Tests-only hand-off') || line === '0 hand-offs remaining');
        expect.soft(lines, `${label} ${where} brief progress`).toEqual(progress === null ? [] : [progress]);
      }

      const instructions = prose(entry);
      const blocker = blockerExample(entry.task);
      expect(instructions, label).toContain('You are the implementer.');
      if (id === 'PROP-201' && history.length === BEFORE.length + 2) {
        expect(instructions, label).toContain('The tests belong to the tester: never change a test file.');
        expect(instructions, label).toContain('Never change spec files.');
        expect(instructions, label).toContain('The tester may have left stubs marked `SPEC-STUB` so its tests compile. Replace each one with the real code; none may be left when you finish.');
      }
      expect(blocker, `${label} report blocker example`).toContain('blocked only:');
      const testsField = /\{[^}]*\btests:\s*true\b[^}]*\}/;
      if (progress === null) {
        const remaining = [handoffOpening, ...handoffInstructions.slice(1)].filter((text) => instructions.includes(text));
        expect.soft(remaining, `${label} remaining hand-off instructions`).toEqual([]);
        expect.soft(blocker, `${label} report blocker field`).not.toMatch(testsField);
        expect.soft(blocker, `${label} report blocker comment`).not.toMatch(/#\s*tests:\s*true\b/);
      } else {
        const paragraph = instructions.split('\n').find((line) => line.startsWith(`- ${handoffOpening}`)) ?? '';
        for (const text of handoffInstructions) expect.soft(paragraph, `${label} hand-off paragraph`).toContain(text);
        expect.soft(blocker, `${label} report blocker field`).toMatch(testsField);
        expect.soft(blocker, `${label} report blocker comment`).toContain(blockerComment);
      }
      if (id === 'PROP-215' && progress === null) {
        expect.soft(instructions, label).toContain('no blocker is marked `tests: true`, since you fix your own tests');
      }
    }
    const shared = readFileSync(join(REPO, 'roles/_shared.md'), 'utf8');
    const shipped = expandRole(readFileSync(join(REPO, 'roles/implementer.md'), 'utf8'), shared);
    expect.soft(blockerExample(shipped ?? ''), 'shipped report blocker comment').toContain(blockerComment);
    const installed = readFileSync(join(REPO, 'spec/roles/implementer.md'), 'utf8');
    expect.soft(blockerExample(installed), 'installed report blocker comment').toContain(blockerComment);

    const { entry: tester } = await task('PROP-201', [...BEFORE, handoffLine], 'tester');
    expect(tester.task).toContain('You are the tester.');
    const text = prose(tester);
    expect(text).toContain("## Implementer's test blockers");
    expect(text).toMatch(/(?:code|work)[^.\n]*committed[^.\n]*branch/i);
    expect(text).toContain('Run the cited tests and fix the cited test defects or diagnostics in tester-owned files against that code.');
    expect(text).toContain('If a cited test agrees with the spec and the code is wrong, leave it failing and report `result: done`;');
    expect.soft(text.includes('the configured limit (default four)'), 'tester prompt describes the limit').toBe(true);
  }, 120_000);
});
