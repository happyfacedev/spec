// spec plan: a ticket whose branch holds a recorded stage not merged into main is in flight,
// whatever its status, and a ticket that conflicts with it waits after it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitFixture } from '../helpers';
import { entry, fixture, g, next, read, replace, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import { changeProviderId, finishedHistory, history, overlapTicket, plan as planOutput, setState, wave } from './overlap-fixture';

type Fx = ReturnType<typeof gitFixture>;
type PlanJson = { blocked: { id: string; reason: string }[]; now: { id: string; stage: string; wave: number }[]; later: { id: string; stage: string; wave: number; after: { id: string; reason: string }[] }[] };

const fixtures: Fx[] = [];
afterAll(() => {
  for (const f of fixtures) f.cleanup();
});

/** Puts a recorded spec-writer stage on branch ticket/PROP-201, which stays unmerged. */
function holdStage(f: Fx, status: 'open' | 'blocked'): void {
  f.git('checkout', '-q', '-b', 'ticket/PROP-201');
  const path = join(f.repo, 'tickets/PROP-201.md');
  const entry = '  - at: 2026-10-27T10:00:00.000Z\n    role: spec-writer\n    result: done\n    summary: Specified it\n    verdict: null\n    assumed: []\n';
  let text = readFileSync(path, 'utf8').replace('history: []\n', `history:\n${entry}`).replace('status: open', `status: ${status}`);
  if (status === 'blocked') {
    text = text.replace('questions: []\n', 'questions:\n  - id: Q1\n    kind: blocker\n    text: Which providers?\n    default: null\n    cites: []\n    answer: null\n    raised_by: spec-writer\n');
  }
  writeFileSync(path, text);
  if (status === 'blocked') changeProviderId(f.repo);
  else replace(f.repo, 'spec/modules/settings/features/SET-001-enable-providers.md', '## Intent\n', '## Intent\nClarify the whole feature.\n');
  f.git('add', '-A');
  f.git('commit', '-q', '-m', `PROP-201 spec-writer: Specified it`);
  f.git('checkout', '-q', 'main');
}

const plan = async (f: Fx, ...ids: string[]) => JSON.parse((await f.spec('', 'plan', ...ids, '--format', 'json')).stdout) as PlanJson;

describe('spec plan with tickets in flight', () => {
  it('TKT-011/S3 Two proposals sharing a feature or a new invariant ID', async () => {
    const ids = ['PROP-201', 'PROP-202'];
    for (const recorded of [false, true]) {
      const fx = fixture('plan-independent-additions', [], (dir) => {
        for (const id of ids) write(dir, ticketPath(id), overlapTicket(id, { touches: ['SET-001'] }));
      });
      const worktrees = ids.map((id) => tree(fx, id));
      if (recorded) {
        const path = 'spec/core/invariants.md';
        for (const [i, id] of ids.entries()) {
          const dir = worktrees[i];
          if (!dir) throw new Error('missing worktree for ' + id);
          const text = `### INV-901: A condition for ${id}\nShown by: fixture audit\nCondition ${i} holds.\n`;
          write(dir, path, read(dir, path) + '\n' + text);
          setState(dir, id, { touches: ['SET-001'], changed: ['INV-901'], history: history(id, 'spec-writer', 'spec-review') }, path);
          expect(g(dir, 'show', 'HEAD:' + path)).toContain(text.trimEnd());
        }
      }
      const { out, result } = await planOutput(fx.repo, ...ids.toReversed());
      expect(out.code, out.stderr).toBe(0);
      const offered = result.now.toSorted((a, b) => a.id.localeCompare(b.id));
      expect.soft(offered.map(({ id, wave, after }) => ({ id, wave, after }))).toEqual(
        ids.map((id) => ({ id, wave: 1, after: [] })),
      );
      expect.soft(result.later).toEqual([]);
      const available = await wave(fx.repo);
      expect.soft(available.result.map(({ ticket: id, action, role }) => ({ id, action, role }))).toEqual(
        ids.map((id) => ({ id, action: 'delegate', role: recorded ? 'tester' : 'spec-writer' })),
      );
      for (const [i, dir] of worktrees.entries()) {
        expect(ticket(dir, ids[i] ?? '')).toMatchObject({ status: 'open', stage: null });
      }
    }
  }, 60_000);

  it('TKT-011/S20 An open ticket with an unmerged stage holds its place', async () => {
    const f = gitFixture('spec-plan-flight-open');
    fixtures.push(f);
    const before = await plan(f, 'PROP-202', 'PROP-201');
    expect(before.now.map((e) => e.id)).toContain('PROP-202');
    holdStage(f, 'open');
    const p = await plan(f, 'PROP-202', 'PROP-201');
    expect(p.now.map((e) => e.id)).toContain('PROP-201');
    expect(p.now.map((e) => e.id)).not.toContain('PROP-202');
    const held = p.later.find((e) => e.id === 'PROP-202');
    expect(held?.wave).toBe(2);
    expect(held?.after).toEqual([{ id: 'PROP-201', reason: 'both change SET-001' }]);
  }, 60_000);

  it('TKT-011/S21 A blocked ticket with an unmerged stage holds its place until it is merged', async () => {
    const f = gitFixture('spec-plan-flight-blocked');
    fixtures.push(f);
    holdStage(f, 'blocked');
    const p = await plan(f, 'BUG-301');
    expect(p.now).toEqual([]);
    const held = p.later.find((e) => e.id === 'BUG-301');
    expect(held).toMatchObject({ stage: 'tester', wave: 2 });
    expect(held?.after.map((a) => a.id)).toEqual(['PROP-201']);

    const merged = f.git('merge', '-q', 'ticket/PROP-201');
    expect(merged.code, merged.stderr).toBe(0);
    const after = await plan(f, 'BUG-301');
    expect(after.now.map((e) => [e.id, e.stage])).toEqual([['BUG-301', 'tester']]);
  }, 60_000);

  it("TKT-011/S22 Before its spec stage, a proposal's footprint is what it touches", async () => {
    const earlier = 'PROP-950';
    const sibling = 'PROP-951';
    const twin = 'PROP-952';
    const task = 'TASK-950';
    const bug = 'BUG-950';
    const touches = ['CNV-001', 'CNV-003'];
    const member = 'conversation.Message.content';
    const f = fixture('spec-plan-footprint', [], (dir) => {
      for (const [id, units] of [[earlier, touches], [sibling, ['CNV-002']], [twin, ['CNV-003']], [task, ['CNV-001']]] as const) {
        write(dir, ticketPath(id), overlapTicket(id, { touches: units }));
      }
      write(dir, ticketPath(bug), overlapTicket(bug, { touches: [], violates: ['CNV-003/S1'] }));
      const exportFeature = 'spec/modules/conversation/features/CNV-003-export-to-markdown.md';
      replace(dir, exportFeature, 'content of each conversation.Message', 'conversation.Message.content of each message');
      replace(dir, exportFeature, 'each conversation.Message was sent', 'each message was sent');
      replace(dir, 'spec/modules/conversation/features/CNV-002-stop-a-reply.md',
        'writes: [conversation.Message.content, conversation.Message.meta]',
        'reads: [conversation.Message.content]\nwrites: [conversation.Message.meta]');
      replace(dir, 'spec/modules/providers/features/PRV-001-stream-a-reply.md',
        'writes: [conversation.Message.content]', 'reads: [conversation.Message.content]');
    });
    fixtures.push(f);
    const before = await plan(f, earlier, task, sibling);
    expect(before.now.map((e) => e.id)).toEqual([earlier, sibling, task]);
    expect(before.later).toEqual([]);

    const together = await planOutput(f.repo, earlier, twin);
    expect.soft(together.result.now.map((e) => e.id)).toEqual([earlier, twin]);
    expect.soft(together.result.later).toEqual([]);
    const checkFirstWave = async () => {
      const p = await planOutput(f.repo, bug, task);
      expect(p.result.now.map(({ id, wave, after }) => ({ id, wave, after }))).toEqual([
        { id: bug, wave: 1, after: [] }, { id: task, wave: 1, after: [] },
      ]);
    };
    await checkFirstWave();

    g(f.repo, 'checkout', '-qb', 'ticket/' + earlier);
    const contracts = 'spec/modules/conversation/contracts.md';
    replace(f.repo, contracts, 'The text of the message.', 'The plain text of the message.');
    setState(f.repo, earlier, { touches, history: history(earlier, 'spec-writer', 'spec-review'), changed: [member] }, contracts);
    g(f.repo, 'checkout', '-q', 'main');

    const after = await plan(f, earlier, task, sibling);
    expect(after.now.map((e) => e.id)).toEqual([earlier]);
    for (const [id, feature] of [[task, 'CNV-001'], [sibling, 'CNV-002']] as const) {
      expect(after.later.find((e) => e.id === id)?.after).toEqual([{
        id: earlier, reason: expect.stringMatching(new RegExp('^' + id + ' works on ' + feature + ', which ' + earlier + ' reaches \\(')) as unknown,
      }]);
    }
    const reached = await plan(f, earlier, twin);
    expect(reached.later.find((e) => e.id === twin)?.after).toEqual([{
      id: earlier, reason: expect.stringMatching(/^PROP-952 works on CNV-003, which PROP-950 reaches \(/) as unknown,
    }]);
    // The pair still starts together: the omitted proposal holds both, and neither holds the other.
    const queued = await plan(f, bug, task);
    expect(queued.now).toEqual([]);
    expect(queued.later.map(({ id, wave, after }) => ({ id, wave, after: after.map((entry) => entry.id) }))).toEqual([
      { id: bug, wave: 2, after: [earlier] }, { id: task, wave: 2, after: [earlier] },
    ]);
    g(f.repo, 'merge', '-q', 'ticket/' + earlier);
    await checkFirstWave();
  }, 60_000);

  it('TKT-011/S28 Running tickets, dependencies and other tickets in flight keep their order', async () => {
    const earlier = 'PROP-201';
    const later = 'PROP-202';
    const task = 'TASK-901';
    const f = fixture('spec-plan-flight-dependency', [earlier, later], (dir) => {
      write(dir, ticketPath(task), overlapTicket(task, { touches: ['settings.ApiKey', 'SET-002'] }));
    });
    fixtures.push(f);
    for (const id of [earlier, later]) {
      g(f.repo, 'checkout', '-qb', 'ticket/' + id, 'main');
      const tip = setState(f.repo, id, {
        history: history(id, 'spec-writer', 'spec-review'),
        touches: id === earlier ? ['SET-001', 'SET-002', 'settings.ApiKey'] : ['SET-001'],
        dependsOn: id === earlier ? [task] : [],
      });
      // Keep the readable stage record but give Git no common ancestor to compare.
      g(f.repo, 'replace', '--graft', tip);
    }
    g(f.repo, 'checkout', '-q', 'main');
    const p = await plan(f, later, earlier, task);
    expect(p.now.map((e) => [e.id, e.stage, e.wave]), JSON.stringify(p)).toEqual([[later, 'tester', 1], [task, 'implementer', 1]]);
    expect(p.later.find((e) => e.id === earlier)).toMatchObject({
      stage: 'tester', wave: 2, after: [
        { id: later, reason: 'both change SET-001' },
        { id: task, reason: earlier + ' depends on ' + task },
      ],
    });
  }, 60_000);

  it("TKT-011/S22 Before its spec stage, a proposal's footprint is what it touches — plan uses the live branch afterward", async () => {
    const earlier = 'PROP-201';
    const later = 'PROP-202';
    const f = fixture('spec-plan-live-changed', [earlier, later], (dir) => {
      replace(dir, ticketPath(earlier), /^touches: .*$/m, 'touches: [SET-002]');
      replace(dir, ticketPath(later), /^touches: .*$/m, 'touches: [CNV-003]');
    });
    fixtures.push(f);
    g(f.repo, 'checkout', '-qb', 'ticket/' + earlier);
    const contracts = 'spec/modules/settings/contracts.md';
    replace(f.repo, contracts, 'The credential used to call one provider.', 'The saved credential used to call one provider.');
    setState(f.repo, earlier, {
      status: 'in_progress', stage: 'tester', touches: ['SET-002'],
      history: history(earlier, 'spec-writer', 'spec-review'), changed: ['settings.ApiKey'],
    }, contracts);

    // A local integration branch can include the ticket tip but keep the base copy of its ticket file.
    // The ticket has not landed on main, and its own branch isn't checked out.
    g(f.repo, 'checkout', '-qb', 'integration', 'main');
    g(f.repo, 'merge', '-q', '-s', 'ours', 'ticket/' + earlier);
    expect(f.ticket(earlier)?.changed).toEqual([]);

    const before = g(f.repo, 'show-ref');
    const listing = await planOutput(f.repo, later, earlier);
    expect(listing.out.code, listing.out.stderr).toBe(0);
    expect(g(f.repo, 'show-ref')).toBe(before);
    expect(g(f.repo, 'status', '--porcelain')).toBe('');

    const next = wait(await f.spec('', 'next', later, '--format', 'json'), later, 'overlap');
    expect(next.reason?.tickets).toEqual([earlier]);
    const held = listing.result.later.find((e) => e.id === later);
    expect(held?.wave).toBe(2);
    expect(held?.after.map((e) => e.id)).toEqual([earlier]);
    const reason = held?.after[0]?.reason;
    expect(reason).toMatch(/^PROP-202 works on CNV-003, which PROP-201 reaches .*settings\.ApiKey/);
    expect(next.blockers?.map((b) => b.text).join('\n')).toContain(reason);
    expect(listing.result.now.map((e) => e.id)).not.toContain(later);
  }, 60_000);

  it("TKT-011/S22 Before its spec stage, a proposal's footprint is what it touches — plan and next use the base for landed work", async () => {
    const earlier = 'PROP-201';
    const later = 'PROP-202';
    const ref = 'ticket/' + earlier;
    const f = fixture('spec-plan-next-merge-base', [earlier, later], (dir) => {
      write(dir, ticketPath(earlier), overlapTicket(earlier, { touches: ['SET-002'] }));
      write(dir, ticketPath(later), overlapTicket(later, { touches: ['CNV-003'] }));
    });
    fixtures.push(f);
    g(f.repo, 'checkout', '-qb', ref);
    const contracts = 'spec/modules/settings/contracts.md';
    replace(f.repo, contracts, 'The credential used to call one provider.', 'The stored credential used to call one provider.');
    const scope = { touches: ['SET-002'], changed: ['settings.ApiKey'] };
    const earlierTip = setState(f.repo, earlier, {
      ...scope, status: 'in_progress', stage: 'tester', history: history(earlier, 'spec-writer', 'spec-review'),
    }, contracts);
    g(f.repo, 'checkout', '-q', 'main');

    // The later ticket's own tree has seen the earlier tip, but main has not.
    const caller = tree(f, later);
    g(caller, 'merge', '-q', '-s', 'ours', ref);
    expect(g(caller, 'merge-base', 'HEAD', ref)).toBe(earlierTip);
    expect(g(caller, 'merge-base', 'main', ref)).not.toBe(earlierTip);
    expect(g(caller, 'show', 'HEAD:' + ticketPath(earlier))).toContain('status: open');

    const before = g(caller, 'rev-parse', 'HEAD');
    const listing = await planOutput(caller, later, earlier);
    expect(listing.out.code, listing.out.stderr).toBe(0);
    const after = listing.result.later.find((row) => row.id === later)?.after;
    expect(after?.map((row) => row.id)).toEqual([earlier]);
    const nextOut = await next(caller, later);
    const nextEntry = entry(nextOut);
    expect(nextEntry.action).toBe('waiting');
    expect(nextOut.code).toBe(1);
    expect(nextEntry.reason).toMatchObject({ kind: 'overlap', tickets: [earlier] });
    expect(nextEntry.blockers?.map((blocker) => blocker.text).join('\n')).toContain(after?.[0]?.reason);
    expect(g(caller, 'rev-parse', 'HEAD')).toBe(before);
    expect(g(caller, 'status', '--porcelain')).toBe('');

    g(f.repo, 'checkout', '-q', ref);
    setState(f.repo, earlier, { ...scope, status: 'done', history: finishedHistory(earlier) });
    g(f.repo, 'checkout', '-q', 'main');
    g(f.repo, 'merge', '-q', ref);
    const landed = await planOutput(caller, earlier, later);
    expect(landed.out.code, landed.out.stderr).toBe(0);
    expect(landed.result.running.map((row) => row.id)).not.toContain(earlier);
    expect(landed.result.now.find((row) => row.id === later)?.after).toEqual([]);
    const done = await next(caller, earlier);
    expect(done.code).toBe(0);
    expect(entry(done)).toMatchObject({ ticket: earlier, action: 'done' });
  }, 60_000);

  it('TKT-011/S23 A ticket that waits for a person while in flight', async () => {
    const f = gitFixture('spec-plan-flight-person');
    fixtures.push(f);
    holdStage(f, 'blocked');
    expect(g(f.repo, 'show', 'ticket/PROP-201:spec/modules/providers/contracts.md')).toContain('Identifies one fake provider.');

    const { out, result } = await planOutput(f.repo, 'PROP-201', 'BUG-301');
    expect(out.code, out.stderr).toBe(0);
    const question = result.blocked.find(({ id }) => id === 'PROP-201');
    expect(question?.reason).toBe('question PROP-201#Q1: Which providers?');
    expect(result.now).toEqual([]);
    expect(result.later.map(({ id }) => id)).not.toContain('PROP-201');
    const held = result.later.find(({ id }) => id === 'BUG-301');
    expect(held).toMatchObject({ stage: 'tester', wave: 2 });
    expect(held?.after).toHaveLength(1);
    expect(held?.after[0]?.id).toBe('PROP-201');
    expect(held?.after[0]?.reason).toBe(
      'BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)',
    );
  }, 60_000);
});
