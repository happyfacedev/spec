import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { commit, g, invoke, next, replace, ticket, ticketPath, wait, write } from './next-waits-fixture';
import {
  CONTRACT, PROP, PROVIDER_CONTRACTS, SECOND, changeProviderId, finishedRepo, head, mergeEntries, plan, setState,
} from './overlap-fixture';
import {
  CONFIG_CONTRACTS, CONFIG_FEATURE, CONFIG_MEMBER, CONFIG_SCENARIOS, SHARED_DONE, admittedAfter, addTestLoad,
  atHour, changeConfigScenario12, changeConfigScenarios, committedFile, externalStore, hashOf, land, merge, offerMerge, orderProject,
  recordExternally, sharedPair,
} from './merge-order-fixture';
import { CONTRACTS as ALPHA_CONTRACTS } from './sync-renumber-fixture';

const TIMEOUT = 120_000;
const PREDECESSOR = 'PROP-164';
const TARGET = 'PROP-127';
const DEPENDENCY = 'PROP-176';

function laterDependency(prefix: string, predecessorDone: boolean) {
  const r = orderProject(prefix, [PREDECESSOR, TARGET, DEPENDENCY]);
  const earlier = r.checkout(PREDECESSOR);
  const done = r.checkout(TARGET);
  changeProviderId(earlier);
  changeProviderId(done);
  setState(earlier, PREDECESSOR, {
    status: predecessorDone ? 'done' : 'open', changed: [CONTRACT], dependsOn: [DEPENDENCY],
    history: predecessorDone ? atHour(PREDECESSOR, 10) : atHour(PREDECESSOR, 10, 'spec-writer', 'spec-review'),
  }, PROVIDER_CONTRACTS);
  setState(done, TARGET, { status: 'done', changed: [CONTRACT], history: atHour(TARGET, 12) }, PROVIDER_CONTRACTS);
  setState(r.checkout(DEPENDENCY), DEPENDENCY, { status: 'done', touches: ['ALP-001'], history: atHour(DEPENDENCY, 14) });
  return { ...r, earlier };
}

it("PIP-027/S22 A later dependency or merge wait releases an earlier branch's hold", async () => {
  for (const predecessorDone of [false, true]) {
    const r = laterDependency('held-on-later-dependency', predecessorDone);
    const earlierTip = head(r.earlier);
    if (predecessorDone) {
      const diagnostic = 'waits for ' + DEPENDENCY + ': it is done, but ticket/' + DEPENDENCY + ' is not merged into the base branch yet';
      expect(wait(await next(r.repo, PREDECESSOR), PREDECESSOR, 'depends_on').reason?.tickets).toEqual([DEPENDENCY]);
      const denied = await merge(r.repo, PREDECESSOR);
      expect(denied.code).toBe(1);
      expect(mergeEntries(denied)).toMatchObject([{ ticket: PREDECESSOR, ok: false, error: expect.stringContaining(diagnostic) as unknown }]);
    }

    await offerMerge(r.repo, TARGET);
    if (await land(r.repo, TARGET)) {
      expect(head(r.earlier)).toBe(earlierTip);
      expect(g(r.repo, 'merge-base', 'HEAD', earlierTip)).not.toBe(earlierTip);
    }
  }
}, TIMEOUT);

