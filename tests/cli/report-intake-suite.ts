// PIP-018: accept a stage's final message from the main session without a finish hook.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, expect } from 'vitest';
import { partitionedDescribe, partitionedIt } from './partitioned-it';
const describe = partitionedDescribe(2, 'ticket advance report intake');
const it = partitionedIt(2);
import { parseArgs } from '../../src/cli/args';
import { cmdAdvance } from '../../src/cli/report';
import { run } from '../../src/cli/run';
import { parseTicket } from '../../src/core/parse/tickets';
import { loadWorkspace } from '../../src/io/workspace';
import { gitFixture, report, writeFixtureReport } from '../helpers';
import { config } from './stage-selection-fixture';

const fixtures: ReturnType<typeof gitFixture>[] = [];
const worktrees: { fx: ReturnType<typeof gitFixture>; path: string }[] = [];
afterAll(() => {
  for (const { fx, path } of worktrees) fx.git('worktree', 'remove', '--force', path);
  for (const fx of fixtures) fx.cleanup();
});

async function started(setup?: (dir: string) => void) {
  const fx = gitFixture('spec-report-intake', { setup });
  fixtures.push(fx);
  expect((await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
  return fx;
}

async function delegated(prefix: string, setup?: (dir: string) => void) {
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      const path = join(dir, 'spec/config.json');
      const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      config.worktreeSetup = 'ln -s "$SPEC_MAIN_ROOT/node_modules" node_modules';
      writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
      setup?.(dir);
    },
  });
  fixtures.push(fx);
  return { fx, worktree: await nextWorktree(fx, 'TASK-101') };
}

async function nextWorktree(fx: ReturnType<typeof gitFixture>, id: string): Promise<string> {
  const out = await fx.spec('', 'next', id, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  const entry = JSON.parse(out.stdout) as { worktree: string };
  worktrees.push({ fx, path: entry.worktree });
  return entry.worktree;
}

function refusalFile(fx: ReturnType<typeof gitFixture>, worktree: string, ticket: string, role: string): string {
  const gitDir = fx.git('-C', worktree, 'rev-parse', '--absolute-git-dir');
  expect(gitDir.code, gitDir.stderr).toBe(0);
  return join(gitDir.stdout.trim(), 'spec/reports', `${ticket}.${role}.refusals`);
}

const readCount = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : null;
const worktreeTicket = (cwd: string, id: string) => {
  const path = `tickets/${id}.md`;
  return parseTicket(path, readFileSync(join(cwd, path), 'utf8')).ticket?.data;
};
const startIn = (cwd: string, id: string, role: string) =>
  run({ argv: ['ticket', 'start', id, role, '--root', join(cwd, 'spec')], env: {}, cwd, scriptPath: undefined });

const valid = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Kept the implementation unchanged');
const REVIEWED_PATH = 'src/providers/select.ts';
const reviewedImplementer = report('role: implementer\nticket: TASK-101\nresult: done\nsummary: Extracted provider selection');
function requireReview(dir: string): void {
  config(dir, (cfg) => { cfg.reviewRiskGlobs = [REVIEWED_PATH]; });
}

// A blocked report for the wrong role reaches intake without starting a fixture test run.
const wrongRole = report('role: tester\nticket: TASK-101\nresult: blocked\nsummary: Incorrect role\nblockers: [{ text: Waiting, cites: [TASK-101] }]');
const refuseImplementer = (fx: ReturnType<typeof gitFixture>, ...options: string[]) =>
  fx.spec(wrongRole, 'ticket', 'advance', 'TASK-101', '--report', '-', ...options);

async function onceRefused(prefix: string) {
  const { fx, worktree } = await delegated(prefix);
  const count = refusalFile(fx, worktree, 'TASK-101', 'implementer');
  const first = await refuseImplementer(fx);
  expect(first.code, first.stderr).toBe(1);
  expect(first.stderr).toContain('attempt 1 of 3');
  expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
  expect(readCount(count)).toBe('0 1\n');
  return { fx, worktree, count };
}

async function expectImplementerStats(fx: ReturnType<typeof gitFixture>, attempts: number) {
  const text = await fx.spec('', 'stats', 'TASK-101');
  expect(text.code, text.stderr).toBe(0);
  const lines = text.stdout.split('\n').map((line) => line.trim());
  const columns = lines[0]?.split(/ {2,}/) ?? [];
  const row = lines.find((line) => line.startsWith('TASK-101 '))?.split(/ {2,}/);
  expect(row?.[columns.indexOf('running')], text.stdout).toBe(`implementer ${attempts}/3`);
  expect(row?.[columns.indexOf('refused')], text.stdout).toBe(String(attempts));
  expect(lines.find((line) => line.startsWith('total:'))).toContain(`, ${attempts} refused,`);

  const json = await fx.spec('', 'stats', 'TASK-101', '--format', 'json');
  expect(json.code, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout)).toMatchObject({
    tickets: [{ id: 'TASK-101', refusals: attempts, running: { role: 'implementer', attempts, limit: 3 } }],
    totals: { refusals: attempts },
  });
}

