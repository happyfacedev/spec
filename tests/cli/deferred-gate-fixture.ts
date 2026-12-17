import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { fixtureFile, tempDir } from '../helpers';
import { stageRecordPath } from './model-lists-helpers';
import { PROP, blocker, commit, fixture, g, noStage, pinnedLayout, replace, ticket, ticketPath, tree, write } from './next-waits-fixture';

export const KEY_FEATURE = 'spec/modules/settings/features/SET-002-manage-api-keys.md';
export const KEY_TITLE = 'SET-002: Manage API keys';
export const KEY_CONTRACT = 'settings.ApiKey';
export const APP = 'src/app.ts';

export const gapText = (checkout: string, id = PROP, store = 'tickets') =>
  `SET-002 writes settings.ApiKey: add SET-002 to touches in ${join(checkout, store, id + '.md')}`;

export function addKeyFeature(dir: string, question = false): void {
  const feature = fixtureFile(KEY_FEATURE.slice('spec/'.length));
  write(dir, KEY_FEATURE, question ? feature.replace('status: active\n', 'status: active\n' + blocker('Q1') + '\n') : feature);
}

export function deferredGate(prefix: string, options: {
  id?: string;
  touchesFeature?: boolean;
  baseTouchesFeature?: boolean;
  question?: boolean;
  conflict?: string;
  unchecked?: boolean;
  dependency?: boolean;
  running?: boolean;
} = {}) {
  const id = options.id ?? PROP;
  const touches = [KEY_CONTRACT, ...(options.touchesFeature ? ['SET-002'] : [])];
  const fx = fixture(prefix, options.dependency ? [id, 'TASK-103'] : [id], (dir) => {
    pinnedLayout(dir);
    rmSync(join(dir, KEY_FEATURE));
    replace(dir, ticketPath(id), /^touches: .*$/m, 'touches: ' + JSON.stringify(touches));
    if (options.dependency) replace(dir, ticketPath(id), 'history: []', 'history: []\ndepends_on: [TASK-103]');
    if (options.running) replace(dir, ticketPath(id), 'status: open\nstage: null', 'status: in_progress\nstage: spec-writer');
    if (options.conflict) write(dir, options.conflict, 'original\n');
  });
  const path = join(tempDir(prefix + '-trees-'), 'chat trees', id);
  const wt = tree(fx, id, path);
  const source = options.conflict ?? 'src/ticket.ts';
  write(wt, source, 'ticket change\n');
  const before = commit(wt, 'Change on the ticket', source);
  if (options.unchecked) g(fx.repo, 'worktree', 'remove', wt);
  addKeyFeature(fx.repo, options.question);
  const basePaths = [KEY_FEATURE];
  if (options.baseTouchesFeature) {
    replace(fx.repo, ticketPath(id), /^touches: .*$/m, 'touches: [settings.ApiKey, SET-002]');
    basePaths.push(ticketPath(id));
  }
  if (options.conflict) {
    write(fx.repo, options.conflict, 'base change\n');
    basePaths.push(options.conflict);
  }
  const base = commit(fx.repo, 'Add the feature on main', ...basePaths);
  return { fx, wt, before, base, id, branch: 'ticket/' + id };
}

export type DeferredGateFixture = ReturnType<typeof deferredGate>;

export function stillPending(s: DeferredGateFixture, checkout = s.wt): void {
  noStage(checkout, s.id);
  expect(ticket(checkout, s.id)?.questions).toEqual([]);
  expect(existsSync(stageRecordPath(s.fx, s.id))).toBe(false);
  expect(g(s.fx.repo, 'rev-parse', s.branch)).toBe(s.before);
}

export function atRepoLock(s: DeferredGateFixture, beforeWait: () => void) {
  const lock = join(realpathSync(s.fx.repo), '.git/spec/start.lock');
  const wait = locks.waitForLock;
  return vi.spyOn(locks, 'waitForLock').mockImplementation((path, ms) => {
    if (path === lock) beforeWait();
    return wait(path, path === lock ? 0 : ms);
  });
}
