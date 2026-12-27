import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { report, validSpecWriterChecklist } from '../helpers';
import { atHour } from './merge-order-fixture';
import {
  PROP, SECOND, blocker, commit, config, delegate, fixture, g, invoke, next, replace, ticket, ticketPath, tree, wait, write,
} from './next-waits-fixture';
import { CONTRACT, changeProviderId, history, overlapRepo, overlapTicket, setState } from './overlap-fixture';

const TIMEOUT = 120_000;
const ready = 'TASK-901';
const later = 'TASK-902';
const app = 'src/app.ts';
const passingTest = `printf '%s' '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}' > "{report}"`;
const now = (clock: string) => '2026-10-30T' + clock + 'Z';
const named = (dir: string, id: string, clock: string) => invoke(dir, ['next', id, '--format', 'json'], { now: now(clock) });
const advance = async (dir: string, id: string, role: string, clock: string) => {
  const verdict = role === 'reviewer' ? '\nverdict: approve' : '';
  const checklist = role === 'spec-writer' ? '\n' + validSpecWriterChecklist() : '';
  const out = await invoke(dir, ['ticket', 'advance', id, '--format', 'json'], {
    now: now(clock), stdin: report(`role: ${role}\nticket: ${id}\nresult: done\nsummary: Stage recorded${verdict}${checklist}`),
  });
  expect(out.code, out.stderr || out.stdout).toBe(0);
  const record = ticket(dir, id)?.history.at(-1);
  expect(record).toMatchObject({ role, result: 'done' });
  return record;
};

function waitingTasks() {
  const fx = fixture('measured-stage-wait', [ready, later], (dir) => {
    config(dir, {
      codeGlobs: ['src/**'],
      testCommand: passingTest,
    });
    write(dir, ticketPath(ready), overlapTicket(ready, { touches: ['CNV-003'] }));
    write(dir, ticketPath(later), overlapTicket(later, { touches: ['SET-001'] }));
    write(dir, app, 'export const count = 0;\n');
  });
  const dir = tree(fx, ready);
  const done = tree(fx, later);
  const redo = atHour(ready, 8, 'implementer', 'reviewer').map((record) =>
    record.role === 'reviewer' ? { ...record, verdict: 'changes' as const } : record);
  write(dir, app, 'export const count = 1;\n');
  setState(dir, ready, { touches: ['CNV-003'], history: redo }, app);
  write(done, app, 'export const count = 2;\n');
  setState(done, later, { status: 'done', touches: ['SET-001'], history: atHour(later, 12, 'implementer', 'reviewer') }, app);
  return { fx, dir };
}

function notedProposals() {
  return overlapRepo('measured-overlap-note', {
    first: { status: 'in_progress', stage: 'tester', changed: [CONTRACT], history: history(PROP, 'spec-writer', 'spec-review') },
    second: { touches: [CONTRACT] },
  });
}

it('PIP-064/S5 A refused start is recorded with its reason and time', async () => {
  for (const question of [false, true]) {
    const { fx, dir } = waitingTasks();
    wait(await named(fx.repo, ready, '10:00:00'), ready, 'overlap');
    if (question) {
      replace(dir, ticketPath(ready), 'questions: []', blocker('Q1'));
      commit(dir, 'Record the open blocker', ticketPath(ready));
    }
    const plan = await invoke(fx.repo, ['plan'], { now: now('10:02:00') });
    expect(plan.code, plan.stderr).toBe(0);
    const listing = await invoke(fx.repo, ['next', '--format', 'json'], { now: now('10:03:00') });
    expect(JSON.parse(listing.stdout)).toEqual(expect.any(Array));
    wait(await named(fx.repo, ready, '10:05:00'), ready, question ? 'question' : 'overlap');
    if (question) {
      replace(dir, ticketPath(ready), 'answer: null', 'answer: selected');
      commit(dir, 'Answer the blocker', ticketPath(ready));
    }
    g(fx.repo, 'merge', '-q', '--ff-only', 'ticket/' + later);
    // Keep the landed ticket among the branch's ancestors and resolve its code on the branch before the next start.
    g(dir, 'merge', '-q', '-X', 'theirs', 'main');
    delegate(await named(fx.repo, ready, '10:08:00'), ready, 'implementer');
    wait(await named(fx.repo, ready, '10:09:00'), ready, 'running');
    expect.soft(await advance(dir, ready, 'implementer', '10:10:00')).toHaveProperty('waits',
      question ? { overlap: 300, question: 180 } : { overlap: 480 });

    delegate(await named(fx.repo, ready, '10:10:00'), ready, 'reviewer');
    expect(await advance(dir, ready, 'reviewer', '10:11:00')).not.toHaveProperty('waits');
  }
}, TIMEOUT);

