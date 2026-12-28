import { join } from 'node:path';
import { expect, it } from 'vitest';
import { asPerson, personEnv } from '../person-terminal-helpers';
import { withRunLimit } from './early-run-fixture';
import {
  APP, DRAFT, FIRST, GENERATED, LIMIT, PLAN, SECOND, branch, finish, g, gitAt, main, project, readMergeTicket,
  scratchTree, ticketTree,
} from './merge-candidate-fixture';
import {
  FOURTH, MISSING, SOURCE, THIRD, batch, batchNotice, eventSteps, expectChain, failureOn, finishWithDependency,
  hasFirst, landed, lines, pair,
} from './merge-batch-helpers';
import { history, overlapTicket } from './overlap-fixture';
import { config, put, quote } from './stage-selection-fixture';

const blocked = 'TASK-102: not merged, TASK-102 is blocked, not done';
const missing = 'TASK-999: not merged, unknown ticket TASK-999';
const dependency = /^TASK-102: not merged, waits for TASK-101\b/;
const testsFailed = (id: string) => new RegExp(`^${id}: not merged, after merging ticket/${id} tests fail \\(${DRAFT}\\); `
  + `ticket/${id} stays unmerged(?:; test output: .+)?; next: implementer$`);

it('WSP-013/S1 Three tickets land after one gate', async () => {
  const f = project({ configure(cfg) { cfg.checkCommands = ['sh check-a.sh', 'sh check-b.sh']; } });
  f.write('check-a.sh', `${f.command('check-a')}\n`);
  f.write('check-b.sh', `${f.command('check-b')}\n`);
  g(f.repo, 'add', '--', 'check-a.sh', 'check-b.sh');
  g(f.repo, 'commit', '-qm', 'Log the two checks');
  const before = main(f);
  const tips = [finish(f), finish(f, SECOND, () => { f.write(PLAN, 'second ticket plan\n'); }),
    finish(f, THIRD, () => { f.write(GENERATED, 'third ticket assets\n'); })];

  const lintHeads: string[] = [];
  const out = await f.spec(['merge', FIRST, SECOND, THIRD], { stderr(s) {
    const ticket = /^\[\d+s\] (TASK-\d+): lint\n$/.exec(s)?.[1];
    if (ticket) lintHeads.push(g(scratchTree(f, ticket, process.pid), 'rev-parse', 'HEAD'));
  } });

  expect(out.code, out.stdout + out.stderr).toBe(0);
  const commits = expectChain(f, before, tips);
  [FIRST, SECOND, THIRD].forEach((id, i) => {
    expect(g(f.repo, 'show', '-s', '--format=%(trailers:only,unfold)', commits[i] ?? '')).toBe(`Spec-Ticket: ${id}`);
  });
  expect(lines(out.stdout)).toEqual([FIRST, SECOND, THIRD].map((id, i) => landed(id, f, commits[i] ?? '')));
  expect(lintHeads, 'lint runs once on the combined candidate').toEqual([main(f)]);
  expect(f.events()).toMatchObject(['check-a', 'check-b', 'tests'].map((label) => ({
    label, head: main(f), app: 'ticket app\n', plan: 'second ticket plan\n', generated: 'third ticket assets\n',
  })));
  const history = await f.spec(['verify-history', '--since', before]);
  expect(history).toEqual({ code: 0, stdout: 'history clean (3 first-parent commits checked on main)\n', stderr: '' });
}, LIMIT);

