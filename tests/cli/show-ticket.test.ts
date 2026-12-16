// GRF-005: ticket IDs use the live store and show a read-only next-stage preview.
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { gitFixture, tempDir } from '../helpers';
import { commit, entry, gitOk, put, setTicket, withHistory } from './stage-selection-fixture';

const TASK = 'TASK-101';
const PROP = 'PROP-202';
const ticketPath = (id: string) => `tickets/${id}.md`;
const json = (stdout: string): unknown => JSON.parse(stdout) as unknown;
const JSON_FORMAT = ['--format', 'json'];
const TIMEOUT = 60_000;

type NextRefusal = {
  action: string;
  role?: string;
  reason?: { kind: string; tickets?: string[]; paths?: string[] };
  blockers?: { text: string }[];
};

function expectPreview(out: { code: number; stdout: string; stderr: string }, named: NextRefusal) {
  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).toBe('');
  const shown = json(out.stdout) as { next?: Record<string, unknown> };
  // Named next can omit the role of an otherwise ready task when start is refused.
  const { role, ...preview } = shown.next ?? {};
  if (role !== undefined || named.role !== undefined) expect.soft(role).toBe(named.role ?? 'implementer');
  const { action, reason, blockers } = named;
  expect.soft(preview).toEqual({
    action,
    ...(reason === undefined ? {} : {
      reason: { kind: reason.kind, ...(reason.tickets === undefined ? {} : { tickets: reason.tickets }) },
    }),
    ...(blockers === undefined ? {} : { blockers: blockers.map(({ text }) => text) }),
  });
}

function worktree(fx: ReturnType<typeof gitFixture>, id: string): string {
  const checkout = tempDir('spec-show-live-');
  gitOk(fx, 'worktree', 'add', '-b', 'ticket/' + id, checkout);
  return checkout;
}

