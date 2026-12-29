// PIP-060: how a clash with the base starts a merge stage, and what recording it takes.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { testEdits, unlistedMergeTests } from '../helpers';
import { stageRecord } from './model-lists-helpers';
import {
  JSON_ARGS, entries, entry, g, hook, invoke, mergeHead, read, ticket, ticketPath, write,
} from './next-waits-fixture';
import {
  BOTH_LINES, DONE, EXPORT, INDEX, LATER, NAMES, ONE, OTHER, PROP, SET_ONE, SET_TWO, TASK,
  accepted, advance, baseOne, branchOne, briefOf, clash, conflictsOf, doneClash, expectMergeStage, groupNames, holds,
  implemented, oneFiles, propClash, propTicket, records, refusal, resolve, reviewed, revision, start, startStage, stashes,
  taskClash, taskTicket, unmerged, type Clash,
} from './merge-stage-fixture';
import { group } from './reviewer-diff-helpers';

const TIMEOUT = 300_000;

/** Every instruction PIP-060/S10 names, in the implementer brief of a merge stage. */
function expectInstructions(brief: string): void {
  const names = groupNames(brief);
  expect(names.indexOf('Merge conflicts')).toBe(names.indexOf('Ticket') + 1);
  const conflicts = conflictsOf(brief);
  expect(conflicts).toContain(ONE);
  expect(conflicts).not.toContain(INDEX);
  for (const saying of [
    /\bonly\b[\s\S]*resolv|resolv[\s\S]*\bonly\b/i, /other work|none of the ticket|not[\s\S]*ticket(?:'s)? work/i,
    /role prompt|whoever|\bowns?\b/i, /intent/i, /both sides/i, /\bstage\b/i, /generated/i, /\bblocked\b/i, /contradict/i,
  ]) expect(conflicts).toMatch(saying);
  expect(group(brief, 'Ticket')).toContain('Ticket body.');
}

function expectStarted(s: Clash, id: string): void {
  expectMergeStage(s, id, [ONE]);
  expect(ticket(s.wt, id)?.questions).toEqual([]);
  expect(read(s.wt, INDEX)).toBe('base\n');
}

it('PIP-060/S10 A clash between stages starts the merge stage', async () => {
  const task = taskClash('merge-s10-next');
  const result = await startStage(task.fx, TASK, 'implementer');
  expect(result.model).toBe('sonnet');
  expectStarted(task, TASK);
  expectInstructions(briefOf(result));

  const prop = propClash('merge-s10-hook');
  const reply = await hook(prop.fx, PROP);
  expect(reply.decision, reply.reason).toBe('allow');
  expect(stageRecord(prop.fx, PROP)).toMatchObject({ stage: 'implementer', model: 'sonnet' });
  expectStarted(prop, PROP);
  expect(reply.prompt).toContain('## Merge conflicts');

  const waved = taskClash('merge-s10-wave');
  const wave = await invoke(waved.fx.repo, ['next', '--start', '--harness', 'claude-code', ...JSON_ARGS]);
  expect(wave.code, wave.stderr || wave.stdout).toBe(0);
  expect(entries(wave)).toEqual([expect.objectContaining({ ticket: TASK, action: 'delegate', role: 'implementer', model: 'sonnet' })]);
  expectStarted(waved, TASK);

  // A saved stash of an earlier stage stays where it is until the ordinary implementer stage.
  const blockedBefore = taskTicket(TASK, { history: [
    { at: '2026-10-28T10:00:00.000Z', role: 'implementer', result: 'blocked', summary: 'Waiting', verdict: null, assumed: [] },
  ] }).replace('questions: []', 'questions: [{ id: Q1, kind: blocker, text: Which way, default: null, cites: [], answer: This way, raised_by: implementer }]');
  const saved = taskClash('merge-s10-stash', { tickets: { [TASK]: blockedBefore } });
  write(saved.wt, 'src/stashed.ts', 'saved work\n');
  g(saved.wt, 'stash', 'push', '-q', '-u', '-m', 'TASK-101 implementer: blocked', '--', 'src/stashed.ts');
  await startStage(saved.fx, TASK, 'implementer');
  expectMergeStage(saved, TASK, [ONE]);
  expect(stashes(saved.wt)).toContain('TASK-101 implementer: blocked');
  expect(existsSync(join(saved.wt, 'src/stashed.ts'))).toBe(false);
  resolve(saved.wt, ONE, BOTH_LINES);
  await accepted(saved.fx, TASK, implemented(TASK));
  await startStage(saved.fx, TASK, 'reviewer');
  await accepted(saved.fx, TASK, reviewed(TASK, 'approve'));
  await startStage(saved.fx, TASK, 'implementer');
  expect(read(saved.wt, 'src/stashed.ts')).toBe('saved work\n');
  expect(stashes(saved.wt)).toBe('');
}, TIMEOUT);

it('PIP-060/S11 A done ticket that clashes gets a merge stage', async () => {
  const s = doneClash('merge-s11');
  const state = () => ({
    main: revision(s.fx.repo), branch: revision(s.wt), ticket: read(s.wt, ticketPath(DONE)),
    status: g(s.wt, 'status', '--porcelain'), mainStatus: g(s.fx.repo, 'status', '--porcelain'), merge: mergeHead(s.wt),
  });
  const before = state();
  const refused = await invoke(s.fx.repo, ['merge', DONE]);
  expect(refused.stdout).toBe(`TASK-103: not merged, merging ticket/TASK-103 conflicts in ${EXPORT}; run spec next TASK-103\n`);
  expect(refused.code).toBe(1);
  expect(state()).toEqual(before);

  await startStage(s.fx, DONE, 'implementer');
  expectMergeStage(s, DONE, [EXPORT]);

  const other = await start(s.fx, LATER);
  expect(other.code, other.stderr || other.stdout).toBe(0);
  expect(entry(other)).toMatchObject({ ticket: LATER, action: 'merge' });

  resolve(s.wt, EXPORT, read(s.fx.repo, EXPORT).replace("join('\\n\\n\\n')", "join('\\n---\\n\\n')"));
  await accepted(s.fx, DONE, implemented(DONE));
  await startStage(s.fx, DONE, 'reviewer');
  expect(await accepted(s.fx, DONE, reviewed(DONE, 'approve'))).toMatchObject({ status: 'done' });
  expect(revision(s.fx.repo)).toBe(s.tip);
  expect(ticket(s.wt, DONE)).toMatchObject({ status: 'done', stage: null });
  const again = await start(s.fx, DONE);
  expect(again.code, again.stderr || again.stdout).toBe(0);
  expect(entry(again)).toMatchObject({ ticket: DONE, action: 'merge' });
}, TIMEOUT);

const KEYS_TEST = 'tests/keys.test.ts';
const OTHER_TEST = 'tests/other.test.ts';
const KEYS = 'src/keys.ts';
const THEME = 'spec/modules/settings/features/SET-003-theme.md';
const PROTECTED = 'tests/SET-002.test.ts';
const INTENT = 'Let the user add and delete the API key of a provider, without ever showing the secret again.';

/** PROP-201 clashing in a spec file, a test and a source file, with main changing files the branch did not. */
function ownersClash(prefix: string) {
  return clash(prefix, {
    id: PROP, tickets: { [PROP]: propTicket() },
    files: { [KEYS]: 'original\n', [NAMES]: 'original\n', [OTHER]: 'original\n', [KEYS_TEST]: 'original\n', [OTHER_TEST]: 'original\n' },
    branch: { [KEYS]: 'ticket\n', [KEYS_TEST]: '// ticket\n', [SET_TWO]: setTwoWith('Ticket intent.') },
    base: {
      [KEYS]: 'base\n', [KEYS_TEST]: '// base\n', [SET_TWO]: setTwoWith('Main intent.'),
      [OTHER]: 'main only\n', [OTHER_TEST]: '// main only\n', [SET_ONE]: setOneEdited(),
    },
  });
}

it('PIP-060/S12 The merge stage may change the conflicting files, whoever owns them', async () => {
  const conflicting = [KEYS, SET_TWO, KEYS_TEST];
  const begin = async (prefix: string) => {
    const s = ownersClash(prefix);
    await startStage(s.fx, PROP, 'implementer');
    expectMergeStage(s, PROP, conflicting);
    resolve(s.wt, KEYS, BOTH_LINES);
    resolve(s.wt, KEYS_TEST, '// ticket\n// base\n');
    resolve(s.wt, SET_TWO, setTwoWith('Ticket and main intent.'));
    write(s.wt, NAMES, 'the two sides together\n');
    return s;
  };

  const s = await begin('merge-s12-allowed');
  expect(await accepted(s.fx, PROP, implemented(PROP))).toMatchObject({ next: 'reviewer' });

  const refused = await begin('merge-s12-other');
  write(refused.wt, OTHER_TEST, '// edited by the stage\n');
  write(refused.wt, THEME, read(refused.wt, SET_ONE).replaceAll('SET-001', 'SET-003'));
  // Neither the ticket file's list nor the report's words allow one more path.
  const listed = read(refused.wt, ticketPath(PROP));
  const more = `${OTHER_TEST}, ${THEME}`;
  write(refused.wt, ticketPath(PROP), listed.replace(/conflicts"?:\s*\[/, `$&${more}, `).replace(/(conflicts"?:)(\n\s*- )/, `$1$2${OTHER_TEST}$2${THEME}$2`));
  expect((records(refused.wt, PROP).at(-1) as { conflicts?: string[] } | undefined)?.conflicts).toEqual(expect.arrayContaining([OTHER_TEST, THEME]));
  const spec = `the implementer never changes spec files; revert ${THEME}`;
  const unlisted = refusal(await advance(refused.fx, PROP, implemented(PROP, `Also resolved ${THEME}`)));
  expect(unlisted.text).toContain(spec);
  expect(unlisted.text).toContain(unlistedMergeTests(OTHER_TEST));
  // A list under testEdits, with a reason, allows the test and never the spec file.
  const edits = testEdits([OTHER_TEST, 'SET-002/S1', 'main moved it'], [THEME, 'SET-002/S1', 'main moved it']);
  const theme = refusal(await advance(refused.fx, PROP, implemented(PROP, `Also resolved ${THEME}\n${edits}`)));
  expect(theme.text).toContain(spec);
  expect(theme.text).not.toContain(OTHER_TEST);
  expect(theme.text).not.toContain(SET_TWO);
  expect(revision(refused.wt)).toBe(refused.head);

  const locked = clash('merge-s12-protected', {
    id: PROP, tickets: { [PROP]: propTicket() }, files: {}, branch: { [PROTECTED]: '// ticket\n' }, base: { [PROTECTED]: '// base\n' },
  });
  await startStage(locked.fx, PROP, 'implementer');
  resolve(locked.wt, PROTECTED, '// ticket\n// base\n');
  expect(refusal(await advance(locked.fx, PROP, implemented(PROP))).text).toContain(PROTECTED);
  expect(revision(locked.wt)).toBe(locked.head);
}, TIMEOUT);

