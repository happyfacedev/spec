import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { report } from '../helpers';
import { stageRecord } from './model-lists-helpers';
import { delegate, g, invoke, mergeHead, next, noStage, ticket, ticketPath, tree, wait, write } from './next-waits-fixture';
import {
  BOTH_SOURCE, CONTRACT, DEP, OLDER_LINE, OLDER_SOURCE, PROP, PROVIDER_CONTRACTS, REVIEW_ROLES, SECOND, YOUNGER_LINE,
  YOUNGER_SOURCE, directReview, head, history, overlapRepo, plan, reviewRepo, setState, start, stateOf, wave,
} from './overlap-fixture';

const TIMEOUT = 120_000;
/** The spec file a ticket branch edited, to show that the overlap under test comes from recorded edits. */
const editedContracts = (dir: string) => g(dir, 'diff', '--name-only', 'main...HEAD', '--', PROVIDER_CONTRACTS);

it('PIP-027/S1 Either review starts on its own synced branch', async () => {
  for (const role of REVIEW_ROLES) {
    for (const command of ['start', 'next', 'hook']) {
      const r = reviewRepo('review-' + command, role);
      const olderTip = head(r.older);
      const recordedWork = head(r.younger);
      const detail = role + ' via ' + command;
      // The review starts although both recorded diffs edit the same contract.
      expect([r.older, r.younger].map(editedContracts)).toEqual([PROVIDER_CONTRACTS, PROVIDER_CONTRACTS]);
      if (command === 'start') {
        const out = await directReview(r.younger, role);
        expect(out.code, detail + ': ' + out.stderr).toBe(0);
        expect(JSON.parse(out.stdout)).toMatchObject({ ticket: SECOND, branch: 'ticket/' + SECOND, stage: role, status: 'in_progress' });
      } else if (command === 'next') {
        const result = delegate(await next(r.fx.repo, SECOND, '--harness', 'claude-code'), SECOND, role);
        expect(result.worktree).toBe(r.younger);
        if (role === 'reviewer') {
          expect(result.task).toContain('## Diff');
          expect(result.task).toContain('+' + YOUNGER_LINE);
          expect(result.task).not.toContain('+' + OLDER_LINE);
        }
      } else {
        const out = await invoke(r.fx.repo, ['hook', 'claude-code', 'before-agent'], { stdin: JSON.stringify({
          session_id: 'session-overlap', permission_mode: 'acceptEdits', cwd: r.fx.repo,
          transcript_path: join(r.fx.repo, '.git/session.jsonl'), hook_event_name: 'PreToolUse', tool_name: 'Agent',
          tool_use_id: 'toolu_overlap',
          tool_input: { prompt: '  spec:' + SECOND + '\n', subagent_type: 'general-purpose', description: 'drive', run_in_background: true },
        }) });
        expect(out.code, out.stderr).toBe(0);
        const model = role === 'reviewer' ? 'haiku' : 'sonnet';
        expect(JSON.parse(out.stdout), detail).toMatchObject({
          hookSpecificOutput: {
            hookEventName: 'PreToolUse', permissionDecision: 'allow',
            updatedInput: {
              prompt: expect.stringContaining('role: ' + role) as unknown, description: SECOND + ' ' + role,
              model, subagent_type: 'general-purpose', run_in_background: true,
            },
          },
        });
        expect(stageRecord(r.fx, SECOND)).toMatchObject({ stage: role, model });
      }
      expect(ticket(r.younger, SECOND), detail).toMatchObject({ status: 'in_progress', stage: role });
      expect(g(r.younger, 'branch', '--show-current')).toBe('ticket/' + SECOND);
      expect(g(r.younger, 'merge-base', r.baseTip, 'HEAD')).toBe(r.baseTip);
      expect(g(r.younger, 'merge-base', recordedWork, 'HEAD')).toBe(recordedWork);
      expect(g(r.younger, 'merge-base', olderTip, 'HEAD')).not.toBe(olderTip);
      expect(existsSync(join(r.younger, OLDER_SOURCE))).toBe(false);
      expect(g(r.younger, 'diff', '--name-only', r.baseTip, 'HEAD', '--', 'src')).toBe(YOUNGER_SOURCE);
      expect(g(r.younger, 'status', '--porcelain')).toBe(' M ' + ticketPath(SECOND));
      expect(ticket(r.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });
      expect(head(r.older)).toBe(olderTip);
    }

    const direct = reviewRepo('review-conflict-direct', role, { conflict: true });
    const directTip = head(direct.younger);
    const unstarted = ticket(direct.younger, SECOND);
    const refused = await directReview(direct.younger, role);
    expect(refused.code).toBe(1);
    expect(refused.stderr.trimEnd()).toBe(
      `syncing ticket/${SECOND} with main conflicts in ${BOTH_SOURCE}; run spec next ${SECOND}. ticket/${SECOND} is as it was.`);
    expect(head(direct.younger)).toBe(directTip);
    expect(mergeHead(direct.younger)).toBeNull();
    expect(g(direct.younger, 'status', '--porcelain')).toBe('');
    expect(ticket(direct.younger, SECOND)).toEqual(unstarted);

    const named = reviewRepo('review-conflict-next', role, { conflict: true });
    const earlier = stateOf(named).older;
    const merged = delegate(await next(named.fx.repo, SECOND), SECOND, 'implementer');
    expect(merged.task).toContain(BOTH_SOURCE);
    expect(ticket(named.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(mergeHead(named.younger)).toBe(named.baseTip);
    expect(stateOf(named).older).toEqual(earlier);
  }
}, TIMEOUT);

it('PIP-027/S2 The wave admits the review, and its file-changing follow-up with a note', async () => {
  for (const role of REVIEW_ROLES) {
    const r = reviewRepo('review-wave', role);
    expect([r.older, r.younger].map(editedContracts)).toEqual([PROVIDER_CONTRACTS, PROVIDER_CONTRACTS]);
    const before = stateOf(r);
    const ready = await plan(r.fx.repo);
    expect(ready.out.code, ready.out.stderr).toBe(0);
    expect(ready.result.running).toContainEqual(expect.objectContaining({ id: PROP, stage: 'spec-writer', wave: 1 }));
    expect(ready.result.now).toContainEqual(expect.objectContaining({ id: SECOND, stage: role, wave: 1, after: [] }));
    expect(ready.result.now.find(({ id }) => id === SECOND)).not.toHaveProperty('notes');
    const listed = await wave(r.fx.repo);
    expect(listed.out.code, listed.out.stderr).toBe(0);
    expect(listed.result).toContainEqual(expect.objectContaining({ ticket: SECOND, action: 'delegate', role }));
    expect(listed.result.find(({ ticket: id }) => id === SECOND)).not.toHaveProperty('notes');
    expect(stateOf(r)).toEqual(before);

    const started = await wave(r.fx.repo, '--start');
    expect(started.out.code, started.out.stderr || started.out.stdout).toBe(0);
    expect(started.result).toContainEqual(expect.objectContaining({ ticket: SECOND, action: 'delegate', role, worktree: r.younger, task: expect.any(String) as unknown }));
    expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: role });
    const verdict = role === 'spec-review' ? 'approve' : 'changes';
    const followUp = role === 'spec-review' ? 'tester' : 'implementer';
    const findings = verdict === 'approve' ? '' : '\nfindings: [{ cites: ["PRV-001/S1"], text: Adjust the implementation, class: C6 }]';
    const recorded = await invoke(r.younger, ['ticket', 'advance', SECOND, '--format', 'json'], {
      stdin: report(`role: ${role}\nticket: ${SECOND}\nresult: done\nsummary: Review recorded\nverdict: ${verdict}${findings}`),
    });
    expect(recorded.code, recorded.stderr || recorded.stdout).toBe(0);
    expect(ticket(r.younger, SECOND)?.history.at(-1)).toMatchObject({ role, verdict });
    expect(ticket(r.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });

    const notes = [{ id: PROP, reason: 'both change ' + CONTRACT }];
    const readyForFollowUp = await plan(r.fx.repo);
    expect.soft(readyForFollowUp.result.now.find(({ id }) => id === SECOND)).toMatchObject({
      stage: followUp, wave: 1, after: [], notes,
    });
    for (const flags of [[], ['--summary']]) {
      const listing = await wave(r.fx.repo, ...flags);
      expect.soft(listing.result.find(({ ticket: id }) => id === SECOND)).toMatchObject({ action: 'delegate', role: followUp, notes });
    }
    const direct = reviewRepo('review-follow-up-direct', role);
    const followUpHistory = ticket(r.younger, SECOND)?.history;
    if (!followUpHistory) throw new Error('missing recorded review');
    setState(direct.younger, SECOND, { history: followUpHistory });
    const directEarlier = stateOf(direct).older;
    const directStart = await start(direct.younger, SECOND, followUp);
    expect.soft(directStart.code, directStart.stderr).toBe(0);
    expect.soft(ticket(direct.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: followUp });
    expect(stateOf(direct).older).toEqual(directEarlier);

    const earlier = stateOf(r).older;
    expect(delegate(await next(r.fx.repo, SECOND), SECOND, followUp)).toMatchObject({ notes });
    expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: followUp });
    expect(stateOf(r).older).toEqual(earlier);

    const person = reviewRepo('review-wave-person', role, { first: {
      status: 'blocked', blocked: true, history: history(PROP, 'spec-writer'), changed: [CONTRACT],
    } });
    const behindPerson = await plan(person.fx.repo);
    expect(behindPerson.result.blocked.map((item) => item.id)).toContain(PROP);
    expect(behindPerson.result.now).toContainEqual(expect.objectContaining({ id: SECOND, stage: role, wave: 1, after: [] }));
    expect((await wave(person.fx.repo)).result).toContainEqual(expect.objectContaining({ ticket: SECOND, action: 'delegate', role }));
    noStage(person.younger, SECOND);
  }
}, TIMEOUT);

