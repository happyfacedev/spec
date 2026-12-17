import { expect, it } from 'vitest';
import { delegate, g, hook, invoke, next, read, ticket, wait } from './next-waits-fixture';
import { CONTRACT, PROP, PROVIDER_CONTRACTS, changeProviderId, head, plan, setState, start } from './overlap-fixture';
import {
  CONFIG_FEATURE, CONFIG_MEMBER, DONE, EARLIER, RUN_FEATURE, SHARED_DONE, admittedAfter, atHour, changeRunScenario, hashOf,
  configPair, land, merge, offerMerge, releasedBy, sharedPair,
} from './merge-order-fixture';

const TIMEOUT = 120_000;
const EARLIER_REVIEW = 'PROP-147';

it('PIP-027/S19 The PROP-148 tester waits for the done PROP-193 to merge', async () => {
  const active = configPair('whole-contract-overlaps-added-member');
  setState(active.done, DONE, { ...active.doneState, status: 'in_progress', stage: 'implementer' });
  const { out, result } = await plan(active.repo, EARLIER, DONE);
  expect(out.code, out.stderr).toBe(0);
  expect.soft(result.later.find(({ id }) => id === EARLIER)?.after).toEqual([{ id: DONE, reason: 'both change ' + CONFIG_MEMBER }]);

  const r = configPair('whole-contract-waits-for-done');
  const base = head(r.repo);
  const earlier = head(r.earlier);
  const state = hashOf(r.earlier, EARLIER);
  const pending = wait(await next(r.repo, EARLIER), EARLIER, 'overlap');
  expect(pending.reason?.tickets).toEqual([DONE]);
  expect(pending.blockers).toContainEqual(expect.objectContaining({ text: admittedAfter(DONE).reason }));

  const direct = await start(r.earlier, EARLIER, 'tester');
  expect(direct.code).toBe(1);
  expect(direct.stderr.trim()).toBe(admittedAfter(DONE).reason);
  const requested = await hook(r.fx, EARLIER);
  expect(requested.decision).toBe('deny');
  expect(requested.reason).toContain(admittedAfter(DONE).reason);

  await offerMerge(r.repo, DONE);
  expect(head(r.repo)).toBe(base);
  expect(head(r.earlier)).toBe(earlier);
  expect(hashOf(r.earlier, EARLIER)).toBe(state);
  expect(ticket(r.earlier, EARLIER)).toMatchObject({ stage: null, depends_on: [] });
  if (await land(r.repo, DONE)) {
    expect(ticket(r.earlier, EARLIER)?.stage).toBeNull();
    const newBase = head(r.repo);
    const started = await start(r.earlier, EARLIER, 'tester');
    expect(started.code, started.stderr).toBe(0);
    expect(ticket(r.earlier, EARLIER)?.stage).toBe('tester');
    expect(g(r.earlier, 'merge-base', 'HEAD', newBase)).toBe(newBase);
    expect(read(r.earlier, CONFIG_FEATURE)).toContain('resolves a configured directory');
  }
}, TIMEOUT);

it('PIP-027/S19 The PROP-148 tester starts when its only connection to the done PROP-193 is reach', async () => {
  for (const command of ['start', 'next', 'hook']) {
    const r = configPair('reach-only-done-' + command, [], false);
    const base = head(r.repo);
    const laterTip = head(r.done);
    if (command === 'hook') {
      const requested = await hook(r.fx, EARLIER);
      expect.soft(requested.decision, requested.reason).toBe('allow');
      expect.soft(requested.prompt ?? '').toContain('role: tester');
    } else {
      const out = await (command === 'start' ? start(r.earlier, EARLIER, 'tester') : next(r.repo, EARLIER));
      expect.soft(out.code, out.stderr || out.stdout).toBe(0);
      if (command === 'next' && out.code === 0) delegate(out, EARLIER, 'tester');
    }
    expect.soft(ticket(r.earlier, EARLIER)).toMatchObject({ status: 'in_progress', stage: 'tester' });
    expect(ticket(r.done, DONE)?.status).toBe('done');
    expect(head(r.repo)).toBe(base);
    expect(head(r.done)).toBe(laterTip);
  }
}, TIMEOUT);

