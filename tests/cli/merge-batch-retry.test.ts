import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  APP, FIRST, LIMIT, SECOND, branch, finish, g, gitAt, main, project, read,
} from './merge-candidate-fixture';
import {
  MISSING, NEXT_PROP, PROP, batch, eventSteps, expectChain, lines, moveBase, pair, proposal, proposalTip,
} from './merge-batch-scenarios';
import { CONTRACT, changeProviderId, overlapTicket } from './overlap-fixture';
import { quote, put } from './stage-selection-fixture';
import { ALPHA_MODULE, S16_MERGED, UNITS, expectGitConflict, owns, s16 } from './sync-merge-units-fixture';

it('WSP-013/S18 An earlier ticket in the batch meets the merge order', async () => {
  const f = project({ setup(root) {
    proposal(root, PROP, [CONTRACT]);
    proposal(root, NEXT_PROP, [CONTRACT]);
  } });
  const base = main(f);
  const older = proposalTip(f, PROP, () => { changeProviderId(f.root); f.write('src/older.ts', 'older\n'); });
  const younger = proposalTip(f, NEXT_PROP, () => { changeProviderId(f.root); f.write('src/younger.ts', 'younger\n'); });
  const refused = await batch(f, NEXT_PROP);
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(refused.stdout).toContain(`merge ${PROP} first: both change ${CONTRACT}`);
  expect(f.events()).toEqual([]);

  const out = await batch(f, PROP, NEXT_PROP);

  expect(out.code, out.stdout + out.stderr).toBe(0);
  expectChain(f, base, [older, younger]);
  expect(f.events()).toMatchObject([{ label: 'tests', head: main(f) }]);
}, LIMIT);

it('WSP-013/S23 Unlanded work never reaches another ticket\'s branch', async () => {
  const units = s16();
  const f = project({ setup(root) {
    put(root, ALPHA_MODULE, owns('- Widgets'));
    put(root, UNITS, units.base[UNITS]);
    proposal(root, PROP, ['ALP-001']);
    proposal(root, NEXT_PROP, ['ALP-001']);
  } });
  const base = main(f);
  const first = finish(f);
  const older = proposalTip(f, PROP, () => { f.write(UNITS, units.main[UNITS]); });
  const younger = proposalTip(f, NEXT_PROP, () => { f.write(UNITS, units.branch[UNITS]); });
  expectGitConflict(f.repo, older, younger);
  const startingLog = g(f.repo, 'reflog', 'show', '--format=%H', branch(NEXT_PROP));
  f.state('action-1.sh', `git -C "$1" rev-parse ${branch(NEXT_PROP)} > ${quote(join(f.scratch, 'younger-before-publication'))}\n`);

  const out = await batch(f, FIRST, PROP, NEXT_PROP);

  expect(out.code, out.stdout + out.stderr).toBe(0);
  const synced = g(f.repo, 'rev-parse', branch(NEXT_PROP));
  const [, olderMerge, youngerMerge] = expectChain(f, base, [first, older, synced]);
  expect(read(f.scratch, 'younger-before-publication').trim()).toBe(younger);
  expect(synced).not.toBe(younger);
  expect(g(f.repo, 'reflog', 'show', '--format=%H', branch(NEXT_PROP))).toBe(`${synced}\n${startingLog}`);
  expect(g(f.repo, 'show', '-s', '--format=%P', synced)).toBe(`${younger} ${olderMerge}`);
  expect(g(f.repo, 'show', `main:${UNITS}`)).toBe(S16_MERGED.trimEnd());
  expect(f.events()).toMatchObject([
    { label: 'tests', head: olderMerge, main: base }, { label: 'tests', head: youngerMerge, main: olderMerge },
  ]);
}, LIMIT);