it('PIP-064/S6 A start with an overlap note is recorded as noted', async () => {
  const { fx, younger } = notedProposals();
  const started = delegate(await next(fx.repo, SECOND), SECOND, 'spec-writer');
  expect(started).toHaveProperty('notes', [{ id: PROP, reason: 'both change ' + CONTRACT }]);
  changeProviderId(younger);
  expect(await advance(younger, SECOND, 'spec-writer', '12:03:00')).toHaveProperty('waits', { noted: 0 });
}, TIMEOUT);

const waitsInStats = async (dir: string, ids: string[]) => {
  const text = await invoke(dir, ['stats', ...ids]);
  const json = await invoke(dir, ['stats', ...ids, '--format', 'json']);
  expect(text.code, text.stderr).toBe(0);
  expect(json.code, json.stderr).toBe(0);
  return { text: text.stdout, json: JSON.parse(json.stdout) as unknown };
};
const noWaits = ({ text, json }: Awaited<ReturnType<typeof waitsInStats>>) => {
  expect(text).not.toMatch(/^waits:$/m);
  expect(json).not.toHaveProperty('waits');
};

it('PIP-064/S7 Stats adds up the waits per reason', async () => {
  const task = 'TASK-101';
  const bug = 'BUG-301';
  const control = 'TASK-103';
  const fx = fixture('stage-wait-stats', [task, bug, control], (dir) => {
    const taskHistory = atHour(task, 9, 'implementer', 'reviewer').map((record) =>
      record.role === 'implementer' ? { ...record, waits: { overlap: 480, noted: 0 } }
        : { ...record, result: 'blocked' as const, waits: { question: 3600 } });
    const bugHistory = atHour(bug, 10, 'tester', 'implementer').map((record) =>
      record.role === 'tester' ? { ...record, waits: { overlap: 120 } } : record);
    write(dir, ticketPath(task), overlapTicket(task, { touches: ['CNV-003'], history: taskHistory }));
    write(dir, ticketPath(bug), overlapTicket(bug, { violates: ['PRV-002/S3'], touches: [], history: bugHistory }));
    write(dir, ticketPath(control), overlapTicket(control, { touches: ['SET-001'], history: atHour(control, 8, 'implementer') }));
  });
  const stats = await waitsInStats(fx.repo, []);
  const rows = stats.text.split(/^waits:\s*$/m)[1]?.trim().split('\n').slice(0, 4)
    .map((line) => line.trim().split(/\s+/));
  expect.soft(rows).toEqual([
    ['reason', 'stages', 'time'],
    ['question', '1', '1:00:00'],
    ['overlap', '2', '0:10:00'],
    ['noted', '1', '0:00:00'],
  ]);
  expect(stats.json).toHaveProperty('waits', [
    { reason: 'question', stages: 1, duration_s: 3600 },
    { reason: 'overlap', stages: 2, duration_s: 600 },
    { reason: 'noted', stages: 1, duration_s: 0 },
  ]);
  noWaits(await waitsInStats(fx.repo, [control]));
}, TIMEOUT);

it('PIP-064/S8 Bad or unwritable wait data changes nothing else', async () => {
  const id = 'TASK-101';
  const bad = fixture('invalid-stage-waits', [id], (dir) => {
    const entries = atHour(id, 9, 'implementer').map((record) => ({
      ...record, waits: { overlap: -5, question: '10', other: 7 },
    }));
    write(dir, ticketPath(id), overlapTicket(id, {
      touches: ['CNV-003'], history: entries,
    }));
  });
  const stats = await waitsInStats(bad.repo, [id]);
  noWaits(stats);
  expect(stats.json).toMatchObject({ roles: [expect.objectContaining({ role: 'implementer', stages: 1 })] });
  const lint = await invoke(bad.repo, ['lint']);
  expect(lint.code, lint.stderr || lint.stdout).toBe(0);

  const create = () => {
    const fx = fixture('unwritable-stage-waits', [id], (dir) => {
      config(dir, { testCommand: passingTest });
      write(dir, ticketPath(id), overlapTicket(id, { touches: ['CNV-003'], blocked: true }));
    });
    return { fx, dir: tree(fx, id) };
  };
  const baseline = create();
  const unwritable = create();
  mkdirSync(join(unwritable.fx.repo, '.git/spec/stages', id + '.waits'), { recursive: true });
  const ordinary = await named(baseline.fx.repo, id, '10:00:00');
  const failedWrite = await named(unwritable.fx.repo, id, '10:00:00');
  expect(failedWrite.code).toBe(ordinary.code);
  expect(wait(failedWrite, id, 'question')).toEqual(wait(ordinary, id, 'question'));
  replace(unwritable.dir, ticketPath(id), 'answer: null', 'answer: selected');
  commit(unwritable.dir, 'Answer the blocker', ticketPath(id));
  delegate(await named(unwritable.fx.repo, id, '10:05:00'), id, 'implementer');
  expect(await advance(unwritable.dir, id, 'implementer', '10:06:00')).not.toHaveProperty('waits');
}, TIMEOUT);
