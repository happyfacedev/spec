// PIP-027/R4: a shared path or screen counts only when a trial merge of the two branch tips clashes there.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { gitFixture } from '../helpers';
import { land, merge, offerMerge } from './merge-order-fixture';
import { commit, config, delegate, entry, fixture, g, next, pinnedLayout, replace, ticket, ticketPath, tree, treeState, write } from './next-waits-fixture';
import {
  CONTRACT, DEP, PROP, PROVIDER_CONTRACTS, SECOND, changeProviderId, finishedHistory, head, history, mergeEntries,
  overlapTicket, plan, setState, start,
} from './overlap-fixture';

const TIMEOUT = 240_000;
const APP = 'src/app.ts';
const API = 'src/api.ts';
const MAIN = 'src/main.ts';
const NOTES = 'notes.txt';
const SCREEN = 'UI-001';
const SCREEN_FILE = 'spec/ui/UI-001-fallback-notice.md';
const TOUCHES = [SCREEN, CONTRACT];
/** The first and last lines are far enough apart for edits to each to merge cleanly. */
const source = (first: number, last: number) =>
  `export const first = ${first};\n\n// one\n// two\n// three\n// four\n\nexport const last = ${last};\n`;

type Edits = Record<string, string | null>;
interface Sides {
  earlier: Edits;
  younger: Edits;
  /** Both branches edit the screen: separate lines, or the same line differently. */
  screen?: 'separate' | 'same';
  /** Both branches edit the contract's own text identically, which merges cleanly. */
  provider?: boolean;
}

const CLEAN: Sides = { earlier: { [APP]: source(1, 0) }, younger: { [APP]: source(0, 2) }, screen: 'separate' };
const CLASH: Sides = {
  earlier: { [APP]: source(1, 0), [API]: source(1, 0) }, younger: { [APP]: source(2, 0), [API]: source(0, 2) }, screen: 'separate',
};
const CLEAN_PATHS: Sides = {
  earlier: { [APP]: source(1, 0), [API]: source(1, 0) }, younger: { [APP]: source(0, 2), [API]: source(0, 2) },
};

/** PROP-201 is running its implementer; the later PROP-202 has its implementer next. Both branches also clash in notes.txt. */
function pair(sides: Sides, third = false) {
  const ids = [PROP, SECOND, ...(third ? [DEP] : [])];
  const fx = fixture('trial-merge', ids, (dir) => {
    pinnedLayout(dir);
    config(dir, {
      testCommand: `printf '%s' '{"testResults":[{"assertionResults":[{"title":"fixture check","status":"passed"}]}]}' > "{report}"`,
    });
    for (const id of [PROP, SECOND]) write(dir, ticketPath(id), overlapTicket(id, { touches: TOUCHES }));
    if (third) write(dir, ticketPath(DEP), overlapTicket(DEP));
    write(dir, APP, source(0, 0));
    write(dir, API, source(0, 0));
    write(dir, NOTES, 'original\n');
  });
  const earlier = tree(fx, PROP);
  const younger = tree(fx, SECOND);
  const changed = [...(sides.screen ? [SCREEN] : []), ...(sides.provider ? [CONTRACT] : [])];
  for (const [dir, id, edits] of [[earlier, PROP, sides.earlier], [younger, SECOND, sides.younger]] as const) {
    const all: Edits = { ...edits, [NOTES]: id + '\n' };
    for (const [path, text] of Object.entries(all)) {
      if (text === null) rmSync(join(dir, path));
      else write(dir, path, text);
    }
    const files = Object.keys(all);
    if (sides.screen) {
      const separate = dir === younger && sides.screen === 'separate';
      replace(dir, SCREEN_FILE, separate ? 'Switched to' : 'directly above', dir === earlier ? 'just above' : separate ? 'Moved to' : 'below');
      files.push(SCREEN_FILE);
    }
    if (sides.provider) {
      changeProviderId(dir);
      files.push(PROVIDER_CONTRACTS);
    }
    setState(dir, id, {
      ...(id === PROP ? { status: 'in_progress', stage: 'implementer' } : {}),
      history: history(id, 'spec-writer', 'spec-review', 'tester'), touches: TOUCHES, changed,
    }, ...files);
  }
  const finish = () => {
    for (const [dir, id] of [[earlier, PROP], [younger, SECOND]] as const) {
      setState(dir, id, { status: 'done', history: finishedHistory(id), touches: TOUCHES, changed });
    }
  };
  return { fx, repo: fx.repo, earlier, younger, finish };
}
type Pair = ReturnType<typeof pair>;

