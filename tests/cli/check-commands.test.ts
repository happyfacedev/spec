// PIP-006/R7: check-report runs format.Config.checkCommands for a done tester or implementer stage.
// Each test builds a throwaway copy of chat-mini whose config holds the commands under test, and
// whose test command copies a report this file writes (as in test-names.test.ts).
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ReportCheck } from '../../src/core/report';
import type { Config } from '../../src/core/schemas';
import { loadReportRefusals } from '../../src/io/report-store';
import { snapshotTree, treeKey } from '../../src/io/test-run-store';
import { REPO, gitFixture, report, tempDir, unlistedTests, validSpecWriterChecklist, validTesterMutations } from '../helpers';
import { documentationStage, moveProviderTest, PRV, readCheck, SET, TICKET, unchangedSource } from './documents-fixture';
import { protocolStage } from './protocol-check-fixture';
import { append, cli, commit, config, gitOk, put, quote } from './stage-selection-fixture';

type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
afterAll(() => {
  for (const fx of made) fx.cleanup();
});

const results = (...tests: [string, 'passed' | 'failed'][]) =>
  JSON.stringify({ testResults: [{ assertionResults: tests.map(([title, status]) => ({ title, status })) }] });

const TESTER_RESULTS = results(['CNV-001/S1 Send to active provider', 'failed'], ['CNV-001/S2 Active provider disabled', 'passed']);
const IMPLEMENTER_RESULTS = results(['CNV-001/S1 Send to active provider', 'passed'], ['CNV-001/S2 Active provider disabled', 'passed']);
const BUG_TESTER_RESULTS = results(
  ['PRV-002/S1 Fallback enabled', 'passed'],
  ['PRV-002/S2 Fallback disabled', 'passed'],
  ['PRV-002/S3 Fallback provider also rate-limits', 'failed'],
  ['PRV-002/S4 Fallback provider not enabled', 'passed'],
);
const REVIEWED_PATH = 'src/providers/select.ts';

/** A chat-mini copy with the check commands set, `ticket` started in `role`, and the test run's results in place. */
async function stage(ticket: string, role: string, checkCommands: Config['checkCommands'], runnerReport: string,
  ticketStore?: { external: string } | { dir: string; checkCache?: Config['checkCache'] },
): Promise<Fx> {
  const fx = gitFixture('spec-check-commands', {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = 'touch .git/test-command-ran && cp test-report.json "{report}"';
      cfg.reviewRiskGlobs = [REVIEWED_PATH];
      // `{repo}` in a command is the fixture's root, so a command can print absolute paths.
      if (checkCommands) cfg.checkCommands = checkCommands.map((check) =>
        typeof check === 'string' ? check.replaceAll('{repo}', dir) : check);
      appendFileSync(join(dir, 'spec/.gitignore'), '\nconfig.local.json\n');
      writeFileSync(join(dir, 'test-report.json'), runnerReport);
      if ((role === 'tester' && ticket.startsWith('PROP-')) || role === 'reviewer') {
        const file = join(dir, 'tickets', `${ticket}.md`);
        const entry = '  - { at: "2026-10-28T10:00:00.000Z", role: spec-writer, result: done, summary: spec, verdict: null, assumed: [], routingBase: main }';
        const review = '  - { at: "2026-10-28T10:05:00.000Z", role: spec-review, result: done, summary: ok, verdict: approve, assumed: [] }';
        const history = role === 'reviewer' ? entry.replace('spec-writer', 'implementer') : `${entry}\n${review}`;
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^history: \[\]$/m, `history:\n${history}`));
      }
      if (ticketStore && 'external' in ticketStore) {
        const state = join(ticketStore.external, 'state.json');
        writeFileSync(state, JSON.stringify({ [ticket]: readFileSync(join(dir, 'tickets', `${ticket}.md`), 'utf8') }));
        cfg.tickets = { adapter: 'command', command: `node '${join(REPO, 'examples/ticket-adapters/json-file.mjs')}' '${state}'` };
      } else if (ticketStore) {
        renameSync(join(dir, 'tickets'), join(dir, ticketStore.dir));
        cfg.tickets = { adapter: 'files', dir: ticketStore.dir };
        cfg.checkCache = ticketStore.checkCache;
      }
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
    },
  });
  made.push(fx);
  if ((role === 'tester' && ticket.startsWith('PROP-')) || role === 'reviewer') {
    put(fx.repo, `.git/spec/stages/${ticket}.json`, JSON.stringify({
      stage: role === 'reviewer' ? 'implementer' : 'spec-review', started: '2026-10-28T09:00:00.000Z', routingBase: 'main',
    }));
  }
  expect((await fx.spec('', 'ticket', 'start', ticket, role)).code).toBe(0);
  return fx;
}

