// PIP-060: a merge stage that stops, restarts, meets other clashes or is closed loses no work.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { tempDir } from '../helpers';
import {
  JSON_ARGS, commit, entry, g, gitAt, invoke, mergeHead, read, ticket, ticketPath, wait, write,
} from './next-waits-fixture';
import {
  BOTH_LINES, DONE, EXPORT, INDEX, NAMES, NEWER, ONE, OTHER, PROP, SET_TWO, TASK,
  accepted, advance, answer, baseOne, branchOne, briefOf, clash, conflictsOf, doneClash, exportLine, expectMergeStage, holds, implemented,
  oneFiles, propClash, propTicket, refusal, resolve, reviewed, revision, start, startStage, stashFiles, stashed, stashes,
  stopped, taskClash, taskTicket, unmerged, withOldGit, work, type Clash,
} from './merge-stage-fixture';
import { replay } from './reviewer-diff-helpers';

const TIMEOUT = 300_000;
const STASH = 'TASK-101 merge: blocked';

/** A stage that stopped: nothing of the merge is left in the worktree, and its work is in the named stash. */
function expectStopped(s: Clash, id: string): void {
  expect(ticket(s.wt, id)).toMatchObject({ status: 'blocked' });
  expect(mergeHead(s.wt)).toBeNull();
  expect(holds(s.wt, s.tip)).toBe(false);
  expect(g(s.wt, 'status', '--porcelain', '--', '.', ':!tickets')).toBe('');
  expect(read(s.wt, ONE)).toBe('ticket\n');
  expect(stashes(s.wt)).toContain(`${id} merge: blocked`);
  expect(ticket(s.wt, id)?.questions.at(-1)?.text).toContain(`${id} merge: blocked`);
}

it('PIP-060/S17 A blocked merge stage asks a person', async () => {
  const s = taskClash('merge-s17');
  await startStage(s.fx, TASK, 'implementer');
  write(s.wt, ONE, 'half\n');
  write(s.wt, NAMES, 'half done\n');
  expect(await accepted(s.fx, TASK, stopped(TASK))).toMatchObject({ status: 'blocked' });
  expectStopped(s, TASK);
  expect(stashFiles(s.wt)).toEqual(expect.arrayContaining([ONE, NAMES]));
  expect(stashFiles(s.wt)).not.toContain(OTHER);
  expect(stashed(s.wt, ONE)).toBe('half\n');
  expect(stashed(s.wt, NAMES)).toBe('half done\n');

  await answer(s.wt, TASK);
  const again = briefOf(await startStage(s.fx, TASK, 'implementer'));
  expect(mergeHead(s.wt)).toBe(s.tip);
  expect(unmerged(s.wt)).toEqual([ONE]);
  expect(read(s.wt, ONE)).toContain('<<<<<<< ');
  expect(existsSync(join(s.wt, NAMES))).toBe(false);
  expect(again).toContain(STASH);
  expect(stashes(s.wt)).toContain(STASH);

  // A blocker that names tests still reaches a person, not the tester.
  const marked = propClash('merge-s17-marked');
  await startStage(marked.fx, PROP, 'implementer');
  expect(await accepted(marked.fx, PROP, stopped(PROP, 'implementer', ', tests: true'))).toMatchObject({ status: 'blocked' });
  expectStopped(marked, PROP);

  // The third refused report ends the same way.
  const refused = taskClash('merge-s17-refused');
  await startStage(refused.fx, TASK, 'implementer');
  write(refused.wt, NAMES, 'kept\n');
  for (let attempt = 1; attempt <= 3; attempt += 1) refusal(await advance(refused.fx, TASK, implemented(TASK)));
  expectStopped(refused, TASK);
  expect(stashed(refused.wt, NAMES)).toBe('kept\n');
}, TIMEOUT);

