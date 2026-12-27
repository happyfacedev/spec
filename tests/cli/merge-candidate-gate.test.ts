import { existsSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { expect, it } from 'vitest';
import type { Finding } from '../../src/core/findings';
import { cli, config, quote } from './stage-selection-fixture';
import { report } from '../helpers';
import { asPerson } from '../person-terminal-helpers';
import { writeLocalConfig } from './config-set-helpers';
import { DART_PARTIAL, withRunLimit } from './early-run-fixture';
import { protocol } from './protocol-check-fixture';
import {
  APP, DRAFT, FIRST, GENERATED, LIMIT, SECOND, at, branch, checkout, finish, g, gitAt, interceptGit,
  main, merge, noCandidate, otherCommit, project, publishing, read, readMergeTicket, reject, scratchRef, scratchTree,
  startCli, ticketTree, until,
} from './merge-candidate-fixture';

const after = 'after-merge';
const steps = (output: string) => output.split('\n').flatMap((line) => {
  const match = /^\[(\d+)s\] TASK-101: (lint|check: .*|tests)$/.exec(line);
  return match ? [{ seconds: Number(match[1]), step: match[2] }] : [];
});
const assertGate = (output: string, names: string[]) => { expect(steps(output).map((step) => step.step)).toEqual(names); };
const remember = (output: string) => output.match(/after merging ticket\/TASK-101 tests fail/);

const signOffLayouts = [
  ['shared footer paragraph', ''],
  ['separate attribution paragraph', '\n'],
] as const;

async function mergeWithHookSignOff(separator: string) {
  const f = project({ configure(cfg) { cfg.checkCommands = ['sh check.sh']; } });
  f.write('check.sh', f.command('check') + '\n');
  g(f.repo, 'add', '--', 'check.sh');
  g(f.repo, 'commit', '-qm', 'Configure checks');
  const ticket = finish(f);
  const base = otherCommit(f, 'base only\n');
  const message = join(f.scratch, 'signed-message');
  const signOff = separator + 'Signed-off-by: Alice\n';
  g(f.repo, 'config', 'core.hooksPath', f.scratch);
  writeFileSync(join(f.scratch, 'commit-msg'),
    `#!/bin/sh\nset -e\nprintf '%s' ${quote(signOff)} >> "$1"\ncp "$1" ${quote(message)}\n`, { mode: 0o755 });

  const out = await merge(f);

  expect(existsSync(message), 'the candidate commit-message hook ran').toBe(true);
  expect(readFileSync(message, 'utf8')).toContain(`Spec-Ticket: ${FIRST}\n${signOff}`);
  return { f, out, base, ticket };
}

it.each(signOffLayouts)('INS-026/S7 A merge candidate\'s one-trailer check covers its whole selected footer (%s)', async (_layout, separator) => {
  const { out } = await mergeWithHookSignOff(separator);

  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(out.stdout).toBe(`${FIRST}: not merged, git could not commit the merge\n`);
}, LIMIT);

it.each(signOffLayouts)('WSP-011/S27 An extra merge candidate trailer stops the gate (%s)', async (_layout, separator) => {
  const { f, out, base, ticket } = await mergeWithHookSignOff(separator);

  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(steps(out.stderr)).toEqual([]);
  expect.soft(f.events()).toEqual([]);
  expect.soft(main(f)).toBe(base);
  expect.soft(g(f.repo, 'rev-parse', branch())).toBe(ticket);
  noCandidate(f);
}, LIMIT);

it('WSP-011/S1 Only the tested commit lands', async () => {
  const f = project({ configure(cfg) {
    cfg.checkCommands = ['sh check-a.sh', protocol('sh check-p.sh', ['locks/**']),
      { command: 'sh check-i.sh', stages: 'intent', protocolGlobs: ['locks/**'] }, 'sh check-b.sh'];
  } });
  f.write('check-a.sh', `${f.command('check-a')}\n`);
  f.write('check-p.sh', `${f.command('check-p')}\n`);
  f.write('check-i.sh', `${f.command('check-i')}\n`);
  f.write('check-b.sh', `${f.command('check-b')}\n`);
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Configure checks');
  const syncTree = join(f.trees(), SECOND);
  g(f.repo, 'worktree', 'add', '-qb', branch(SECOND), syncTree);
  const t = finish(f, FIRST, () => {
    f.write(APP, 'ticket app\n');
    f.write('locks/x', 'ticket lock\n');
  });
  const b = otherCommit(f, 'base only\n');
  f.state('hold-4');
  let stderr = '';
  const running = f.spec(['merge', FIRST, '--format', 'json'], { stderr: (s) => { stderr += s; } });
  let candidate: string | undefined;
  try {
    const test = await until(() => f.events().find(({ label }) => label === 'tests'), running,
      'the merge accepted the base protocol config and reached the full tests');
    candidate = test.head;
    expect(test.parents).toBe(`${b} ${t}`);
    expect(test.trailers).toEqual([`Spec-Ticket: ${FIRST}`]);
    expect(test.cwd).toBe(scratchTree(f, FIRST, process.pid));
    expect(g(f.repo, 'rev-parse', scratchRef(FIRST, process.pid))).toBe(candidate);
    expect(f.events()).toMatchObject(['check-a', 'check-p', 'check-b', 'tests'].map((label) => ({
      label, cwd: test.cwd, head: candidate, main: b, app: 'ticket app\n', baseApp: 'base app\n', pin: 'base only\n',
    })));
    expect(f.events()[1]?.checkBase).toBe(b);
    expect(read(test.cwd, 'locks/x')).toBe('ticket lock\n');
    assertGate(stderr, ['lint', 'check: sh check-a.sh', 'check: sh check-p.sh', 'check: sh check-b.sh', 'tests']);
    expect(main(f)).toBe(b);
    expect(checkout(f)).toBe(b);
    expect(read(f.root, APP)).toBe('base app\n');
    const sync = await f.spec(['ticket', 'start', SECOND, 'implementer'], { cwd: syncTree, specRoot: join(syncTree, 'spec') });
    expect(sync.code, sync.stdout + sync.stderr).toBe(0);
    expect(g(syncTree, 'rev-parse', 'HEAD^2')).toBe(b);
    expect(read(syncTree, APP)).toBe('base app\n');
  } finally {
    rmSync(join(f.scratch, 'hold-4'), { force: true });
    await running;
  }
  const out = await running;
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(main(f)).toBe(candidate);
  expect(checkout(f)).toBe(candidate);
  expect(read(f.root, APP)).toBe('ticket app\n');
  expect(JSON.parse(out.stdout)).toEqual([{ ok: true, ticket: FIRST, commit: g(f.repo, 'rev-parse', '--short', 'HEAD'), rebuilt: false }]);
  const history = await f.spec(['verify-history', '--since', b]);
  expect(history.code, history.stdout + history.stderr).toBe(0);
  noCandidate(f);
}, LIMIT);

it('WSP-011/R2 Merge gates a matching tree again even after successful stage checks', async () => {
  const f = project({ configure(cfg) { cfg.checkCommands = [{ command: 'sh check.sh', stages: 'all' }]; cfg.reviewRiskGlobs = [APP]; } });
  f.write('check.sh', `${f.command('check')}\n`);
  g(f.repo, 'add', '--', 'check.sh');
  g(f.repo, 'commit', '-qm', 'Configure checks');
  const spec = (message: string, ...args: string[]) => cli(f.root, join(f.root, 'spec'), message, args);
  for (const role of ['implementer', 'reviewer']) {
    const message = report(`role: ${role}\nticket: ${FIRST}\nresult: done\nsummary: Verified stage`
      + (role === 'reviewer' ? '\nverdict: approve' : ''));
    const started = await spec('', 'ticket', 'start', FIRST, role);
    // A change to a reviewRiskGlobs path sends the implementer's work to the reviewer (PIP-043/R1).
    if (role === 'implementer') f.write(APP, 'ticket app\n');
    for (const out of [
      started,
      await spec(message, 'check-report', role, FIRST),
      await spec(message, 'ticket', 'advance', FIRST),
    ]) expect(out.code, out.stdout + out.stderr).toBe(0);
  }
  const reviewedTree = g(f.repo, 'rev-parse', 'HEAD^{tree}');
  expect(f.events().map((event) => event.label)).toEqual(['check', 'tests']);
  g(f.repo, 'switch', '-q', 'main');

  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(g(f.repo, 'rev-parse', 'HEAD^{tree}')).toBe(reviewedTree);
  const events = f.events();
  expect(events.map((event) => event.label)).toEqual(['check', 'tests', 'check', 'tests']);
  for (const event of events.slice(2)) expect(event.head).toBe(main(f));
}, LIMIT);

it('LNT-014/S5 A ticket file not named after its ticket (renamed on a ticket branch)', async () => {
  const f = project();
  const id = 'TASK-003';
  const baseFile = 'tickets/old-ticket.md';
  const renamed = `tickets/${id}.md`;
  const text = read(f.root, `tickets/${SECOND}.md`).replace(`id: ${SECOND}`, `id: ${id}`);
  f.write(baseFile, text);
  g(f.repo, 'add', '--', baseFile);
  g(f.repo, 'commit', '-qm', 'Commit a misnamed ticket on main');

  const lint = await f.spec(['lint', '--format', 'json']);
  expect(lint.code, lint.stdout + lint.stderr).toBe(1);
  const baseFindings = (JSON.parse(lint.stdout) as { findings: Finding[] }).findings;
  expect(baseFindings).toContainEqual(expect.objectContaining({
    rule: 'L020', file: baseFile, id, message: `ticket file old-ticket.md is not named ${id}.md`,
  }));

  finish(f, FIRST, () => { g(f.repo, 'mv', '--', baseFile, renamed); });
  const tree = ticketTree(f);
  expect(existsSync(join(tree, baseFile))).toBe(false);
  expect(read(tree, renamed)).toBe(text);

  const checked = await f.spec(['lint', '--format', 'json'], { cwd: tree, specRoot: join(tree, 'spec') });
  const { findings } = JSON.parse(checked.stdout) as { findings: Finding[] };
  expect.soft(findings.filter((f) => f.id === id && (f.rule === 'L003' || f.rule === 'L020'))).toEqual([]);

  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(f.events().map((event) => event.label)).toEqual(['tests']);
  expect(existsSync(join(f.root, baseFile))).toBe(false);
  expect(read(f.root, renamed)).toBe(text);
}, LIMIT);

it('LNT-014/S18 An untracked base ticket does not affect worktree or merge lint', async () => {
  const f = project();
  finish(f);
  const tree = ticketTree(f);
  const lint = () => f.spec(['lint', '--format', 'json'], { cwd: tree, specRoot: join(tree, 'spec') });
  const clean = await lint();
  expect(clean.code, clean.stdout + clean.stderr).toBe(0);

  const draft = 'tickets/TASK-900.md';
  const text = read(f.root, 'tickets/TASK-102.md')
    .replace('id: TASK-102', 'id: TASK-900')
    .replace('history: []', 'history: []\ndepends_on: [TASK-999]');
  f.write(draft, text);
  expect(g(f.repo, 'status', '--short', '--', draft)).toBe(`?? ${draft}`);
  const checked = await lint();
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  const { findings } = JSON.parse(checked.stdout) as { findings: { file: string }[] };
  expect.soft(findings.filter((finding) => finding.file === draft)).toEqual([]);

  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(f.events().map((event) => event.label)).toEqual(['tests']);
  expect(g(f.repo, 'status', '--short', '--', draft)).toBe(`?? ${draft}`);
  expect(read(f.root, draft)).toBe(text);
}, LIMIT);

it('WSP-011/S2 A ticket cannot remove a configured command from its own gate', async () => {
  const f = project({ configure(cfg) { cfg.checkCommands = ['sh check-a.sh', 'sh check-b.sh']; } });
  f.write('check-a.sh', 'exit 0\n');
  f.write('check-b.sh', f.command('check-b') + '\n');
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Passing checks');
  finish(f, FIRST, () => {
    config(f.root, (cfg) => { delete cfg.checkCommands; });
    f.write('check-a.sh', 'printf "check broke\\n"\nexit 1\n');
  });
  const b = main(f);
  reject(f, await asPerson(() => merge(f)), 'check failed: sh check-a.sh (check broke); ticket/TASK-101 stays unmerged', b);
  expect(f.events()).toEqual([]);
  expect(g(f.repo, 'reflog', 'show', '--format=%gs', 'main')).not.toContain('Merge ticket/');
}, LIMIT);

it('WSP-011/R2 An all-stage merge check sees the attempt base and the candidate', async () => {
  const cmd = 'test "$SPEC_CHECK_BASE" = "$(git rev-parse HEAD^1)" && test "$SPEC_CHECK_BASE" != "$(git rev-parse HEAD)"';
  const f = project({ configure(cfg) { cfg.checkCommands = [{ command: cmd, stages: 'all' }]; } });
  finish(f, FIRST, () => { f.write(APP, 'candidate content\n'); });
  const base = main(f);
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(main(f)).not.toBe(base);
  expect(read(f.root, APP)).toBe('candidate content\n');
}, LIMIT);

it('WSP-011/S3 A failed or interrupted gate leaves no candidate behind', async () => {
  for (const mode of ['named', 'partial', 'interrupt', 'rebuild', 'lint'] as const) {
    const f = project({
      configure(cfg) {
        cfg.checkCommands = ['touch local-gate-output'];
        if (mode === 'rebuild') cfg.generated = { globs: ['src/generated/**'], command: 'echo broken rebuild; exit 1' };
      },
    });
    if (mode === 'rebuild') {
      f.write(GENERATED, 'original\n');
      g(f.repo, 'add', '-A');
      g(f.repo, 'commit', '-qm', 'Original assets');
    }
    finish(f, FIRST, () => {
      f.write(APP, 'ticket app\n');
      if (mode === 'lint') {
        const feature = 'spec/modules/conversation/features/CNV-001-send-a-message.md';
        f.write(feature, read(f.root, feature).replace(/\n---\n/, '\nrequires: [BET-001]\n---\n'));
      }
      if (mode === 'rebuild') f.write(GENERATED, 'ticket assets\n');
    });
    if (mode === 'rebuild') {
      f.write(GENERATED, 'base assets\n');
      g(f.repo, 'add', '-A');
      g(f.repo, 'commit', '-qm', 'Base assets');
    }
    const b = main(f);
    const tree = ticketTree(f);
    const original = readMergeTicket(f.repo, FIRST, tree);
    if (mode === 'interrupt') {
      f.state('hold-1');
      const running = startCli(f, ['merge', FIRST]);
      try {
        const test = await until(() => f.events()[0], running.done, 'the interrupted test had started');
        expect(test.cwd).not.toBe(f.root);
        expect(existsSync(join(test.cwd, 'local-gate-output'))).toBe(true);
        expect(main(f)).toBe(b);
        expect(running.child.kill('SIGTERM')).toBe(true);
        const out = await running.done;
        expect(out.code).not.toBe(0);
        expect(out.stdout).not.toMatch(/^TASK-101: merged/m);
      } finally {
        rmSync(join(f.scratch, 'hold-1'), { force: true });
      }
    } else {
      if (mode === 'named') {
        f.state('result-1', DRAFT);
        f.state('result-2', DRAFT);
      }
      if (mode === 'partial') {
        f.state('report-1', DART_PARTIAL);
        f.state('result-1', 'unnamed');
        f.state('result-2', DRAFT);
      }
      const out = await merge(f);
      expect(out.code, out.stdout + out.stderr).toBe(1);
      if (mode === 'named' || mode === 'partial') {
        expect(remember(out.stdout)).not.toBeNull();
        expect(f.events().map((e) => e.label)).toEqual(mode === 'named' ? ['tests', 'tests'] : ['tests']);
        expect(f.events().every((e) => e.main === b)).toBe(true);
        if (mode === 'partial') expect(out.stdout).not.toContain('next: implementer');
      }
      if (mode === 'lint') expect(out.stdout).toContain('the spec has lint errors');
      if (mode === 'rebuild') expect(out.stdout).toContain('the generated files do not rebuild: broken rebuild');
      if (mode === 'lint' || mode === 'rebuild') expect(f.events()).toEqual([]);
    }
    expect(main(f)).toBe(b);
    expect(existsSync(tree)).toBe(true);
    expect(existsSync(f.lock)).toBe(false);
    noCandidate(f);
    const live = readMergeTicket(f.repo, FIRST, tree);
    if (mode === 'named') {
      expect(live.status).toBe('open');
      expect(live.history.at(-1)).toMatchObject({ role: 'implementer', result: 'reopened', mergeFailures: [DRAFT] });
    } else expect(live).toEqual(original);
  }
}, LIMIT);

it('WSP-011/S4 A base advance at publication gets one fresh gate', async () => {
  const f = project({ configure(cfg) { cfg.checkCommands = ['sh check-a.sh']; cfg.flakyRerun = false; } });
  f.write('check-a.sh', f.command('check-old') + '\n');
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Original check');
  const b = main(f);
  const t = finish(f);
  let newer: string | undefined;
  let calls = 0;
  let removes = 0;
  writeLocalConfig(f.repo, { maxWorkers: 2 });
  const newTest = f.tests.replace(' tests ', ' tests-new ');
  interceptGit(({ args, options }) => {
    if (args.includes('worktree') && args.includes('remove') && args.some((a) => a.includes('.spec-merge-'))) removes++;
    if (!publishing(args) || !at(options, f.repo) || ++calls !== 1) return;
    writeLocalConfig(f.repo, { maxWorkers: 3 });
    config(f.root, (cfg) => {
      cfg.checkCommands = ['sh check-new.sh'];
      cfg.testCommand = newTest;
      cfg.flakyRerun = true;
    });
    f.state('result-4', DRAFT);
    f.state('report-5', JSON.stringify({ testResults: [{ assertionResults: [{ title: DRAFT, status: 'passed' }] }] }));
    f.write('check-new.sh', f.command('check-new') + '\n');
    f.write('base-change.md', 'other work\n');
    g(f.repo, 'add', '-A');
    g(f.repo, 'commit', '-qm', 'New gate on main');
    newer = main(f);
    // Let the real fast-forward fail against this now-divergent base.
    return undefined;
  });
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  expect(calls).toBe(2);
  expect(removes).toBe(2);
  expect(newer).not.toBe(b);
  const events = f.events();
  expect(events).toMatchObject([
    { label: 'check-old', parents: `${b} ${t}`, main: b },
    { label: 'tests', main: b, app: 'ticket app\n', workers: '2' },
    { label: 'check-new', parents: `${newer} ${t}`, main: newer, pin: 'other work\n' },
    { label: 'tests-new', main: newer, pin: 'other work\n', app: 'ticket app\n', workers: '2' },
    { label: 'tests-new', main: newer, pin: 'other work\n', app: 'ticket app\n', workers: '2' },
  ]);
  expect(events[1]?.head).not.toBe(events[3]?.head);
  expect(events[4]?.head).toBe(events[3]?.head);
  expect(out.stderr).toContain(`flaky: ${DRAFT} failed, then passed on the rerun`);
  expect(main(f)).toBe(events[3]?.head);
  expect(gitAt(f.repo, 'merge-base', '--is-ancestor', events[1]?.head ?? '', 'main').status).toBe(1);
  assertGate(out.stderr, ['lint', 'check: sh check-a.sh', 'tests', 'lint', 'check: sh check-new.sh', 'tests', 'tests']);
  noCandidate(f);
}, LIMIT);

it('WSP-011/S5 A second base advance requiring a fresh gate refuses the merge', async () => {
  const f = project();
  const b = main(f);
  finish(f);
  for (const n of [1, 2]) f.state(`action-${n}.sh`,
    `set -e\nprintf '%s\\n' ${n} > "$1/base-change.md"\n`
    + `git -C "$1" add base-change.md\ngit -C "$1" commit -qm 'other commit ${n}'\n`);
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout).toBe('TASK-101: not merged, main moved while testing; run spec merge TASK-101 again\n');
  const events = f.events();
  expect(events).toHaveLength(2);
  expect(events[0]?.main).toBe(b);
  expect(events[1]?.main).toBe(g(f.repo, 'rev-parse', 'main^'));
  expect(g(f.repo, 'log', '--first-parent', '--format=%s', `${b}..main`)).toBe('other commit 2\nother commit 1');
  for (const event of events) expect(gitAt(f.repo, 'merge-base', '--is-ancestor', event.head, 'main').status).toBe(1);
  noCandidate(f);
}, LIMIT);

