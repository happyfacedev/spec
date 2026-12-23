import { expect, it } from 'vitest';
import { commit, g, invoke, next, replace, ticketPath, wait, write } from './next-waits-fixture';
import {
  CONTRACT, PROP, PROVIDER_CONTRACTS, SECOND, changeProviderId, finishedRepo, head, mergeEntries, plan, setState, stateOf,
} from './overlap-fixture';
import {
  CONFIG_CONTRACTS, CONFIG_FEATURE, CONFIG_MEMBER, CONFIG_SCENARIOS, SHARED_DONE, admittedAfter, addTestLoad,
  atHour, changeConfigScenario12, changeConfigScenarios, committedFile, externalStore, land, merge, offerMerge, orderProject,
  recordExternally, releasedBy, sharedPair,
} from './merge-order-fixture';

const TIMEOUT = 120_000;
const ANCESTOR = 'PROP-150';
const PREDECESSOR = 'PROP-164';
const TARGET = 'PROP-127';
const DEPENDENCY = 'PROP-176';
const APP = 'src/app.ts';

/** Three done tickets. PROP-164 waits for PROP-176, or for a still older done ticket that shares an edit with it only. */
function waitingPredecessor(prefix: string, waitsFor: 'dependency' | 'older done ticket') {
  const older = waitsFor === 'older done ticket';
  const r = orderProject(prefix, [PREDECESSOR, TARGET, DEPENDENCY, ...(older ? [ANCESTOR] : [])], (dir) => {
    write(dir, APP, '// Original\n');
  });
  const earlier = r.checkout(PREDECESSOR);
  const done = r.checkout(TARGET);
  changeProviderId(earlier);
  changeProviderId(done);
  if (older) {
    const ancestor = r.checkout(ANCESTOR);
    committedFile(ancestor, APP, '// Ancestor edit\n');
    setState(ancestor, ANCESTOR, { status: 'done', touches: ['ALP-001'], history: atHour(ANCESTOR, 8) });
    committedFile(earlier, APP, '// Predecessor edit\n');
  }
  const earlierState = { status: 'done' as const, changed: [CONTRACT], history: atHour(PREDECESSOR, 10) };
  setState(earlier, PREDECESSOR, { ...earlierState, dependsOn: older ? [] : [DEPENDENCY] }, PROVIDER_CONTRACTS);
  setState(done, TARGET, { status: 'done', changed: [CONTRACT], history: atHour(TARGET, 12) }, PROVIDER_CONTRACTS);
  setState(r.checkout(DEPENDENCY), DEPENDENCY, { status: 'done', touches: ['ALP-001'], history: atHour(DEPENDENCY, 14) });
  return { ...r, earlier, earlierState };
}

it("PIP-027/S22 A later dependency or merge wait releases an earlier branch's hold", async () => {
  for (const waitsFor of ['dependency', 'older done ticket'] as const) {
    const r = waitingPredecessor('held-predecessor', waitsFor);
    const earlierTip = head(r.earlier);
    if (waitsFor === 'dependency') {
      const diagnostic = 'waits for ' + DEPENDENCY + ': it is done, but ticket/' + DEPENDENCY + ' is not merged into the base branch yet';
      expect(wait(await next(r.repo, PREDECESSOR), PREDECESSOR, 'depends_on').reason?.tickets).toEqual([DEPENDENCY]);
      const denied = await merge(r.repo, PREDECESSOR);
      expect(denied.code).toBe(1);
      expect(mergeEntries(denied)).toMatchObject([{ ticket: PREDECESSOR, ok: false, error: expect.stringContaining(diagnostic) as unknown }]);
    } else {
      expect(wait(await next(r.repo, PREDECESSOR), PREDECESSOR, 'overlap').reason?.tickets).toEqual([ANCESTOR]);
    }

    await offerMerge(r.repo, TARGET);
    if (await land(r.repo, TARGET)) {
      expect(head(r.earlier)).toBe(earlierTip);
      expect(g(r.repo, 'merge-base', 'HEAD', earlierTip)).not.toBe(earlierTip);
    }
  }
}, TIMEOUT);