it('WSP-013/S3 A failing ticket is found by merging one at a time', async () => {
  const f = project({ configure(cfg, { tests }) { cfg.testCommand = failureOn(tests, 'test -f docs/plan.md', DRAFT); } });
  const base = main(f);
  const first = finish(f);
  const second = finish(f, SECOND, () => { f.write(PLAN, 'second ticket plan\n'); });
  const ownTree = ticketTree(f, SECOND);
  const third = finish(f, THIRD, () => { f.write(GENERATED, 'third ticket assets\n'); });

  const out = await batch(f, FIRST, SECOND, THIRD);

  expect.soft(lines(out.stderr)).toContain(batchNotice([FIRST, SECOND, THIRD], 'tests'));
  expect(out.code).toBe(1);
  const [firstMerge, thirdMerge] = expectChain(f, base, [first, third]);
  expect(lines(out.stdout)).toEqual([landed(FIRST, f, 'main^1'), expect.stringMatching(testsFailed(SECOND)), landed(THIRD, f, 'main')]);
  const runs = f.events();
  expect(runs[0]).toMatchObject({ app: 'ticket app\n', plan: 'second ticket plan\n', generated: 'third ticket assets\n', main: base });
  const fallback = runs.slice(runs.findIndex(({ head }) => head === firstMerge));
  expect(fallback).toMatchObject([
    { head: firstMerge, filter: '', plan: null, generated: null, main: base },
    { filter: '', plan: 'second ticket plan\n', generated: null, main: firstMerge },
    { head: fallback[1]?.head, filter: expect.stringContaining(DRAFT) as string, plan: 'second ticket plan\n', main: firstMerge },
    { head: thirdMerge, filter: '', plan: null, generated: 'third ticket assets\n', main: firstMerge },
  ]);
  expect(readMergeTicket(f.repo, SECOND, ownTree)).toMatchObject({ status: 'open', stage: null, questions: [] });
  expect(readMergeTicket(f.repo, SECOND, ownTree).history.at(-1)).toMatchObject({
    result: 'reopened', role: 'implementer', mergeFailures: [DRAFT],
  });
  expect(g(f.repo, 'merge-base', branch(SECOND), second)).toBe(second);
  for (const id of [FIRST, THIRD]) expect(readMergeTicket(f.repo, id).history.map(({ result }) => result)).not.toContain('reopened');
}, LIMIT);

it('WSP-013/S4 Tickets that break lint only together', async () => {
  const left = 'TASK-901';
  const right = 'TASK-902';
  const f = project({ setup(root) {
    put(root, `tickets/${left}.md`, overlapTicket(left));
    put(root, `tickets/${right}.md`, overlapTicket(right));
  } });
  const first = finish(f, FIRST, () => { f.write(`tickets/${left}.md`, overlapTicket(left, { dependsOn: [right] })); });
  finish(f, SECOND, () => { f.write(`tickets/${right}.md`, overlapTicket(right, { dependsOn: [left] })); });

  const out = await batch(f, FIRST, SECOND);

  expect.soft(lines(out.stderr)).toContain(batchNotice([FIRST, SECOND], 'lint'));
  expect(out.code).toBe(1);
  expect(lines(out.stdout)).toEqual([landed(FIRST, f, 'main'),
    'TASK-102: not merged, after merging ticket/TASK-102 the spec has lint errors; ticket/TASK-102 stays unmerged']);
  expect(f.events()).toMatchObject([{ label: 'tests', head: main(f) }]);
  expect(g(f.repo, 'rev-parse', 'main^2')).toBe(first);
}, LIMIT);

it('WSP-013/S5 A batch run without results decides nothing', async () => {
  const { f, tips, base } = pair();
  f.state('action-1.sh', `if ${hasFirst} && test -f ${PLAN}; then touch ${quote(join(f.scratch, 'hold-1'))}; fi\n`);

  const out = await withRunLimit('6000', () => batch(f, FIRST, SECOND));

  expect.soft(lines(out.stderr)).toContain(batchNotice([FIRST, SECOND], 'tests'));
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const [firstMerge, secondMerge] = expectChain(f, base, tips);
  expect(f.events()).toMatchObject([
    { label: 'tests', app: 'ticket app\n', plan: 'second ticket plan\n', filter: '', main: base },
    { label: 'tests', head: firstMerge, filter: '', main: base },
    { label: 'tests', head: secondMerge, filter: '', main: firstMerge },
  ]);
  for (const id of [FIRST, SECOND]) expect(readMergeTicket(f.repo, id).history.map(({ result }) => result)).not.toContain('reopened');
}, LIMIT);