it('WSP-013/S26 Ticket archive commits do not repeat the batch\'s tests', async () => {
  const { f, tips, base } = pair({ configure(cfg) { delete cfg.tickets; }, setup(root) {
    const record = read(root, `tickets/${FIRST}.md`).replace(FIRST, 'TASK-901').replace(/^status: .*$/m, 'status: done');
    put(root, 'tickets/TASK-901.md', record);
  } });
  // After the gate takes its snapshot, archive the unrelated ticket in the base checkout.
  f.state('action-1.sh', 'set -e\nmkdir -p "$1/tickets/archive/2026"\n'
    + 'git -C "$1" mv tickets/TASK-901.md tickets/archive/2026/TASK-901.md\n'
    + 'git -C "$1" commit -qm "Archive TASK-901"\n'
    + `git -C "$1" rev-parse HEAD > ${quote(join(f.scratch, 'archive-tip'))}\n`);

  const out = await batch(f, FIRST, SECOND);

  expect(out.code, out.stdout + out.stderr).toBe(0);
  const archive = read(f.scratch, 'archive-tip').trim();
  expect(g(f.repo, 'rev-parse', `${archive}^1`)).toBe(base);
  expectChain(f, archive, tips);
  expect(f.events()).toMatchObject([{ label: 'tests', main: base, app: 'ticket app\n', plan: 'second ticket plan\n' }]);
  expect(g(f.repo, 'rev-parse', `${f.events()[0]?.head}^2`)).toBe(tips[1]);
  expect(g(f.repo, 'rev-parse', `${f.events()[0]?.head}^1^2`)).toBe(tips[0]);
}, LIMIT);

it('WSP-013/S27 A base that keeps moving refuses the whole batch', async () => {
  for (const withRefusal of [false, true]) {
    const { f, tips, base } = pair();
    // Filing the missing ticket makes a re-check observably different, even if it still refuses.
    f.state('newly-filed.md', overlapTicket(MISSING, { status: 'done' }));
    const fileTicket = `cp ${quote(join(f.scratch, 'newly-filed.md'))} "$1/tickets/${MISSING}.md"\n`
      + `git -C "$1" add tickets/${MISSING}.md\n`;
    moveBase(f, 1, 'First source change during the gate', withRefusal ? fileTicket : '');
    moveBase(f, 2, 'Second source change during the gate');
    const ids = withRefusal ? [FIRST, MISSING, SECOND] : [FIRST, SECOND];

    const out = await batch(f, ...ids);

    const advanced = read(f.scratch, 'base-1').trim();
    const latest = read(f.scratch, 'base-2').trim();
    expect.soft(out.code).toBe(1);
    expect.soft(out.stderr).not.toContain('merging one at a time');
    expect.soft(lines(out.stdout)).toEqual(ids.map((id) => id === MISSING ? `${id}: not merged, unknown ticket ${id}`
      : `${id}: not merged, main moved while testing; run spec merge ${id} again`));
    expect.soft(f.events()).toMatchObject([base, advanced].map((main) => ({
      label: 'tests', main, app: 'ticket app\n', plan: 'second ticket plan\n',
    })));
    expect.soft(main(f)).toBe(latest);
    expect.soft(g(f.repo, 'log', '--first-parent', '--format=%H', `${base}..${latest}`)).toBe(`${latest}\n${advanced}`);
    for (const tip of tips) expect.soft(gitAt(f.repo, 'merge-base', '--is-ancestor', tip, 'main').status).toBe(1);
  }
}, LIMIT);

it('WSP-013/S28 A publication refusal covers every ticket in the batch', async () => {
  const f = project();
  const base = main(f);
  finish(f, FIRST, () => { f.write('docs/first.md', 'first ticket\n'); });
  finish(f, SECOND, () => { f.write(APP, 'second ticket app\n'); });
  f.state('action-1.sh', `printf 'my local edit\\n' > "$1/${APP}"\n`);

  const out = await batch(f, FIRST, SECOND);

  expect(out.code).toBe(1);
  expect.soft(out.stderr).not.toContain('merging one at a time');
  expect.soft(lines(out.stdout)).toEqual([FIRST, SECOND].map((id) => `${id}: not merged, main has uncommitted changes: ${APP}`));
  expect.soft(main(f)).toBe(base);
  expect.soft(read(f.root, APP)).toBe('my local edit\n');
  expect.soft(eventSteps(f)).toEqual(['tests']);
  expect(f.events()[0]).toMatchObject({ label: 'tests', main: base, app: 'second ticket app\n' });
}, LIMIT);