async function checkNoNote(repo: string, ...ids: string[]): Promise<void> {
  const json = await plan(repo, ...ids);
  expect.soft(json.out.code, json.out.stderr).toBe(0);
  expect.soft(json.result, ids.join(' ')).not.toHaveProperty('mergeNotes');
  const text = await invoke(repo, ['plan', ...ids]);
  expect.soft(text.code, text.stderr).toBe(0);
  expect.soft(text.stdout, ids.join(' ')).not.toMatch(/^## Merge order$/m);
}

it('PIP-027/S24 The plan notes a done ticket that may merge before an earlier done one', async () => {
  const r = waitingPredecessor('release-note-dependency', 'dependency');
  const note = releasedBy(PREDECESSOR, DEPENDENCY, TARGET);
  for (const ids of [[PREDECESSOR, TARGET], [PREDECESSOR], [TARGET]]) {
    const json = await plan(r.repo, ...ids);
    expect.soft(json.out.code, json.out.stderr).toBe(0);
    const { running, now, later, blocked, mergeNotes } = json.result;
    expect.soft(mergeNotes, ids.join(' ')).toContainEqual(note);
    expect.soft([...running, ...now, ...later, ...blocked].map(({ id }) => id)).not.toContain(TARGET);
    const text = await invoke(r.repo, ['plan', ...ids]);
    expect.soft(text.code, text.stderr).toBe(0);
    const section = text.stdout.split(/^## /m).find((part) => part.startsWith('Merge order'));
    expect.soft(section ?? '', ids.join(' ')).toContain(note.reason);
  }

  // The later ticket is itself what the earlier one waits on.
  setState(r.earlier, PREDECESSOR, { ...r.earlierState, dependsOn: [TARGET] });
  await checkNoNote(r.repo, PREDECESSOR, TARGET);

  const unfinished = sharedPair('release-note-unfinished');
  await checkNoNote(unfinished.repo, PROP, SHARED_DONE);
  const question = finishedRepo('release-note-question', 'blocked');
  await checkNoNote(question.fx.repo, PROP, SECOND);
  const gate = finishedRepo('release-note-gate-blocker', 'open');
  replace(gate.older, ticketPath(PROP), /^touches: .*$/m, 'touches: ["providers.MissingFixture"]');
  await checkNoNote(gate.fx.repo, PROP, SECOND);
}, TIMEOUT);

it("PIP-027/S25 A three-ticket wait loop does not hold a done ticket's merge", async () => {
  const r = orderProject('wait-loop', [PROP, SECOND, SHARED_DONE], (dir) => {
    write(dir, APP, '// Original\n');
  });
  externalStore(r.repo, [PROP, SECOND, SHARED_DONE]);
  const older = r.checkout(PROP);
  const middle = r.checkout(SECOND);
  const done = r.checkout(SHARED_DONE);
  changeProviderId(older);
  committedFile(older, APP, '// Shared app change\n');
  commit(older, 'Change the provider ID', PROVIDER_CONTRACTS);
  changeConfigScenarios(done);
  committedFile(done, APP, '// Shared app change\n');
  commit(done, 'Update the configuration scenarios', CONFIG_FEATURE);
  addTestLoad(middle);
  changeConfigScenario12(middle);
  commit(middle, 'Add test load to config and update FMT-002/S12', CONFIG_CONTRACTS, CONFIG_FEATURE);
  const priorHistory = atHour(PROP, 8).map((record) => record.role === 'reviewer'
    ? { ...record, verdict: 'changes' as const, findings: [{ spec: false, tests: true, cites: [CONTRACT], text: 'Exercise the provider changes' }] }
    : record);
  recordExternally(r.repo, PROP, { changed: [CONTRACT], dependsOn: [SECOND], history: priorHistory });
  recordExternally(r.repo, SECOND, {
    touches: [CONFIG_MEMBER], changed: [CONFIG_MEMBER, 'FMT-002/S12'], history: atHour(SECOND, 10, 'spec-writer', 'spec-review'),
  });
  recordExternally(r.repo, SHARED_DONE, {
    touches: ['FMT-002'], changed: CONFIG_SCENARIOS, status: 'done', history: atHour(SHARED_DONE, 12),
  });

  const listing = await plan(r.repo);
  expect.soft(listing.result.later).toContainEqual(expect.objectContaining({
    id: PROP, stage: 'tester',
    after: expect.arrayContaining([expect.objectContaining({ id: SECOND, reason: expect.stringContaining('depends on') as unknown })]) as unknown,
  }));
  expect.soft(listing.result.later).toContainEqual(expect.objectContaining({
    id: SECOND, stage: 'tester', after: expect.arrayContaining([admittedAfter(SHARED_DONE)]) as unknown,
  }));
  expect.soft(listing.result).not.toHaveProperty('mergeNotes');
  expect.soft(listing.result.later.map(({ id }) => id)).not.toContain(SHARED_DONE);
  const text = await invoke(r.repo, ['plan']);
  expect.soft(text.code, text.stderr).toBe(0);
  expect.soft(text.stdout).not.toMatch(/^## Merge order$/m);
  await offerMerge(r.repo, SHARED_DONE);
  if (await land(r.repo, SHARED_DONE)) {
    const after = await plan(r.repo);
    expect(after.result.later.find(({ id }) => id === SECOND)?.after.map(({ id }) => id) ?? []).not.toContain(SHARED_DONE);
    expect(after.result.later.find(({ id }) => id === PROP)?.after).toContainEqual(expect.objectContaining({ id: SECOND }));
  }
}, TIMEOUT);

it('PIP-027/S26 Unavailable merge-order facts refuse the decision', async () => {
  const diagnostic = PROP + ': committed branch edits are unavailable';
  for (const status of ['done', 'open'] as const) {
    const r = finishedRepo('unreadable-earlier-' + status, status);
    // PROP-201's branch gets an unrelated root, so Git cannot determine its merge base.
    const unrelated = g(r.older, 'commit-tree', 'HEAD^{tree}', '-m', 'Unrelated root');
    g(r.older, 'reset', '--hard', unrelated);
    const before = stateOf(r);

    const listing = await plan(r.fx.repo, SECOND);
    expect.soft(listing.out.code, listing.out.stderr).toBe(0);
    const { running, now, later, blocked } = listing.result;
    if (status === 'open') {
      expect.soft(blocked.map(({ id }) => id)).not.toContain(SECOND);
      await offerMerge(r.fx.repo, SECOND);
      continue;
    }
    expect.soft(blocked).toContainEqual({ id: SECOND, reason: diagnostic });
    expect.soft([...running, ...now, ...later].map(({ id }) => id)).not.toContain(SECOND);
    const offered = await next(r.fx.repo, SECOND);
    expect.soft(offered.code).toBe(1);
    expect.soft(JSON.parse(offered.stdout)).toMatchObject({
      ticket: SECOND, action: 'error', blockers: expect.arrayContaining([expect.objectContaining({ text: diagnostic })]) as unknown,
    });
    const refused = await merge(r.fx.repo, SECOND);
    expect.soft(refused.code).toBe(1);
    expect.soft(mergeEntries(refused)).toMatchObject([{ ticket: SECOND, ok: false, error: diagnostic }]);
    expect(stateOf(r)).toEqual(before);
  }
}, TIMEOUT);