async function checkReleaseNote(repo: string, earlier: string, done: string, expected: string | RegExp): Promise<void> {
  const json = await plan(repo, earlier, done);
  expect.soft(json.out.code, json.out.stderr).toBe(0);
  const { running, now, later, blocked, mergeNotes } = json.result;
  expect.soft([...running, ...now, ...later, ...blocked].map(({ id }) => id)).not.toContain(done);
  const reason = typeof expected === 'string' ? expected : expect.stringMatching(expected) as unknown;
  expect.soft(mergeNotes).toContainEqual({ id: done, reason });
  const text = await invoke(repo, ['plan', earlier, done]);
  expect.soft(text.code).toBe(0);
  const section = text.stdout.split(/^## /m).find((part) => part.startsWith('Merge order'));
  expect.soft(section ?? '').toMatch(expected);
}

it('PIP-027/S24 The plan explains why a shared edit does not hold a merge', async () => {
  const admission = sharedPair('release-note-admission');
  await checkReleaseNote(admission.repo, PROP, SHARED_DONE, 'PROP-201 waits on PROP-203; PROP-203 may merge first');
  for (const predecessorDone of [false, true]) {
    const dependency = laterDependency('release-note-dependency', predecessorDone);
    await checkReleaseNote(dependency.repo, PREDECESSOR, TARGET, 'PROP-164 waits on PROP-176; PROP-127 may merge first');
  }
  const question = finishedRepo('release-note-question', 'blocked');
  await checkReleaseNote(question.fx.repo, PROP, SECOND, /^(?=.*PROP-201)(?=.*PROP-202)(?=.*(?:PROP-201#Q1|Choose a behavior)).*$/m);
  const gate = finishedRepo('release-note-gate-blocker', 'open');
  replace(gate.older, ticketPath(PROP), /^touches: .*$/m, 'touches: ["providers.MissingFixture"]');
  await checkReleaseNote(gate.fx.repo, PROP, SECOND, /^(?=.*PROP-201)(?=.*PROP-202)(?=.*providers\.MissingFixture does not exist).*$/m);
}, TIMEOUT);

it("PIP-027/S25 A three-ticket wait loop does not hold a done ticket's merge", async () => {
  for (const circular of [false, true]) {
    const r = orderProject('wait-loop', [PROP, SECOND, SHARED_DONE], (dir) => {
      write(dir, 'src/app.ts', '// Original\n');
    });
    externalStore(r.repo, [PROP, SECOND, SHARED_DONE]);
    const older = r.checkout(PROP);
    const middle = r.checkout(SECOND);
    const done = r.checkout(SHARED_DONE);
    changeProviderId(older);
    committedFile(older, 'src/app.ts', '// Shared app change\n');
    commit(older, 'Change the provider ID', PROVIDER_CONTRACTS);
    changeConfigScenarios(done);
    committedFile(done, 'src/app.ts', '// Shared app change\n');
    commit(done, 'Update the configuration scenarios', CONFIG_FEATURE);
    if (circular) {
      committedFile(middle, 'src/middle.ts', '// Disjoint branch\n');
    } else {
      addTestLoad(middle);
      changeConfigScenario12(middle);
      commit(middle, 'Add test load to config and update FMT-002/S12', CONFIG_CONTRACTS, CONFIG_FEATURE);
    }
    const priorHistory = atHour(PROP, 8).map((record) => record.role === 'reviewer'
      ? { ...record, verdict: 'changes' as const, findings: [{ spec: false, tests: true, cites: [CONTRACT], text: 'Exercise the provider changes' }] }
      : record);
    recordExternally(r.repo, PROP, { changed: [CONTRACT], dependsOn: [SECOND], history: priorHistory });
    recordExternally(r.repo, SECOND, {
      touches: circular ? ['ALP-001'] : [CONFIG_MEMBER],
      changed: circular ? [] : [CONFIG_MEMBER, 'FMT-002/S12'],
      dependsOn: circular ? [PROP] : [], history: atHour(SECOND, 10, 'spec-writer', 'spec-review'),
    });
    recordExternally(r.repo, SHARED_DONE, {
      touches: ['FMT-002'], changed: CONFIG_SCENARIOS, status: 'done', history: atHour(SHARED_DONE, 12),
    });
    const linked = circular ? PROP : SHARED_DONE;
    const reason = `${PROP} waits on ${SECOND}, which waits on ${linked}; ${SHARED_DONE} may merge first`;
    const listing = await plan(r.repo);
    expect.soft(listing.result.later).toContainEqual(expect.objectContaining({
      id: PROP, stage: 'tester',
      after: expect.arrayContaining([expect.objectContaining({ id: SECOND, reason: expect.stringContaining('depends on') as unknown })]) as unknown,
    }));
    expect.soft(listing.result.later).toContainEqual(expect.objectContaining({
      id: SECOND, stage: 'tester', after: expect.arrayContaining([circular
        ? expect.objectContaining({ id: PROP, reason: expect.stringContaining('depends on') as unknown })
        : admittedAfter(SHARED_DONE)]) as unknown,
    }));
    expect.soft(listing.result.mergeNotes).toContainEqual({ id: SHARED_DONE, reason });
    expect.soft(listing.result.later.map(({ id }) => id)).not.toContain(SHARED_DONE);
    await offerMerge(r.repo, SHARED_DONE);
    if (circular) {
      const lint = await invoke(r.repo, ['lint']);
      expect(lint.code).toBe(1);
      expect(lint.stdout + lint.stderr).toContain('depends on itself through depends_on');
      const before = head(r.repo);
      const refused = await merge(r.repo, SHARED_DONE);
      expect(refused.code).toBe(1);
      expect(head(r.repo)).toBe(before);
    } else if (await land(r.repo, SHARED_DONE)) {
      const after = await plan(r.repo);
      expect(after.result.later.find(({ id }) => id === SECOND)?.after.map(({ id }) => id) ?? []).not.toContain(SHARED_DONE);
      expect(after.result.later.find(({ id }) => id === PROP)?.after).toContainEqual(expect.objectContaining({ id: SECOND }));
    }
  }
}, TIMEOUT);

it('PIP-027/S26 Unavailable merge-order facts refuse the decision', async () => {
  const unrecorded = 'PROP-204';
  for (const missing of ['start evidence', 'merge base', 'admission'] as const) {
    const r = sharedPair('merge-order-missing-fact', [unrecorded]);
    let diagnostic: string;
    if (missing === 'start evidence') {
      const writer = r.checkout(unrecorded);
      setState(writer, unrecorded, { status: 'in_progress', stage: 'spec-writer', touches: ['alpha.Widget'] });
      replace(r.earlier, ALPHA_CONTRACTS, 'A widget.', 'One fixture widget.');
      setState(r.earlier, PROP, {
        ...r.earlierState, touches: [CONTRACT, 'alpha.Widget'], changed: [CONTRACT, 'alpha.Widget'],
      }, ALPHA_CONTRACTS);
      diagnostic = unrecorded + ': first-stage start evidence is unavailable';
    } else if (missing === 'merge base') {
      const unrelated = g(r.earlier, 'commit-tree', 'HEAD^{tree}', '-m', 'Unrelated root');
      g(r.earlier, 'reset', '--hard', unrelated);
      diagnostic = PROP + ': committed branch edits are unavailable';
    } else {
      writeFileSync(g(r.earlier, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), 'unreadable index\n');
      diagnostic = PROP + ': stage admission could not be determined';
    }
    const before = [head(r.repo), head(r.earlier), head(r.done), hashOf(r.earlier, PROP)];
    const listing = await plan(r.repo, SHARED_DONE);
    expect.soft(listing.out.code).toBe(0);
    expect.soft(listing.result.blocked).toContainEqual({ id: SHARED_DONE, reason: diagnostic });
    expect.soft([...listing.result.now, ...listing.result.later, ...listing.result.running].map(({ id }) => id)).not.toContain(SHARED_DONE);
    const offered = await next(r.repo, SHARED_DONE);
    expect.soft(offered.code).toBe(1);
    expect.soft(JSON.parse(offered.stdout)).toMatchObject({
      ticket: SHARED_DONE, action: 'error', blockers: expect.arrayContaining([expect.objectContaining({ text: diagnostic })]) as unknown,
    });
    const refused = await merge(r.repo, SHARED_DONE);
    expect.soft(refused.code).toBe(1);
    expect.soft(mergeEntries(refused)).toMatchObject([{ ticket: SHARED_DONE, ok: false, error: diagnostic }]);
    if (refused.code !== 0) {
      expect([head(r.repo), head(r.earlier), head(r.done), hashOf(r.earlier, PROP)]).toEqual(before);
      expect(ticket(r.earlier, PROP)?.stage).toBeNull();
    }
  }
}, TIMEOUT);
