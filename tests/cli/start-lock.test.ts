import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { FileTicketStore } from '../../src/io/ticket-store';
import * as workspace from '../../src/io/workspace';
import { stageRecord } from './model-lists-helpers';
import { TASK, g, invoke, noStage, ticket, tree } from './next-waits-fixture';
import { gitFixture, tempDir } from '../helpers';
import { barrier, raceAtAdmission } from './start-barrier';

const args = ['ticket', 'start', TASK, 'implementer'];
const winnerTime = '2026-10-30T12:00:00.000Z';
const loserTime = '2026-10-30T12:01:00.000Z';
const lockFor = (repo: string, id: string) => join(realpathSync(repo), '.git/spec/start', id + '.lock');

it('PIP-002/S26 Two starts of one ticket at once', async () => {
  const fx = gitFixture('start-lock-held');
  const dir = tempDir('same-ticket-trees-');
  const checkout = tree(fx, TASK, join(dir, TASK));
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const update = FileTicketStore.prototype.update;
  let marks = 0;
  const writes = vi.spyOn(FileTicketStore.prototype, 'update').mockImplementation(function (this: FileTicketStore, ...inputs) {
    if (inputs[0] === TASK && inputs[1].status === 'in_progress') marks++;
    return update.apply(this, inputs);
  });
  const held = await raceAtAdmission(fx.repo, TASK,
    () => invoke(checkout, args, { now: winnerTime }),
    async () => {
      noStage(checkout, TASK);
      return invoke(checkout, args, { now: loserTime });
    },
  ).finally(() => { writes.mockRestore(); });
  expect(held.winner.code, held.winner.stderr).toBe(0);
  expect(held.contender.code).toBe(1);
  expect(held.contender.stderr).toBe(`another start of ${TASK} (pid ${process.pid}) holds ${lockFor(fx.repo, TASK)}; try again once it ends\n`);
  expect.soft(held.busyWaits).toBe(0);
  expect(marks).toBe(1);
  expect(ticket(checkout, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(stageRecord(fx, TASK)).toMatchObject({ stage: 'implementer', started: winnerTime });
  expect(g(checkout, 'branch', '--show-current')).toBe('ticket/' + TASK);

  const stale = gitFixture('start-stale-ticket-read');
  const staleTree = tree(stale, TASK, join(tempDir('start-stale-read-tree-'), TASK));
  const readOpen = barrier<string | undefined>();
  const resume = barrier();
  const loadWorkspace = workspace.loadWorkspace;
  let firstRead = true;
  const spy = vi.spyOn(workspace, 'loadWorkspace').mockImplementation(async (...inputs) => {
    const ws = await loadWorkspace(...inputs);
    if (firstRead && realpathSync(ws.projectRoot) === staleTree) {
      firstRead = false;
      readOpen.resolve(ws.tickets.tickets.find((t) => t.id === TASK)?.data.status);
      await resume.promise;
    }
    return ws;
  });
  const contender = invoke(staleTree, args, { now: loserTime });
  try {
    expect(await Promise.race([readOpen.promise, contender.then(() => 'returned before reading')])).toBe('open');
    const winner = await invoke(staleTree, args, { now: winnerTime });
    expect(winner.code, winner.stderr).toBe(0);
    expect(locks.lockHeld(lockFor(stale.repo, TASK))).toBe(false);
    resume.resolve();
    const refused = await contender;
    expect(refused.code).toBe(1);
    expect(refused.stderr).toBe('TASK-101 already has its implementer stage running; it started after this command read the ticket\n');
    expect(ticket(staleTree, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(stageRecord(stale, TASK)).toMatchObject({ stage: 'implementer', started: winnerTime });
  } finally {
    resume.resolve();
    await Promise.allSettled([contender]);
    spy.mockRestore();
  }

  const other = 'TASK-103';
  const otherTree = tree(fx, other, join(dir, other));
  const deadLock = lockFor(fx.repo, other);
  writeFileSync(deadLock, '99999999 stale\n');
  const out = await invoke(otherTree, ['ticket', 'start', other, 'implementer']);
  expect(out.code, out.stderr).toBe(0);
  expect(ticket(otherTree, other)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(existsSync(deadLock)).toBe(false);
}, 120_000);