describe('ticket advance report intake', () => {
  it('PIP-018/S1 next, edit, and report-file advance commit in the ticket worktree from either checkout', async () => {
    for (const fromPrimary of [true, false]) {
      const { fx, worktree } = await delegated(fromPrimary ? 'spec-report-primary' : 'spec-report-worktree');
      const code = join(worktree, 'src/session-delegation-review.test.ts');
      writeFileSync(code, '// A harmless code edit made by the delegated stage.\n');
      const reportPath = join(fx.repo, '.git/final-report.md');
      writeFixtureReport(reportPath, valid);
      const root = fromPrimary ? join(fx.repo, 'spec') : join(worktree, 'spec');
      const cwd = fromPrimary ? join(fx.repo, 'src') : worktree;
      const fileArg = fromPrimary ? '.git/final-report.md' : reportPath;
      const advanced = await run({
        argv: ['ticket', 'advance', 'TASK-101', '--report-file', fileArg, '--format', 'json', '--root', root],
        env: {},
        cwd,
        scriptPath: undefined,
        now: () => '2026-10-30T12:00:00.000Z',
      });
      expect(advanced.code, advanced.stderr).toBe(0);
      expect(JSON.parse(advanced.stdout)).toMatchObject({ ticket: 'TASK-101', next: 'reviewer', status: 'open' });
      expect(fx.git('-C', worktree, 'branch', '--show-current').stdout.trim()).toBe('ticket/TASK-101');
      expect(fx.git('-C', worktree, 'log', '-1', '--format=%s').stdout.trim()).toBe('TASK-101 implementer: Kept the implementation unchanged');
      expect(fx.git('-C', worktree, 'show', '--pretty=', '--name-only', 'HEAD').stdout).toContain('src/session-delegation-review.test.ts');
    }
  }, 120_000);

  it('PIP-018/S1 refuses a redirected workspace that is detached from the ticket branch', async () => {
    const { fx, worktree } = await delegated('spec-report-detached');
    fx.git('-C', worktree, 'checkout', '--detach');
    const ws = await loadWorkspace(join(worktree, 'spec'), null, worktree);
    const result = await cmdAdvance(ws, parseArgs(['ticket', 'advance', 'TASK-101']), '', () => '2026-10-30T12:00:00.000Z', worktree, true);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('does not own ticket/TASK-101');
    expect(result.stderr).toContain('detached or on another branch');
  }, 60_000);

  it('PIP-018/S1 reads a final message from --report-file, checks it, and advances', async () => {
    const fx = await started();
    const path = join(fx.repo, '.git', 'final.md');
    const transcript = join(fx.repo, '.git', 'agent.jsonl');
    writeFixtureReport(path, valid);
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'test-model', content: 'done' } })}\n${JSON.stringify({ type: 'result', total_cost_usd: 0.02 })}\n`);
    const out = await fx.spec('', 'ticket', 'advance', 'TASK-101', '--report-file', '.git/final.md', '--transcript', transcript, '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ ticket: 'TASK-101', next: null, status: 'done' });
    expect(fx.ticket('TASK-101')?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done', model: 'test-model', cost_usd: 0.02 });
    expect(existsSync(join(fx.repo, '.git', 'spec', 'reports', 'TASK-101.md'))).toBe(false);
  }, 120_000);

  it('PIP-018/S5 reads a final message from --report -', async () => {
    const fx = await started();
    const out = await fx.spec(valid, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(out.code, out.stderr).toBe(0);
    expect(fx.ticket('TASK-101')?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
  }, 120_000);

  it('PIP-018/S2 refuses a report naming another ticket without saving it there', async () => {
    const fx = await started();
    const wrong = report('role: implementer\nticket: TASK-103\nresult: blocked\nsummary: Waiting\nblockers: [{ text: Need a person, cites: [conversation.Message] }]');
    const out = await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('attempt 1 of 3');
    expect(out.stderr).toContain('this run is TASK-101, the report names TASK-103');
    expect(fx.ticket('TASK-101')?.stage).toBe('implementer');
    expect(existsSync(join(fx.repo, '.git', 'spec', 'reports', 'TASK-103.md'))).toBe(false);
  }, 60_000);

  it('PIP-018/S3 Refused reports return problems for the same subagent', async () => {
    const wrong = report('role: tester\nticket: TASK-101\nresult: done\nsummary: Incorrect role');
    const problem = 'the report says role tester, but this stage is implementer';
    for (const format of ['text', 'json']) {
      const { fx, worktree } = await delegated(`spec-report-refused-${format}`);
      const count = refusalFile(fx, worktree, 'TASK-101', 'implementer');
      const sharedCount = join(fx.repo, '.git/spec/reports/TASK-101.implementer.refusals');
      expect(worktreeTicket(worktree, 'TASK-101')?.history).toEqual([]);
      for (const attempt of [1, 2]) {
        const out = await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', format);
        expect(out.code).toBe(1);
        if (format === 'json') {
          expect(JSON.parse(out.stdout)).toMatchObject({
            ticket: 'TASK-101', status: 'in_progress', attempt, problems: [expect.stringContaining(problem)],
          });
        } else {
          expect(out.stderr).toContain(`attempt ${attempt} of 3`);
          expect(out.stderr).toContain(problem);
        }
        expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
        expect.soft(readCount(count)).toBe(`0 ${attempt}\n`);
        expect(existsSync(sharedCount)).toBe(false);
      }
    }
  }, 60_000);

  it('PIP-018/S4 keeps the third refused message and blocks on its problems', async () => {
    const fx = await started();
    const wrong = report('role: tester\nticket: TASK-101\nresult: done\nsummary: Incorrect role');
    await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-');
    await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-');
    const out = await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json');
    expect(out.code).toBe(1);
    expect(JSON.parse(out.stdout)).toMatchObject({ ticket: 'TASK-101', status: 'blocked', attempt: 3 });
    expect(fx.ticket('TASK-101')?.status).toBe('blocked');
    expect(fx.ticket('TASK-101')?.questions.at(-1)?.text).toContain('the report says role tester, but this stage is implementer');
    expect(out.stdout).toContain('attempt');
  }, 60_000);

  it("PIP-018/S7 A new run resets only that stage's refusal budget", async () => {
    const { fx, worktree } = await delegated('spec-report-new-run', (dir) => {
      requireReview(dir);
      const path = join(dir, 'tickets/TASK-102.md');
      writeFileSync(path, readFileSync(path, 'utf8').replace(/^touches: .*$/m, 'touches: [SET-002]'));
    });
    const otherTree = await nextWorktree(fx, 'TASK-102');
    const otherCount = refusalFile(fx, otherTree, 'TASK-102', 'implementer');
    const badImplementer = report('role: tester\nticket: TASK-101\nresult: done\nsummary: Incorrect role');
    const refused = (id: string) => fx.spec(badImplementer.replace('ticket: TASK-101', `ticket: ${id}`), 'ticket', 'advance', id, '--report', '-', '--format', 'json');
    for (const id of ['TASK-101', 'TASK-102']) {
      const out = await refused(id);
      expect(out.code).toBe(1);
      expect(JSON.parse(out.stdout)).toMatchObject({ attempt: 1, status: 'in_progress' });
    }
    const otherBefore = readCount(otherCount);
    expect.soft(otherBefore).toBe('0 1\n');
    writeFileSync(join(worktree, REVIEWED_PATH), 'export const select = 1;\n');
    const done = await fx.spec(reviewedImplementer, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(done.code, done.stderr).toBe(0);
    const review = await startIn(worktree, 'TASK-101', 'reviewer');
    expect(review.code, review.stderr).toBe(0);
    const reviewerChanges = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Split the implementation\nverdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Split the helper, class: C6 }]');
    const reviewed = await fx.spec(reviewerChanges, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(reviewed.code, reviewed.stderr).toBe(0);
    expect(worktreeTicket(worktree, 'TASK-101')?.history).toHaveLength(2);

    const next = await startIn(worktree, 'TASK-101', 'implementer');
    expect(next.code, next.stderr).toBe(0);
    expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect.soft(readCount(refusalFile(fx, worktree, 'TASK-101', 'implementer'))).toBe('2 0\n');
    expect(readCount(otherCount)).toBe(otherBefore);
    const restarted = await refused('TASK-101');
    expect(restarted.code).toBe(1);
    expect(JSON.parse(restarted.stdout)).toMatchObject({ attempt: 1, status: 'in_progress' });
  }, 120_000);

  it('PIP-018/S8 Starting the running role again keeps its refusal count', async () => {
    const { fx, worktree, count } = await onceRefused('spec-report-reenter');

    const reentered = await startIn(worktree, 'TASK-101', 'implementer');
    expect(reentered.code, reentered.stderr).toBe(0);
    expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    expect(readCount(count)).toBe('0 1\n');
    const second = await refuseImplementer(fx, '--format', 'json');
    expect(second.code).toBe(1);
    expect(JSON.parse(second.stdout)).toMatchObject({ attempt: 2, status: 'in_progress' });
    expect(readCount(count)).toBe('0 2\n');
  }, 60_000);

  it('PIP-018/S9 The recorded stage keeps how many of its reports were refused', async () => {
    const wrong = report('role: tester\nticket: TASK-101\nresult: done\nsummary: Incorrect role');
    // Two refused intakes, then a valid report: the done record holds refusals 2 (R7).
    const fx = await started();
    for (const attempt of [1, 2]) {
      const refused = await fx.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json');
      expect(JSON.parse(refused.stdout), `attempt ${attempt}`).toMatchObject({ attempt });
    }
    writeFixtureReport(join(fx.repo, 'final-report.md'), valid);
    const done = await fx.spec('', 'ticket', 'advance', 'TASK-101', '--report-file', 'final-report.md');
    expect(done.code, done.stderr).toBe(0);
    expect(fx.ticket('TASK-101')?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done', refusals: 2 });
    // The third intake refused too: the blocked record it makes holds refusals 3 (R3, R7).
    const blocked = await started();
    for (let i = 0; i < 3; i++) await blocked.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-');
    expect(blocked.ticket('TASK-101')?.status).toBe('blocked');
    expect(blocked.ticket('TASK-101')?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'blocked', refusals: 3 });
    // A stage whose first report was recorded has no refusals key.
    const clean = await started();
    expect((await clean.spec(valid, 'ticket', 'advance', 'TASK-101', '--report', '-')).code).toBe(0);
    expect(clean.ticket('TASK-101')?.history.at(-1)).not.toHaveProperty('refusals');
    // A stage started anew after a refusal counts from 0: the new record has no key (R5).
    const again = await started(requireReview);
    writeFileSync(join(again.repo, REVIEWED_PATH), 'export const select = 1;\n');
    expect(JSON.parse((await again.spec(wrong, 'ticket', 'advance', 'TASK-101', '--report', '-', '--format', 'json')).stdout)).toMatchObject({ attempt: 1 });
    expect((await again.spec(reviewedImplementer, 'ticket', 'advance', 'TASK-101', '--report', '-')).code).toBe(0);
    expect(again.ticket('TASK-101')?.history.at(-1)).toMatchObject({ result: 'done', refusals: 1 });
    expect((await again.spec('', 'ticket', 'start', 'TASK-101', 'reviewer')).code).toBe(0);
    const changes = report('role: reviewer\nticket: TASK-101\nresult: done\nsummary: Split the implementation\nverdict: changes\nfindings: [{ cites: [PRV-001/S1], text: Split the helper, class: C6 }]');
    expect((await again.spec(changes, 'ticket', 'advance', 'TASK-101', '--report', '-')).code).toBe(0);
    expect((await again.spec('', 'ticket', 'start', 'TASK-101', 'implementer')).code).toBe(0);
    expect((await again.spec(reviewedImplementer, 'ticket', 'advance', 'TASK-101', '--report', '-')).code).toBe(0);
    const anew = again.ticket('TASK-101')?.history.at(-1);
    expect(anew).toMatchObject({ role: 'implementer', result: 'done' });
    expect(anew).not.toHaveProperty('refusals');
  }, 180_000);

  it('PIP-018/S10 An explicit restart starts a fresh refusal budget', async () => {
    const { fx, worktree, count } = await onceRefused('spec-report-explicit-restart');
    await expectImplementerStats(fx, 1);

    // The fixture has no running delegate: `next` has only prepared its task.
    const restarted = await fx.spec('', 'next', 'TASK-101', '--restart', '--format', 'json');
    expect(restarted.code, restarted.stderr).toBe(0);
    expect(JSON.parse(restarted.stdout)).toMatchObject({ action: 'delegate', ticket: 'TASK-101', role: 'implementer' });
    expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    expect(readCount(count)).toBe('0 0\n');
    await expectImplementerStats(fx, 0);

    const next = await refuseImplementer(fx);
    expect(next.code, next.stderr).toBe(1);
    expect(next.stderr).toContain('attempt 1 of 3');
  }, 60_000);

  it('PIP-018/S11 Intake keeps the legacy refusal count format across an upgrade', async () => {
    const { fx, worktree } = await delegated('spec-report-legacy-budget');
    const count = refusalFile(fx, worktree, 'TASK-101', 'implementer');
    expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    mkdirSync(dirname(count), { recursive: true });
    writeFileSync(count, '1\n');

    const refused = await refuseImplementer(fx);
    expect(refused.code, refused.stderr).toBe(1);
    expect(refused.stderr).toContain('attempt 2 of 3');
    expect(worktreeTicket(worktree, 'TASK-101')).toMatchObject({ status: 'in_progress', stage: 'implementer', history: [] });
    expect(readCount(count)).toBe('2\n');
    await expectImplementerStats(fx, 2);
  }, 60_000);

  it('PIP-018/S6 advances from a report file supplied by the main session', async () => {
    const fx = await started();
    writeFixtureReport(join(fx.repo, 'final-report.md'), valid);
    const advanced = await fx.spec('', 'ticket', 'advance', 'TASK-101', '--report-file', 'final-report.md');
    expect(advanced.code, advanced.stderr).toBe(0);
    expect(fx.ticket('TASK-101')?.history.at(-1)).toMatchObject({ role: 'implementer', result: 'done' });
  }, 120_000);
});
