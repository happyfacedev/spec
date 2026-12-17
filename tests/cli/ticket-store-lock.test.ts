import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { FileTicketStore } from '../../src/io/ticket-store';
import { tempDir } from '../helpers';
import {
  DEFINITION, expectRefusal, holdLock, lockOwner, storageCli, storageProject, ticketDefinition,
} from './ticket-storage-command-fixture';

const lock = 'ticket-store-TASK-101.lock';
const unanswered = ticketDefinition('TASK-101', 'open', [
  'questions:',
  '  - id: Q1',
  '    kind: blocker',
  '    text: What should change?',
  '    default: null',
  '    cites: []',
  '    answer: null',
  '    raised_by: null',
  '',
].join('\n'));
const files = { [DEFINITION]: unanswered };
const answerArgs = ['ticket', 'answer', 'TASK-101', 'Q1', 'fixed'];

function expectAnswer(repo: string, answer: string): void {
  const definition = readFileSync(join(repo, DEFINITION), 'utf8');
  const frontmatter = parse(/^---\n([\s\S]*?)\n---/u.exec(definition)?.[1] ?? '') as unknown;
  expect(frontmatter).toMatchObject({ questions: [{ id: 'Q1', answer }] });
}

it('TKT-003/S15 A file-store update requires a ticket ID', async () => {
  const project = storageProject({ git: true, files });
  const before = project.snapshot();
  const store = new FileTicketStore(join(project.repo, 'tickets'), project.repo);
  expect(await store.update('bad', { status: 'done' })).toEqual({ ok: false, error: 'bad is not a ticket ID' });
  expect(project.snapshot()).toEqual(before);
});

it('TKT-003/S16 A ticket update already in progress is refused', async () => {
  const project = storageProject({ git: true, files });
  const linked = join(tempDir('spec-ticket-store-linked-'), 'checkout');
  project.git('worktree', 'add', '-qb', 'linked', linked);
  const owner = lockOwner(project.repo);
  holdLock(project.repo, lock, owner.pid);

  expectRefusal(await storageCli(linked, ...answerArgs), 'TASK-101 is being updated by another process');
  expect(owner.exitCode).toBeNull();
  expect(readFileSync(join(linked, DEFINITION), 'utf8')).toBe(unanswered);
  expect(readFileSync(join(project.repo, DEFINITION), 'utf8')).toBe(unanswered);
}, 5_000);

it('TKT-003/S17 A file-store update outside Git', async () => {
  const project = storageProject({ files });
  const result = await project.spec(...answerArgs);
  expect(result.code, result.stderr).toBe(0);
  expectAnswer(project.repo, 'fixed');
  expect(existsSync(join(project.repo, '.git'))).toBe(false);
});

it('TKT-003/S18 An update takes over a dead owner’s lock', async () => {
  const project = storageProject({ git: true, files });
  const owner = lockOwner(project.repo, true);
  const exited = once(owner, 'exit');
  holdLock(project.repo, lock, owner.pid);
  await exited;

  const result = await project.spec(...answerArgs);
  expect(result.code, result.stderr).toBe(0);
  expectAnswer(project.repo, 'fixed');
});