it('PIP-002/S34 A follow-up waits for conflicting done work to land', async () => {
  for (const later of ['done', 'idle', 'merged'] as const) {
    for (const cli of ['start', 'next'] as const) {
      const r = configPair('follow-up-' + later + '-' + cli);
      if (later === 'idle') {
        setState(r.done, DONE, { ...r.doneState, status: 'open', history: r.doneState.history.slice(0, 2) });
      } else if (later === 'merged') {
        g(r.repo, 'merge', '-q', '--ff-only', 'ticket/' + DONE);
      }
      const out = await (cli === 'start' ? start(r.earlier, EARLIER, 'tester') : next(r.earlier, EARLIER));
      if (later === 'done') {
        expect.soft(out.code, cli + ': ' + (out.stderr || out.stdout)).toBe(1);
        if (cli === 'start') {
          expect.soft(out.stderr.trim()).toBe(admittedAfter(DONE).reason);
        } else if (out.code === 1) {
          const result = wait(out, EARLIER, 'overlap');
          expect.soft(result.blockers).toContainEqual(expect.objectContaining({ text: admittedAfter(DONE).reason }));
        }
        expect.soft(ticket(r.earlier, EARLIER)?.stage).toBeNull();
      } else {
        expect.soft(out.code, later + '/' + cli + ': ' + (out.stderr || out.stdout)).toBe(0);
        expect.soft(ticket(r.earlier, EARLIER)?.stage).toBe('tester');
      }
    }
  }
}, TIMEOUT);

it('PIP-027/S20 A start-admission wait cannot hold the merge it needs', async () => {
  const simple = sharedPair('release-the-merge');
  const pending = wait(await next(simple.repo, PROP), PROP, 'overlap');
  expect(pending.reason?.tickets).toEqual([SHARED_DONE]);
  await offerMerge(simple.repo, SHARED_DONE);
  await land(simple.repo, SHARED_DONE);
  expect(ticket(simple.earlier, PROP)?.stage).toBeNull();

  const writerId = 'PROP-204';
  const runningId = 'PROP-200';
  const r = sharedPair('another-start-wait', [writerId, runningId]);
  changeRunScenario(r.earlier);
  setState(r.earlier, PROP, { ...r.earlierState, touches: [CONTRACT, 'PIP-009/S1'], changed: [CONTRACT, 'PIP-009/S1'] }, RUN_FEATURE);
  const writer = r.checkout(writerId);
  changeRunScenario(writer);
  setState(writer, writerId, {
    status: 'in_progress', stage: 'implementer', touches: ['PIP-009/S1'], changed: ['PIP-009/S1'],
    history: atHour(writerId, 13, 'spec-writer', 'spec-review', 'tester'),
  }, RUN_FEATURE);
  const { result } = await plan(r.repo, PROP, SHARED_DONE);
  expect(result.later.find(({ id }) => id === PROP)?.after).toEqual(expect.arrayContaining([
    admittedAfter(SHARED_DONE), expect.objectContaining({ id: writerId }),
  ]));
  await offerMerge(r.repo, SHARED_DONE);

  const running = r.checkout(runningId);
  changeProviderId(running);
  setState(running, runningId, {
    status: 'in_progress', stage: 'spec-review', changed: [CONTRACT], history: atHour(runningId, 8, 'spec-writer'),
  }, PROVIDER_CONTRACTS);
  const expected = 'merge ' + runningId + ' first: both change ' + CONTRACT;
  const held = wait(await next(r.repo, SHARED_DONE), SHARED_DONE, 'overlap');
  expect(held.reason?.tickets).toEqual([runningId]);
  expect(held.blockers).toContainEqual(expect.objectContaining({ text: expected }));
  const out = await merge(r.repo, SHARED_DONE);
  expect(out.code).toBe(1);
  expect(JSON.parse(out.stdout)).toMatchObject([{ ticket: SHARED_DONE, ok: false, error: expected }]);
  expect(ticket(r.earlier, PROP)?.stage).toBeNull();
}, TIMEOUT);

