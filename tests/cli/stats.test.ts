// PIP-020: `spec stats` measures each ticket's stages, blocks, reopens, refusals, answers, review rounds and finding classes.
// A command line runs through the CLI entry point in a git copy of chat-mini whose tickets hold the histories below.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { run } from '../../src/cli/run';
import { git } from '../../src/io/git';
import { FileTicketStore } from '../../src/io/ticket-store';
import { fileBarrier } from '../file-barrier';
import { gitFixture, report, tempDir } from '../helpers';
import { stageRecordPath } from './model-lists-helpers';
import { append, check, cli, gitOk, selectionFixture, start, TASK } from './stage-selection-fixture';

type Fx = ReturnType<typeof gitFixture>;
const fixtures: Fx[] = [];
afterAll(() => {
  for (const fx of fixtures) fx.cleanup();
});

/** One finding as a history record keeps it; no class when `cls` is left out. */
const finding = (cites: string, cls?: string, text = 'a finding') => `{ cites: [${cites}], text: "${text}"${cls === undefined ? '' : `, class: ${cls}`} }`;
interface Stage {
  readonly role: string;
  readonly result?: 'done' | 'blocked' | 'reopened';
  readonly verdict?: 'approve' | 'changes';
  readonly findings?: readonly string[];
  readonly refusals?: number;
  readonly duration_s?: number;
  readonly model?: string;
  readonly cost_usd?: number;
  readonly at?: string;
  readonly flakyTests?: string[] | string;
  readonly brief?: unknown;
}
/** A history of stages, one minute apart from `day` (or the stage's own `at`), as the YAML lines of a ticket. */
const historyOf = (day: string, stages: readonly Stage[]): string[] =>
  stages.map((s, i) => {
    const at = s.at ?? `${day}T10:${String(i).padStart(2, '0')}:00.000Z`;
    const findings = s.findings === undefined ? '' : `, findings: [${s.findings.join(', ')}]`;
    const refusals = s.refusals === undefined ? '' : `, refusals: ${s.refusals}`;
    const duration = s.duration_s === undefined ? '' : `, duration_s: ${s.duration_s}`;
    const model = s.model === undefined ? '' : `, model: "${s.model}"`;
    const cost = s.cost_usd === undefined ? '' : `, cost_usd: ${s.cost_usd}`;
    const flaky = s.flakyTests === undefined ? '' : `, flakyTests: ${JSON.stringify(s.flakyTests).replaceAll('\x7f', '\\u007f').replaceAll('\x9b', '\\u009b')}`;
    const brief = s.brief === undefined ? '' : `, brief: ${JSON.stringify(s.brief)}`;
    return `  - { at: "${at}", role: ${s.role}, result: ${s.result ?? 'done'}, summary: x, verdict: ${s.verdict ?? 'null'}, assumed: []${findings}${refusals}${duration}${model}${cost}${flaky}${brief} }`;
  });
const question = (id: string, answer: string | null) => `  - id: ${id}\n    kind: blocker\n    text: A question\n    default: null\n    cites: []\n    answer: ${answer === null ? 'null' : `"${answer}"`}\n    raised_by: null`;
interface TicketSpec {
  readonly id: string;
  readonly type: 'proposal' | 'bug' | 'task';
  readonly status?: string;
  readonly stage?: string;
  readonly lane?: 'docs' | 'tests' | 'build';
  readonly body?: string;
  readonly questions?: readonly string[];
  readonly history?: readonly string[];
}
const ticketFile = (t: TicketSpec): string => {
  const touches = { proposal: 'touches: [providers.ProviderId]', task: 'touches: [PRV-001, PRV-002]', bug: 'touches: []' }[t.type];
  const violates = t.type === 'bug' ? 'violates: [PRV-002/S3]' : 'violates: []';
  const questions = t.questions === undefined || t.questions.length === 0 ? 'questions: []' : `questions:\n${t.questions.join('\n')}`;
  const history = t.history === undefined || t.history.length === 0 ? 'history: []' : `history:\n${t.history.join('\n')}`;
  const lane = t.lane === undefined ? '' : `lane: ${t.lane}\n`;
  return `---\nid: ${t.id}\ntype: ${t.type}\ntitle: A ticket\nstatus: ${t.status ?? 'open'}\nstage: ${t.stage ?? 'null'}\n${lane}${touches}\n${violates}\nchanged: []\n${questions}\n${history}\n---\n${t.body ?? 'A ticket for stats.'}\n`;
};
const fixtureWith = (prefix: string, tickets: readonly TicketSpec[], setup?: (dir: string) => void): Fx => {
  const fx = gitFixture(prefix, {
    setup: (dir) => {
      for (const t of tickets) writeFileSync(join(dir, `tickets/${t.id}.md`), ticketFile(t));
      setup?.(dir);
    },
  });
  fixtures.push(fx);
  return fx;
};

