import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../helpers';
import { alp, alphaFeature, project, revise, scene } from './sync-renumber-fixture';
import { stageRecordPath } from './model-lists-helpers';
import { delegate, entry, g, invoke, next, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import {
  CONTRACT, DEP, PROP, SECOND, finishedHistory, finishedRepo, head, history, mergeEntries, overlapRepo, plan, setState, start, stateOf, toReview, wave,
} from './overlap-fixture';

const TIMEOUT = 120_000;
const MERGE_FIRST = 'merge ' + PROP + ' first';

it('PIP-027/S6 Starting the review does not change merge order', async () => {
  const r = finishedRepo('review-merge-order');
  const before = stateOf(r);
  const text = await invoke(r.fx.repo, ['merge', SECOND]);
  expect(text.code, text.stderr || text.stdout).toBe(1);
  expect(text.stdout).toBe(SECOND + ': not merged, ' + MERGE_FIRST + '\n');
  expect(stateOf(r)).toEqual(before);

  const expectRefusal = async () => {
    const out = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
    expect(out.code, out.stderr || out.stdout).toBe(1);
    expect(mergeEntries(out)).toMatchObject([{ ticket: SECOND, ok: false, error: MERGE_FIRST }]);
    expect(head(r.fx.repo)).toBe(before.base);
  };
  await expectRefusal();
  const measures = [
    { older: { model: 'opus', cost_usd: 100 }, younger: { model: 'haiku', cost_usd: 0.01 } },
    { older: { model: 'haiku', cost_usd: 0.01 }, younger: { model: 'opus', cost_usd: 100 } },
  ];
  for (const { older, younger } of measures) {
    for (const [dir, id, fields] of [[r.older, PROP, older], [r.younger, SECOND, younger]] as const) {
      const records = finishedHistory(id);
      setState(dir, id, {
        status: 'done', ...(id === PROP ? { changed: [CONTRACT] } : {}),
        history: records.map((record, i) => i === 0 ? { ...record, ...fields } : record),
      });
    }
    const tips = stateOf(r);
    await expectRefusal();
    expect(stateOf(r)).toEqual(tips);
  }

  g(r.fx.repo, 'merge', '-q', 'ticket/' + PROP);
  const youngerTip = head(r.younger);
  const landed = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect(landed.code, landed.stderr || landed.stdout).toBe(0);
  expect(mergeEntries(landed)).toMatchObject([{ ticket: SECOND, ok: true }]);
  expect(g(r.fx.repo, 'merge-base', youngerTip, 'HEAD')).toBe(youngerTip);
}, TIMEOUT);

const SETTINGS_SCOPE = ['SET-001'];
const SETTINGS_FEATURE = 'spec/modules/settings/features/SET-001-enable-providers.md';

function settingsOverlap(prefix: string, { blocked = false, dependency = false } = {}) {
  return overlapRepo(prefix, {
    dependency,
    first: {
      touches: SETTINGS_SCOPE, status: blocked ? 'blocked' : 'open', blocked,
      dependsOn: dependency ? [DEP] : [],
      history: history(PROP, 'spec-writer', 'spec-review').map((record) =>
        record.role === 'spec-review' ? { ...record, verdict: 'changes' } : record),
    },
    second: {
      touches: SETTINGS_SCOPE, status: 'in_progress', stage: 'implementer',
      history: history(SECOND, 'spec-writer', 'spec-review', 'tester'),
    },
  });
}

function finishSettingsProposal(dir: string): string {
  revise(dir, SETTINGS_FEATURE, (text) => text.replace('## Intent\n', '## Intent\nKeep this setting visible.\n'));
  return setState(dir, SECOND, { touches: SETTINGS_SCOPE, status: 'done', history: finishedHistory(SECOND) }, SETTINGS_FEATURE);
}

async function expectMergeHeld(r: ReturnType<typeof overlapRepo>): Promise<void> {
  const before = stateOf(r);
  const out = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect(out.code, out.stdout || out.stderr).toBe(1);
  expect(mergeEntries(out)).toMatchObject([{ ticket: SECOND, ok: false, error: MERGE_FIRST }]);
  expect(stateOf(r)).toEqual(before);
}

it('PIP-027/S6 Starting the review does not change merge order when the idle earlier ticket can start', async () => {
  const r = settingsOverlap('idle-older-holds-merge');
  finishSettingsProposal(r.younger);
  // A named next starts the stage, so probe admission in a separate copy of the same state.
  const probe = settingsOverlap('idle-older-admission');
  finishSettingsProposal(probe.younger);
  delegate(await next(probe.fx.repo, PROP), PROP, 'spec-writer');

  await expectMergeHeld(r);
}, TIMEOUT);

it('PIP-027/S6 Starting the review does not change merge order when the earlier ticket has a blocker question', async () => {
  const r = settingsOverlap('question-blocks-older-start', { blocked: true });
  finishSettingsProposal(r.younger);
  expect(wait(await next(r.fx.repo, PROP), PROP, 'question').reason?.questions).toEqual([PROP + '#Q1']);

  await expectMergeHeld(r);
}, TIMEOUT);

it('PIP-027/S6 Starting the review does not change merge order when the earlier ticket waits on an unmerged dependency', async () => {
  const r = settingsOverlap('dependency-blocks-older-start', { dependency: true });
  const dep = tree(r.fx, DEP, join(r.dir, DEP));
  setState(dep, DEP, { status: 'done', history: history(DEP, 'implementer', 'reviewer') });
  finishSettingsProposal(r.younger);
  expect(wait(await next(r.fx.repo, PROP), PROP, 'depends_on').reason?.tickets).toEqual([DEP]);

  await expectMergeHeld(r);
}, TIMEOUT);

it('PIP-027/S8 Missing or unreadable first-start evidence refuses the operation', async () => {
  for (const evidence of ['missing', 'unreadable', 'unreadable-history-time']) {
    for (const operation of ['start', 'merge']) {
      const done = operation === 'merge';
      const badHistory = evidence === 'unreadable-history-time';
      const earlierSecond = toReview(SECOND, 'reviewer').map((record, i) =>
        i === 0 ? { ...record, at: '2026-10-28T07:00:00.000Z' } : record);
      const untimed = history(PROP, 'spec-writer').map((record) => ({ ...record, at: 'not a recorded time' }));
      const r = overlapRepo('missing-start-evidence', {
        first: { status: 'in_progress', stage: 'spec-writer', history: badHistory ? untimed : [], changed: badHistory ? [CONTRACT] : [] },
        second: {
          status: done ? 'done' : 'open', changed: [CONTRACT],
          history: done ? [...earlierSecond, ...history(SECOND, 'reviewer')] : earlierSecond.slice(0, 2),
        },
      });
      const path = stageRecordPath(r.fx, PROP);
      if (evidence === 'missing') rmSync(path);
      if (evidence === 'unreadable') writeFileSync(path, 'not a stage record\n');
      const before = stateOf(r);
      const detail = evidence + ' / ' + operation;
      const assertEvidence = (diagnostic: string | undefined) => {
        expect(diagnostic?.trim(), detail).toBe(PROP + ': first-stage start evidence is unavailable');
      };

      if (done) {
        const refused = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
        expect(refused.code, refused.stderr || refused.stdout).toBe(1);
        const [result] = mergeEntries(refused);
        expect(result).toMatchObject({ ticket: SECOND, ok: false });
        assertEvidence(result?.error);
      } else {
        const refused = await start(r.younger, SECOND, 'tester');
        expect(refused.code, refused.stderr || refused.stdout).toBe(1);
        assertEvidence(refused.stderr);
      }
      expect(stateOf(r)).toEqual(before);
      const named = await next(r.fx.repo, SECOND);
      expect(named.code, detail).not.toBe(0);
      const result = entry(named);
      expect(result, detail).toMatchObject({ ticket: SECOND, action: 'error' });
      expect(result).not.toHaveProperty('reason');
      assertEvidence(result.blockers?.map((b) => b.text).join('\n'));
      expect(stateOf(r)).toEqual(before);
      expect(existsSync(stageRecordPath(r.fx, SECOND))).toBe(false);
    }
  }
}, TIMEOUT);

it('PIP-027/S10 A done ticket reports the merge-order wait', async () => {
  const r = finishedRepo('review-merge-plan');
  const { repo } = r.fx;
  const before = stateOf(r);
  expect(wait(await next(repo, SECOND), SECOND, 'overlap').reason?.tickets).toEqual([PROP]);

  for (const ids of [[], [SECOND]]) {
    const listing = await plan(repo, ...ids);
    expect(listing.out.code, listing.out.stderr).toBe(0);
    const { later, now, running, blocked } = listing.result;
    expect([...now, ...running, ...blocked].map(({ id }) => id)).not.toContain(SECOND);
    expect(later).toContainEqual(expect.objectContaining({
      id: SECOND, stage: null, wave: 2, after: [{ id: PROP, reason: 'merge after ' + PROP }],
    }));
    const text = await invoke(repo, ['plan', ...ids]);
    expect(text.code, text.stderr).toBe(0);
    const sections = text.stdout.split(/^## /m).filter((section) => new RegExp('^- ' + SECOND + '\\b', 'm').test(section));
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatch(/^Later/);
    expect(sections[0]).toContain('merge after ' + PROP);
  }
  for (const flags of [[], ['--start']]) {
    const listed = await wave(repo, ...flags);
    expect(listed.out.code, listed.out.stderr).toBe(0);
    expect(listed.result.map(({ ticket: id }) => id)).not.toContain(SECOND);
  }
  expect(stateOf(r)).toEqual(before);

  setState(r.older, PROP, { status: 'done', changed: [CONTRACT], history: finishedHistory(PROP) });
  g(repo, 'merge', '-q', 'ticket/' + PROP);
  const ready = await next(repo, SECOND);
  expect(ready.code, ready.stderr).toBe(0);
  expect(entry(ready)).toMatchObject({ ticket: SECOND, action: 'merge' });
  for (const ids of [[], [SECOND]]) {
    const { result } = await plan(repo, ...ids);
    expect([...result.now, ...result.later, ...result.running, ...result.blocked].map(({ id }) => id)).not.toContain(SECOND);
  }
  expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'done', stage: null });
}, TIMEOUT);