it('WSP-011/S6 Passing tests do not give permission to overwrite a new edit', async () => {
  for (const path of [APP, GENERATED]) {
    const f = project({ configure(cfg, state) {
      cfg.generated = { globs: ['src/generated/**'] };
      cfg.afterMerge = `touch ${quote(join(state.scratch, after))}; echo overwrite > ${GENERATED}`;
    } });
    finish(f);
    const b = main(f);
    f.state('action-1.sh', `mkdir -p "$1/${dirname(path)}"\nprintf 'my edit\\n' > "$1/${path}"\n`
      + (path === APP ? `git -C "$1" add -- ${path}\n` : ''));
    reject(f, await merge(f), 'main has uncommitted changes: ' + path, b);
    expect(f.events()).toMatchObject([{ label: 'tests', main: b }]);
    expect(read(f.root, path)).toBe('my edit\n');
    expect(g(f.repo, 'status', '--porcelain', '--untracked-files=all', '--', path)).toBe(`${path === APP ? 'M ' : '??'} ${path}`);
    if (path === APP) expect(g(f.repo, 'show', ':' + APP)).toBe('my edit');
    expect(existsSync(join(f.scratch, after))).toBe(false);
  }
}, LIMIT);

it('WSP-011/S7 Worktree setup and checks use the temporary project root', async () => {
  for (const mode of ['absolute', 'relative', 'symlink', 'configured', 'failed', 'timeout'] as const) {
    const f = project({ nested: 'apps/my app', configure(cfg, state) {
      const probe = state.tests.split(' tests ')[0];
      cfg.worktreeSetup = mode === 'failed' ? 'echo setup broke; exit 1'
        : `ln -s "$SPEC_MAIN_ROOT/node_modules" node_modules && touch setup.local && ${probe} setup`;
      cfg.checkCommands = [`${probe} check`];
      cfg.mergeTestTimeout = 1200;
      if (mode === 'timeout') cfg.testCommand = state.tests + '; echo ready; exec sleep 30';
      if (mode === 'configured') cfg.worktrees = 'scratch/trees';
    } });
    finish(f, FIRST, () => {
      f.write(APP, 'ticket app\n');
      config(f.root, (cfg) => { cfg.mergeTestTimeout = 60; });
    });
    const b = main(f);
    f.write('node_modules/dependency.txt', 'original dependency\n');
    const setupRecord = '.git/spec/setup/TASK-101.txt';
    const record = join(f.repo, setupRecord);
    const ticketWorktree = mode === 'failed' ? undefined : ticketTree(f);
    if (ticketWorktree !== undefined) f.write(relative(f.root, record), 'existing ticket setup\n');
    const alias = join(f.scratch, 'project-link');
    symlinkSync(f.root, alias);
    const specRoot = mode === 'relative' ? 'spec' : join(mode === 'symlink' ? alias : f.root, 'spec');
    const run = () => asPerson(() => f.spec(['merge', FIRST], { specRoot }));
    const out = await (mode === 'timeout' ? withRunLimit('2000', run) : run());
    if (mode === 'failed') {
      expect(out.code, out.stdout + out.stderr).toBe(1);
      expect.soft(out.stdout).toBe(`TASK-101: not merged, worktreeSetup failed in ${join(scratchTree(f, FIRST, process.pid), f.nested)}: setup broke\n`);
      expect(steps(out.stderr)).toEqual([]);
      expect(f.events()).toEqual([]);
      expect(main(f)).toBe(b);
      expect(existsSync(record)).toBe(false);
    } else {
      expect.soft(out.code, out.stdout + out.stderr).toBe(mode === 'timeout' ? 1 : 0);
      if (mode === 'timeout') {
        expect.soft(out.stdout).toContain('the merge test run ended early: the test command timed out after 2s');
        expect(main(f)).toBe(b);
      }
      const temporaryRoot = join(scratchTree(f, FIRST, process.pid), f.nested);
      expect.soft(f.events()).toMatchObject([
        { label: 'setup', cwd: temporaryRoot, mainRoot: realpathSync(f.root), ticket: FIRST },
        { label: 'check', cwd: temporaryRoot, app: 'ticket app\n', main: b, dependency: 'original dependency\n' },
        { label: 'tests', cwd: temporaryRoot, app: 'ticket app\n', main: b, dependency: 'original dependency\n', timeoutMs: mode === 'timeout' ? '2000' : '1200000' },
      ]);
      const { checkCommands } = JSON.parse(read(f.root, 'spec/config.json')) as { checkCommands: string[] };
      expect.soft(steps(out.stderr).map(({ step }) => step)).toEqual(['lint', 'check: ' + String(checkCommands[0]), 'tests']);
      expect(g(f.repo, 'ls-tree', '-r', '--name-only', 'main')).not.toMatch(/node_modules|setup\.local/);
      expect(read(f.repo, setupRecord)).toBe('existing ticket setup\n');
      expect(dirname(ticketWorktree ?? '')).toBe(dirname(scratchTree(f, FIRST, process.pid)));
    }
    expect(read(f.root, 'node_modules/dependency.txt')).toBe('original dependency\n');
    noCandidate(f);
  }
}, LIMIT);