const check = async (fx: Fx, role: string, ticket: string, message: string) =>
  JSON.parse((await fx.spec(message, 'check-report', role, ticket, '--format', 'json')).stdout) as { ok: boolean; problems: string[] };

const tester = report('role: tester\nticket: PROP-205\nresult: done\nsummary: Tests for CNV-001\n' + validTesterMutations('CNV-001/S1'));
const implementer = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Extracted provider selection');
const reviewerDone = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Checked the extraction\nverdict: approve');
const changesOf = (role: string, ticket: string) => report(`role: ${role}\nticket: ${ticket}\nresult: done\nsummary: One defect\nverdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Keep the order, class: C6 }]`);
const countCheck = 'echo "$SPEC_CHECK_BASE" >> .git/check-count';
/** PIP-037/R1: the notice on the first refusing check when a refusing check skipped a full run. */
const SKIPPED_TESTS = ' (tests did not run because this check failed)';
const counted = (fx: Fx) => readFileSync(join(fx.repo, '.git/check-count'), 'utf8').trimEnd().split('\n');

describe('PIP-037 stage check command reuse', () => {
  it('PIP-037/S2 A matching successful check command serves advance and a read-only role', async () => {
    const external = tempDir('check-command-tickets-');
    const fx = await stage('TASK-101', 'implementer', [{ command: countCheck, stages: 'all' }], IMPLEMENTER_RESULTS, { external });
    writeFileSync(join(fx.repo, REVIEWED_PATH), 'export const select = 1;\n');
    const before = treeKey(fx.repo);
    expect(before).not.toBeNull();
    expect(await check(fx, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true });
    const advanced = await fx.spec(implementer, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(advanced.code, advanced.stderr).toBe(0);
    const started = await fx.spec('', 'ticket', 'start', 'TASK-101', 'reviewer');
    expect(started.code, started.stderr).toBe(0);
    expect(treeKey(fx.repo)).toBe(before);
    expect(await check(fx, 'reviewer', 'TASK-101', reviewerDone)).toMatchObject({ ok: true });
    const reviewed = await fx.spec(reviewerDone, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(reviewed.code, reviewed.stderr).toBe(0);
    expect(counted(fx)).toHaveLength(1);

    const moved = await stage('TASK-101', 'implementer', [{ command: countCheck, stages: 'all' }], IMPLEMENTER_RESULTS);
    writeFileSync(join(moved.repo, REVIEWED_PATH), 'export const select = 1;\n');
    const baseRoot = join(tempDir('check-command-base-'), 'base');
    gitOk(moved, 'worktree', 'add', '-q', baseRoot, 'main');
    expect(await check(moved, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true });
    const beforeMove = gitOk(moved, 'merge-base', 'HEAD', 'main');
    put(baseRoot, 'base-note.txt', 'Unrelated base change\n');
    commit(moved, 'Move the base tip only', baseRoot);
    expect(gitOk(moved, 'merge-base', 'HEAD', 'main')).toBe(beforeMove);
    const onMovedBase = await moved.spec(implementer, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(onMovedBase.code, onMovedBase.stderr).toBe(0);
    expect(counted(moved)).toEqual([beforeMove]);
  }, 120_000);

  it.each([undefined, 'strict'] as const)('PIP-037/S5 Stage checks with tracked ticket records (%s)', async (checkCache) => {
    const fx = await stage('TASK-101', 'implementer', [{ command: countCheck, stages: 'all' }], IMPLEMENTER_RESULTS,
      { dir: 'ticket records', checkCache });
    writeFileSync(join(fx.repo, REVIEWED_PATH), 'export const select = 1;\n');
    const before = treeKey(fx.repo);
    expect(await check(fx, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true });
    const advanced = await fx.spec(implementer, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(advanced.code, advanced.stderr).toBe(0);
    expect(counted(fx)).toHaveLength(1);
    expect((await fx.spec('', 'ticket', 'start', 'TASK-101', 'reviewer')).code).toBe(0);
    expect(treeKey(fx.repo)).not.toBe(before);
    // Only the approval needs the command: a review that asks for changes starts none, whatever the cache.
    expect(await check(fx, 'reviewer', 'TASK-101', changesOf('reviewer', 'TASK-101'))).toMatchObject({ ok: true });
    expect(counted(fx)).toHaveLength(1);
    expect(await check(fx, 'reviewer', 'TASK-101', reviewerDone)).toMatchObject({ ok: true });
    const reviewed = await fx.spec(reviewerDone, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(reviewed.code, reviewed.stderr).toBe(0);
    expect(counted(fx)).toHaveLength(checkCache === 'strict' ? 2 : 1);
    expect(new Set(counted(fx)).size).toBe(1);
  }, 120_000);

  it('PIP-008/R12 The cache tree removes only the literal subdirectory from the temporary index', () => {
    const fx = gitFixture('spec-tickets-cache-path', {
      setup(repo) {
        for (const dir of ['[tickets]', 't']) {
          mkdirSync(join(repo, dir));
          writeFileSync(join(repo, dir, 'data'), 'tracked\n');
        }
      },
    });
    made.push(fx);
    const tickets = join(fx.repo, '[tickets]');
    const before = snapshotTree(fx.repo, tickets);
    expect(before?.excludedTickets).toBe('[tickets]');
    writeFileSync(join(tickets, 'other'), 'untracked ticket\n');
    appendFileSync(join(tickets, 'data'), 'staged ticket change\n');
    expect(fx.git('add', '--', '[tickets]/data').code).toBe(0);
    const index = fx.git('ls-files', '--stage').stdout;
    const after = snapshotTree(fx.repo, tickets);
    expect(after?.tree).toBe(before?.tree);
    expect(after?.checkedTree).not.toBe(before?.checkedTree);
    expect(fx.git('ls-files', '--stage').stdout).toBe(index);
    appendFileSync(join(fx.repo, 't/data'), 'another folder\n');
    expect(snapshotTree(fx.repo, tickets)?.tree).not.toBe(before?.tree);
  }, 120_000);

  it.each(['base', 'tree', 'config', 'command', 'unreadable entry', 'failed run', 'tree changed during command', 'repeat check-report'] as const)(
    'PIP-037/S3 A command without a reliable matching success runs again (%s)',
    async (change) => {
      const command = `${countCheck}; [ ! -f .git/mutate ] || echo '// command edit' >> src/app.ts; [ ! -f .git/fail ]`;
      const fx = await stage('TASK-101', 'implementer', [{ command, stages: 'all' }], IMPLEMENTER_RESULTS);
      expect(fx.git('commit', '--allow-empty', '-qm', 'distinct ticket tip').code).toBe(0);
      const source = join(fx.repo, 'src/app.ts');
      const originalSource = readFileSync(source, 'utf8');
      if (change === 'tree changed during command') writeFileSync(join(fx.repo, '.git/mutate'), '');
      expect(await check(fx, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true });
      if (change === 'base') expect(fx.git('branch', '-f', 'main', 'HEAD').code).toBe(0);
      if (change === 'tree') writeFileSync(join(fx.repo, 'untracked.txt'), 'new\n');
      if (change === 'config') {
        const before = treeKey(fx.repo);
        const baseRoot = join(tempDir('check-command-config-base-'), 'base');
        gitOk(fx, 'worktree', 'add', '-q', baseRoot, 'main');
        config(baseRoot, (cfg) => { cfg.budgets = { 'size.feature': 240 }; });
        commit(fx, 'Change only the committed base config', baseRoot);
        expect(treeKey(fx.repo)).toBe(before);
      }
      if (change === 'command') {
        const before = treeKey(fx.repo);
        const mergeBase = fx.git('merge-base', 'main', 'HEAD').stdout.trim();
        const config = join(fx.repo, 'spec/config.json');
        expect(fx.git('switch', 'main').code).toBe(0);
        writeFileSync(config, readFileSync(config, 'utf8').replace('check-count', 'check-count-new'));
        expect(fx.git('commit', '-qm', 'change base command', '--', 'spec/config.json').code).toBe(0);
        expect(fx.git('switch', '-').code).toBe(0);
        expect(fx.git('merge-base', 'main', 'HEAD').stdout.trim()).toBe(mergeBase);
        expect(treeKey(fx.repo)).toBe(before);
      }
      if (change === 'unreadable entry') {
        const dir = join(fx.repo, '.git/spec/check-runs');
        for (const file of readdirSync(dir)) writeFileSync(join(dir, file), 'unfinished');
      }
      if (change === 'failed run') {
        const flag = join(fx.repo, '.git/fail');
        writeFileSync(flag, '');
        expect(await check(fx, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: false });
        rmSync(flag);
      }
      if (change === 'tree changed during command') {
        expect(readFileSync(source, 'utf8')).toContain('// command edit');
        writeFileSync(source, originalSource);
        rmSync(join(fx.repo, '.git/mutate'));
      }
      if (change === 'repeat check-report') {
        expect(await check(fx, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true });
        expect(counted(fx), 'repeating check-report as implementer runs the check command again').toHaveLength(2);
      }
      const out = await fx.spec(implementer, 'ticket', 'advance', 'TASK-101', '--report', '-');
      expect(out.code, out.stderr).toBe(0);
      if (change === 'command') {
        const updatedCount = join(fx.repo, '.git/check-count-new');
        expect(existsSync(updatedCount), 'the command from the base tip ran').toBe(true);
        expect(counted(fx)).toHaveLength(1);
        expect(readFileSync(updatedCount, 'utf8').trimEnd().split('\n')).toEqual(counted(fx));
      } else {
        expect(counted(fx)).toHaveLength(change === 'failed run' ? 3 : 2);
      }
      if (change === 'base') expect(new Set(counted(fx)).size).toBe(2);
    }, 120_000);
});

describe('PIP-006: check commands', () => {
  const review = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Review');
  const bugTester = 'role: tester\nticket: BUG-301\nresult: done\nsummary: Tested the fallback';
  it.each([
    ['result', 'implementer', implementer.replace('summary: Extracted provider selection', 'summary: Extracted provider selection\nblockers: [{ text: conflict, cites: [TASK-101] }]'),
      'result done cannot list blockers; report blocked, or move them to assumed if they have a safe default'],
    ['unreadable', 'implementer', 'No report here.', 'has no ```report block'],
    ['identity', 'implementer', implementer.replace('ticket: TASK-101', 'ticket: TASK-102'), 'the report is for TASK-102, but this stage is for TASK-101'],
    ['cites', 'implementer', implementer.replace('summary:', 'changed: [NOPE-001/S1]\nsummary:'), 'changed lists NOPE-001/S1, which does not exist'],
    ['verdictOwner', 'implementer', implementer.replace('summary:', 'verdict: approve\nsummary:'), 'only the reviewer and the spec review set verdict and findings'],
    ['fieldOwner', 'implementer', implementer.replace('summary:', validTesterMutations('PRV-001/S1') + '\nsummary:'), 'only the tester lists mutations'],
    ['findingClass', 'reviewer', review.replace('summary:', 'verdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Spelling }]\nsummary:'),
      'finding "Spelling" has no class; add class: one of C1 to C9, or other'],
    ['findingShape', 'reviewer', review.replace('summary:', 'verdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Add a scenario, class: C1, spec: true }]\nsummary:'),
      'a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal'],
    ['verdict', 'reviewer', review, 'the reviewer sets verdict: approve or changes'],
    ['missing mutation', 'tester', report(bugTester), 'the report names no wrong implementation for PRV-002/S3'],
    ['mutation naming a rule', 'tester', report(`${bugTester}\n${validTesterMutations('PRV-002/S3', 'PRV-002/R1')}`),
      'mutations names PRV-002/R1, which is not in the spec; name a scenario your tests cover'],
  ])('PIP-037/S1 A report with a structural problem runs no command (%s)', async (kind, role, invalid, diagnostic) => {
    const checks: Config['checkCommands'] = ['touch .git/string-check-ran', { command: 'touch .git/all-stage-check-ran', stages: 'all' }];
    const ticket = role === 'tester' ? 'BUG-301' : 'TASK-101';
    const fx = await stage(ticket, role, checks, role === 'tester' ? BUG_TESTER_RESULTS : IMPLEMENTER_RESULTS);
    if (role === 'tester') {
      const hidden = readFileSync(join(REPO, 'evals/hidden/chat-mini/PRV-002.hidden.test.ts'), 'utf8');
      append(fx.repo, 'tests/PRV-002.test.ts', `\n${hidden.slice(hidden.indexOf("it('PRV-002/S3"))}`);
    }
    const expectNoCommands = (invocation: string) => {
      for (const marker of ['test-command-ran', 'string-check-ran', 'all-stage-check-ran']) {
        expect.soft(existsSync(join(fx.repo, '.git', marker)), `${invocation}: ${marker}`).toBe(false);
      }
    };

    const checked = await fx.spec(invalid, 'check-report', role, ticket, '--format', 'json');
    expect(checked.code, checked.stderr).toBe(1);
    const result = JSON.parse(checked.stdout) as ReportCheck;
    expect(result.ok).toBe(false);
    expect(result.problems.join('\n')).toContain(diagnostic);
    if (kind === 'findingClass' || kind === 'result') expect(result.problems).toEqual([diagnostic]);
    if (role === 'tester') {
      const problem = result.found?.find(({ kind, text }) => kind === 'mutations' && text.includes(diagnostic));
      expect.soft(problem?.class).toBe('structural');
    }
    expectNoCommands('check-report');

    const advance = await fx.spec(invalid, 'ticket', 'advance', ticket, '--report', '-');
    expect(advance.code, advance.stderr).toBe(1);
    expect(advance.stderr).toContain(kind === 'identity' ? 'this run is TASK-101, the report names TASK-102' : diagnostic);
    expectNoCommands('ticket advance');
  }, 120_000);

  it.each(['check-report', 'advance'] as const)("PIP-037/S4 A problem of the stage's work is reported with the commands' results (%s)", async (command) => {
    const fx = gitFixture('spec-fail-fast-work', {
      setup: (dir) => {
        const config = join(dir, 'spec/config.json');
        const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
        // The implementer's changed paths are in the project, so only the selected command is due (PIP-026/R1).
        cfg.testCommand = 'touch .git/full-command-ran && cp test-report.json "{report}"';
        cfg.stageTestCommand = 'test -f .git/string-check-ran && touch .git/test-command-ran && cp test-report.json {report}';
        cfg.checkCommands = ['touch .git/string-check-ran && echo model guard refused && exit 1'];
        writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
        writeFileSync(join(dir, 'test-report.json'), results(['PRV-001/S1 Streams tokens', 'failed']));
        const file = join(dir, 'tickets/PROP-205.md');
        writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: in_progress').replace(/^stage: .*$/m, 'stage: implementer'));
      },
    });
    made.push(fx);
    // Changed-path selection compares the ticket's branch with its merge base on main.
    gitOk(fx, 'switch', '-qc', 'ticket/PROP-205');
    appendFileSync(join(fx.repo, 'tests/PRV-001.test.ts'), '\n// touched\n');
    const done = report('role: implementer\nticket: PROP-205\nresult: done\nsummary: Added the copy action');
    const path = unlistedTests('tests/PRV-001.test.ts');
    const argv = command === 'check-report'
      ? ['check-report', 'implementer', 'PROP-205', '--format', 'json']
      : ['ticket', 'advance', 'PROP-205', '--report', '-'];
    const streamed: { text: string; testStarted: boolean }[] = [];
    const out = await cli(fx.repo, join(fx.repo, 'spec'), done, argv, {}, (text) => {
      streamed.push({ text, testStarted: existsSync(join(fx.repo, '.git/test-command-ran')) });
    });
    expect(out.code, out.stderr).toBe(1);
    expect(streamed.find(({ text }) => /^checks: .*fails \(exit 1\): model guard refused\n/.test(text))).toMatchObject({ testStarted: false });
    for (const marker of ['test-command-ran', 'string-check-ran']) expect(existsSync(join(fx.repo, '.git', marker)), marker).toBe(true);
    expect(existsSync(join(fx.repo, '.git/full-command-ran')), 'no full run is due').toBe(false);
    if (command === 'check-report') {
      expect(JSON.parse(out.stdout)).toMatchObject({ ok: false, problems: [
        path, 'touch .git/string-check-ran && echo model guard refused && exit 1 fails (exit 1): model guard refused',
        expect.stringMatching(/^tests fail \(exit /),
      ] });
    } else {
      const refusal = out.stderr.split('report refused (attempt 1 of 3):')[1];
      expect(refusal).toBeDefined();
      expect(refusal).toContain(path);
      expect(refusal).toContain('fails (exit 1): model guard refused');
      expect(refusal).toContain('tests fail (exit ');
      expect(refusal).not.toContain('did not run because this check failed');
      expect(loadReportRefusals(fx.repo, 'PROP-205', 'implementer')).toBe(1);
    }

    const stage = await documentationStage({
      writer: [SET], unchangedTest: true,
      configureBase(cfg, scratch) {
        cfg.checkCommands = ['lint', 'typecheck'].map((name) => ({
          command: `printf '${name}\\n' >> ${quote(join(scratch, 'checks'))} && echo ${name}-refused && exit 1`, stages: 'all',
        }));
      },
    });
    const moved = moveProviderTest(stage.fx.repo);
    stage.results('stage', stage.inventory, moved);
    stage.results('proof', stage.inventory, moved);
    append(stage.fx.repo, 'src/app.ts', '\nexport const forbiddenTesterEdit = true;\n');
    const testerOut = await (command === 'check-report' ? stage.check([PRV]) : stage.advance([PRV]));
    expect(testerOut.code, testerOut.stdout + testerOut.stderr).toBe(1);
    const problems = readCheck(testerOut).problems;
    expect.soft(problems).toContainEqual(expect.stringMatching(/src\/app\.ts.*SPEC-STUB|SPEC-STUB.*src\/app\.ts/i));
    expect.soft(problems.find((problem) => problem.includes(PRV)) ?? '').toMatch(unchangedSource);
    for (const name of ['lint', 'typecheck']) {
      expect.soft(problems).toContainEqual(expect.stringContaining(`fails (exit 1): ${name}-refused`));
    }
    expect.soft(readFileSync(join(stage.scratch, 'checks'), 'utf8')).toBe('lint\ntypecheck\n');
    expect.soft(stage.calls().map(({ tree }) => tree)).toEqual([]);
    if (command === 'advance') expect(loadReportRefusals(stage.fx.repo, TICKET, 'tester')).toBe(1);
  }, 120_000);

  it('PIP-037/S6 A reviewer refusal needs only the applicable check commands', async () => {
    const command = 'touch .git/model-guard-ran && echo model guard refused && exit 1';
    const fx = await stage('TASK-101', 'reviewer', [{ command, stages: 'all' }], IMPLEMENTER_RESULTS);
    expect(await check(fx, 'reviewer', 'TASK-101', reviewerDone)).toMatchObject({
      ok: false, problems: [`${command} fails (exit 1): model guard refused`],
    });
    expect(existsSync(join(fx.repo, '.git/test-command-ran'))).toBe(false);
    rmSync(join(fx.repo, '.git/model-guard-ran'));
    const baseRoot = join(tempDir('check-command-invalid-base-'), 'base');
    gitOk(fx, 'worktree', 'add', '-q', baseRoot, 'main');
    rmSync(join(baseRoot, 'spec/config.json'));
    commit(fx, 'Remove committed stage policy on main', baseRoot);
    const attempts = loadReportRefusals(fx.repo, 'TASK-101', 'reviewer');
    const out = await fx.spec(reviewerDone, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json');
    expect.soft(out.code, out.stdout + out.stderr).toBe(3);
    expect.soft(out.stdout).toContain('cannot read stage policy from committed config spec/config.json on main');
    expect.soft(fx.ticket('TASK-101')).toMatchObject({ status: 'in_progress', stage: 'reviewer' });
    expect.soft(loadReportRefusals(fx.repo, 'TASK-101', 'reviewer')).toBe(attempts);
    expect.soft(existsSync(join(fx.repo, '.git/model-guard-ran'))).toBe(false);
    expect(existsSync(join(fx.repo, '.git/test-command-ran'))).toBe(false);
  }, 120_000);

  it("PIP-006/S19 A lint error in a tester's own test file is refused", async () => {
    const cmd = "echo 'tests/CNV-001.test.ts:12 no-unused-vars'; exit 1";
    const fx = await stage('PROP-205', 'tester', [cmd], TESTER_RESULTS);
    expect((await check(fx, 'tester', 'PROP-205', tester)).problems).toEqual([
      `${cmd} fails on tests/CNV-001.test.ts: tests/CNV-001.test.ts:12 no-unused-vars; fix it before the implementer starts${SKIPPED_TESTS}`,
    ]);
    // The tester needs only the full command here, so the refusing check skips it.
    expect(existsSync(join(fx.repo, '.git/test-command-ran'))).toBe(false);

    // The same failure printed as ESLint does: the absolute path alone on a line, the position on the next.
    const absoluteCmd = "echo '{repo}/tests/CNV-001.test.ts'; echo '  12:5  error  no-unused-vars'; exit 1";
    const absolute = await stage('PROP-205', 'tester', [absoluteCmd], TESTER_RESULTS);
    expect((await check(absolute, 'tester', 'PROP-205', tester)).problems).toEqual([
      `${absoluteCmd.replaceAll('{repo}', absolute.repo)} fails on tests/CNV-001.test.ts: ${absolute.repo}/tests/CNV-001.test.ts; fix it before the implementer starts${SKIPPED_TESTS}`,
    ]);
    expect(existsSync(join(absolute.repo, '.git/test-command-ran'))).toBe(false);
  }, 120_000);

  it('PIP-006/S20 A failure outside the test files does not refuse the tester', async () => {
    const fx = await stage('PROP-205', 'tester', ["echo 'src/app.ts:3 no-unused-vars'; exit 1"], TESTER_RESULTS);
    expect(await check(fx, 'tester', 'PROP-205', tester)).toMatchObject({ ok: true, problems: [] });
  }, 120_000);

  it('PIP-006/S21 An implementer is refused when any check command fails', async () => {
    const lint = 'echo lint ok';
    const typecheck = "echo 'src/app.ts:3 type error'; echo e2; echo e3; echo e4; echo e5; echo e6; exit 1";
    const fx = await stage('TASK-101', 'implementer', [lint, typecheck], IMPLEMENTER_RESULTS);
    expect((await check(fx, 'implementer', 'TASK-101', implementer)).problems).toEqual([
      `${typecheck} fails (exit 1): src/app.ts:3 type error; e2; e3; e4; e5${SKIPPED_TESTS}`,
    ]);
    expect(existsSync(join(fx.repo, '.git/test-command-ran'))).toBe(false);
  }, 120_000);

  it('PIP-006/S22 Without checkCommands nothing changes', async () => {
    const none = await stage('TASK-101', 'implementer', undefined, IMPLEMENTER_RESULTS);
    expect(await check(none, 'implementer', 'TASK-101', implementer)).toMatchObject({ ok: true, problems: [] });

    // A blocked report runs no command, even with commands configured.
    const fx = await stage('TASK-101', 'implementer', ['touch ran.marker; exit 1'], IMPLEMENTER_RESULTS);
    const blocked = report('role: implementer\nticket: TASK-101\nresult: blocked\nsummary: Stuck\nblockers:\n  - text: unknown\n    cites: [TASK-101]');
    expect(await check(fx, 'implementer', 'TASK-101', blocked)).toMatchObject({ ok: true, problems: [] });
    expect(existsSync(join(fx.repo, 'ran.marker'))).toBe(false);
  }, 120_000);
  it('PIP-006/S22 An all-stage command refuses a writer or tester and receives the merge base', async () => {
    const legacy = 'touch string-check.marker';
    const command = 'echo "base $SPEC_CHECK_BASE"; exit 1';
    const writer = report('role: spec-writer\nticket: PROP-205\nresult: done\nsummary: Spec\n' + validSpecWriterChecklist());
    for (const [role, message] of [['spec-writer', writer], ['tester', tester]] as const) {
      const fx = await stage('PROP-205', role, [legacy], TESTER_RESULTS);
      const base = fx.git('rev-parse', 'main').stdout.trim();
      expect(fx.git('commit', '--allow-empty', '-m', 'ticket tip distinct from base').code).toBe(0);
      const baseRoot = join(tempDir('all-stage-command-base-'), 'base');
      gitOk(fx, 'worktree', 'add', '-q', baseRoot, 'main');
      config(baseRoot, (cfg) => { cfg.checkCommands = [legacy, { command, stages: 'all' }]; });
      commit(fx, 'Require the all-stage check on the resolved base only', baseRoot);
      // A tester's refusing check also skips its full run and says so (PIP-037/R1); the spec-writer runs no tests.
      expect((await check(fx, role, 'PROP-205', message)).problems)
        .toContain(`${command} fails (exit 1): base ${base}${role === 'tester' ? SKIPPED_TESTS : ''}`);
      expect(existsSync(join(fx.repo, 'string-check.marker'))).toBe(role === 'tester');
    }
  }, 120_000);

  it.each([['reviewer', 'TASK-101'], ['spec-review', 'PROP-205']] as const)(
    'PIP-006/S22 A %s that asks for changes starts no command and is accepted', async (role, ticket) => {
      const command = 'touch .git/all-stage-ran; exit 1';
      const f = protocolStage({ role, recordedBase: 'main', checks: () => [{ command, stages: 'all' }] });
      expect(f.ticket).toBe(ticket);
      const out = await f.fx.spec(changesOf(role, ticket), 'check-report', role, ticket, '--format', 'json');
      expect(JSON.parse(out.stdout)).toMatchObject({ ok: true, problems: [] });
      expect(existsSync(join(f.fx.repo, '.git/all-stage-ran'))).toBe(false);
      expect(JSON.parse((await f.check()).stdout)).toMatchObject({ ok: false, problems: [expect.stringContaining(`${command} fails (exit 1)`)] });
    }, 120_000);

});