function independentFeatures(olderStatus: 'open' | 'blocked' = 'open') {
  const fx = project('independent-feature-merge');
  const storage = tempDir('independent-feature-trees-');
  const older = tree(fx, PROP, join(storage, PROP));
  const younger = tree(fx, SECOND, join(storage, SECOND));
  for (const [dir, id, side] of [[older, PROP, 'Older'], [younger, SECOND, 'Younger']] as const) {
    const path = alp('ALP-002', side.toLowerCase());
    write(dir, path, alphaFeature('ALP-002', [scene(1, side + ' display')]));
    setState(dir, id, { touches: ['ALP-001'], changed: ['ALP-002'],
      status: id === SECOND ? 'done' : olderStatus, blocked: id === PROP && olderStatus === 'blocked',
      history: id === SECOND ? finishedHistory(id) : history(id, 'spec-writer', 'spec-review'),
    }, path);
    expect(g(dir, 'show', 'HEAD:' + path)).toContain(side + ' display');
  }
  return { fx, older, younger, dir: storage };
}

it('PIP-027/S18 Independent additions need no merge order', async () => {
  const r = independentFeatures();
  const before = stateOf(r);
  const offered = await next(r.fx.repo, SECOND);
  expect.soft(offered.code, offered.stdout || offered.stderr).toBe(0);
  expect.soft(entry(offered)).toMatchObject({ ticket: SECOND, action: 'merge' });
  const listing = await plan(r.fx.repo, PROP, SECOND);
  expect(listing.out.code, listing.out.stderr).toBe(0);
  expect.soft(listing.result.blocked.map(({ id }) => id)).not.toContain(SECOND);
  expect.soft([...listing.result.now, ...listing.result.later].find((item) => item.id === SECOND)?.after ?? []).toEqual([]);
  const landed = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect(landed.code, landed.stdout || landed.stderr).toBe(0);
  expect(mergeEntries(landed)).toMatchObject([{ ticket: SECOND, ok: true }]);
  expect(g(r.fx.repo, 'merge-base', before.younger.tip, 'main')).toBe(before.younger.tip);
  expect(head(r.older)).toBe(before.older.tip);
  expect(g(r.older, 'hash-object', ticketPath(PROP))).toBe(before.older.ticket);
}, TIMEOUT);

it('WSP-007/S28 An earlier unmerged ticket holds the merge even while not running', async () => {
  for (const status of ['blocked', 'open'] as const) {
    const r = finishedRepo('merge-held-by-' + status, status);
    expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'done', stage: null });
    expect(g(r.fx.repo, 'merge-base', 'main', 'ticket/' + SECOND)).not.toBe(head(r.younger));
    const before = stateOf(r);
    const out = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
    expect(out.code, status + ': ' + (out.stderr || out.stdout)).toBe(1);
    expect(mergeEntries(out)).toMatchObject([{ ticket: SECOND, ok: false, error: MERGE_FIRST }]);
    expect(stateOf(r)).toEqual(before);

    const independent = independentFeatures(status);
    const earlierTip = head(independent.older);
    const merged = await invoke(independent.fx.repo, ['merge', SECOND, '--format', 'json']);
    expect.soft(merged.code, merged.stdout || merged.stderr).toBe(0);
    expect.soft(mergeEntries(merged)).toMatchObject([{ ticket: SECOND, ok: true }]);
    expect(head(independent.older)).toBe(earlierTip);
  }
}, TIMEOUT);