it('WSP-011/S9 Gate steps are printed when they start', async () => {
  const commands = ['sh check-a.sh', 'sh check-b.sh #\r\x1b\x7f\x9b\nprintf "second line"'];
  const f = project({ configure(cfg) { cfg.checkCommands = commands; } });
  f.write('check-a.sh', f.command('check-a') + '\n');
  f.write('check-b.sh', f.command('check-b') + '\n');
  g(f.repo, 'add', '-A');
  g(f.repo, 'commit', '-qm', 'Configure checks');
  finish(f);
  for (const n of [1, 2, 3, 4]) f.state(`hold-${n}`);
  f.state('result-3', DRAFT);
  f.state('result-4', DRAFT);
  const running = startCli(f, ['merge', FIRST, '--format', 'json']);
  try {
    const expected = ['lint', 'check: sh check-a.sh', expect.stringMatching(/^check: sh check-b\.sh #(?:\\r|\\x0d|\\u000d|\\u\{d\})(?:\\x1b|\\u001b|\\u\{1b\})(?:\\x7f|\\u007f|\\u\{7f\})(?:\\x9b|\\u009b|\\u\{9b\})(?:\\n|\\x0a|\\u000a|\\u\{a\})printf "second line"$/i), 'tests', 'tests'];
    for (const n of [1, 2, 3, 4]) {
      const label = ['check-a', 'check-b', 'tests', 'tests'][n - 1];
      const event = await until(() => {
        const current = f.events()[n - 1];
        return current && (current.label !== label || steps(running.stderr()).length >= n + 1) ? current : undefined;
      }, running.done, `gate step ${n} announced before finishing`);
      expect(event.label).toBe(label);
      expect(steps(running.stderr()).map((step) => step.step)).toEqual(expected.slice(0, n + 1));
      rmSync(join(f.scratch, `hold-${n}`));
    }
    const elapsed = steps(running.stderr()).map(({ seconds }) => seconds);
    expect(elapsed).toEqual([...elapsed].sort((a, b) => a - b));
    expect(elapsed.every((n) => Number.isSafeInteger(n) && n >= 0)).toBe(true);
  } finally {
    for (const n of [1, 2, 3, 4]) rmSync(join(f.scratch, `hold-${n}`), { force: true });
    await running.done;
  }
  const out = await running.done;
  expect(out.code, out.stdout + out.stderr).toBe(1);
  const results = JSON.parse(out.stdout) as { error?: string }[];
  expect(results).toMatchObject([{ ok: false, ticket: FIRST, next: 'implementer' }]);
  expect(results[0]?.error).toContain(DRAFT);
}, LIMIT);

it('WSP-011/S17 A named failure in the retry reopens the ticket', async () => {
  const f = project();
  const t = finish(f);
  const b = main(f);
  const tree = ticketTree(f);
  f.state('action-1.sh', 'set -e\necho changed > "$1/base-change.md"\n'
    + 'git -C "$1" add base-change.md\ngit -C "$1" commit -qm "someone else"\n');
  f.state('result-2', DRAFT);
  f.state('result-3', DRAFT);
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(1);
  expect(out.stdout.startsWith('TASK-101: not merged, after merging ticket/TASK-101 tests fail (restores a draft); ticket/TASK-101 stays unmerged')).toBe(true);
  expect(out.stdout.endsWith('; next: implementer\n')).toBe(true);
  const newer = main(f);
  expect(g(f.repo, 'log', '-1', '--format=%s', 'main')).toBe('someone else');
  const [first, fresh, retry] = f.events();
  expect(f.events()).toMatchObject([{ main: b, parents: `${b} ${t}` },
    { main: newer, parents: `${newer} ${t}` }, { main: newer, parents: `${newer} ${t}` }]);
  expect([first?.filter, fresh?.filter].every((filter) => filter === undefined || filter === '')).toBe(true);
  expect(retry?.filter).toBeTruthy();
  expect(new RegExp(retry?.filter ?? '').test(DRAFT)).toBe(true);
  expect(new RegExp(retry?.filter ?? '').test('saves a draft')).toBe(false);
  expect(out.stderr).not.toContain('flaky:');
  expect(gitAt(f.repo, 'merge-base', '--is-ancestor', t, 'main').status).toBe(1);
  const live = readMergeTicket(f.repo, FIRST, tree);
  expect(live).toMatchObject({ status: 'open', stage: null });
  expect(live.history.at(-1)).toMatchObject({ role: 'implementer', result: 'reopened', mergeFailures: [DRAFT] });
  noCandidate(f);
}, LIMIT);

it('WSP-010/S14 A test refusal keeps the full run and rerun output', async () => {
  const f = project();
  const tip = finish(f);
  const base = main(f);
  const common = g(f.repo, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  const reason = `after merging ticket/${FIRST} tests fail (${DRAFT}); ticket/${FIRST} stays unmerged`;
  let firstPath: string | undefined;
  for (const [format, start] of [['text', 1], ['json', 3]] as const) {
    const outputs = [start, start + 1].flatMap((run) => {
      const stdout = `run ${run} stdout begins\n` + 'captured stdout line\n'.repeat(100) + `run ${run} stdout ends\n`;
      const stderr = `run ${run} stderr begins\n` + 'captured stderr line\n'.repeat(100) + `run ${run} stderr ends\n`;
      f.state(`result-${run}`, DRAFT);
      f.state(`action-${run}.sh`, `printf '%s' ${quote(stdout)}\nprintf '%s' ${quote(stderr)} >&2\n`);
      return [stdout, stderr];
    });
    const out = await merge(f, FIRST, ...(format === 'json' ? ['--format', format] : []));
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(main(f)).toBe(base);
    expect(f.events()).toHaveLength(start + 1);
    noCandidate(f);

    let error = out.stdout;
    if (format === 'json') {
      const rows = JSON.parse(out.stdout) as { error: string }[];
      expect(rows).toMatchObject([{ ticket: FIRST, ok: false, next: 'implementer' }]);
      error = rows[0]?.error ?? '';
    }
    const path = /; test output: ([^\n]+?)(?:; next: implementer\n|$)/.exec(error)?.[1];
    expect.soft(path, error).toBeDefined();
    if (path !== undefined) {
      expect(isAbsolute(path)).toBe(true);
      expect(realpathSync(path)).toBe(join(realpathSync(common), 'spec', `merge-tests-${FIRST}.txt`));
      expect(error).toBe(format === 'json' ? `${reason}; test output: ${path}`
        : `${FIRST}: not merged, ${reason}; test output: ${path}; next: implementer\n`);
      const saved = readFileSync(path, 'utf8');
      for (const output of outputs) expect(saved).toContain(output);
      if (format === 'json') {
        expect(path).toBe(firstPath);
        expect(saved).not.toContain('run 1 stdout begins');
        expect(saved).not.toContain('run 2 stderr ends');
      } else firstPath = path;
    }
    if (format === 'text') g(f.repo, 'update-ref', `refs/heads/${branch()}`, tip);
  }
}, LIMIT);

it('WSP-011/S18 Local gate edits do not change what lands', async () => {
  const f = project({ configure(cfg, state) {
    const probe = state.tests.split(' tests ')[0];
    cfg.checkCommands = [`printf 'local edit\\n' > ${APP} && ${probe} check`];
  } });
  finish(f);
  const out = await merge(f);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const cwd = scratchTree(f, FIRST, process.pid);
  expect(f.events()).toMatchObject([
    { label: 'check', cwd, app: 'local edit\n' },
    { label: 'tests', cwd, app: 'ticket app\n' },
  ]);
  expect(main(f)).toBe(f.events()[0]?.head);
  expect(main(f)).toBe(f.events()[1]?.head);
  expect(read(f.root, APP)).toBe('ticket app\n');
  expect(g(f.repo, 'show', `main:${APP}`)).toBe('ticket app');
  expect(g(f.repo, 'status', '--porcelain')).toBe('');
  noCandidate(f);
}, LIMIT);