// The histories of PIP-020/S1.
const prop201 = (day: string): TicketSpec => ({
  id: 'PROP-201',
  type: 'proposal',
  questions: [question('Q1', 'yes'), question('Q2', 'no'), question('Q3', null)],
  history: historyOf(day, [
    { role: 'spec-writer' },
    { role: 'spec-review', verdict: 'changes', findings: [finding('PRV-001/S4', 'C1'), finding('PRV-001/R1', 'C4')] },
    { role: 'spec-writer' },
    { role: 'spec-review', verdict: 'approve' },
    { role: 'tester' },
    { role: 'implementer', result: 'blocked' },
    { role: 'tester', result: 'reopened' },
    { role: 'tester' },
    { role: 'implementer', refusals: 1 },
    { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S3', 'C1')] },
    { role: 'implementer' },
    { role: 'reviewer', verdict: 'approve' },
  ]),
});
const bug301 = (day: string): TicketSpec => ({
  id: 'BUG-301',
  type: 'bug',
  history: historyOf(day, [{ role: 'tester' }, { role: 'implementer' }, { role: 'reviewer', verdict: 'approve' }]),
});

const prop202 = (refusals?: number, extra: readonly Stage[] = []): TicketSpec => ({
  id: 'PROP-202',
  type: 'proposal',
  status: 'in_progress',
  stage: 'tester',
  history: historyOf('2026-10-31', [
    { role: 'spec-writer', ...(refusals === undefined ? {} : { refusals }) },
    { role: 'spec-review', verdict: 'approve' },
    ...extra,
  ]),
});

function setPending(gitDir: string, ticket: string, role: string, content: string): string {
  const dir = join(gitDir, 'spec/reports');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${ticket}.${role}.refusals`);
  writeFileSync(path, content);
  return path;
}

interface RefusalStats {
  tickets: { id: string; minimum: number; rounds: Record<string, number>; blocked: number; refusals: number; running: unknown }[];
  totals: { refusals: number; blocked: number };
  roles: { role: string; stages: number }[];
}

const stats = (fx: Fx, ...argv: string[]) => fx.spec('', 'stats', ...argv);
const statsAt = (cwd: string, ...argv: string[]) =>
  run({ argv: ['stats', ...argv, '--root', join(cwd, 'spec')], cwd, env: {}, scriptPath: undefined });

async function statsJson(fx: Fx, ...argv: string[]): Promise<RefusalStats> {
  const out = await stats(fx, ...argv, '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  return JSON.parse(out.stdout) as RefusalStats;
}

// Sample the real CLI on either side of the live ticket write, without sleeping or racing it.
function observeTicketUpdate(id: string, sample: () => Promise<void>) {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- The spy calls it with the live store as its receiver.
  const update = FileTicketStore.prototype.update;
  return vi.spyOn(FileTicketStore.prototype, 'update').mockImplementation(async function (this: FileTicketStore, key, patch, note) {
    if (key !== id) return update.call(this, key, patch, note);
    await sample();
    const result = await update.call(this, key, patch, note);
    await sample();
    return result;
  });
}

function setTestCommand(dir: string, command: string): void {
  const path = join(dir, 'spec/config.json');
  const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  config.testCommand = command;
  writeFileSync(path, JSON.stringify(config));
}

const testerReport = report('role: tester\nticket: PROP-202\nresult: done\nsummary: Tested the proposal');
const wrongTesterReport = report('role: implementer\nticket: PROP-202\nresult: done\nsummary: Incorrect role');
const COLUMNS = ['ticket', 'stages', 'time', 'timed', 'lead time', 'blocked', 'reopened', 'refused', 'answered', 'spec review', 'review', 'findings', 'flaky', 'running'];
const ROLE_COLUMNS = ['role', 'stages', 'time', 'median', 'timed', 'cost', 'costed'];

/** The cells of a table line: runs of text with single spaces, which two or more spaces separate; and where each starts and ends. */
const cellsOf = (line: string): { text: string; start: number; end: number }[] =>
  [...line.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));

/** The table before the totals, as rows of cell texts, the header first; the lines from "total:" on. */
function read(stdout: string) {
  const [tables = ''] = stdout.split(/\n(?:briefs|merges per day|flaky tests):\n/);
  const lines = tables.split('\n');
  const at = lines.findIndex((line) => line.startsWith('total:'));
  expect(at, stdout).toBeGreaterThan(0);
  const roleAt = lines.findIndex((line, index) => index > at && line.trimStart().startsWith('role'));
  const table = lines.slice(0, at).filter((line) => line.trim() !== '' && !/^[\s\-─|+=]+$/.test(line));
  const parsed = table.map(cellsOf);
  const header = parsed[0]?.map((c) => c.text) ?? [];
  const totals = lines.slice(at, roleAt < 0 ? undefined : roleAt).filter((line) => line.trim() !== '');
  const roles = roleAt < 0
    ? []
    : lines.slice(roleAt).filter((line) => line.trim() !== '' && !/^[\s\-─|+=]+$/.test(line)).map(cellsOf);
  return {
    header,
    cell: (row: readonly string[] | undefined, column: string) => row?.[header.indexOf(column)],
    rows: parsed.slice(1).map((row) => row.map((c) => c.text)),
    parsed,
    totals,
    roleHeader: roles[0]?.map((c) => c.text) ?? [],
    roleRows: roles.slice(1).map((row) => row.map((c) => c.text)),
    roleParsed: roles,
  };
}

function datedGit(repo: string, committedAt: string, args: string[], authoredAt = committedAt): string {
  const out = git(repo, args, { GIT_COMMITTER_DATE: committedAt, GIT_AUTHOR_DATE: authoredAt });
  expect(out.code, out.stderr).toBe(0);
  return out.stdout.trim();
}

function dateFixtureBase(fx: Fx, at: string): string {
  datedGit(fx.repo, at, ['commit', '--amend', '--no-edit', '--reset-author', '-q']);
  return gitOk(fx, 'rev-parse', 'HEAD').trim();
}

// Keep the fixture tree fixed so merge qualification depends on topology and commit messages.
function datedCommit(fx: Fx, parents: [string, ...string[]], message: string, committedAt: string, authoredAt?: string): string {
  return datedGit(fx.repo, committedAt, [
    'commit-tree', `${parents[0]}^{tree}`, ...parents.flatMap((parent) => ['-p', parent]), '-m', message,
  ], authoredAt);
}

const completion = (ticket: string) => `Merge ticket/${ticket}\n\nSpec-Ticket: ${ticket}`;

function setBaseBranch(repo: string, baseBranch: string): void {
  const path = join(repo, 'spec/config.json');
  const config = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  writeFileSync(path, JSON.stringify({ ...config, baseBranch }));
}

async function timingStats(repo: string, ...args: string[]) {
  const text = await statsAt(repo, ...args);
  const json = await statsAt(repo, ...args, '--format', 'json');
  expect(text.code, text.stderr).toBe(0);
  expect(json.code, json.stderr).toBe(0);
  return {
    text: text.stdout,
    table: read(text.stdout),
    json: JSON.parse(json.stdout) as {
      tickets: { id: string; lead_time_s: number | null }[];
      roles: { role: string; median_s: number | null; stages: number; timed: number }[];
      mergesByDay: Record<string, number>;
    },
  };
}

function expectMerges(output: Awaited<ReturnType<typeof timingStats>>, days: Record<string, number>): void {
  expect.soft(output.json.mergesByDay).toEqual(days);
  const heading = '\nmerges per day:\n';
  const lines = Object.entries(days).map(([day, count]) => `${day} ${count}`);
  if (lines.length === 0) {
    expect.soft(output.text).not.toContain('merges per day:');
  } else {
    const section = output.text.split(heading)[1]?.split('\n\n')[0];
    expect.soft(section?.trimEnd().split('\n')).toEqual(lines);
  }
}

const briefRow = (ticket: string, entry: number, role: string, tokens: number, budget: number) => ({ ticket, entry, role, tokens, budget });
type BriefRow = ReturnType<typeof briefRow>;

async function briefStats(cwd: string, ...args: string[]) {
  const text = await statsAt(cwd, ...args);
  expect(text.code, text.stderr).toBe(0);
  const json = await statsAt(cwd, ...args, '--format', 'json');
  expect(json.code, json.stderr).toBe(0);
  return { text: text.stdout, json: JSON.parse(json.stdout) as Record<string, unknown> };
}

function expectBriefStats(
  output: Awaited<ReturnType<typeof briefStats>>, stages: readonly BriefRow[],
  overByTicket: Record<string, number>, overByRole: Record<string, number>,
  byTicket: string, byRole: string,
) {
  const section = /\n\nbriefs:\n([\s\S]*?)(?=\n\n(?:merges per day|flaky tests):\n|$)/.exec(output.text)?.[1];
  const lines = (section ?? '').trimEnd().split('\n').filter((line) => line.trim() !== '' && !/^[\s\-─|+=]+$/.test(line));
  const table = lines.slice(0, -2);
  expect.soft(table.map((line) => line.trim().replace(/\s+/g, ' '))).toEqual([
    'ticket entry role tokens budget',
    ...stages.map(({ ticket, entry, role, tokens, budget }) => `${ticket} ${entry} ${role} ${tokens} ${budget}`),
  ]);
  if (table.length === stages.length + 1) {
    const cells = table.map(cellsOf);
    for (const [column, name] of ['ticket', 'entry', 'role', 'tokens', 'budget'].entries()) {
      const starts = new Set(cells.map((row) => row[column]?.start));
      const ends = new Set(cells.map((row) => row[column]?.end));
      expect.soft(starts.size === 1 || ends.size === 1, `column ${name} is aligned`).toBe(true);
    }
  }
  expect.soft(lines.slice(-2)).toEqual([
    `over budget by ticket: ${byTicket}`,
    `over budget by role: ${byRole}`,
  ]);
  expect.soft(output.json['briefs']).toEqual({ stages, overByTicket, overByRole });
}

it('PIP-047/S4 Show the largest measured stages and count those that started over budget', async () => {
  const bug = 'BUG-302';
  const bugDay = '2026-10-21';
  const resumed = { tokens: 4000, budget: 1 };
  const barrier = fileBarrier(tempDir('stats-brief-check-'));
  const fx = fixtureWith('stats-brief-sorting', [{
    id: TASK,
    type: 'task',
    status: 'done',
    history: historyOf('2026-10-20', [
      { role: 'implementer', brief: { tokens: 900, budget: 700 } },
      { role: 'implementer', result: 'reopened', brief: { tokens: 3000, budget: 1 } },
      { role: 'implementer', result: 'blocked', brief: { tokens: 1100, budget: 1200 } },
      { role: 'implementer', brief: { tokens: 900, budget: 900 } },
      { role: 'reviewer', verdict: 'approve' },
    ]),
  }, {
    id: bug,
    type: 'bug',
    status: 'in_progress',
    stage: 'implementer',
    history: historyOf(bugDay, [
      { role: 'tester', brief: { tokens: 900, budget: 800 } },
      { role: 'implementer', result: 'blocked', brief: { tokens: 600, budget: 100 } },
    ]),
  }], (dir) => {
    setTestCommand(dir, `${barrier.pauseInShell}\nprintf '%s\\n' '{"testResults":[{"assertionResults":[{"title":"PRV-002/S3 Fallback provider also rate-limits","status":"passed"}]}]}' > "{report}"`);
  });
  const worktree = tempDir('stats-brief-resumed-');
  gitOk(fx, 'worktree', 'add', '-b', `ticket/${bug}`, worktree);
  onTestFinished(() => { fx.git('worktree', 'remove', '--force', worktree); });
  const startPath = stageRecordPath(fx, bug);
  mkdirSync(join(fx.repo, '.git/spec/stages'), { recursive: true });
  writeFileSync(startPath, JSON.stringify({ stage: 'implementer', started: '2026-10-26T12:00:00.000Z', entries: 2, brief: resumed }));

  const taskRows = [
    briefRow(TASK, 3, 'implementer', 1100, 1200),
    briefRow(TASK, 1, 'implementer', 900, 700),
    briefRow(TASK, 4, 'implementer', 900, 900),
  ] as const;
  const bugRows = [briefRow(bug, 1, 'tester', 900, 800), briefRow(bug, 2, 'implementer', 600, 100)] as const;
  const rows = [taskRows[0], bugRows[0], taskRows[1], taskRows[2], bugRows[1]];
  const message = report(`role: implementer\nticket: ${bug}\nresult: done\nsummary: Finished the repair`);
  let finished = false;
  const recording = cli(worktree, join(worktree, 'spec'), message, ['ticket', 'advance', bug]).finally(() => { finished = true; });
  try {
    expect(await barrier.waitUntilReady('advance did not reach the report check', { exited: () => finished })).toBe(true);
    expectBriefStats(await briefStats(fx.repo, TASK, bug), rows, { [bug]: 2, [TASK]: 1 },
      { tester: 1, implementer: 2 }, 'BUG-302 2/2, TASK-101 1/3', 'tester 1/1, implementer 2/4');
    expectBriefStats(await briefStats(fx.repo, TASK), taskRows, { [TASK]: 1 }, { implementer: 1 },
      'TASK-101 1/3', 'implementer 1/3');
    expectBriefStats(await briefStats(fx.repo, TASK, bug, '--since', bugDay), bugRows, { [bug]: 2 }, { tester: 1, implementer: 1 },
      'BUG-302 2/2', 'tester 1/1, implementer 1/1');
  } finally {
    barrier.release();
    const out = await recording;
    expect(out.code, out.stderr).toBe(0);
  }
  expectBriefStats(await briefStats(fx.repo, TASK, bug), [briefRow(bug, 3, 'implementer', 4000, 1), ...rows],
    { [bug]: 3, [TASK]: 1 }, { tester: 1, implementer: 3 }, 'BUG-302 3/3, TASK-101 1/3', 'tester 1/1, implementer 3/5');
}, 120_000);

it('PIP-047/S5 Missing or malformed measurements leave other stats usable', async () => {
  const known = { tokens: 400, budget: 400 };
  const ticket = (brief: unknown): TicketSpec => ({
    id: TASK, type: 'task', status: 'in_progress', stage: 'implementer',
    history: historyOf('2026-10-20', [{ role: 'implementer', duration_s: 125 }, { role: 'reviewer', verdict: 'changes', brief }]),
  });
  const fx = fixtureWith('stats-brief-malformed', [ticket(known)]);
  const worktree = tempDir('stats-brief-malformed-ticket-');
  gitOk(fx, 'worktree', 'add', '-b', `ticket/${TASK}`, worktree);
  onTestFinished(() => { fx.git('worktree', 'remove', '--force', worktree); });
  const path = `tickets/${TASK}.md`;
  const startPath = stageRecordPath(fx, TASK);
  mkdirSync(join(fx.repo, '.git/spec/stages'), { recursive: true });
  writeFileSync(startPath, JSON.stringify({ stage: 'implementer', started: '2026-10-27T12:00:00.000Z', entries: 2 }));
  const gitDir = gitOk(fx, '-C', worktree, 'rev-parse', '--absolute-git-dir');
  const pending = setPending(gitDir, TASK, 'implementer', '2 1\n');
  const state = () => [join(fx.repo, path), join(worktree, path), startPath, pending].map((file) => readFileSync(file, 'utf8'));

  const invalid = [
    400,
    ...(['tokens', 'budget'] as const).flatMap((key) => [undefined, 1.5, 0, -1, '400'].map((value) => ({ ...known, [key]: value }))),
  ];
  for (const [index, brief] of [known, ...invalid].entries()) {
    writeFileSync(join(worktree, path), ticketFile(ticket(brief)));
    const before = state();
    const check = async (cwd: string) => {
      const output = await briefStats(cwd);
      const row = read(output.text).rows.find(([id]) => id === TASK);
      expect(row?.slice(1, 4)).toEqual(['2/2', '0:02:05', '1/2']);
      expect(output.json['tickets']).toContainEqual(expect.objectContaining({ id: TASK, stages: 2, duration_s: 125, timed: 1 }));
      if (index === 0) {
        expectBriefStats(output, [briefRow(TASK, 2, 'reviewer', 400, 400)], { [TASK]: 0 }, { reviewer: 0 },
          'TASK-101 0/1', 'reviewer 0/1');
      } else {
        expect.soft(output.text).not.toContain('\nbriefs:\n');
        expect.soft(output.json).not.toHaveProperty('briefs');
      }
    };
    for (const cwd of [fx.repo, worktree]) await check(cwd);
    const lint = await cli(worktree, join(worktree, 'spec'), '', ['lint', '--format', 'json']);
    const findings = JSON.parse(lint.stdout) as { findings: { rule: string; file: string; severity: string }[] };
    expect(findings.findings).not.toContainEqual(expect.objectContaining({ rule: 'L020', file: path, severity: 'error' }));
    await check(worktree);
    expect(state()).toEqual(before);
  }
}, 120_000);

async function expectRefusals(fx: Fx, id: string, running: string, rowCount: number, jsonRunning: unknown, blocked?: number) {
  const text = await stats(fx, id);
  expect(text.code, text.stderr).toBe(0);
  const table = read(text.stdout);
  const row = table.rows.find((item) => item[0] === id);
  const json = await statsJson(fx, id);
  const ticket = json.tickets[0];
  expect.soft({
    text: { running: row?.at(-1), refusals: table.cell(row, 'refused'), total: /, (\d+) refused,/.exec(table.totals[0] ?? '')?.[1] },
    json: { id: ticket?.id, running: ticket?.running, refusals: ticket?.refusals, total: json.totals.refusals },
  }).toEqual({
    text: { running, refusals: String(rowCount), total: String(rowCount) },
    json: { id, running: jsonRunning, refusals: rowCount, total: rowCount },
  });
  if (blocked !== undefined) {
    expect.soft(table.cell(row, 'blocked')).toBe(String(blocked));
    expect.soft(json.tickets[0]?.blocked).toBe(blocked);
    expect.soft(json.totals.blocked).toBe(blocked);
  }
}

describe('PIP-020 spec stats', () => {
  it('PIP-020/S1 One row per ticket, then the totals', async () => {
    const fx = fixtureWith('stats-s1', [prop201('2026-10-20'), bug301('2026-10-30')]);
    const out = await stats(fx);
    expect(out.code, out.stderr).toBe(0);
    const { header, rows, parsed, totals, roleHeader, roleRows, roleParsed } = read(out.stdout);
    expect(header).toEqual(COLUMNS);
    // The columns are aligned: in each, every cell starts at the same place, or every cell ends at the same place.
    for (let column = 0; column < COLUMNS.length; column++) {
      const cells = parsed.map((row) => row[column]);
      expect(cells.every((c) => c !== undefined), `column ${column}`).toBe(true);
      const starts = new Set(cells.map((c) => c?.start));
      const ends = new Set(cells.map((c) => c?.end));
      expect(starts.size === 1 || ends.size === 1, `column ${COLUMNS[column]} is aligned`).toBe(true);
    }
    expect(rows).toEqual([
      ['BUG-301', '3/3', '-', '0/3', '-', '0', '0', '0', '0', '-', 'approve', '-', '0', '-'],
      ['PROP-201', '11/5', '-', '0/11', '-', '1', '1', '1', '2', 'changes, approve', 'changes, approve', 'C1 2, C4 1', '0', '-'],
    ]);
    expect(totals).toEqual([
      'total: 2 tickets, 14 stages for a minimum of 8, 1 blocked, 1 reopened, 1 refused, 2 answered',
      'spec review: 2.0 rounds to approve, 0% approved in one round (1 ticket)',
      'review: 1.5 rounds to approve, 50% approved in one round (2 tickets)',
      'findings: C1 2, C4 1',
    ]);
    expect(out.stdout).toMatch(/findings: C1 2, C4 1\n\n\s*role/);
    expect(roleHeader).toEqual(ROLE_COLUMNS);
    expect(roleRows).toEqual([
      ['spec-writer', '2', '-', '-', '0/2', '-', '0/2'],
      ['spec-review', '2', '-', '-', '0/2', '-', '0/2'],
      ['tester', '3', '-', '-', '0/3', '-', '0/3'],
      ['implementer', '4', '-', '-', '0/4', '-', '0/4'],
      ['reviewer', '3', '-', '-', '0/3', '-', '0/3'],
    ]);
    expect(roleParsed).toHaveLength(6);
    for (let column = 0; column < ROLE_COLUMNS.length; column++) {
      const cells = roleParsed.map((row) => row[column]);
      expect(cells.every((c) => c !== undefined), `role column ${column}`).toBe(true);
      const starts = new Set(cells.map((c) => c?.start));
      const ends = new Set(cells.map((c) => c?.end));
      expect(starts.size === 1 || ends.size === 1, `role column ${ROLE_COLUMNS[column]} is aligned`).toBe(true);
    }
    // Reading writes nothing.
    expect(fx.git('status', '--porcelain').stdout).toBe('');
  }, 60_000);

  it('PIP-020/S2 JSON output', async () => {
    const fx = fixtureWith('stats-s2', [prop201('2026-10-20'), bug301('2026-10-30')]);
    const out = await stats(fx, 'PROP-201', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    const result = JSON.parse(out.stdout) as {
      spec: string; tickets: unknown[]; totals: Record<string, unknown>; roles: unknown[]; flakyTests: unknown; mergesByDay: unknown;
    };
    expect(result.spec).toMatch(/^spec@\w+/);
    expect(result.flakyTests).toEqual({});
    expect.soft(result.mergesByDay).toEqual({});
    expect(result.tickets).toEqual([
      {
        id: 'PROP-201',
        type: 'proposal',
        stages: 11,
        minimum: 5,
        rounds: { 'spec-writer': 2, 'spec-review': 2, tester: 2, implementer: 3, reviewer: 2 },
        blocked: 1,
        reopened: 1,
        refusals: 1,
        answered: 2,
        specReview: ['changes', 'approve'],
        review: ['changes', 'approve'],
        findings: { C1: 2, C4: 1 },
        duration_s: null,
        timed: 0,
        lead_time_s: null,
        flaky: 0,
        running: null,
      },
    ]);
    expect(result.roles).toEqual([
      { role: 'spec-writer', stages: 2, duration_s: null, median_s: null, timed: 0, cost_usd: null, costed: 0 },
      { role: 'spec-review', stages: 2, duration_s: null, median_s: null, timed: 0, cost_usd: null, costed: 0 },
      { role: 'tester', stages: 2, duration_s: null, median_s: null, timed: 0, cost_usd: null, costed: 0 },
      { role: 'implementer', stages: 3, duration_s: null, median_s: null, timed: 0, cost_usd: null, costed: 0 },
      { role: 'reviewer', stages: 2, duration_s: null, median_s: null, timed: 0, cost_usd: null, costed: 0 },
    ]);
    expect(result.totals).toMatchObject({
      tickets: 1,
      stages: 11,
      minimum: 5,
      blocked: 1,
      reopened: 1,
      refusals: 1,
      answered: 2,
      specReview: { approved: 1, meanRounds: 2, firstRound: 0 },
      review: { approved: 1, meanRounds: 2, firstRound: 0 },
      findings: { C1: 2, C4: 1 },
    });
  }, 60_000);

  it('PIP-020/S2 JSON output, no ticket approved by a review', async () => {
    // PROP-204's latest spec-review verdict is changes and it has no reviewer verdict.
    const fx = fixtureWith('stats-s2-none', [
      { id: 'PROP-204', type: 'proposal', history: historyOf('2026-10-25', [{ role: 'spec-writer' }, { role: 'spec-review', verdict: 'approve' }, { role: 'spec-review', verdict: 'changes' }]) },
    ]);
    const json = await stats(fx, 'PROP-204', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const result = JSON.parse(json.stdout) as { totals: { specReview: unknown; review: unknown; findings: unknown } };
    expect(result.totals.review).toEqual({ approved: 0, meanRounds: null, firstRound: null });
    expect(result.totals.specReview).toEqual({ approved: 0, meanRounds: null, firstRound: null });
    expect(result.totals.findings).toEqual({});
    const text = await stats(fx, 'PROP-204');
    expect(text.code, text.stderr).toBe(0);
    const lines = text.stdout.split('\n');
    expect(lines).toContain('review: no ticket approved yet');
    expect(lines).toContain('spec review: no ticket approved yet');
    expect(lines).toContain('findings: none');
  }, 60_000);

  it('PIP-020/S3 Which tickets are measured', async () => {
    const fx = fixtureWith('stats-s3', [prop201('2026-10-20'), bug301('2026-10-30'), prop202()]);
    setPending(join(fx.repo, '.git'), 'PROP-202', 'tester', '2 0\n');
    const ids = (stdout: string) => read(stdout).rows.map((row) => row[0]);
    const all = await stats(fx);
    expect(all.code, all.stderr).toBe(0);
    // TASK-101 has neither history nor a running stage; PROP-202's running tester stage is not counted as recorded.
    expect(ids(all.stdout)).toEqual(['BUG-301', 'PROP-201', 'PROP-202']);
    expect(read(all.stdout).rows[2]?.slice(0, 2)).toEqual(['PROP-202', '2/5']);
    expect(read(all.stdout).rows[2]?.at(-1)).toBe('tester 0/3');
    expect((await statsJson(fx, 'PROP-202')).tickets[0]?.running).toEqual({ role: 'tester', attempts: 0, limit: 3 });
    // --since keeps the tickets whose first entry was recorded on or after that day.
    const since = await stats(fx, '--since', '2026-10-30');
    expect(since.code, since.stderr).toBe(0);
    expect(ids(since.stdout)).toEqual(['BUG-301', 'PROP-202']);
    // A ticket named on the command line is shown even with an empty history.
    const named = await stats(fx, 'TASK-101');
    expect(named.code, named.stderr).toBe(0);
    const namedTable = read(named.stdout);
    expect(namedTable.rows.map((row) => row.filter((_, n) => !['lead time', 'flaky'].includes(namedTable.header[n] ?? ''))))
      .toEqual([['TASK-101', '0/2', '-', '0/0', '0', '0', '0', '0', '-', '-', '-', '-']]);
    expect(namedTable.roleHeader).toEqual([]);
    expect(named.stdout).toMatch(/findings: none\n?$/);
    // No ticket left: one line, exit 0; in JSON, no tickets.
    const none = await stats(fx, '--since', '2026-11-01');
    expect(none.code, none.stderr).toBe(0);
    expect(none.stdout.trim()).toBe('no tickets with a recorded stage');
    const noneJson = await stats(fx, '--since', '2026-11-01', '--format', 'json');
    expect(noneJson.code, noneJson.stderr).toBe(0);
    expect((JSON.parse(noneJson.stdout) as { tickets: unknown[]; roles: unknown[] })).toMatchObject({ tickets: [], roles: [] });
    const namedJson = await stats(fx, 'TASK-101', '--format', 'json');
    expect(namedJson.code, namedJson.stderr).toBe(0);
    expect((JSON.parse(namedJson.stdout) as { roles: unknown[] }).roles).toEqual([]);
  }, 120_000);

  it('PIP-020/S3 Which tickets are measured, the day is a UTC day', async () => {
    const fx = fixtureWith('stats-s3-utc', [
      { id: 'TASK-102', type: 'task', history: historyOf('2026-10-29', [{ role: 'implementer', at: '2026-10-29T23:59:59.999Z' }]) },
      { id: 'TASK-103', type: 'task', history: historyOf('2026-10-30', [{ role: 'implementer', at: '2026-10-30T00:00:00.000Z' }]) },
    ]);
    const out = await stats(fx, '--since', '2026-10-30');
    expect(out.code, out.stderr).toBe(0);
    expect(read(out.stdout).rows.map((row) => row[0])).toEqual(['TASK-103']);
    // A ticket's first entry decides, not a later one.
    const later = fixtureWith('stats-s3-first', [
      { id: 'TASK-102', type: 'task', history: historyOf('2026-10-29', [{ role: 'implementer', at: '2026-10-20T10:00:00.000Z' }, { role: 'reviewer', verdict: 'approve', at: '2026-10-31T10:00:00.000Z' }]) },
    ]);
    const first = await stats(later, '--since', '2026-10-30');
    expect(first.stdout.trim()).toBe('no tickets with a recorded stage');
  }, 120_000);

  it('PIP-020/S4 A history recorded by an earlier version', async () => {
    const old = (cls: string | undefined): TicketSpec => ({
      id: 'PROP-205',
      type: 'proposal',
      history: historyOf('2026-10-10', [
        { role: 'spec-writer' },
        { role: 'tester' },
        { role: 'implementer' },
        { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S3', cls)] },
        { role: 'implementer' },
        { role: 'reviewer', verdict: 'approve' },
      ]),
    });
    const fx = fixtureWith('stats-s4', [old(undefined)]);
    const out = await stats(fx, 'PROP-205');
    expect(out.code, out.stderr).toBe(0);
    const row = ['PROP-205', '6/4', '-', '0/6', '-', '0', '0', '0', '0', '-', 'changes, approve', 'unclassified 1', '0', '-'];
    expect.soft(read(out.stdout).rows).toEqual([row]);
    // A class outside the finding classes, as a hand-edited history may hold, is unclassified too.
    writeFileSync(join(fx.repo, 'tickets/PROP-205.md'), ticketFile(old('C10')));
    const edited = await stats(fx, 'PROP-205');
    expect(edited.code, edited.stderr).toBe(0);
    expect.soft(read(edited.stdout).rows).toEqual([row]);
    // Findings of the classes count in class order, with other and unclassified last.
    const mixed: TicketSpec = {
      id: 'PROP-205',
      type: 'proposal',
      history: historyOf('2026-10-10', [
        { role: 'spec-writer' },
        { role: 'tester' },
        { role: 'implementer' },
        { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S3', 'C10'), finding('PRV-001/S3', 'other'), finding('PRV-001/S3', 'C9'), finding('PRV-001/S3'), finding('PRV-001/S3', 'C2'), finding('PRV-001/S3', 'C9')] },
      ]),
    };
    writeFileSync(join(fx.repo, 'tickets/PROP-205.md'), ticketFile(mixed));
    const ordered = await stats(fx, 'PROP-205');
    const table = read(ordered.stdout);
    expect(table.cell(table.rows[0], 'findings')).toBe('C2 1, C9 2, other 1, unclassified 2');
    expect(table.totals.at(-1)).toBe('findings: C2 1, C9 2, other 1, unclassified 2');
  }, 120_000);

  it.each([
    ['ticket only', ''],
    ['shared footer paragraph', '\nSigned-off-by: Alice'],
    ['separate attribution paragraph', '\n\nSigned-off-by: Alice'],
  ])('PIP-020/S20 Lead time spans the first stage start to completion merge creation (%s)', async (_layout, attribution) => {
    const fx = fixtureWith('stats-s20', [
      { id: 'PROP-201', type: 'proposal', status: 'done', history: historyOf('2026-12-17', [
        { role: 'spec-writer', at: '2026-12-17T00:10:00.500Z', duration_s: 1200, brief: { tokens: 900, budget: 700 } },
        { role: 'implementer', duration_s: 600 },
      ]) },
      { id: 'TASK-101', type: 'task', status: 'done', history: historyOf('2026-12-17', [{ role: 'implementer', duration_s: 60 }]) },
      { id: 'TASK-102', type: 'task', status: 'done', history: historyOf('2026-12-16', [{ role: 'implementer', duration_s: 60 }]) },
    ], (repo) => {
      setBaseBranch(repo, 'delivery');
    });
    const filed = dateFixtureBase(fx, '2026-12-15T12:00:00Z');
    const work = datedCommit(fx, [filed], 'Ticket work', '2026-12-17T11:00:00Z');
    const singleParent = datedCommit(fx, [filed], completion('PROP-201'), '2026-12-17T12:00:00Z');
    const subjectOnly = datedCommit(fx, [singleParent, work], 'Merge ticket/PROP-201', '2026-12-17T13:00:00Z');
    const duplicate = datedCommit(fx, [subjectOnly, work], `${completion('PROP-201')}\nSpec-Ticket: PROP-201`, '2026-12-17T14:00:00Z');
    const sideMerge = datedCommit(fx, [filed, work], completion('PROP-201'), '2026-12-17T15:00:00Z');
    const beforeGate = datedCommit(fx, [duplicate, sideMerge], 'Merge a side branch', '2026-12-17T16:00:00Z');
    const propMerge = datedCommit(fx, [beforeGate, work], completion('PROP-201') + attribution, '2026-12-18T00:10:00Z', '2026-12-17T23:59:00Z');
    datedGit(fx.repo, '2026-12-17T16:00:00Z', ['update-ref', '--create-reflog', 'refs/heads/delivery', beforeGate]);
    datedGit(fx.repo, '2026-12-18T00:20:00Z', ['update-ref', '-m', 'publish PROP-201', 'refs/heads/delivery', propMerge, beforeGate]);

    // This repeat qualifies, but is later in first-parent order and earlier by committer time.
    const repeat = datedCommit(fx, [propMerge, work], completion('PROP-201'), '2026-12-17T23:58:00Z');
    const task101 = datedCommit(fx, [repeat, work], completion('TASK-101'), '2026-12-18T01:59:59+02:00');
    const task102 = datedCommit(fx, [task101, work], completion('TASK-102'), '2026-12-18T00:21:00Z');
    datedGit(fx.repo, '2026-12-18T00:22:00Z', ['update-ref', 'refs/heads/delivery', task102, propMerge]);

    for (const { args, ids, days } of [
      { args: [], ids: ['PROP-201', 'TASK-101', 'TASK-102'], days: { '2026-12-17': 1, '2026-12-18': 2 } },
      { args: ['--since', '2026-12-17'], ids: ['PROP-201', 'TASK-101'], days: { '2026-12-17': 1, '2026-12-18': 1 } },
      { args: ['PROP-201', 'TASK-102', '--since', '2026-12-17'], ids: ['PROP-201'], days: { '2026-12-18': 1 } },
    ]) {
      const output = await timingStats(fx.repo, ...args);
      expect.soft(output.table.rows.map(([id]) => id)).toEqual(ids);
      expect.soft(output.json.tickets.map(({ id }) => id)).toEqual(ids);
      const prop = output.table.rows.find(([id]) => id === 'PROP-201');
      expect.soft(output.table.cell(prop, 'time')).toBe('0:30:00');
      expect.soft(output.table.cell(prop, 'lead time')).toBe('24:19:59');
      expect.soft(output.json.tickets.find(({ id }) => id === 'PROP-201')?.lead_time_s).toBe(87599);
      expect.soft(output.text).toMatch(/^over budget by role:[^\n]*\n\nmerges per day:$/m);
      expectMerges(output, days);
    }
  }, 60_000);

  it('PIP-020/S21 Stats reports only the timing evidence it has', async () => {
    const task101 = (at: string, duration_s?: number): TicketSpec => ({
      id: 'TASK-101', type: 'task', status: 'done', history: historyOf('2026-12-18', [
        { role: 'implementer', at, ...(duration_s === undefined ? {} : { duration_s }) },
        { role: 'reviewer', verdict: 'approve', at: '2026-12-18T00:12:00Z', duration_s: 180, flakyTests: ['opens a draft'] },
      ]),
    });
    const initial = task101('2026-12-18T00:06:00Z');
    const fx = fixtureWith('stats-s21', [initial, {
      id: 'TASK-102', type: 'task', status: 'in_progress',
      history: historyOf('2026-12-17', [{ role: 'implementer', duration_s: 60 }]),
    }]);
    const base = dateFixtureBase(fx, '2026-12-17T12:00:00Z');
    const work = datedCommit(fx, [base], 'TASK-101 work', '2026-12-18T00:08:00Z');
    const landed = datedCommit(fx, [base, work], completion('TASK-101'), '2026-12-18T00:10:00Z');
    datedGit(fx.repo, '2026-12-18T00:20:00Z', ['update-ref', 'refs/heads/main', landed, base]);
    const nextWork = datedCommit(fx, [landed], 'TASK-102 work', '2026-12-18T00:21:00Z');
    const testing = datedCommit(fx, [landed, nextWork], completion('TASK-102'), '2026-12-18T00:22:00Z');
    datedGit(fx.repo, '2026-12-18T00:22:00Z', ['update-ref', `refs/spec/merge/TASK-102/${process.pid}`, testing]);

    for (const ticket of [initial, task101('not an instant', 60), task101('2026-12-18T00:11:00.500Z', 60)]) {
      writeFileSync(join(fx.repo, 'tickets/TASK-101.md'), ticketFile(ticket));
      const output = await timingStats(fx.repo);
      expect.soft(output.table.rows.map((row) => [row[0], output.table.cell(row, 'lead time')]))
        .toEqual([['TASK-101', '-'], ['TASK-102', '-']]);
      expect.soft(output.json.tickets.map(({ id, lead_time_s }) => [id, lead_time_s]))
        .toEqual([['TASK-101', null], ['TASK-102', null]]);
      expectMerges(output, { '2026-12-18': 1 });
      expect.soft(output.text).toMatch(/^[ \t]*reviewer[ \t]+1[^\n]*\n\nmerges per day:\n2026-12-18 1\n\nflaky tests:$/m);
    }

    expectMerges(await timingStats(fx.repo, 'TASK-102'), {});
  }, 60_000);

  it('PIP-020/S22 Tester and implementer medians use the selected recorded stages', async () => {
    const fx = fixtureWith('stats-s22', [
      { id: 'PROP-201', type: 'proposal', history: historyOf('2026-12-17', [
        { role: 'spec-writer' },
        { role: 'tester', duration_s: 40 }, { role: 'tester', duration_s: 81 },
        { role: 'implementer', duration_s: 100 }, { role: 'implementer' },
      ]) },
      { id: 'PROP-202', type: 'proposal', history: historyOf('2026-12-16', [
        { role: 'tester', duration_s: 900 }, { role: 'implementer', duration_s: 900 },
      ]) },
      { id: 'PROP-203', type: 'proposal', history: historyOf('2026-12-17', [{ role: 'tester', duration_s: 800 }]) },
      { id: 'PROP-204', type: 'proposal', status: 'in_progress', stage: 'implementer', history: historyOf('2026-12-17', [{ role: 'spec-writer' }]) },
    ]);
    const { table, json } = await timingStats(fx.repo, 'PROP-201', 'PROP-202', 'PROP-204', '--since', '2026-12-17');
    expect(table.rows.map(([id]) => id)).toEqual(['PROP-201', 'PROP-204']);
    expect(json.tickets.map(({ id }) => id)).toEqual(['PROP-201', 'PROP-204']);
    const tester = table.roleRows.find(([role]) => role === 'tester');
    const implementer = table.roleRows.find(([role]) => role === 'implementer');
    expect(tester?.slice(3, 5)).toEqual(['0:01:00', '2/2']);
    expect(implementer?.slice(3, 5)).toEqual(['0:01:40', '1/2']);
    expect(json.roles.find(({ role }) => role === 'tester')).toMatchObject({ median_s: 60, timed: 2, stages: 2 });
    expect(json.roles.find(({ role }) => role === 'implementer')).toMatchObject({ median_s: 100, timed: 1, stages: 2 });
  }, 60_000);

  it('PIP-020/S23 Stats succeeds without usable merge history', async () => {
    const fx = fixtureWith('stats-s23', [{
      id: 'TASK-101', type: 'task', status: 'done',
      history: historyOf('2026-12-17', [{ role: 'implementer', duration_s: 60 }]),
    }]);
    const base = dateFixtureBase(fx, '2026-12-17T12:00:00Z');
    const work = datedCommit(fx, [base], 'Ticket work', '2026-12-18T00:05:00Z');
    const merge = datedCommit(fx, [base, work], completion('TASK-101'), '2026-12-18T00:10:00Z');
    const tip = datedCommit(fx, [merge], 'Later change', '2026-12-18T00:20:00Z');
    datedGit(fx.repo, '2026-12-18T00:20:00Z', ['update-ref', 'refs/heads/main', tip, base]);

    const check = async (label: string, repo: string) => {
      const output = await timingStats(repo, 'TASK-101');
      expect.soft(output.table.cell(output.table.rows[0], 'lead time'), label).toBe('-');
      expect.soft(output.json.tickets, label).toMatchObject([{ id: 'TASK-101', lead_time_s: null }]);
      expectMerges(output, {});
    };

    // At depth three, Git still sees both parents of the merge on the shallow clone's base.
    const shallow = tempDir('stats-s23-shallow-');
    gitOk(fx, 'clone', '--quiet', '--no-local', '--depth=3', fx.repo, shallow);
    expect(git(shallow, ['rev-parse', '--is-shallow-repository']).stdout.trim()).toBe('true');
    expect(git(shallow, ['rev-list', '--first-parent', '--merges', 'main']).stdout.trim()).toBe(merge);
    await check('shallow base with a visible merge', shallow);

    setBaseBranch(fx.repo, 'missing-base');
    await check('unresolvable configured base', fx.repo);
    setBaseBranch(fx.repo, 'main');

    const rewritten = datedCommit(fx, [base], 'Replacement history', '2026-12-18T00:30:00Z');
    datedGit(fx.repo, '2026-12-18T00:30:00Z', ['update-ref', 'refs/heads/main', rewritten, tip]);
    await check('rewritten base without the merge', fx.repo);

    rmSync(join(fx.repo, '.git'), { recursive: true });
    await check('ticket store outside Git', fx.repo);
  }, 60_000);

  it('PIP-020/S18 Flaky tests are counted from recorded history', async () => {
    const opened = 'opens a draft';
    const saved = 'saves a draft';
    const renamed = 'renames a draft';
    const mergedFlake = 'lists drafts';
    const controlName = 'z draft\r\x1b\x7f\x9b';
    const f = selectionFixture({
      select: false,
      setup(dir) {
        const tickets: TicketSpec[] = [
          { id: TASK, type: 'task', history: historyOf('2026-10-10', [
            { role: 'implementer', flakyTests: [opened, saved] },
            { role: 'reviewer', verdict: 'changes', flakyTests: 'malformed flaky list' },
            { role: 'implementer', flakyTests: [opened] },
            { role: 'reviewer', verdict: 'changes' },
          ]) },
          { id: 'TASK-102', type: 'task', status: 'done', history: historyOf('2026-10-15', [
            { role: 'implementer', flakyTests: [opened, renamed] }, { role: 'reviewer', verdict: 'approve' },
          ]) },
          bug301('2026-10-20'),
          { id: 'TASK-103', type: 'task', history: historyOf('2026-10-01', [
            { role: 'implementer', flakyTests: [controlName] },
          ]) },
        ];
        for (const ticket of tickets) writeFileSync(join(dir, 'tickets', ticket.id + '.md'), ticketFile(ticket));
      },
      configure(cfg, _selected, full) { cfg.testCommand = full.replace(" '{filter}'", ''); },
    });
    gitOk(f.fx, 'switch', '-qc', 'ticket/TASK-102');
    append(f.fx.repo, 'src/app.ts', '\n// Ticket code\n');
    gitOk(f.fx, 'commit', '-qam', 'Ticket code');
    gitOk(f.fx, 'switch', '-q', 'main');
    f.flaky(mergedFlake);
    const merged = await f.fx.spec('', 'merge', 'TASK-102');
    expect(merged.code, merged.stdout + merged.stderr).toBe(0);
    expect(merged.stderr).toContain(`flaky: ${mergedFlake} failed, then passed on the rerun`);

    const json = async (...argv: string[]) => {
      const out = await stats(f.fx, ...argv, '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      return JSON.parse(out.stdout) as { tickets: { id: string; flaky: number }[]; flakyTests: Record<string, number> };
    };
    const text = async (...argv: string[]) => {
      const out = await stats(f.fx, ...argv);
      expect(out.code, out.stderr).toBe(0);
      return out.stdout;
    };
    const table = await text();
    const ticketTable = read(table);
    expect(Object.fromEntries(ticketTable.rows.map((row) => [row[0], ticketTable.cell(row, 'flaky')]))).toEqual({
      'BUG-301': '0', 'TASK-101': '3', 'TASK-102': '2', 'TASK-103': '1',
    });
    const section = table.split('\nflaky tests:\n')[1]?.trimEnd().split('\n');
    expect(section).toEqual([
      '3 opens a draft', '1 renames a draft', '1 saves a draft',
      expect.stringMatching(/^1 z draft(?:\\r|\\x0d|\\u000d|\\u\{d\})(?:\\x1b|\\u001b|\\u\{1b\})(?:\\x7f|\\u007f|\\u\{7f\})(?:\\x9b|\\u009b|\\u\{9b\})$/i),
    ]);
    const all = await json();
    expect(all.tickets.map(({ id, flaky }) => [id, flaky])).toEqual([
      ['BUG-301', 0], ['TASK-101', 3], ['TASK-102', 2], ['TASK-103', 1],
    ]);
    expect(all.flakyTests).toEqual({ [opened]: 3, [saved]: 1, [renamed]: 1, [controlName]: 1 });
    expect((await json('TASK-102')).flakyTests).toEqual({ [opened]: 1, [renamed]: 1 });
    expect((await json('TASK-102')).tickets).toMatchObject([{ id: 'TASK-102', flaky: 2 }]);
    expect((await text('TASK-102')).split('\nflaky tests:\n')[1]?.trim()).toBe('1 opens a draft\n1 renames a draft');
    expect((await json('--since', '2026-10-15')).flakyTests).toEqual({ [opened]: 1, [renamed]: 1 });
    expect((await json('--since', '2026-10-15')).tickets).toMatchObject([{ id: 'BUG-301', flaky: 0 }, { id: 'TASK-102', flaky: 2 }]);
    expect((await text('--since', '2026-10-20'))).not.toContain('flaky tests:');
    expect((await json('BUG-301')).flakyTests).toEqual({});
    const lint = await f.fx.spec('', 'lint');
    expect(lint.code, lint.stdout + lint.stderr).toBe(0);
    expect(lint.stdout + lint.stderr).not.toContain('flakyTests');

    await start(f, 'implementer');
    append(f.fx.repo, 'src/app.ts', '\n// Unrecorded stage code\n');
    const pending = 'an unrecorded check';
    f.flaky(pending);
    const checked = await check(f);
    expect(checked.code, checked.stdout + checked.stderr).toBe(0);
    expect(checked.stderr).toContain(`flaky: ${pending} failed, then passed on the rerun`);
    expect((await json()).flakyTests).toEqual(all.flakyTests);
    expect((await json()).tickets.map(({ id, flaky }) => [id, flaky])).toEqual(all.tickets.map(({ id, flaky }) => [id, flaky]));
  }, 120_000);

  it('PIP-020/S5 A wrong command line', async () => {
    const fx = fixtureWith('stats-s5', [prop201('2026-10-20'), bug301('2026-10-30')]);
    const unknown = await stats(fx, 'PROP-999');
    expect(unknown.code).toBe(2);
    expect(unknown.stderr.startsWith('Unknown PROP-999.')).toBe(true);
    expect(unknown.stdout).toBe('');
    // One unknown ID among known ones refuses the whole command before anything is printed.
    const mixed = await stats(fx, 'PROP-201', 'PROP-999');
    expect(mixed.code).toBe(2);
    expect(mixed.stderr.startsWith('Unknown PROP-999.')).toBe(true);
    expect(mixed.stdout).toBe('');
    const word = await stats(fx, '--since', 'yesterday');
    expect(word.code).toBe(2);
    expect(word.stderr.startsWith('--since is a date as YYYY-MM-DD, not yesterday')).toBe(true);
    expect(word.stdout).toBe('');
    const impossible = await stats(fx, '--since', '2026-02-30');
    expect(impossible.code).toBe(2);
    expect(impossible.stderr.startsWith('--since is a date as YYYY-MM-DD, not 2026-02-30')).toBe(true);
    expect(impossible.stdout).toBe('');
    const json = await stats(fx, '--since', 'yesterday', '--format', 'json');
    expect(json.code).toBe(2);
    expect(json.stdout).toBe('');
    // A real day is accepted.
    expect((await stats(fx, '--since', '2026-02-28')).code).toBe(0);
  }, 60_000);

  it('PIP-020/S6 A review that ran again after approving counts every round', async () => {
    const rereview = historyOf('2026-10-12', [
      { role: 'spec-writer' },
      { role: 'spec-review', verdict: 'approve' },
      { role: 'tester' },
      { role: 'implementer' },
      { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S3', 'C1')] },
      // The fix added PRV-001/S4 and had to go back through spec review.
      { role: 'implementer' },
      { role: 'spec-writer', result: 'reopened' },
      { role: 'spec-writer' },
      { role: 'spec-review', verdict: 'changes', findings: [finding('PRV-001/S4', 'C1')] },
      { role: 'spec-writer' },
      { role: 'spec-review', verdict: 'approve' },
      { role: 'tester' },
      { role: 'implementer' },
      { role: 'reviewer', verdict: 'approve' },
    ]);
    const back = historyOf('2026-10-13', [
      { role: 'spec-writer' }, { role: 'spec-review', verdict: 'approve' },
      { role: 'spec-writer', result: 'reopened' }, { role: 'spec-writer' }, { role: 'spec-review', verdict: 'changes' },
    ]);
    const fx = fixtureWith('stats-s6', [
      { id: 'PROP-203', type: 'proposal', status: 'done', history: rereview },
      { id: 'PROP-204', type: 'proposal', history: back },
    ]);
    const json = await stats(fx, 'PROP-203', 'PROP-204', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const result = JSON.parse(json.stdout) as { tickets: { id: string; specReview: string[]; review: string[] }[]; totals: { specReview: unknown; review: unknown } };
    expect(result.tickets.map((t) => [t.id, t.specReview, t.review])).toEqual([
      ['PROP-203', ['approve', 'changes', 'approve'], ['changes', 'approve']],
      ['PROP-204', ['approve', 'changes'], []],
    ]);
    // PROP-203 took 3 rounds, not 1; PROP-204, whose latest verdict is changes, is not approved.
    expect(result.totals.specReview).toEqual({ approved: 1, meanRounds: 3, firstRound: 0 });
    expect(result.totals.review).toEqual({ approved: 1, meanRounds: 2, firstRound: 0 });
    const text = await stats(fx, 'PROP-203', 'PROP-204');
    expect(text.code, text.stderr).toBe(0);
    const { totals, rows, cell } = read(text.stdout);
    expect(totals).toContain('spec review: 3.0 rounds to approve, 0% approved in one round (1 ticket)');
    expect(totals).toContain('review: 2.0 rounds to approve, 0% approved in one round (1 ticket)');
    expect(rows.map((row) => [row[0], cell(row, 'spec review'), cell(row, 'review')])).toEqual([
      ['PROP-203', 'approve, changes, approve', 'changes, approve'],
      ['PROP-204', 'approve, changes', '-'],
    ]);
  }, 60_000);

  it('PIP-020/S6 A ticket approved in its only round counts as approved in one round', async () => {
    const fx = fixtureWith('stats-s6-first', [
      { id: 'PROP-203', type: 'proposal', history: historyOf('2026-10-12', [{ role: 'spec-writer' }, { role: 'spec-review', verdict: 'approve' }]) },
      { id: 'PROP-204', type: 'proposal', history: historyOf('2026-10-13', [{ role: 'spec-writer' }, { role: 'spec-review', verdict: 'changes' }, { role: 'spec-writer' }, { role: 'spec-review', verdict: 'approve' }]) },
    ]);
    const out = await stats(fx, 'PROP-203', 'PROP-204', '--format', 'json');
    expect(out.code, out.stderr).toBe(0);
    expect(out.stdout).not.toBe('');
    const result = JSON.parse(out.stdout) as { totals: { specReview: unknown } };
    expect(result.totals.specReview).toEqual({ approved: 2, meanRounds: 1.5, firstRound: 0.5 });
    const text = await stats(fx, 'PROP-203', 'PROP-204');
    expect(text.code, text.stderr).toBe(0);
    expect(read(text.stdout).totals).toContain('spec review: 1.5 rounds to approve, 50% approved in one round (2 tickets)');
  }, 60_000);

  it('PIP-020/S8 Time per ticket, and stages, time and cost per role', async () => {
    const fx = fixtureWith('stats-s8', [
      {
        id: 'PROP-220',
        type: 'proposal',
        history: historyOf('2026-10-20', [
          { role: 'spec-writer', duration_s: 600, model: 'claude-opus-5-5', cost_usd: 1.25 },
          { role: 'spec-review', verdict: 'approve', duration_s: 300 },
          { role: 'tester', duration_s: 1800, cost_usd: 0.5 },
          { role: 'implementer', result: 'blocked', duration_s: 1000 },
          { role: 'implementer', duration_s: 2001 },
          { role: 'reviewer', verdict: 'approve', duration_s: 400 },
        ]),
      },
      {
        id: 'TASK-120',
        type: 'task',
        history: historyOf('2026-10-21', [
          { role: 'implementer' },
          { role: 'reviewer', verdict: 'approve', duration_s: 3600, cost_usd: 0.25 },
        ]),
      },
    ]);
    const out = await stats(fx, 'PROP-220', 'TASK-120');
    expect(out.code, out.stderr).toBe(0);
    const { rows, roleHeader, roleRows } = read(out.stdout);
    expect(rows.map((row) => [row[0], row[2], row[3]])).toEqual([
      ['PROP-220', '1:41:41', '6/6'],
      ['TASK-120', '1:00:00', '1/2'],
    ]);
    expect(roleHeader).toEqual(ROLE_COLUMNS);
    expect(roleRows).toEqual([
      ['spec-writer', '1', '0:10:00', '0:10:00', '1/1', '$1.25', '1/1'],
      ['spec-review', '1', '0:05:00', '0:05:00', '1/1', '-', '0/1'],
      ['tester', '1', '0:30:00', '0:30:00', '1/1', '$0.50', '1/1'],
      ['implementer', '3', '0:50:01', '0:25:00', '2/3', '-', '0/3'],
      ['reviewer', '2', '1:06:40', '0:33:20', '2/2', '$0.25', '1/2'],
    ]);
    const json = await stats(fx, 'PROP-220', 'TASK-120', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const result = JSON.parse(json.stdout) as {
      tickets: { id: string; duration_s: number | null; timed: number }[];
      roles: { role: string; stages: number; duration_s: number | null; median_s: number | null; timed: number; cost_usd: number | null; costed: number }[];
    };
    expect(result.tickets.map(({ id, duration_s, timed }) => [id, duration_s, timed])).toEqual([
      ['PROP-220', 6101, 6],
      ['TASK-120', 3600, 1],
    ]);
    expect(result.roles.slice(-2)).toEqual([
      { role: 'implementer', stages: 3, duration_s: 3001, median_s: 1500, timed: 2, cost_usd: null, costed: 0 },
      { role: 'reviewer', stages: 2, duration_s: 4000, median_s: 2000, timed: 2, cost_usd: 0.25, costed: 1 },
    ]);
    const taskOnly = await stats(fx, 'TASK-120');
    expect(read(taskOnly.stdout).roleRows).toEqual([
      ['implementer', '1', '-', '-', '0/1', '-', '0/1'],
      ['reviewer', '1', '1:00:00', '1:00:00', '1/1', '$0.25', '1/1'],
    ]);
  }, 60_000);

  it('PIP-020/S9 Waiting time is in the time, and cost is rounded only in text', async () => {
    const fx = fixtureWith('stats-s9', [{
      id: 'PROP-230',
      type: 'proposal',
      history: historyOf('2026-10-22', [
        { role: 'spec-writer', duration_s: 300, cost_usd: 0.1 },
        { role: 'spec-review', verdict: 'changes', duration_s: 60 },
        { role: 'spec-writer', duration_s: 240, cost_usd: 0.2 },
        { role: 'spec-review', verdict: 'approve', duration_s: 60 },
        { role: 'tester', duration_s: 2400, cost_usd: 0.125 },
      ]),
    }, {
      id: 'PROP-232',
      type: 'proposal',
      history: historyOf('2026-10-23', [
        { role: 'spec-writer', cost_usd: 1.005 },
        { role: 'tester', cost_usd: 2.675 },
        { role: 'implementer', cost_usd: 0.004999 },
      ]),
    }]);
    const out = await stats(fx, 'PROP-230');
    expect(out.code, out.stderr).toBe(0);
    const { rows, roleRows } = read(out.stdout);
    expect(rows.map((row) => [row[0], row[2], row[3]])).toEqual([['PROP-230', '0:51:00', '5/5']]);
    expect(roleRows).toEqual([
      ['spec-writer', '2', '0:09:00', '0:04:30', '2/2', '$0.30', '2/2'],
      ['spec-review', '2', '0:02:00', '0:01:00', '2/2', '-', '0/2'],
      ['tester', '1', '0:40:00', '0:40:00', '1/1', '$0.13', '1/1'],
    ]);
    const json = await stats(fx, 'PROP-230', '--format', 'json');
    expect(json.code, json.stderr).toBe(0);
    const roles = (JSON.parse(json.stdout) as { roles: { role: string; cost_usd: number | null }[] }).roles;
    expect(roles.find((role) => role.role === 'spec-writer')?.cost_usd).toBe(0.30000000000000004);
    expect(roles.find((role) => role.role === 'tester')?.cost_usd).toBe(0.125);

    const decimalCosts = await stats(fx, 'PROP-232');
    expect(decimalCosts.code, decimalCosts.stderr).toBe(0);
    expect(read(decimalCosts.stdout).roleRows.map((row) => [row[0], row[5]])).toEqual([
      ['spec-writer', '$1.01'],
      ['tester', '$2.68'],
      ['implementer', '$0.00'],
    ]);
  }, 60_000);

  it('PIP-020/S10 A record with a cost, duration or model out of bounds is not measured', async () => {
    const fx = fixtureWith('stats-s10', [{
      id: 'PROP-220',
      type: 'proposal',
      history: historyOf('2026-10-20', [
        { role: 'spec-writer', duration_s: 600, cost_usd: 1.25 },
        { role: 'spec-review', verdict: 'approve', duration_s: 300 },
        { role: 'tester', duration_s: 1800, cost_usd: 0.5 },
      ]),
    }]);
    const invalidRecords = [
      ...['-1', '1000000', '1e308', '"0.42"', '.inf'].map((cost) => `{ at: "2026-10-23T10:00:00.000Z", role: tester, result: done, summary: x, verdict: null, assumed: [], cost_usd: ${cost} }`),
      '{ at: "2026-10-23T10:00:00.000Z", role: tester, result: done, summary: x, verdict: null, assumed: [], duration_s: 1.5 }',
      '{ at: "2026-10-23T10:00:00.000Z", role: tester, result: done, summary: x, verdict: null, assumed: [], duration_s: -5 }',
      '{ at: "2026-10-23T10:00:00.000Z", role: tester, result: done, summary: x, verdict: null, assumed: [], model: "" }',
      '{ at: "2026-10-23T10:00:00.000Z", role: tester, result: done, summary: x, verdict: null, assumed: [], model: "claude\\u2028" }',
    ];
    for (const record of invalidRecords) {
      const source = ticketFile({ id: 'PROP-231', type: 'proposal', history: [`  - ${record}`] });
      writeFileSync(join(fx.repo, 'tickets/PROP-231.md'), source);
      const lint = await fx.spec('', 'lint');
      expect(lint.stdout, lint.stderr).toContain('L020');
      expect(lint.stdout, lint.stderr).toContain('tickets/PROP-231.md');
      const out = await stats(fx, '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      const result = JSON.parse(out.stdout) as {
        tickets: { id: string }[];
        roles: { role: string; stages: number; duration_s: number | null; median_s: number | null; timed: number; cost_usd: number | null; costed: number }[];
      };
      expect(result.tickets.map((ticket) => ticket.id)).toEqual(['PROP-220']);
      expect(result.roles).toEqual([
        { role: 'spec-writer', stages: 1, duration_s: 600, median_s: 600, timed: 1, cost_usd: 1.25, costed: 1 },
        { role: 'spec-review', stages: 1, duration_s: 300, median_s: 300, timed: 1, cost_usd: null, costed: 0 },
        { role: 'tester', stages: 1, duration_s: 1800, median_s: 1800, timed: 1, cost_usd: 0.5, costed: 1 },
      ]);
      const byId = await stats(fx, 'PROP-231');
      expect(byId.code).toBe(2);
      expect(byId.stderr).toContain('Unknown PROP-231');
    }
  }, 60_000);

  it('PIP-020/S11 Pending and recorded refusals add up', async () => {
    const fx = fixtureWith('stats-s11', [prop201('2026-10-20'), prop202(1)]);
    const count = setPending(join(fx.repo, '.git'), 'PROP-202', 'tester', '2 2\n');
    const ticket = join(fx.repo, 'tickets/PROP-202.md');
    const before = readFileSync(ticket, 'utf8');
    for (let runNumber = 0; runNumber < 2; runNumber++) {
      const out = await stats(fx, 'PROP-201', 'PROP-202');
      expect(out.code, out.stderr).toBe(0);
      const table = read(out.stdout);
      expect.soft(table.rows.map((row) => [row[0], table.cell(row, 'refused'), row.at(-1)])).toEqual([
        ['PROP-201', '1', '-'], ['PROP-202', '3', 'tester 2/3'],
      ]);
      expect.soft(table.rows[1]?.[1]).toBe('2/5');
      expect.soft(table.totals[0]).toContain(', 4 refused,');
      expect(table.roleRows.find((row) => row[0] === 'tester')?.[1]).toBe('2');

      const json = await statsJson(fx, 'PROP-201', 'PROP-202');
      expect.soft(json.tickets).toMatchObject([
        { id: 'PROP-201', running: null, refusals: 1 },
        { id: 'PROP-202', running: { role: 'tester', attempts: 2, limit: 3 }, refusals: 3 },
      ]);
      expect.soft(json.tickets[1]?.running).toEqual({ role: 'tester', attempts: 2, limit: 3 });
      expect(json.tickets[1]?.rounds).not.toHaveProperty('tester');
      expect.soft(json.totals.refusals).toBe(4);
      expect(json.roles.find((row) => row.role === 'tester')?.stages).toBe(2);
      expect(readFileSync(count, 'utf8')).toBe('2 2\n');
      expect(readFileSync(ticket, 'utf8')).toBe(before);
      expect(fx.git('status', '--porcelain').stdout).toBe('');
    }
  }, 60_000);

  it('PIP-020/S12 Recording moves refusals into history without counting them twice', async () => {
    const create = (prefix: string) => {
      const fx = fixtureWith(prefix, [prop202(1)], (dir) => {
        setTestCommand(dir, `printf '%s\\n' '{"testResults":[{"assertionResults":[{"title":"PRV-001/S1 Streams tokens","status":"passed"}]}]}' > "{report}"`);
      });
      setPending(join(fx.repo, '.git'), 'PROP-202', 'tester', '2 2\n');
      return fx;
    };

    const fx = create('stats-s12-done');
    const samples: { row: (string | undefined)[]; total: string | undefined }[] = [];
    const observer = observeTicketUpdate('PROP-202', async () => {
      const out = await stats(fx, 'PROP-202');
      expect(out.code, out.stderr).toBe(0);
      const { rows: [row], totals: [total], cell } = read(out.stdout);
      samples.push({ row: [row?.[1], cell(row, 'refused'), row?.at(-1)], total });
    });
    try {
      const done = await fx.spec(testerReport, 'ticket', 'advance', 'PROP-202', '--report', '-');
      expect(done.code, done.stderr).toBe(0);
    } finally {
      observer.mockRestore();
    }
    expect(samples).toHaveLength(2);
    for (const { row, total } of samples) {
      expect.soft([['2/5', '3', 'tester 2/3'], ['3/5', '3', '-']]).toContainEqual(row);
      expect.soft(total).toContain(', 3 refused,');
    }
    expect.soft(fx.ticket('PROP-202')?.history.at(-1)).toMatchObject({ role: 'tester', result: 'done', refusals: 2 });
    await expectRefusals(fx, 'PROP-202', '-', 3, null);

    const blocked = create('stats-s12-blocked');
    const out = await blocked.spec(wrongTesterReport, 'ticket', 'advance', 'PROP-202', '--report', '-', '--format', 'json');
    expect(out.code, out.stderr).toBe(1);
    expect.soft(JSON.parse(out.stdout)).toMatchObject({ attempt: 3, status: 'blocked' });
    expect.soft(blocked.ticket('PROP-202')?.history.at(-1)).toMatchObject({ role: 'tester', result: 'blocked', refusals: 3 });
    await expectRefusals(blocked, 'PROP-202', '-', 4, null, 1);
  }, 60_000);

  it('GRF-005/S23 Show does not mix state across report recording', async () => {
    const fx = fixtureWith('show-recording', [prop202(1)], (dir) => {
      setTestCommand(dir, `printf '%s\\n' '{"testResults":[{"assertionResults":[{"title":"PRV-001/S1 Streams tokens","status":"passed"}]}]}' > "{report}"`);
    });
    const gitDir = join(fx.repo, '.git');
    setPending(gitDir, 'PROP-202', 'tester', '2 2\n');
    const show = () => fx.spec('', 'show', 'PROP-202', '--format', 'json');
    const samples: Awaited<ReturnType<typeof show>>[] = [];
    const observer = observeTicketUpdate('PROP-202', async () => {
      samples.push(await show());
    });
    try {
      const out = await fx.spec(testerReport, 'ticket', 'advance', 'PROP-202', '--report', '-');
      expect(out.code, out.stderr).toBe(0);
    } finally {
      observer.mockRestore();
    }

    const earlier = [
      { role: 'spec-writer', result: 'done', verdict: null, summary: 'x' },
      { role: 'spec-review', result: 'done', verdict: 'approve', summary: 'x' },
    ];
    const before = { stage: 'tester', attempts: 2, history: earlier };
    const after = { stage: null, attempts: null, history: [
      ...earlier, { role: 'tester', result: 'done', verdict: null, summary: 'Tested the proposal' },
    ] };
    const view = (out: Awaited<ReturnType<typeof show>>) => {
      expect(out.code, out.stderr).toBe(0);
      const { stage, attempts, history } = JSON.parse(out.stdout) as Record<string, unknown>;
      return { stage, attempts, history };
    };
    expect(samples).toHaveLength(2);
    for (const sample of samples) expect.soft([before, after]).toContainEqual(view(sample));
    setPending(gitDir, 'PROP-202', 'tester', '2 2\n');
    expect(view(await show())).toEqual(after);
  }, 60_000);

  it('PIP-020/S13 A running first stage is visible before the first history entry', async () => {
    const fx = fixtureWith('stats-s13', []);
    const worktree = tempDir('stats-s13-ticket-');
    const added = fx.git('worktree', 'add', '-b', 'ticket/TASK-102', worktree);
    expect(added.code, added.stderr).toBe(0);
    try {
      writeFileSync(join(worktree, 'tickets/TASK-102.md'), ticketFile({ id: 'TASK-102', type: 'task', status: 'in_progress', stage: 'implementer' }));
      const result = fx.git('-C', worktree, 'rev-parse', '--absolute-git-dir');
      expect(result.code, result.stderr).toBe(0);
      setPending(result.stdout.trim(), 'TASK-102', 'implementer', '0 1\n');
      setPending(join(fx.repo, '.git'), 'TASK-102', 'implementer', '0 2\n');

      for (const cwd of [fx.repo, worktree]) {
        for (const ids of [[], ['TASK-102']]) {
          const text = await statsAt(cwd, ...ids);
          expect(text.code, text.stderr).toBe(0);
          const table = text.stdout.startsWith('no tickets') ? undefined : read(text.stdout);
          expect.soft(table?.rows.map((row) => [row[0], row[1], table.cell(row, 'refused'), row.at(-1)])).toEqual([
            ['TASK-102', '0/2', '1', 'implementer 1/3'],
          ]);
          expect.soft(table?.roleHeader).toEqual([]);
        }
        const json = await statsAt(cwd, 'TASK-102', '--format', 'json');
        expect(json.code, json.stderr).toBe(0);
        const measured = JSON.parse(json.stdout) as RefusalStats;
        expect.soft(measured).toMatchObject({ tickets: [{ id: 'TASK-102', refusals: 1 }], totals: { refusals: 1 }, roles: [] });
        expect.soft(measured.tickets[0]?.running).toEqual({ role: 'implementer', attempts: 1, limit: 3 });
        for (const ids of [[], ['TASK-102']]) {
          const since = await statsAt(cwd, ...ids, '--since', '2026-10-30');
          expect(since.code, since.stderr).toBe(0);
          expect(since.stdout.trim()).toBe('no tickets with a recorded stage');
        }
      }
    } finally {
      fx.git('worktree', 'remove', '--force', worktree);
    }
  }, 60_000);

  it('PIP-020/S14 An unknown pending count is distinct from zero', async () => {
    const ticket = { ...prop202(1), body: 'The tester had two reports refused.' };
    const fx = fixtureWith('stats-s14', [ticket], (dir) => {
      setTestCommand(dir, ': "{report}"');
    });
    const gitDir = join(fx.repo, '.git');
    setPending(gitDir, 'PROP-201', 'tester', '2 2\n');
    setPending(gitDir, 'PROP-202', 'implementer', '2 2\n');
    const path = join(gitDir, 'spec/reports/PROP-202.tester.refusals');
    const unknown = { role: 'tester', attempts: null, limit: 3 };
    await expectRefusals(fx, 'PROP-202', 'tester ?/3', 1, unknown);

    // A directory at the count path cannot be read as a file, including when the suite runs as root.
    mkdirSync(path);
    await expectRefusals(fx, 'PROP-202', 'tester ?/3', 1, unknown);
    rmSync(path, { recursive: true });
    for (const malformed of ['2 -1\n', '2 1.5\n', '2 NaN\n', '2 1e0\n', '2 4\n', '02 1\n', '2 1', '2  1\n']) {
      writeFileSync(path, malformed);
      await expectRefusals(fx, 'PROP-202', 'tester ?/3', 1, unknown);
    }

    writeFileSync(path, '2 0\n');
    const refused = await fx.spec(wrongTesterReport, 'ticket', 'advance', 'PROP-202', '--report', '-', '--format', 'json');
    expect(refused.code, refused.stderr).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ attempt: 1, status: 'in_progress' });
    const unchecked = await fx.spec(testerReport, 'ticket', 'advance', 'PROP-202', '--report', '-');
    expect(unchecked.code, unchecked.stderr).toBe(3);
    expect.soft(readFileSync(path, 'utf8')).toBe('2 1\n');
    await expectRefusals(fx, 'PROP-202', 'tester 1/3', 2, { role: 'tester', attempts: 1, limit: 3 });

    writeFileSync(join(fx.repo, 'tickets/PROP-202.md'), ticketFile({ ...ticket, status: 'open', stage: 'null' }));
    await expectRefusals(fx, 'PROP-202', '-', 1, null);
  }, 60_000);

  it("PIP-020/S15 A running first stage uses the proposal's light lane", async () => {
    const running = { type: 'proposal', status: 'in_progress', stage: 'spec-writer' } as const;
    const fx = fixtureWith('stats-s15', [
      { ...running, id: 'PROP-210', lane: 'docs' },
      { ...running, id: 'PROP-211', lane: 'tests' },
      { ...running, id: 'PROP-215', lane: 'build' },
    ]);
    const text = await stats(fx);
    expect(text.code, text.stderr).toBe(0);
    const rows = text.stdout.startsWith('no tickets') ? [] : read(text.stdout).rows;
    expect.soft(rows.map((row) => row.slice(0, 2))).toEqual([['PROP-210', '0/3'], ['PROP-211', '0/3'], ['PROP-215', '0/4']]);
    const json = await statsJson(fx);
    expect(json.tickets.map(({ id, minimum }) => [id, minimum])).toEqual([['PROP-210', 3], ['PROP-211', 3], ['PROP-215', 4]]);
  }, 60_000);

  it("PIP-020/S16 Starting a later run cannot count the previous run's pending refusals", async () => {
    const create = (prefix: string) => fixtureWith(prefix, [{
      id: 'TASK-101',
      type: 'task',
      history: historyOf('2026-10-30', [{ role: 'implementer', refusals: 2 }, { role: 'reviewer', verdict: 'changes' }]),
    }]);
    const fx = create('stats-s16-start');
    setPending(join(fx.repo, '.git'), 'TASK-101', 'implementer', '0 2\n');
    const samples: { running: string | undefined; refused: string | undefined; total: string | undefined }[] = [];
    const observer = observeTicketUpdate('TASK-101', async () => {
      const out = await stats(fx, 'TASK-101');
      expect(out.code, out.stderr).toBe(0);
      const { rows: [row], totals: [total], cell } = read(out.stdout);
      samples.push({ running: row?.at(-1), refused: cell(row, 'refused'), total });
    });
    try {
      const out = await fx.spec('', 'ticket', 'start', 'TASK-101', 'implementer');
      expect(out.code, out.stderr).toBe(0);
    } finally {
      observer.mockRestore();
    }
    expect(samples).toHaveLength(2);
    for (const { running, refused, total } of samples) {
      expect.soft(['-', 'implementer 0/3']).toContain(running);
      expect(refused).toBe('2');
      expect(total).toContain(', 2 refused,');
    }
    await expectRefusals(fx, 'TASK-101', 'implementer 0/3', 2, { role: 'implementer', attempts: 0, limit: 3 });

    setPending(join(fx.repo, '.git'), 'TASK-101', 'implementer', '0 2\n');
    await expectRefusals(fx, 'TASK-101', 'implementer ?/3', 2, { role: 'implementer', attempts: null, limit: 3 });

    const interrupted = create('stats-s16-interrupted');
    const path = join(interrupted.repo, '.git/spec/reports/TASK-101.implementer.refusals');
    // Occupy the count path so neither a write nor an atomic rename can establish the new count.
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'old-count'), '0 2\n');
    const code = await interrupted.spec('', 'ticket', 'start', 'TASK-101', 'implementer').then((out) => out.code, () => 1);
    expect(code).not.toBe(0);
    expect.soft(interrupted.ticket('TASK-101')).not.toMatchObject({ status: 'in_progress', stage: 'implementer' });
    await expectRefusals(interrupted, 'TASK-101', '-', 2, null);
  }, 60_000);

  it('GRF-005/S24 Show only counts refusals attributable to the running stage', async () => {
    const fx = fixtureWith('show-legacy-count', [prop202()]);
    const path = setPending(join(fx.repo, '.git'), 'PROP-202', 'tester', '2\n');
    const show = async () => {
      const out = await fx.spec('', 'show', 'PROP-202', '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      return JSON.parse(out.stdout) as unknown;
    };
    expect.soft(await show()).toMatchObject({ stage: 'tester', attempts: 2 });

    writeFileSync(join(fx.repo, 'tickets/PROP-202.md'), ticketFile(prop202(undefined, [
      { role: 'tester', refusals: 2 },
      { role: 'implementer' },
      { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S1', 'C6')] },
    ])));
    expect.soft(await show()).toMatchObject({ stage: 'tester', attempts: null });
    expect(readFileSync(path, 'utf8')).toBe('2\n');
  }, 60_000);

  it('PIP-020/S17 An older count is used only when it cannot belong to a recorded run', async () => {
    const fx = fixtureWith('stats-s17', [prop202()]);
    const gitDir = join(fx.repo, '.git');
    const path = setPending(gitDir, 'PROP-202', 'tester', '2\n');
    await expectRefusals(fx, 'PROP-202', 'tester 2/3', 2, { role: 'tester', attempts: 2, limit: 3 });

    writeFileSync(join(fx.repo, 'tickets/PROP-202.md'), ticketFile(prop202(undefined, [
      { role: 'tester', refusals: 2 },
      { role: 'implementer' },
      { role: 'reviewer', verdict: 'changes', findings: [finding('PRV-001/S1', 'C6')] },
    ])));
    const unknown = { role: 'tester', attempts: null, limit: 3 };
    await expectRefusals(fx, 'PROP-202', 'tester ?/3', 2, unknown);
    rmSync(path);
    await expectRefusals(fx, 'PROP-202', 'tester ?/3', 2, unknown);
  }, 60_000);
});
