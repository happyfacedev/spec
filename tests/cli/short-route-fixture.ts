import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { clearStageStart } from '../../src/io/ticket-state';
import { loadFixture, report, validSpecWriterChecklist } from '../helpers';
import { commit, entry, gitOk, passed, put, selectionFixture, type Row } from './stage-selection-fixture';

export const DOCS = 'PROP-210';
export const FULL = 'PROP-201';
export const FALLBACK = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
export const PROVIDERS = 'spec/modules/providers/features/PRV-001-stream-a-reply.md';
export const CONTRACTS = 'spec/modules/providers/contracts.md';
export const INVARIANTS = 'spec/core/invariants.md';
export const FALLBACK_TEST = 'tests/PRV-002.test.ts';
export const COVERED = 'PRV-002/S2 Fallback enabled';
export const REWORDED = 'PRV-002/S3 Fallback also rate-limits';
export const ADDED = 'PRV-002/S9 Stops after the only fallback fails';

const SCENARIOS = loadFixture().spec.features.flatMap((feature) =>
  feature.scenarios.map(({ id, title }) => ({ id, row: passed(`${id} ${title}`) })));

export function withCoverage(rows: Row[] = [], omitted: string[] = []) {
  const excluded = new Set([...omitted, ...rows.map(({ title }) => title.split(' ')[0])]);
  return [...SCENARIOS.filter(({ id }) => !excluded.has(id)).map(({ row }) => row), ...rows];
}

export const writer = (lane?: string) => entry('spec-writer', lane === undefined ? {} : { lane });
export const approval = (extra = {}) => entry('spec-review', { verdict: 'approve', ...extra });

export function ticket(id: string, opts: {
  stage?: string; status?: string; lane?: string; history?: object[];
  touches?: string[]; violates?: string[];
} = {}) {
  const { stage, history = [], lane, touches = ['PRV-002'], violates = [] } = opts;
  const type = id.startsWith('BUG-') ? 'bug' : id.startsWith('TASK-') ? 'task' : 'proposal';
  return [
    '---', `id: ${id}`, `type: ${type}`, 'title: Check fallback routing',
    `status: ${opts.status ?? (stage ? 'in_progress' : 'open')}`, `stage: ${stage ?? 'null'}`,
    ...(lane ? [`lane: ${lane}`] : []), `touches: ${JSON.stringify(touches)}`,
    `violates: ${JSON.stringify(violates)}`, 'changed: []', 'questions: []',
    `history: ${JSON.stringify(history)}`, '---', 'Check fallback routing.', '',
  ].join('\n');
}

export function routeFixture(id: string, opts: Parameters<typeof ticket>[1] = {},
  runner: Parameters<typeof selectionFixture>[0] = {}) {
  return selectionFixture({
    select: false, ...runner,
    setup(dir) {
      put(dir, `tickets/${id}.md`, ticket(id, opts));
      runner.setup?.(dir);
    },
  });
}

export type RouteFixture = ReturnType<typeof routeFixture>;

export function branch(f: RouteFixture, id: string) {
  gitOk(f.fx, 'switch', '-qc', `ticket/${id}`);
}

/** Reset a fixture ticket to its untouched base before exercising another independent edit. */
export async function freshImplementation(f: RouteFixture, id: string) {
  clearStageStart(f.fx.repo, id, true);
  gitOk(f.fx, 'switch', '-qC', `ticket/${id}`, 'main');
  gitOk(f.fx, 'switch', '-q', 'main');
  await begin(f, id, 'implementer');
  selectResults(f, withCoverage());
}

export function change(dir: string, file: string, original: string, replacement: string) {
  const source = readFileSync(join(dir, file), 'utf8');
  expect(source, file).toContain(original);
  put(dir, file, source.replace(original, replacement));
}

export function changeFallback(dir: string) {
  change(dir, FALLBACK, 'Then the reply stops\n', 'Then the reply stops without another request\n');
}

export function rewordFallback(dir: string) {
  change(dir, FALLBACK, '### S3: Fallback provider also rate-limits', `### S3: ${REWORDED.slice(11)}`);
}

export function addFallback(dir: string) {
  change(dir, FALLBACK, '## Rules\n', [
    `### S9: ${ADDED.slice(11)}`,
    'Given "gpt" is the fallback provider',
    'When both the active provider and "gpt" rate-limit',
    'Then no other provider is tried (R2)', '', '## Rules', '',
  ].join('\n'));
}

export function stageReport(role: string, id: string, extra = '') {
  return report([
    `role: ${role}`, `ticket: ${id}`, 'result: done', 'summary: Finished the stage',
    ...(role === 'spec-writer' ? [validSpecWriterChecklist('PRV-002/S2')] : []), extra,
  ].join('\n'));
}

export async function begin(f: RouteFixture, id: string, role: string) {
  const out = await f.fx.spec('', 'ticket', 'start', id, role);
  expect(out.code, out.stdout + out.stderr).toBe(0);
}

export async function record(f: RouteFixture, id: string, role: string, extra = '') {
  return f.fx.spec(stageReport(role, id, extra), 'ticket', 'advance', id, '--format', 'json');
}

export async function inspect(f: RouteFixture, id: string, role: string, extra = '') {
  return f.fx.spec(stageReport(role, id, extra), 'check-report', role, id, '--format', 'json');
}

export const stageRecord = (f: RouteFixture, id: string) => f.fx.ticket(id)?.history.at(-1);

export function selectResults(f: RouteFixture, rows: Row[], path = FALLBACK_TEST) {
  f.results('full', [], {
    code: rows.some(({ status }) => status === 'failed') ? 1 : 0,
    files: [{ name: path, status: 'passed', message: '', assertionResults: rows }],
  });
}

/** Provide evidence through the public runner, while the base checkout is clean. */
export async function baseRun(f: RouteFixture, rows: Row[], path?: string) {
  expect(gitOk(f.fx, 'status', '--porcelain')).toBe('');
  selectResults(f, rows, path);
  const out = await f.fx.spec('', 'test');
  expect(out.code, out.stdout + out.stderr).toBe(rows.some(({ status }) => status === 'failed') ? 1 : 0);
}

export function editBase(f: Pick<RouteFixture, 'fx' | 'scratch'>, update: (dir: string) => void) {
  const tree = join(f.scratch, 'base-edit');
  gitOk(f.fx, 'worktree', 'add', '-q', tree, 'main');
  try {
    update(tree);
    commit(f.fx, 'Change committed base policy', tree);
    return gitOk(f.fx, '-C', tree, 'rev-parse', 'HEAD');
  } finally {
    gitOk(f.fx, 'worktree', 'remove', tree);
  }
}

export function headings(text: string) {
  return [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
}