it('PIP-027/S3 An older ticket can start writing while a younger one writes', async () => {
  for (const command of ['start', 'next']) {
    const r = overlapRepo('older-writer-' + command, {
      secondEdits: true,
      first:{ history: history(PROP, 'spec-writer', 'spec-review', 'tester'), changed: [CONTRACT] },
      second: { status: 'in_progress', stage: 'implementer', history: history(SECOND, 'spec-writer', 'spec-review', 'tester') },
    });
    const younger = stateOf(r).younger;
    if (command === 'start') {
      const out = await start(r.older, PROP, 'implementer', '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      expect(JSON.parse(out.stdout)).toMatchObject({ ticket: PROP, stage: 'implementer' });
    } else {
      expect(delegate(await next(r.fx.repo, PROP), PROP, 'implementer')).toMatchObject({
        notes: [{ id: SECOND, reason: 'both change ' + CONTRACT }],
      });
    }
    expect(ticket(r.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(stateOf(r).younger).toEqual(younger);
  }

  const reviewing = overlapRepo('older-writer-younger-review', {
    secondEdits: true,
    first:{ history: history(PROP, 'spec-writer', 'spec-review', 'tester'), changed: [CONTRACT] },
    second: { status: 'in_progress', stage: 'reviewer', history: history(SECOND, 'spec-writer', 'spec-review', 'tester', 'implementer') },
  });
  const youngerBefore = stateOf(reviewing).younger;
  const { result } = await plan(reviewing.fx.repo);
  expect.soft(result.now).toContainEqual(expect.objectContaining({ id: PROP, stage: 'implementer', wave: 1, after: [] }));
  delegate(await next(reviewing.fx.repo, PROP), PROP, 'implementer');
  expect(ticket(reviewing.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  expect(stateOf(reviewing).younger).toEqual(youngerBefore);
}, TIMEOUT);

it('PIP-027/S4 The review still waits for dependencies', async () => {
  for (const role of REVIEW_ROLES) {
    const r = reviewRepo('review-dependency', role, { dependency: true });
    const dep = tree(r.fx, DEP, join(r.dir, DEP));
    write(dep, 'src/independent-dependency.ts', 'export {};\n');
    const depTip = setState(dep, DEP, { status: 'done' }, 'src/independent-dependency.ts');

    const before = stateOf(r);
    const refused = await directReview(r.younger, role);
    expect(refused.code, refused.stderr).toBe(1);
    expect(refused.stderr).toContain(SECOND + ' is not ready');
    expect(wait(await next(r.fx.repo, SECOND), SECOND, 'depends_on').reason?.tickets).toEqual([DEP]);
    expect((await plan(r.fx.repo)).result.now.map((item) => item.id)).not.toContain(SECOND);
    expect((await wave(r.fx.repo)).result.map((item) => item.ticket)).not.toContain(SECOND);
    expect(stateOf(r)).toEqual(before);

    g(r.fx.repo, 'merge', '-q', 'ticket/' + DEP);
    expect(g(r.fx.repo, 'merge-base', depTip, 'HEAD')).toBe(depTip);
    expect((await plan(r.fx.repo)).result.now).toContainEqual(expect.objectContaining({ id: SECOND, stage: role }));
    expect((await wave(r.fx.repo)).result).toContainEqual(expect.objectContaining({ ticket: SECOND, action: 'delegate', role }));
    delegate(await next(r.fx.repo, SECOND), SECOND, role);
    expect(ticket(r.older, PROP)).toMatchObject({ status: 'in_progress', stage: 'spec-writer' });
  }
}, TIMEOUT);

it("PIP-027/S9 A review cannot start in another running ticket's worktree", async () => {
  const r = reviewRepo('review-same-tree', 'spec-review');
  const youngerTip = head(r.younger);
  const old = stateOf(r).older;
  g(r.fx.repo, 'worktree', 'remove', r.younger);
  const refused = await directReview(r.older, 'spec-review');
  expect(refused.code).toBe(1);
  expect(refused.stderr).toContain(PROP + ' has its spec-writer stage running in this tree');
  expect(g(r.older, 'branch', '--show-current')).toBe('ticket/' + PROP);
  expect(g(r.fx.repo, 'rev-parse', 'ticket/' + SECOND)).toBe(youngerTip);
  expect(g(r.older, 'hash-object', ticketPath(PROP))).toBe(old.ticket);
  expect(head(r.older)).toBe(old.tip);
  g(r.fx.repo, 'worktree', 'add', r.younger, 'ticket/' + SECOND);
  noStage(r.younger, SECOND);
  const started = await directReview(r.younger, 'spec-review');
  expect(started.code, started.stderr).toBe(0);
  expect(JSON.parse(started.stdout)).toMatchObject({ ticket: SECOND, stage: 'spec-review' });
  expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'spec-review' });
  expect(stateOf(r).older).toEqual(old);
}, TIMEOUT);