/** SET-002 and SET-001 with one line of their Intent changed, read from the fixture's own text. */
function setTwoWith(intent: string): string {
  const source = read(join(import.meta.dirname, '../../fixtures/chat-mini'), SET_TWO);
  expect(source).toContain(INTENT);
  return source.replace(INTENT, intent);
}
function setOneEdited(): string {
  const source = read(join(import.meta.dirname, '../../fixtures/chat-mini'), SET_ONE);
  const edited = source.replace('## Intent\n', '## Intent\nMain added this line.\n');
  expect(edited).not.toBe(source);
  return edited;
}

it('PIP-060/S13 Recording the resolution commits the merge', async () => {
  for (const [id, s] of [[TASK, taskClash('merge-s13-task')], [PROP, propClash('merge-s13-prop')]] as const) {
    await startStage(s.fx, id, 'implementer');
    resolve(s.wt, ONE, BOTH_LINES);
    write(s.wt, NAMES, 'both names\n');
    expect(s.checkRuns()).toBe(0);
    expect(await accepted(s.fx, id, implemented(id))).toMatchObject({ next: 'reviewer' });
    expect(s.checkRuns()).toBeGreaterThan(0);
    expect(s.testRuns()).toBe(0);
    expect(records(s.wt, id).at(-1)).toMatchObject({ role: 'implementer', result: 'done', reviewRequired: true });
    expect(mergeHead(s.wt)).toBeNull();
    expect(holds(s.wt, s.tip)).toBe(true);
    expect(g(s.wt, 'log', '-1', '--format=%s', 'HEAD^')).toBe(id + ': sync with main');
    expect(g(s.wt, 'log', '-1', '--format=%B', 'HEAD^')).toBe(`${id}: sync with main\n\nSpec-Ticket: ${id}`);
    expect(g(s.wt, 'log', '-1', '--format=%P', 'HEAD^').split(' ')).toEqual([s.head, s.tip]);
    expect(g(s.wt, 'show', 'HEAD^:' + ONE)).toBe(BOTH_LINES.trimEnd());
    expect(g(s.wt, 'show', 'HEAD^:' + NAMES)).toBe('both names');
    expect(g(s.wt, 'show', 'HEAD:' + INDEX)).toContain('Generated by');
    expect(g(s.wt, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n').filter((path) => !path.startsWith('tickets/'))).toEqual([]);
    expect(g(s.wt, 'status', '--porcelain')).toBe('');
  }

  // Lint runs: a lint error in the stage's own ticket refuses the report (PIP-030/R1).
  const linted = taskClash('merge-s13-lint');
  await startStage(linted.fx, TASK, 'implementer');
  resolve(linted.wt, ONE, BOTH_LINES);
  const own = read(linted.wt, ticketPath(TASK));
  write(linted.wt, ticketPath(TASK), own.replace(/^depends_on:.*$/m, 'depends_on: [TASK-404]'));
  expect(read(linted.wt, ticketPath(TASK))).not.toBe(own);
  expect(refusal(await advance(linted.fx, TASK, implemented(TASK))).text).toContain('TASK-404');
  expect(revision(linted.wt)).toBe(linted.head);

  // A done ticket's implementation is finished, so its tests run and must pass.
  const done = doneClash('merge-s13-done');
  await startStage(done.fx, DONE, 'implementer');
  resolve(done.wt, EXPORT, read(done.fx.repo, EXPORT));
  write(done.wt, 'src/fail.mark', 'fail\n');
  expect(refusal(await advance(done.fx, DONE, implemented(DONE))).text).toContain('CNV-003/S1');
  expect(done.testRuns()).toBeGreaterThan(0);
  expect(revision(done.wt)).toBe(done.head);
  g(done.wt, 'clean', '-q', '-f', '--', 'src/fail.mark');
  const runs = done.testRuns();
  expect(await accepted(done.fx, DONE, implemented(DONE))).toMatchObject({ next: 'reviewer' });
  expect(done.testRuns()).toBeGreaterThan(runs);
  expect(holds(done.wt, done.tip)).toBe(true);
}, TIMEOUT);

it('PIP-060/S14 An unfinished resolution is refused', async () => {
  const s = taskClash('merge-s14-unmerged');
  await startStage(s.fx, TASK, 'implementer');
  const unchanged = () => {
    expect(revision(s.wt)).toBe(s.head);
    expect(mergeHead(s.wt)).toBe(s.tip);
    expect(ticket(s.wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  };
  const open = refusal(await advance(s.fx, TASK, implemented(TASK)));
  expect(open.text).toContain(ONE);
  expect(open.attempt).toBe(1);
  expect(unmerged(s.wt)).toEqual([ONE]);
  unchanged();
  g(s.wt, 'add', '--', ONE);
  expect(read(s.wt, ONE)).toContain('<<<<<<< ');
  const marked = refusal(await advance(s.fx, TASK, implemented(TASK)));
  expect(marked.text).toContain(ONE);
  expect(marked.attempt).toBe(2);
  unchanged();

  const aborted = taskClash('merge-s14-aborted');
  await startStage(aborted.fx, TASK, 'implementer');
  g(aborted.wt, 'merge', '--abort');
  const gone = refusal(await advance(aborted.fx, TASK, implemented(TASK)));
  expect(gone.text).toMatch(/\bmain\b/);
  expect(gone.attempt).toBe(1);
  expect(revision(aborted.wt)).toBe(aborted.head);
  expect(ticket(aborted.wt, TASK)).toMatchObject({ status: 'in_progress', stage: 'implementer' });

  const quoted = taskClash('merge-s14-quoted', { files: oneFiles, branch: { ...branchOne, [ONE]: 'ticket\n>>>>>>> quoted\n' }, base: baseOne });
  await startStage(quoted.fx, TASK, 'implementer');
  resolve(quoted.wt, ONE, 'ticket\nbase\n>>>>>>> quoted\n');
  expect(await accepted(quoted.fx, TASK, implemented(TASK))).toMatchObject({ next: 'reviewer' });
}, TIMEOUT);