it('GRF-005/S11 Show a live ticket in text and JSON', async () => {
  const id = 'PROP-180';
  const file = ticketPath(id);
  const fx = gitFixture('spec-show-running', {
    setup(dir) {
      put(dir, file, readFileSync(join(dir, 'tickets/PROP-201.md'), 'utf8').replace('id: PROP-201', 'id: PROP-180'));
    },
  });
  const checkout = worktree(fx, id);
  const history = [
    entry('spec-writer', { summary: 'Initial spec draft' }),
    entry('spec-review', { summary: 'The spec is ready', verdict: 'approve' }),
    entry('tester', { summary: 'Added failing cases' }),
    entry('implementer', { summary: 'Made the cases pass' }),
  ];
  const preference = { id: 'Q2', kind: 'preference', text: 'Which sort order should the picker use?' };
  const answered = { id: 'Q1', kind: 'blocker', text: 'Answered question about storage', answer: 'Use disk', cites: [], default: null };
  setTicket(checkout, id, (source) => withHistory(source, history)
    .replace('status: open\nstage: null', 'status: in_progress\nstage: reviewer')
    .replace('changed: []', 'depends_on: [TASK-102, TASK-101]\nchanged: [PRV-002/S3, PRV-001/S1]')
    .replace('questions: []', 'questions: ' + JSON.stringify([
      answered, { ...preference, answer: null, cites: [], default: 'alphabetical' },
    ])));

  const gitDir = gitOk(fx, '-C', checkout, 'rev-parse', '--absolute-git-dir');
  const budgetFile = `spec/reports/${id}.reviewer.refusals`;
  put(gitDir, budgetFile, '4 1\n');
  put(join(fx.repo, '.git'), budgetFile, '4 2\n');
  const before = readFileSync(join(checkout, file), 'utf8');
  const stale = readFileSync(join(fx.repo, file), 'utf8');
  const refs = gitOk(fx, 'worktree', 'list', '--porcelain');
  const tip = gitOk(fx, '-C', checkout, 'rev-parse', 'HEAD');

  const text = await fx.spec('', 'show', id);
  const out = await fx.spec('', 'show', id, ...JSON_FORMAT);
  for (const result of [text, out]) {
    expect.soft(result.code, result.stderr).toBe(0);
    expect.soft(result.stderr).toBe('');
  }
  const shown = json(out.stdout) as { next?: { blockers?: unknown; [key: string]: unknown } };
  expect.soft(shown).toMatchObject({
    id, type: 'proposal', status: 'in_progress', stage: 'reviewer', attempts: 1,
    depends_on: ['TASK-102', 'TASK-101'], changed: ['PRV-002/S3', 'PRV-001/S1'],
  });
  expect.soft(shown).toHaveProperty('questions', [preference]);
  expect.soft(shown).toHaveProperty('history', [
    { role: 'spec-review', result: 'done', verdict: 'approve', summary: 'The spec is ready' },
    { role: 'tester', result: 'done', verdict: null, summary: 'Added failing cases' },
    { role: 'implementer', result: 'done', verdict: null, summary: 'Made the cases pass' },
  ]);
  const { blockers, ...next } = shown.next ?? {};
  expect.soft(next).toEqual({ action: 'waiting', role: 'reviewer', reason: { kind: 'running', tickets: [id] } });
  if (blockers !== undefined) {
    expect.soft(Array.isArray(blockers) && blockers.every((b: unknown) => typeof b === 'string')).toBe(true);
  }

  const textSections = text.stdout.split('\nnext:\n');
  expect.soft(textSections).toHaveLength(2);
  const [, nextText = ''] = textSections;
  const [fields, ...diagnostics] = nextText.split(/^ {2}blockers:\n/m);
  expect.soft(fields).toBe([
    '  action: waiting',
    '  role: reviewer',
    '  reason:',
    '    kind: running',
    `    tickets: ${id}`,
    '',
  ].join('\n'));
  expect.soft(diagnostics).toHaveLength(blockers === undefined ? 0 : 1);
  for (const block of diagnostics) expect.soft(block).toMatch(/^(?: {4}- \S[^\n]*\n)+$/);

  for (const [label, value] of [['id', id], ['type', 'proposal'], ['status', 'in_progress'], ['stage', 'reviewer'], ['attempts', '1']]) {
    expect.soft(text.stdout).toMatch(new RegExp(`^\\s*${label}:\\s*${value}\\s*$`, 'im'));
  }
  for (const label of ['depends_on', 'changed', 'questions', 'history', 'next']) {
    expect.soft(text.stdout).toMatch(new RegExp(`^\\s*${label}:`, 'im'));
  }
  for (const value of ['TASK-102', 'TASK-101', 'PRV-002/S3', 'PRV-001/S1', 'Q2', 'preference', preference.text, 'approve', 'waiting', 'running']) {
    expect.soft(text.stdout).toContain(value);
  }
  const positions = ['The spec is ready', 'Added failing cases', 'Made the cases pass'].map((summary) => text.stdout.indexOf(summary));
  expect.soft(positions.every((p, i) => p >= 0 && p > (positions[i - 1] ?? -1))).toBe(true);
  for (const excluded of [answered.text, 'Initial spec draft', '## Backlinks (generated)']) {
    expect.soft(text.stdout).not.toContain(excluded);
  }
  expect.soft(readFileSync(join(checkout, file), 'utf8')).toBe(before);
  expect.soft(readFileSync(join(fx.repo, file), 'utf8')).toBe(stale);
  expect.soft(readFileSync(join(gitDir, budgetFile), 'utf8')).toBe('4 1\n');
  expect.soft(gitOk(fx, '-C', checkout, 'rev-parse', 'HEAD')).toBe(tip);
  expect(gitOk(fx, 'worktree', 'list', '--porcelain')).toBe(refs);
}, TIMEOUT);