it('PIP-027/S23 The plan shows which merge releases the waiting tester', async () => {
  const first = 'TASK-101';
  const dependency = 'TASK-102';
  const r = configPair('admission-merge-plan', [EARLIER_REVIEW, first, dependency]);
  const ids = [[], [EARLIER, DONE], [DONE, EARLIER], [EARLIER], [DONE]];
  const note = releasedBy(EARLIER, DONE, DONE);
  for (const selection of ids) {
    const { out, result } = await plan(r.repo, ...selection);
    expect.soft(out.code, out.stderr).toBe(0);
    if (selection.length === 0 || selection.includes(EARLIER)) {
      expect.soft(result.later).toContainEqual(expect.objectContaining({
        id: EARLIER, stage: 'tester', wave: 2, after: expect.arrayContaining([admittedAfter(DONE)]) as unknown,
      }));
    }
    expect.soft([...result.now, ...result.later, ...result.running, ...result.blocked].map(({ id }) => id)).not.toContain(DONE);
    expect.soft(result.mergeNotes).toContainEqual(note);
    const text = await invoke(r.repo, ['plan', ...selection]);
    expect.soft(text.code).toBe(0);
    expect.soft(text.stdout).toMatch(/^## Merge order$/m);
    expect.soft(text.stdout).toContain(note.reason);
  }

  const review = r.checkout(EARLIER_REVIEW);
  changeRunScenario(review);
  setState(review, EARLIER_REVIEW, {
    status: 'in_progress', stage: 'reviewer', touches: ['PIP-009/S1'], changed: ['PIP-009/S1'],
    history: atHour(EARLIER_REVIEW, 8, 'spec-writer', 'spec-review', 'tester', 'implementer'),
  }, RUN_FEATURE);
  changeRunScenario(r.earlier);
  const earlierState = { ...r.earlierState, touches: [CONFIG_MEMBER, 'PIP-009/S1'], changed: [CONFIG_MEMBER, 'PIP-009/S1'] };
  setState(r.earlier, EARLIER, earlierState, RUN_FEATURE);
  const withReview = (await plan(r.repo)).result;
  expect.soft(withReview.running).toContainEqual(expect.objectContaining({ id: EARLIER_REVIEW, stage: 'reviewer', wave: 1 }));
  const reviewReasons = [admittedAfter(DONE), expect.objectContaining({ id: EARLIER_REVIEW }) as unknown];
  expect.soft(withReview.later).toContainEqual(expect.objectContaining({
    id: EARLIER, wave: 2, after: expect.arrayContaining(reviewReasons) as unknown,
  }));
  setState(r.checkout(first), first, { touches: ['ALP-001'] });
  setState(r.checkout(dependency), dependency, { touches: ['ALP-001'], dependsOn: [first] });
  setState(r.earlier, EARLIER, { ...earlierState, dependsOn: [dependency] });
  const weighted = (await plan(r.repo)).result;
  expect.soft(weighted.later).toContainEqual(expect.objectContaining({ id: dependency, wave: 2 }));
  expect.soft(weighted.later).toContainEqual(expect.objectContaining({
    id: EARLIER, wave: 3, after: expect.arrayContaining([...reviewReasons, expect.objectContaining({ id: dependency })]) as unknown,
  }));

  if (await land(r.repo, DONE)) {
    const afterMerge = (await plan(r.repo)).result;
    expect(afterMerge.mergeNotes ?? []).not.toContainEqual(note);
    expect(afterMerge.later.find(({ id }) => id === EARLIER)?.after.map(({ id }) => id)).not.toContain(DONE);
    expect(afterMerge.now.map(({ id }) => id)).not.toContain(EARLIER);
    setState(review, EARLIER_REVIEW, { history: atHour(EARLIER_REVIEW, 8, 'spec-writer'), touches: ['PIP-009/S1'], changed: ['PIP-009/S1'] });
    setState(r.earlier, EARLIER, earlierState);
    expect((await plan(r.repo, EARLIER)).result.now).toContainEqual(expect.objectContaining({ id: EARLIER, stage: 'tester', wave: 1 }));
  }
}, TIMEOUT);