/** What the brief of the next merge stage says of one kept file: its line, and the command in it. */
function keptIn(brief: string, path: string): { line: string; command: string } {
  const line = conflictsOf(brief).split('\n').find((text) => text.startsWith(`- \`${path}\`: `)) ?? '';
  return { line, command: /`([^`]+)`$/.exec(line)?.[1] ?? '' };
}

it('PIP-060/S17 A blocked merge stage asks a person, and the next one gets a command for each kept file', async () => {
  const REMOVED = 'src/removed.ts';
  const blockedOn = async (prefix: string) => {
    const s = taskClash(prefix, { files: { ...oneFiles, [REMOVED]: 'original\n' } });
    await startStage(s.fx, TASK, 'implementer');
    write(s.wt, ONE, 'half\n');
    write(s.wt, NAMES, 'half done\n');
    rmSync(join(s.wt, REMOVED));
    await accepted(s.fx, TASK, stopped(TASK));
    await answer(s.wt, TASK);
    return s;
  };
  const elsewhere = tempDir('merge-s17-elsewhere-');

  const s = await blockedOn('merge-s17-commands');
  const kept = stashes(s.wt);
  const brief = briefOf(await startStage(s.fx, TASK, 'implementer'));
  expect(keptIn(brief, ONE).command).toContain(' restore ');
  // spec itself applied nothing.
  expect(read(s.wt, ONE)).toContain('<<<<<<< ');
  expect(existsSync(join(s.wt, NAMES))).toBe(false);
  expect(existsSync(join(s.wt, REMOVED))).toBe(true);
  for (const path of [ONE, NAMES, REMOVED]) replay(keptIn(brief, path).command, elsewhere);
  expect(read(s.wt, ONE)).toBe('half\n');
  expect(read(s.wt, NAMES)).toBe('half done\n');
  expect(existsSync(join(s.wt, REMOVED))).toBe(false);
  expect(unmerged(s.wt)).toEqual([ONE]);
  expect(stashes(s.wt)).toBe(kept);
  expect(refusal(await advance(s.fx, TASK, implemented(TASK))).text).toContain(`still unmerged: ${ONE}`);

  const moved = await blockedOn('merge-s17-moved');
  work(moved.fx.repo, 'Main changes the file again', { [ONE]: 'base again\n' });
  const later = briefOf(await startStage(moved.fx, TASK, 'implementer'));
  const shown = keptIn(later, ONE);
  expect(shown.line).toContain('a side has changed it since');
  const marked = read(moved.wt, ONE);
  expect(marked).toContain('base again');
  expect(replay(shown.command, elsewhere)).toBe('half\n');
  expect(read(moved.wt, ONE)).toBe(marked);
  replay(keptIn(later, NAMES).command, elsewhere);
  expect(read(moved.wt, NAMES)).toBe('half done\n');

  // The ticket's side counts as well, and without the record of the base tip spec cannot tell.
  const own = await blockedOn('merge-s17-own');
  work(own.wt, 'The person edits the file', { [ONE]: 'ticket again\n' });
  expect(keptIn(briefOf(await startStage(own.fx, TASK, 'implementer')), ONE).line).toContain('a side has changed it since');
  const unknown = await blockedOn('merge-s17-unknown');
  rmSync(join(unknown.fx.repo, '.git/spec/stages', `${TASK}.kept`));
  const unsure = briefOf(await startStage(unknown.fx, TASK, 'implementer'));
  for (const [path, text] of [[ONE, 'half\n'], [NAMES, 'half done\n'], [REMOVED, '-original\n']] as const) {
    expect(keptIn(unsure, path).line).toContain('spec cannot tell');
    expect(replay(keptIn(unsure, path).command, elsewhere)).toContain(text);
  }
  expect(existsSync(join(unknown.wt, NAMES))).toBe(false);
  expect(existsSync(join(unknown.wt, REMOVED))).toBe(true);
}, TIMEOUT);

it('PIP-060/S17 A blocked merge stage asks a person, and a clash that went away leaves no stage to run', async () => {
  const s = propClash('merge-s17-gone');
  await startStage(s.fx, PROP, 'implementer');
  await accepted(s.fx, PROP, stopped(PROP));
  await answer(s.wt, PROP);
  work(s.fx.repo, 'Main takes the ticket side', { [ONE]: 'ticket\n' });
  const tester = await startStage(s.fx, PROP, 'tester');
  expect(briefOf(tester)).not.toContain('## Merge conflicts');
  expect(mergeHead(s.wt)).toBeNull();

  const done = doneClash('merge-s17-done');
  await startStage(done.fx, DONE, 'implementer');
  await accepted(done.fx, DONE, stopped(DONE));
  await answer(done.wt, DONE);
  const taken = read(done.fx.repo, EXPORT).replace("join('\\n\\n\\n')", "join('\\n---\\n')");
  expect(taken).not.toContain(exportLine);
  work(done.fx.repo, 'Main takes the ticket side', { [EXPORT]: taken });
  const out = await start(done.fx, DONE);
  expect(entry(out), out.stderr || out.stdout).toMatchObject({ ticket: DONE, action: 'merge' });
  expect(mergeHead(done.wt)).toBeNull();
  expect(ticket(done.wt, DONE)).toMatchObject({ status: 'done' });
  expect(g(done.wt, 'show', `ticket/${DONE}:${ticketPath(DONE)}`)).toContain('status: done');
  expect(g(done.wt, 'status', '--porcelain')).toBe('');
  expect(g(done.wt, 'log', '-1', '--format=%B')).toContain('Spec-Ticket: ' + DONE);
}, TIMEOUT);

it('PIP-060/S18 A restart keeps the merge, and a refused start leaves none', async () => {
  const s = taskClash('merge-s18-restart');
  await startStage(s.fx, TASK, 'implementer');
  write(s.wt, ONE, 'partly\n');
  const count = ticket(s.wt, TASK)?.history.length;
  const newer = work(s.fx.repo, 'Main moves again', { 'src/later.ts': 'later\n' });
  const again = await start(s.fx, TASK, '--restart');
  expect(entry(again), again.stderr || again.stdout).toMatchObject({ ticket: TASK, action: 'delegate', role: 'implementer' });
  expect(mergeHead(s.wt)).toBe(s.tip);
  expect(read(s.wt, ONE)).toBe('partly\n');
  expect(stashes(s.wt)).toBe('');
  expect(ticket(s.wt, TASK)?.history.length).toBe(count);
  resolve(s.wt, ONE, BOTH_LINES);
  await accepted(s.fx, TASK, implemented(TASK));
  expect(holds(s.wt, s.tip)).toBe(true);
  expect(holds(s.wt, newer)).toBe(false);
  await startStage(s.fx, TASK, 'reviewer');
  await accepted(s.fx, TASK, reviewed(TASK, 'approve'));
  await startStage(s.fx, TASK, 'implementer');
  expect(holds(s.wt, newer)).toBe(true);
}, TIMEOUT);

it('PIP-060/S18 A restart keeps the merge, and a refused start leaves none: main moved or another start holds the lock', async () => {
  const unchanged = (s: Clash) => {
    const state = () => ({
      head: revision(s.wt), status: g(s.wt, 'status', '--porcelain'), merge: mergeHead(s.wt),
      ticket: read(s.wt, ticketPath(TASK)),
    });
    const before = state();
    return () => { expect(state()).toEqual(before); };
  };

  const moved = taskClash('merge-s18-moved');
  const check = unchanged(moved);
  const real = locks.waitForLock;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (...args) => {
    const tip = g(moved.fx.repo, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'Main moved');
    g(moved.fx.repo, 'update-ref', 'HEAD', tip);
    spy.mockRestore();
    return real(...args);
  });
  try {
    const out = await start(moved.fx, TASK);
    expect(entry(out), out.stderr || out.stdout).toMatchObject({ ticket: TASK, action: 'error' });
    expect(JSON.stringify(entry(out))).toContain('main moved before admission; run it again');
  } finally {
    spy.mockRestore();
  }
  check();

  const busy = taskClash('merge-s18-busy');
  const same = unchanged(busy);
  const held = locks.tryLock(join(busy.fx.repo, '.git/spec/start.lock'));
  expect(held.ok).toBe(true);
  vi.stubEnv('SPEC_START_LOCK_TIMEOUT_MS', '50');
  try {
    const out = await start(busy.fx, TASK);
    expect(wait(out, TASK, 'running').blockers?.map(({ text }) => text).join('\n')).toContain('another stage start');
  } finally {
    vi.unstubAllEnvs();
    if (held.ok) held.release();
  }
  same();
}, TIMEOUT);

const KEYS_TEST = 'tests/keys.test.ts';

const RULE = 'A key stays secret.';
const scene = (number: number, title: string) => `### S${number}: ${title}\nGiven a key\nWhen the user asks\nThen it happens\n\n`;