it('GRF-005/S21 Show an open ticket without starting work', async () => {
  const fx = gitFixture('spec-show-open', {
    setup(dir) {
      setTicket(dir, TASK, (source) => source.replace(/^(changed|questions|history): \[\]\n/gm, ''));
    },
  });
  const before = readFileSync(join(fx.repo, ticketPath(TASK)), 'utf8');
  const refs = gitOk(fx, 'worktree', 'list', '--porcelain');
  const out = await fx.spec('', 'show', TASK, ...JSON_FORMAT);

  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).toBe('');
  const shown = json(out.stdout);
  expect.soft(shown).toMatchObject({
    id: TASK, status: 'open', stage: null, attempts: null, depends_on: [], changed: [], questions: [], history: [],
  });
  expect.soft(shown).toHaveProperty('next', { action: 'delegate', role: 'implementer' });
  expect.soft(readFileSync(join(fx.repo, ticketPath(TASK)), 'utf8')).toBe(before);
  expect.soft(gitOk(fx, 'branch', '--list', 'ticket/' + TASK)).toBe('');
  expect(gitOk(fx, 'worktree', 'list', '--porcelain')).toBe(refs);
}, TIMEOUT);

it('CLI-009/S21 An ordinary next waits for the same stopped Git operations (show preview)', async () => {
  const fx = gitFixture('spec-show-stopped-merge');
  const checkout = worktree(fx, TASK);
  gitOk(fx, 'switch', '-qc', 'merge-input');
  put(fx.repo, 'merge-input.txt', 'Incoming work\n');
  commit(fx, 'Prepare a change for the manual merge');
  const incoming = gitOk(fx, 'rev-parse', 'HEAD');
  gitOk(fx, 'switch', '-q', 'main');
  gitOk(fx, '-C', checkout, 'merge', '--no-ff', '--no-commit', 'merge-input');
  const state = () => ({
    head: gitOk(fx, '-C', checkout, 'rev-parse', 'HEAD'),
    mergeHead: gitOk(fx, '-C', checkout, 'rev-parse', 'MERGE_HEAD'),
    index: gitOk(fx, '-C', checkout, 'ls-files', '--stage'),
    status: gitOk(fx, '-C', checkout, 'status', '--porcelain'),
    stashes: gitOk(fx, '-C', checkout, 'stash', 'list'),
    worktrees: gitOk(fx, 'worktree', 'list', '--porcelain'),
    ticket: readFileSync(join(checkout, ticketPath(TASK)), 'utf8'),
  });
  const before = state();
  expect(before.mergeHead).toBe(incoming);
  expect(gitOk(fx, '-C', checkout, 'ls-files', '--unmerged')).toBe('');
  const out = await fx.spec('', 'show', TASK, ...JSON_FORMAT);
  expect(state()).toEqual(before);

  const named = await fx.spec('', 'next', TASK, ...JSON_FORMAT);
  expect(named.code, named.stdout + named.stderr).toBe(1);
  const refusal = json(named.stdout) as NextRefusal;
  expect(refusal).toMatchObject({ action: 'waiting', reason: { kind: 'sync-conflict', paths: [] } });
  expect(refusal.blockers?.map(({ text }) => text).join('\n')).toContain('finish the manual sync');
  expectPreview(out, refusal);
  expect(state()).toEqual(before);
}, TIMEOUT);

it('GRF-005/S26 Show a readable ticket when its next preview fails (Git unavailable)', async () => {
  const fx = gitFixture('spec-show-git-unavailable');
  const file = join(fx.repo, ticketPath(TASK));
  const before = readFileSync(file, 'utf8');
  const refs = gitOk(fx, 'worktree', 'list', '--porcelain');
  const pathWithoutGit = tempDir('spec-show-no-git-');
  vi.stubEnv('PATH', pathWithoutGit);
  try {
    const out = await fx.spec('', 'show', TASK, ...JSON_FORMAT);
    const named = await fx.spec('', 'next', TASK, ...JSON_FORMAT);
    expect(named.code, named.stdout + named.stderr).not.toBe(0);
    const refusal = json(named.stdout) as NextRefusal;
    expect(refusal).toMatchObject({ action: 'error' });
    expect(refusal).not.toHaveProperty('reason');
    expect(refusal.blockers?.map(({ text }) => text).join('\n').trim() ?? '').not.toBe('');
    expectPreview(out, refusal);
    expect(json(out.stdout)).toMatchObject({ id: TASK, status: 'open', stage: null });
  } finally {
    vi.unstubAllEnvs();
  }
  expect(readFileSync(file, 'utf8')).toBe(before);
  expect(gitOk(fx, 'worktree', 'list', '--porcelain')).toBe(refs);
  expect(gitOk(fx, 'branch', '--list', 'ticket/' + TASK)).toBe('');
}, TIMEOUT);

