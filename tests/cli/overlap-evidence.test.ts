import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { stageRecordPath } from './model-lists-helpers';
import { commit, entry, g, invoke, next, wait } from './next-waits-fixture';
import {
  CONTRACT, PROP, PROVIDER_CONTRACTS, SECOND, changeProviderId, finishedHistory, head, history, mergeEntries, overlapRepo, plan,
  stateOf, wave,
} from './overlap-fixture';

const TIMEOUT = 120_000;
const evidenceError = PROP + ': first-stage start evidence is unavailable';
const writers = (id: string) => history(id, 'spec-writer', 'spec-review', 'tester');

it('PIP-027/S14 The plan reports unavailable first-start evidence', async () => {
  for (const done of [false, true]) {
    const unreadableFirst = finishedHistory(PROP).map((record, i) =>
      i === 0 ? { ...record, at: 'not a recorded time' } : record);
    const r = overlapRepo('plan-missing-start', {
      secondEdits: true,
      first: { status: 'done', history: unreadableFirst, changed: [CONTRACT] },
      second: done
        ? { status: 'done', history: finishedHistory(SECOND), changed: [CONTRACT] }
        : { history: writers(SECOND) },
    });
    const before = stateOf(r);
    const out = await next(r.fx.repo, SECOND);
    expect(out.code).not.toBe(0);
    expect(entry(out)).toMatchObject({ ticket: SECOND, action: 'error', blockers: [expect.objectContaining({ text: evidenceError })] });
    expect(entry(out)).not.toHaveProperty('reason');

    const listing = await plan(r.fx.repo);
    expect(listing.out.code).toBe(0);
    expect.soft(listing.result.blocked, done ? 'done and unmerged' : 'file-changing next stage').toContainEqual({ id: SECOND, reason: evidenceError });
    expect.soft([...listing.result.now, ...listing.result.running, ...listing.result.later].map((e) => e.id)).not.toContain(SECOND);
    const text = await invoke(r.fx.repo, ['plan']);
    expect(text.code).toBe(0);
    const sections = text.stdout.split(/^## /m).filter((part) => new RegExp('^- ' + SECOND + '\\b', 'm').test(part));
    expect.soft(sections).toHaveLength(1);
    const section = sections[0] ?? '';
    expect.soft(section).toMatch(/^Needs a person/);
    expect.soft(section).toContain(evidenceError);
    for (const flags of [[], ['--start']]) {
      expect.soft((await wave(r.fx.repo, ...flags)).result.map((item) => item.ticket)).not.toContain(SECOND);
    }
    expect(stateOf(r)).toEqual(before);
    expect(existsSync(stageRecordPath(r.fx, SECOND))).toBe(false);
  }
}, TIMEOUT);

it('PIP-027/S17 A recorded time is sufficient for legacy first-start evidence', async () => {
  // PROP-201's first entry has a time, later than PROP-202's start, and no duration.
  const timed = (roles: typeof finishedHistory) => roles(PROP).map((record, i) =>
    ({ ...record, at: `2026-10-28T${String(15 + i)}:00:00.000Z` }));
  const withoutDuration = (records: ReturnType<typeof finishedHistory>) => {
    delete records[0]?.duration_s;
    return records;
  };

  const r = overlapRepo('legacy-start-timing', {
    secondEdits: true,
    first: { status: 'done', changed: [CONTRACT], history: withoutDuration(timed(finishedHistory)) },
    second: { history: writers(SECOND) },
  });
  expect(existsSync(stageRecordPath(r.fx, PROP))).toBe(false);
  const before = stateOf(r);
  const response = wait(await next(r.fx.repo, SECOND), SECOND, 'overlap');
  expect(response.reason?.tickets).toEqual([PROP]);
  expect(response.blockers).toContainEqual(expect.objectContaining({ text: 'PROP-201 is done; merge ticket/PROP-201 first' }));
  expect(stateOf(r)).toEqual(before);

  const both = overlapRepo('legacy-merge-timing', {
    first: { status: 'done', history: withoutDuration(timed(finishedHistory)), changed: [CONTRACT] },
    second: { status: 'done', history: finishedHistory(SECOND), changed: [CONTRACT] },
  });
  changeProviderId(both.younger);
  commit(both.younger, SECOND + ': edit the provider ID', PROVIDER_CONTRACTS);
  expect(existsSync(stageRecordPath(both.fx, PROP))).toBe(false);
  const tip = head(both.younger);
  const result = await invoke(both.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect.soft(result.code, result.stdout || result.stderr).toBe(0);
  expect.soft(mergeEntries(result)).toMatchObject([{ ticket: SECOND, ok: true }]);
  expect.soft(g(both.fx.repo, 'merge-base', 'main', tip)).toBe(tip);
}, TIMEOUT);
