import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stageRecordPath } from './model-lists-helpers';
import { commit, entry, g, invoke, next, ticket, tree, wait, write } from './next-waits-fixture';
import {
  CONTRACT, DEP, PROP, SECOND, finishedHistory, head, history, mergeEntries, overlapRepo, plan, setState, stateOf, wave,
} from './overlap-fixture';

const TIMEOUT = 120_000;
const evidenceError = PROP + ': first-stage start evidence is unavailable';
const writers = (id: string) => history(id, 'spec-writer', 'spec-review', 'tester');

it('PIP-027/S14 The plan reports unavailable first-start evidence', async () => {
  for (const done of [false, true]) {
    const r = overlapRepo('plan-missing-start', {
      first: { status: 'in_progress', stage: 'spec-writer', history: [] },
      second: { status: done ? 'done' : 'open', history: done ? finishedHistory(SECOND) : writers(SECOND) },
    });
    rmSync(stageRecordPath(r.fx, PROP));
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

it('PIP-027/S15 A file-changing stage waits without a wave while an earlier review runs', async () => {
  const r = overlapRepo('plan-no-wave-during-review', {
    first: { status: 'in_progress', stage: 'reviewer', changed: [CONTRACT], history: history(PROP, 'spec-writer', 'spec-review', 'tester', 'implementer') },
    second: { history: writers(SECOND) },
    dependency: true,
  });
  const independent = 'CNV-099';
  const feature = 'spec/modules/conversation/features/CNV-099-independent.md';
  // This fixture feature has no contract links, so the ProviderId change cannot reach it.
  write(r.fx.repo, feature, [
    '---', 'id: ' + independent, 'title: Preserve the draft label', 'module: conversation', 'status: active', '---',
    '', '## Intent', 'Keep the draft label.', '', '## Behaviour', '### S1: Keep the label',
    'Given a draft label', 'When the draft is saved', 'Then the label stays the same', '',
  ].join('\n'));
  commit(r.fx.repo, 'Add an independent feature for the dependent task', feature);
  const dep = tree(r.fx, DEP, join(r.dir, DEP));
  setState(dep, DEP, { status: 'done', touches: [independent] });
  g(r.fx.repo, 'merge', '-q', 'ticket/' + DEP);
  const before = stateOf(r);
  const expectLaterWithoutWave = async (id: string, predecessor: string) => {
    const { out, result } = await plan(r.fx.repo);
    expect(out.code).toBe(0);
    expect.soft(result.later).toContainEqual(expect.objectContaining({
      id, wave: null, after: [expect.objectContaining({ id: predecessor })],
    }));
    expect([...result.now, ...result.running, ...result.blocked].map((e) => e.id)).not.toContain(id);
    const text = await invoke(r.fx.repo, ['plan']);
    expect(text.code).toBe(0);
    const later = text.stdout.split(/^## /m).find((section) => section.startsWith('Later')) ?? '';
    const line = later.split('\n').find((l) => l.startsWith('- ' + id + ' '));
    expect.soft(line).toBeDefined();
    if (line) expect.soft(line).not.toMatch(/\bwave \d+/);
  };
  await expectLaterWithoutWave(SECOND, PROP);
  expect(wait(await next(r.fx.repo, SECOND), SECOND, 'overlap').reason?.tickets).toEqual([PROP]);
  expect((await wave(r.fx.repo)).result.map((item) => item.ticket)).not.toContain(SECOND);
  expect(stateOf(r)).toEqual(before);

  setState(dep, DEP, { touches: [independent] });
  expect((await plan(r.fx.repo)).result.now).toContainEqual(expect.objectContaining({ id: DEP, wave: 1, after: [] }));
  setState(dep, DEP, { dependsOn: [SECOND], touches: [independent] });
  await expectLaterWithoutWave(DEP, SECOND);
}, TIMEOUT);

it('PIP-027/S17 A recorded time is sufficient for legacy first-start evidence', async () => {
  for (const done of [false, true]) {
    const laterFirst = history(SECOND, 'spec-writer').map((record) => ({ ...record, at: '2026-10-28T15:00:00.000Z' }));
    for (const record of laterFirst) delete record.duration_s;
    const r = overlapRepo('legacy-start-timing', {
      first: { status: 'in_progress', stage: 'spec-writer', history: [] },
      second: { status: done ? 'done' : 'open', history: done ? finishedHistory(SECOND) : writers(SECOND) },
    });
    rmSync(stageRecordPath(r.fx, PROP));
    const before = stateOf(r);
    const response = await next(r.fx.repo, SECOND);
    expect(entry(response)).toMatchObject({ ticket: SECOND, action: 'error', blockers: [expect.objectContaining({ text: evidenceError })] });
    if (done) {
      const result = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
      expect(result.code).toBe(1);
      expect(mergeEntries(result)).toMatchObject([{ ticket: SECOND, ok: false, error: evidenceError }]);
    }
    expect(stateOf(r)).toEqual(before);
    setState(r.older, PROP, { status: 'in_progress', stage: 'spec-review', changed: [CONTRACT], history: laterFirst });
    expect(existsSync(stageRecordPath(r.fx, PROP))).toBe(false);

    if (done) {
      const tip = head(r.younger);
      const result = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
      expect.soft(result.code, result.stdout || result.stderr).toBe(0);
      expect.soft(mergeEntries(result)).toMatchObject([{ ticket: SECOND, ok: true }]);
      expect.soft(g(r.fx.repo, 'merge-base', 'main', tip)).toBe(tip);
    } else {
      const started = await next(r.fx.repo, SECOND);
      expect.soft(started.code, started.stderr || started.stdout).toBe(0);
      expect.soft(entry(started)).toMatchObject({ ticket: SECOND, action: 'delegate', role: 'implementer' });
      expect.soft(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    }
  }
}, TIMEOUT);