it('GRF-005/S22 A ticket in the store does not parse', async () => {
  const fx = gitFixture('spec-show-invalid');
  const checkout = worktree(fx, TASK);
  setTicket(checkout, TASK, (source) => source.replace(/^title: .*\n/m, ''));
  for (const format of [[], JSON_FORMAT]) {
    const out = await fx.spec('', 'show', TASK, ...format);
    expect.soft(out.code, out.stderr).toBe(1);
    expect.soft(out.stdout).toBe('');
    expect.soft(out.stderr).toContain('ticket is missing required field title');
    expect.soft(out.stderr).not.toContain('Unknown TASK-101');
  }

  // A directory in place of the live file is unreadable even for a privileged test runner.
  const path = join(checkout, ticketPath(TASK));
  rmSync(path);
  mkdirSync(path);
  for (const format of [[], JSON_FORMAT]) {
    const out = await fx.spec('', 'show', TASK, ...format);
    expect.soft(out.code, out.stderr).toBe(1);
    expect.soft(out.stdout).toBe('');
    expect.soft(out.stderr).toMatch(/EISDIR|illegal operation on a directory|is a directory/i);
    expect.soft(out.stderr).not.toContain('Unknown TASK-101');
  }
}, TIMEOUT);

it('GRF-005/S25 Show a done ticket', async () => {
  const fx = gitFixture('spec-show-done');
  gitOk(fx, 'switch', '-qc', 'ticket/' + TASK);
  setTicket(fx.repo, TASK, (source) => withHistory(source, [
    entry('implementer'), entry('reviewer', { verdict: 'approve' }),
  ]).replace('status: open', 'status: done'));
  commit(fx, 'Complete the ticket on its branch');
  gitOk(fx, 'switch', '-q', 'main');
  gitOk(fx, 'merge', '--ff-only', 'ticket/' + TASK);

  const out = await fx.spec('', 'show', TASK, ...JSON_FORMAT);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).toBe('');
  const shown = json(out.stdout);
  expect.soft(shown).toMatchObject({ id: TASK, status: 'done', stage: null, attempts: null });
  expect(shown).toHaveProperty('next', { action: 'done' });
}, TIMEOUT);

it('GRF-005/S26 Show a readable ticket when its next preview fails', async () => {
  const fx = gitFixture('spec-show-preview-error');
  const checkout = worktree(fx, PROP);
  const live = join(checkout, ticketPath(PROP));
  setTicket(checkout, PROP, (source) => source.replace('changed: []', 'changed: [SET-001/S1]'));
  gitOk(fx, '-C', checkout, 'rm', '-r', '--', 'spec');
  put(checkout, 'spec', 'not a spec directory\n');
  commit(fx, 'Replace the branch spec directory with a file', checkout);
  const tip = gitOk(fx, '-C', checkout, 'rev-parse', 'HEAD');
  const before = readFileSync(live, 'utf8');
  const refs = gitOk(fx, 'worktree', 'list', '--porcelain');

  const out = await fx.spec('', 'show', PROP, ...JSON_FORMAT);
  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).toBe('');
  const shown = json(out.stdout) as { next?: { blockers?: unknown; [key: string]: unknown } };
  expect.soft(shown).toMatchObject({
    id: PROP, type: 'proposal', status: 'open', stage: null, attempts: null, changed: ['SET-001/S1'],
  });
  const { blockers, ...next } = shown.next ?? {};
  expect.soft(next).toEqual({ action: 'error' });
  expect.soft(Array.isArray(blockers) && blockers.every((b: unknown) => typeof b === 'string')
    && blockers.some((b: string) => /spec/i.test(b))).toBe(true);
  expect.soft(readFileSync(live, 'utf8')).toBe(before);
  expect.soft(gitOk(fx, '-C', checkout, 'rev-parse', 'HEAD')).toBe(tip);
  expect(gitOk(fx, 'worktree', 'list', '--porcelain')).toBe(refs);
}, TIMEOUT);