async function notedInPlan(r: Pair, reason: string): Promise<void> {
  const { out, result } = await plan(r.repo);
  expect.soft(out.code, out.stderr).toBe(0);
  expect.soft(result.now.find(({ id }) => id === SECOND), reason).toMatchObject({
    wave: 1, after: [], notes: [{ id: PROP, reason }],
  });
}

async function freeInPlan(r: Pair, label: string): Promise<void> {
  const { out, result } = await plan(r.repo);
  expect.soft(out.code, out.stderr).toBe(0);
  const ready = result.now.find(({ id }) => id === SECOND);
  expect.soft(ready, label).toMatchObject({ after: [] });
  expect.soft(ready ?? {}, label).not.toHaveProperty('notes');
}

async function startWithNote(make: () => Pair, what: string): Promise<void> {
  const direct = make();
  const reason = 'both change ' + what;
  await notedInPlan(direct, reason);
  const started = await start(direct.younger, SECOND, 'implementer');
  expect.soft(started.code, started.stderr).toBe(0);
  expect.soft(ticket(direct.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'implementer' });

  const named = make();
  const out = await next(named.repo, SECOND);
  expect.soft(out.code, out.stderr || out.stdout).toBe(0);
  expect.soft(entry(out)).toMatchObject({ action: 'delegate', role: 'implementer', notes: [{ id: PROP, reason }] });
  expect.soft(ticket(named.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
}

async function heldMerge(r: Pair, what: string): Promise<void> {
  const message = `merge ${PROP} first: both change ${what}`;
  const waiting = await next(r.repo, SECOND);
  expect.soft(waiting.code, message).toBe(1);
  expect.soft(entry(waiting)).toMatchObject({
    action: 'waiting', reason: { kind: 'overlap', tickets: [PROP] },
    blockers: expect.arrayContaining([expect.objectContaining({ text: message })]) as unknown,
  });
  const refused = await merge(r.repo, SECOND);
  expect.soft(refused.code, message).toBe(1);
  expect.soft(mergeEntries(refused)).toMatchObject([{ ticket: SECOND, ok: false, error: message }]);
}

it('PIP-027/S29 Edits to one file that merge cleanly hold nothing', async () => {
  const direct = pair(CLEAN);
  await freeInPlan(direct, 'running and ready');
  const started = await start(direct.younger, SECOND, 'implementer');
  expect(started.code, started.stderr).toBe(0);
  expect(ticket(direct.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  const r = pair(CLEAN);
  expect(delegate(await next(r.repo, SECOND), SECOND, 'implementer')).not.toHaveProperty('notes');

  r.finish();
  const { out, result } = await plan(r.repo);
  expect.soft(out.code, out.stderr).toBe(0);
  expect.soft([...result.running, ...result.now, ...result.later].find(({ id }) => id === SECOND)?.after ?? []).toEqual([]);
  await offerMerge(r.repo, SECOND);
  await land(r.repo, SECOND);
  expect(g(r.repo, 'merge-base', 'HEAD', head(r.earlier))).not.toBe(head(r.earlier));

  const contract = pair({ ...CLEAN, provider: true });
  await startWithNote(() => pair({ ...CLEAN, provider: true }), CONTRACT);
  contract.finish();
  await heldMerge(contract, CONTRACT);
}, TIMEOUT);

it('PIP-027/S30 Edits that clash in a trial merge give a note and hold the merge', async () => {
  const cases: [Sides, string][] = [
    [CLASH, APP],
    [{ ...CLASH, younger: { [APP]: source(0, 2), [API]: source(0, 2) }, screen: 'same' }, SCREEN],
    [{ ...CLASH, earlier: { [APP]: null, [MAIN]: source(1, 0), [API]: source(1, 0) } }, MAIN],
    [{ ...CLASH, earlier: { [APP]: null, [API]: source(1, 0) } }, APP],
  ];
  for (const [sides, what] of cases) {
    const r = pair(sides);
    await startWithNote(() => pair(sides), what);
    r.finish();
    await heldMerge(r, what);
  }

  const r = pair(CLASH);
  const reason = 'both change ' + APP;
  const union = APP + ' merge=union\n';
  write(r.repo, '.gitattributes', union);
  await notedInPlan(r, reason);
  rmSync(join(r.repo, '.gitattributes'));
  for (const dir of [r.earlier, r.younger]) {
    write(dir, '.gitattributes', union);
    commit(dir, 'Set attributes on a ticket branch', '.gitattributes');
    await notedInPlan(r, reason);
  }
  write(r.repo, '.gitattributes', union);
  commit(r.repo, 'Set attributes on the base branch', '.gitattributes');
  await freeInPlan(r, 'attributes on the base branch');
}, TIMEOUT);

/** Count the trial merges Git runs and, given a status, replace each result: a failure, or a conflict that lists no path. */
async function trialMerges<T>(status: 1 | 128 | null, run: () => Promise<T>): Promise<{ value: T; runs: number }> {
  const child = process.getBuiltinModule('node:child_process');
  const realSpawn = child.spawnSync;
  let runs = 0;
  const mock = vi.spyOn(child, 'spawnSync').mockImplementation((...args) => {
    const [command, argv] = args;
    const result = realSpawn(...args);
    if (command !== 'git' || !Array.isArray(argv) || !argv.includes('merge-tree')) return result;
    runs++;
    if (status === null) return result;
    // Status 1 keeps only the result tree's ID, the first record of the output.
    const output = String(result.stdout);
    const stdout = status === 1 ? output.slice(0, output.search(/[\0\n]/) + 1) : '';
    return { ...result, status, stdout, stderr: status === 1 ? '' : 'fatal: unable to run the trial merge\n' };
  });
  try {
    return { value: await run(), runs };
  } finally {
    mock.mockRestore();
  }
}

it('PIP-045/S7 Without a readable trial merge, a shared path or screen still counts', async () => {
  for (const [sides, what, status, other] of [[CLEAN, SCREEN, 128, 1], [CLEAN_PATHS, API, 1, 128]] as const) {
    const r = pair(sides);
    await trialMerges(other, () => notedInPlan(r, 'both change ' + what));
    await trialMerges(status, () => startWithNote(() => pair(sides), what));
    r.finish();
    await trialMerges(status, () => heldMerge(r, what));
  }

  const r = pair(CLEAN, true);
  const third = tree(r.fx, DEP);
  write(third, 'src/third.ts', 'export const third = 3;\n');
  commit(third, 'Edit a file of its own', 'src/third.ts');
  const state = () => ({
    refs: g(r.repo, 'for-each-ref'),
    objects: g(r.repo, 'count-objects', '-v'),
    trees: [r.repo, r.earlier, r.younger, third].map((dir) => treeState(dir, [APP, SCREEN_FILE, NOTES])),
  });
  const before = state();
  const { value, runs } = await trialMerges(null, () => plan(r.repo));
  expect(value.out.code, value.out.stderr).toBe(0);
  expect.soft(value.result.now.find(({ id }) => id === SECOND)).toMatchObject({ after: [] });
  expect.soft(runs).toBe(1);
  expect(state()).toEqual(before);
}, TIMEOUT);

it('TKT-011/S4 Bugs and tasks share features freely', async () => {
  const fx = gitFixture('trial-merge-tasks', { setup: (dir) => {
    pinnedLayout(dir);
    write(dir, APP, source(0, 0));
  } });
  for (const [id, text] of [['BUG-301', source(1, 0)], ['TASK-103', source(0, 2)]] as const) {
    const dir = tree(fx, id);
    write(dir, APP, text);
    commit(dir, id + ': edit the shared file', APP);
  }
  const { out, result } = await plan(fx.repo, 'BUG-301', 'TASK-103');
  expect(out.code, out.stderr).toBe(0);
  expect(result.now.map(({ id }) => id)).toEqual(['BUG-301', 'TASK-103']);
  expect(result.later).toEqual([]);
}, TIMEOUT);