/** SET-002 with scenarios up to S4 and a rule R1 that S1 cites. */
function ruledFeature(): string {
  const source = read(join(import.meta.dirname, '../../fixtures/chat-mini'), SET_TWO);
  const cited = 'the key is shown masked as "****1234"';
  expect(source).toContain(cited);
  expect(source).toContain('## Rules\nNone');
  return source.replace(cited, cited + ' (R1)')
    .replace('## Rules\nNone', `${scene(3, 'List the keys')}${scene(4, 'Hide a key')}## Rules\n- R1: ${RULE}`);
}

it('PIP-060/S19 Colliding IDs are renumbered before the merge stage begins', async () => {
  const scenarios = ruledFeature();
  // The two additions sit apart, so only a different rule text makes the renumbered sides clash.
  // The ticket records what it changed on its own branch, so renumbering can tell which S5 it means.
  const build = (prefix: string, branchRule: string, baseRule: string) => clash(prefix, {
    id: PROP,
    tickets: { [PROP]: propTicket() },
    files: { [SET_TWO]: scenarios, [KEYS_TEST]: '// keys\n' },
    branch: {
      [SET_TWO]: scenarios.replace('### S1:', scene(5, 'Export keys') + '### S1:').replace(RULE, branchRule),
      [KEYS_TEST]: '// SET-002/S5 Export keys\n',
      [ticketPath(PROP)]: propTicket({ changed: ['SET-002/S5', 'SET-002/R1'] }),
    },
    base: { [SET_TWO]: scenarios.replace('## Rules', scene(5, 'Rotate keys') + '## Rules').replace(RULE, baseRule) },
  });

  // The same R1 change on both sides leaves only the additions, which the ordinary sync renumbers.
  const same = build('merge-s19-same', 'A key stays on the device.', 'A key stays on the device.');
  const history = ticket(same.wt, PROP)?.history;
  await startStage(same.fx, PROP, 'tester');
  expect(mergeHead(same.wt)).toBeNull();
  expect(ticket(same.wt, PROP)?.history).toEqual(history);
  expect(g(same.wt, 'show', 'HEAD:' + SET_TWO)).toContain('### S6: Export keys');
  expect(g(same.wt, 'log', '--format=%s', `${same.head}..HEAD`)).toContain('PROP-201: renumber IDs colliding with main');
  expect(holds(same.wt, same.tip)).toBe(true);

  const s = build('merge-s19', 'A key stays with its owner.', 'A key stays on the device.');
  await startStage(s.fx, PROP, 'implementer');
  expect(g(s.wt, 'log', '-1', '--format=%s')).toBe('PROP-201: renumber IDs colliding with main');
  const renumbered = g(s.wt, 'show', 'HEAD:' + SET_TWO);
  expect(renumbered).toContain('### S6: Export keys');
  expect(g(s.wt, 'show', 'HEAD:' + KEYS_TEST)).toContain('SET-002/S6');
  expect(mergeHead(s.wt)).toBe(s.tip);
  expect(unmerged(s.wt)).toContain(SET_TWO);
  const open = read(s.wt, SET_TWO);
  expect(open.match(/^### S5:/gm)).toHaveLength(1);
  expect(open.match(/^### S6:/gm)).toHaveLength(1);
}, TIMEOUT);

it('PIP-060/S20 Some clashes still need a person', async () => {
  const expectPerson = async (s: Clash, paths: string[]) => {
    const state = () => ({
      head: revision(s.wt), status: g(s.wt, 'status', '--porcelain'), merge: mergeHead(s.wt),
      ticket: read(s.wt, ticketPath(TASK)),
    });
    const before = state();
    const out = await start(s.fx, TASK);
    const conflict = wait(out, TASK, 'sync-conflict');
    expect([...conflict.reason?.paths ?? []].sort()).toEqual([...paths].sort());
    expect(conflict.reason?.commands).toContain(gitAt(s.wt) + " merge --no-ff --no-commit 'refs/heads/main'");
    expect(conflict.reason?.commands?.at(-1)).toBe('.spec/bin/spec next TASK-101');
    expect(state()).toEqual(before);
    expect(before.merge).toBeNull();
  };

  const body = (text: string) => taskTicket().replace('Ticket body.', text);
  // The index stays out of these clashes, so the paths are exactly the ones the scenario names.
  const branch = { [ONE]: branchOne[ONE] };
  const base = { [ONE]: baseOne[ONE], [OTHER]: baseOne[OTHER] };
  await expectPerson(taskClash('merge-s20-ticket', {
    branch: { ...branch, [ticketPath(TASK)]: body('Branch body.') },
    base: { ...base, [ticketPath(TASK)]: body('Main body.') },
  }), [ONE, ticketPath(TASK)]);

  const settings = taskClash('merge-s20-config', { branch, base });
  const rename = (dir: string, name: string) => {
    const value = JSON.parse(read(dir, 'spec/config.json')) as Record<string, unknown>;
    write(dir, 'spec/config.json', JSON.stringify({ ...value, name }, null, 2) + '\n');
    return commit(dir, 'Rename the project', 'spec/config.json');
  };
  rename(settings.wt, 'branch-name');
  rename(settings.fx.repo, 'main-name');
  await expectPerson(settings, [ONE, 'spec/config.json']);

  await withOldGit(async () => {
    await expectPerson(taskClash('merge-s20-old-git', { branch, base }), [ONE]);
  });
}, TIMEOUT);

it('PIP-060/S22 Closing a ticket during its merge stage keeps the work', async () => {
  const s = clash('merge-s22', {
    id: TASK, tickets: { [TASK]: taskTicket(), [NEWER]: taskTicket(NEWER) }, files: oneFiles, branch: branchOne, base: baseOne,
  });
  await startStage(s.fx, TASK, 'implementer');
  expectMergeStage(s, TASK, [ONE]);
  write(s.wt, ONE, 'half\n');
  write(s.wt, NAMES, 'half done\n');
  const closed = await invoke(s.fx.repo, ['ticket', 'close', TASK, '--superseded-by', NEWER, ...JSON_ARGS]);
  expect(closed.code, closed.stderr || closed.stdout).toBe(0);
  if (existsSync(s.wt)) expect(mergeHead(s.wt)).toBeNull();
  const dir = existsSync(s.wt) ? s.wt : s.fx.repo;
  expect(stashes(dir)).toContain('spec: TASK-101 closed');
  expect(stashed(dir, ONE)).toBe('half\n');
  expect(stashed(dir, NAMES)).toBe('half done\n');
  expect(stashFiles(dir)).not.toContain(OTHER);
  expect(stashFiles(dir)).not.toContain(INDEX);
}, TIMEOUT);