it('WSP-013/S7 A refused ticket does not split the batch', async () => {
  for (const machinery of [false, true]) {
    const f = project({ setup(root) {
      put(root, `tickets/${SECOND}.md`, overlapTicket(SECOND, { status: 'blocked', blocked: true }));
      if (machinery) put(root, `tickets/${FOURTH}.md`, overlapTicket(FOURTH));
    } });
    const base = main(f);
    const first = finish(f);
    const third = finish(f, THIRD, () => { f.write(PLAN, 'third ticket plan\n'); });
    const ids = [FIRST, SECOND, MISSING];
    const refusals = [blocked, missing];
    if (machinery) {
      finish(f, FOURTH, () => { f.write('AGENTS.md', '# Changed repository instructions\n'); });
      ids.push(FOURTH);
      refusals.push('TASK-104: not merged, TASK-104 changes spec\'s machinery (AGENTS.md); ask the person to run .spec/bin/spec merge TASK-104 from their own terminal');
    }
    ids.push(THIRD);

    const out = await f.spec(['merge', ...ids], { env: { ...personEnv(), CLAUDECODE: '1' } });

    expect(out.code).toBe(1);
    expect(lines(out.stdout)).toEqual([landed(FIRST, f, 'main^1'), ...refusals, landed(THIRD, f, 'main')]);
    expectChain(f, base, [first, third]);
    if (machinery) expect(gitAt(f.repo, 'merge-base', '--is-ancestor', branch(FOURTH), 'main').status).toBe(1);
    expect.soft(f.events()).toMatchObject([{ label: 'tests', head: main(f), app: 'ticket app\n', plan: 'third ticket plan\n' }]);
    if (machinery) {
      for (const { head } of f.events()) {
        expect(gitAt(f.repo, 'merge-base', '--is-ancestor', branch(FOURTH), head).status).toBe(1);
        expect(gitAt(f.repo, 'cat-file', '-e', `${head}:AGENTS.md`).status).not.toBe(0);
      }
    }
  }
}, LIMIT);

it('WSP-013/S19 After a failed batch, a dependent ticket still waits', async () => {
  const f = project({ configure(cfg, { tests }) { cfg.testCommand = failureOn(tests, hasFirst, DRAFT); } });
  const base = main(f);
  finish(f);
  finishWithDependency(f);

  const out = await batch(f, FIRST, SECOND);

  expect.soft(lines(out.stderr)).toContain(batchNotice([FIRST, SECOND], 'tests'));
  expect(out.code).toBe(1);
  expect(lines(out.stdout)).toEqual([expect.stringMatching(testsFailed(FIRST)), expect.stringMatching(dependency)]);
  const runs = f.events();
  expect(runs[0]).toMatchObject({ app: 'ticket app\n', plan: 'second ticket plan\n', filter: '' });
  expect(runs.filter(({ plan }) => plan === null)).toMatchObject([
    { label: 'tests', main: base, app: 'ticket app\n', filter: '' },
    { label: 'tests', main: base, app: 'ticket app\n', filter: expect.stringContaining(DRAFT) as string },
  ]);
  expect(runs).toHaveLength(4); // The batch's and its rerun, then the first ticket's and its rerun: none for the second.
  expect(main(f)).toBe(base);
  expect(readMergeTicket(f.repo, SECOND).status).toBe('done');
}, LIMIT);

it('WSP-013/S20 A ticket named twice lands once', async () => {
  const f = project();
  const base = main(f);
  const tip = finish(f);

  const out = await batch(f, FIRST, FIRST);

  expect(out.code).toBe(1);
  expect(lines(out.stdout)).toEqual([landed(FIRST, f, 'main'), 'TASK-101: not merged, ticket/TASK-101 is already merged into main']);
  expectChain(f, base, [tip]);
  expect(f.events()).toMatchObject([{ label: 'tests', head: main(f) }]);
}, LIMIT);

it('WSP-013/S21 A conflict with an earlier ticket ends the batch', async () => {
  const f = project({ setup(root) { put(root, `tickets/${FOURTH}.md`, overlapTicket(FOURTH)); } });
  const base = main(f);
  const done = (id: string, file: string, contents: string) => finish(f, id, () => {
    f.write(`tickets/${id}.md`, overlapTicket(id, { status: 'done', history: history(id, 'implementer', 'reviewer') }));
    f.write(file, contents);
  });
  const first = done(FIRST, SOURCE, 'first export\n');
  const second = done(SECOND, PLAN, 'second plan\n');
  done(THIRD, SOURCE, 'third export\n');
  const fourth = done(FOURTH, APP, 'fourth app\n');

  const out = await batch(f, FIRST, SECOND, THIRD, FOURTH);

  expect(out.code).toBe(1);
  const [, secondMerge] = expectChain(f, base, [first, second, fourth]);
  expect(lines(out.stdout)).toEqual([landed(FIRST, f, 'main^1^1'), landed(SECOND, f, 'main^1'),
    'TASK-103: not merged, merging ticket/TASK-103 conflicts in src/export.ts; run spec next TASK-103', landed(FOURTH, f, 'main')]);
  expect(f.events()).toMatchObject([
    { head: secondMerge, main: base, plan: 'second plan\n', app: 'base app\n' },
    { head: main(f), main: secondMerge, plan: 'second plan\n', app: 'fourth app\n' },
  ]);
}, LIMIT);

