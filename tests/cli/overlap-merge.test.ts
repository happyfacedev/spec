import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../helpers';
import { alp, alphaFeature, project, scene } from './sync-renumber-fixture';
import { stageRecordPath } from './model-lists-helpers';
import { delegate, entry, g, invoke, next, read, replace, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import {
  CONTRACT, PROP, SECOND, YOUNGER_LINE, YOUNGER_SOURCE, finishedHistory, finishedRepo, head, history, mergeEntries, overlapRepo, plan, setState, start, stateOf, toReview, wave,
} from './overlap-fixture';

const TIMEOUT = 120_000;
const MERGE_FIRST = 'merge ' + PROP + ' first: both change ' + CONTRACT;

it('PIP-027/S6 Starting the review does not change merge order', async () => {
  const r = finishedRepo('review-merge-order');
  const before = stateOf(r);
  const text = await invoke(r.fx.repo, ['merge', SECOND]);
  expect(text.code, text.stderr || text.stdout).toBe(1);
  expect(text.stdout).toBe(SECOND + ': not merged, ' + MERGE_FIRST + '\n');
  expect(stateOf(r)).toEqual(before);

  const expectRefusal = async () => {
    const tips = stateOf(r);
    const out = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
    expect(out.code, out.stderr || out.stdout).toBe(1);
    expect(mergeEntries(out)).toMatchObject([{ ticket: SECOND, ok: false, error: MERGE_FIRST }]);
    expect(stateOf(r)).toEqual(tips);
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
  const pending = wait(await next(repo, SECOND), SECOND, 'overlap');
  expect(pending.reason?.tickets).toEqual([PROP]);
  expect(pending.blockers).toContainEqual(expect.objectContaining({ text: MERGE_FIRST }));
  const after = 'merge after ' + PROP + ': both change ' + CONTRACT;

  for (const ids of [[], [SECOND]]) {
    const listing = await plan(repo, ...ids);
    expect(listing.out.code, listing.out.stderr).toBe(0);
    const { later, now, running, blocked } = listing.result;
    expect([...now, ...running, ...blocked].map(({ id }) => id)).not.toContain(SECOND);
    expect(later).toContainEqual(expect.objectContaining({
      id: SECOND, stage: null, wave: 2, after: expect.arrayContaining([{ id: PROP, reason: after }]) as unknown,
    }));
    const text = await invoke(repo, ['plan', ...ids]);
    expect(text.code, text.stderr).toBe(0);
    const sections = text.stdout.split(/^## /m).filter((section) => new RegExp('^- ' + SECOND + '\\b', 'm').test(section));
    expect(sections).toHaveLength(1);
    expect(sections[0]).toMatch(/^Later/);
    expect(sections[0]).toContain(after);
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

function independentFeatures() {
  const fx = project('independent-feature-merge');
  const storage = tempDir('independent-feature-trees-');
  const older = tree(fx, PROP, join(storage, PROP));
  const younger = tree(fx, SECOND, join(storage, SECOND));
  for (const [dir, id, side] of [[older, PROP, 'Older'], [younger, SECOND, 'Younger']] as const) {
    const path = alp('ALP-002', side.toLowerCase());
    write(dir, path, alphaFeature('ALP-002', [scene(1, side + ' display')]));
    setState(dir, id, { touches: ['ALP-001'], changed: ['ALP-002'],
      status: id === SECOND ? 'done' : 'open',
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

it('WSP-007/S28 An earlier unmerged ticket holds the merge when its next stage can start', async () => {
  const r = finishedRepo('merge-held-by-startable-review', 'open');
  const before = stateOf(r);
  const out = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect.soft(out.code, out.stderr || out.stdout).toBe(1);
  expect.soft(mergeEntries(out)).toMatchObject([{ ticket: SECOND, ok: false, error: MERGE_FIRST }]);
  expect(stateOf(r)).toEqual(before);

  const independent = independentFeatures();
  const earlierTip = head(independent.older);
  const merged = await invoke(independent.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect.soft(merged.code, merged.stdout || merged.stderr).toBe(0);
  expect.soft(mergeEntries(merged)).toMatchObject([{ ticket: SECOND, ok: true }]);
  expect(head(independent.older)).toBe(earlierTip);
}, TIMEOUT);

it('WSP-007/S29 A question or blocker on the earlier branch does not hold the merge', async () => {
  for (const blocker of ['question', 'unknown scope'] as const) {
    const r = finishedRepo('merge-past-' + blocker, blocker === 'question' ? 'blocked' : 'open');
    if (blocker === 'unknown scope') {
      replace(r.older, ticketPath(PROP), /^touches: .*$/m, 'touches: ["providers.MissingFixture"]');
    }
    const before = stateOf(r);
    const offered = await next(r.fx.repo, SECOND);
    expect.soft(offered.code, offered.stderr || offered.stdout).toBe(0);
    expect.soft(entry(offered)).toMatchObject({ action: 'merge' });
    const landed = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
    expect.soft(landed.code, landed.stderr || landed.stdout).toBe(0);
    expect.soft(mergeEntries(landed)).toMatchObject([{ ok: true }]);
    if (landed.code !== 0) continue;

    expect(head(r.older)).toBe(before.older.tip);
    expect(g(r.older, 'hash-object', ticketPath(PROP))).toBe(before.older.ticket);
    expect(ticket(r.older, PROP)?.stage).toBeNull();
    expect(read(r.fx.repo, YOUNGER_SOURCE)).toBe(YOUNGER_LINE + '\n');
    if (blocker === 'question') {
      const answer = await invoke(r.older, ['ticket', 'answer', PROP, 'Q1', 'Keep the behavior']);
      expect(answer.code, answer.stderr).toBe(0);
    } else {
      replace(r.older, ticketPath(PROP), 'providers.MissingFixture', CONTRACT);
    }
    const landedTip = head(r.fx.repo);
    delegate(await next(r.fx.repo, PROP), PROP, 'spec-review');
    expect(g(r.older, 'merge-base', 'HEAD', landedTip)).toBe(landedTip);
  }
}, TIMEOUT);