it('WSP-013/S21 A ticket that cannot be prepared leaves nothing in the tested tree', async () => {
  const report = '{"testResults":[{"assertionResults":[{"title":"needs the helper","status":"failed"}]}]}';
  const f = project({ configure(cfg, { tests }) {
    // Only a conflict in a generated file runs this rebuild: here, the second ticket on top of the first.
    cfg.generated = { globs: ['src/generated/**'], command: 'exit 1' };
    cfg.testCommand = `${tests} && test -f src/helper.ts || { printf '%s' '${report}' > "{report}"; exit 1; }`;
  } });
  const base = main(f);
  finish(f, FIRST, () => { f.write(APP, 'ticket app\n'); f.write(GENERATED, 'one\n'); });
  const second = finish(f, SECOND, () => { f.write('src/helper.ts', 'helper\n'); f.write(GENERATED, 'two\n'); });

  const out = await batch(f, FIRST, SECOND);

  // The first ticket fails without the second's helper, so it must not land on a run that saw the helper.
  expect(lines(out.stdout)).toEqual([
    expect.stringContaining('TASK-101: not merged, after merging ticket/TASK-101 tests fail (needs the helper)'),
    landed(SECOND, f, 'main'),
  ]);
  expectChain(f, base, [second]);
}, LIMIT);

it('WSP-013/S22 An earlier ticket in the batch meets a dependency', async () => {
  const f = project();
  const base = main(f);
  const tips = [finish(f), finishWithDependency(f)];

  const out = await f.spec(['merge', FIRST, SECOND, '--format', 'json']);

  expect(out.code, out.stdout + out.stderr).toBe(0);
  expectChain(f, base, tips);
  expect(JSON.parse(out.stdout)).toMatchObject([
    { ok: true, ticket: FIRST, commit: g(f.repo, 'rev-parse', '--short', 'main^1') },
    { ok: true, ticket: SECOND, commit: g(f.repo, 'rev-parse', '--short', 'main') },
  ]);
  expect(f.events()).toMatchObject([{ label: 'tests', head: main(f), app: 'ticket app\n', plan: 'second ticket plan\n' }]);
}, LIMIT);

it('WSP-013/S24 A config change is in force for the next ticket', async () => {
  const f = project();
  const base = main(f);
  const first = finish(f, FIRST, () => {
    f.write('new-check.sh', f.command('new-check') + '\n');
    config(f.root, (cfg) => { cfg.checkCommands = ['sh new-check.sh']; });
  });
  const second = finish(f, SECOND, () => { f.write(PLAN, 'second ticket plan\n'); });

  const out = await asPerson(() => f.spec(['merge', FIRST, SECOND], { env: personEnv() }));

  expect(out.code, out.stdout + out.stderr).toBe(0);
  const [firstMerge, secondMerge] = expectChain(f, base, [first, second]);
  expect(f.events()).toMatchObject([
    { label: 'tests', head: firstMerge, main: base },
    { label: 'new-check', head: secondMerge, main: firstMerge },
    { label: 'tests', head: secondMerge, main: firstMerge },
  ]);
}, LIMIT);

it('WSP-013/S25 With afterMerge set, tickets merge one at a time', async () => {
  const f = project({ configure(cfg) { cfg.afterMerge = 'sh after.sh'; } });
  f.write('after.sh', `${f.command('after')}\n`);
  g(f.repo, 'add', '--', 'after.sh');
  g(f.repo, 'commit', '-qm', 'Configure afterMerge logging');
  const before = main(f);
  const tips = [finish(f), finish(f, SECOND, () => { f.write(PLAN, 'second ticket plan\n'); })];

  const out = await batch(f, FIRST, SECOND);

  expect(out.code, out.stdout + out.stderr).toBe(0);
  const [firstMerge, secondMerge] = expectChain(f, before, tips);
  expect(eventSteps(f)).toEqual(['tests', 'after', 'tests', 'after']);
  expect(f.events()).toMatchObject([
    { head: firstMerge, main: before }, { head: firstMerge, main: firstMerge },
    { head: secondMerge, main: firstMerge }, { head: secondMerge, main: secondMerge },
  ]);
}, LIMIT);
