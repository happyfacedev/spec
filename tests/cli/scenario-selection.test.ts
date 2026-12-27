import { appendFileSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as testTurns from '../../src/io/test-run-turn';
import { safeJson } from './build-lane-fixture';
import {
  advance, append, check, checkJson, cli, commit, config, failed, gitOk, message, names, passed, pending, put,
  quote, setTicket, start, testsDone, withHistory, TASK, TIMEOUT,
} from './stage-selection-fixture';
import {
  callsSince, CONFIG, file, FIRST, inventory, OTHER, runningBaseline, scenarioFixture, seed, store,
} from './scenario-selection-fixture';

const PRV_FEATURE = 'spec/modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
const CODE = 'src/app.ts';
const editCode = (dir: string) => { append(dir, CODE, '\n// Stage changes the application.\n'); };
const scopedTestPath = (title: string) => `tests/${(title.split(' ')[0] ?? '').replace('/', '-')}.test.ts`;

it('PIP-041/S1 The selected files cover the ticket and its test changes', async () => {
  const paths = ['tests/edited.test.ts', 'tests/from-base.test.ts', 'tests/always.test.ts', 'tests/deleted.test.ts',
    'tests/base-tip-only.test.ts', 'tests/imports.test.ts'];
  const f = scenarioFixture({
    setup(dir) {
      for (const path of paths) put(dir, path, '// Existing tests.\n');
      put(dir, 'tests/imports.test.ts', "import '../src/app';\n");
      append(dir, '.gitignore', '\n/tests/ignored.test.ts\n');
      setTicket(dir, TASK, (text) => text.replace('touches: [PRV-002]', 'touches: [PRV-002/R1, CNV-002, INV-001]')
        .replace('changed: []', 'changed: [SET-002/S1]'));
      for (const id of ['s1', 's2', 's3', 's4', 'conv', 'settings', 'verify']) {
        put(dir, `tests/${id}.test.ts`, '// Historically mapped test.\n');
      }
      for (const title of names(dir, ['CNV-002', 'SET-002'])) {
        put(dir, scopedTestPath(title), '// Historically mapped scope scenario.\n');
      }
    },
    configure(cfg) { cfg.alwaysRunTestGlobs = ['tests/always.test.ts', 'tests/s1.test.ts']; },
  });
  const repo = f.fx.repo;
  const extra = ['CNV-001/S2 Impacted conversation', 'SET-001/S2 Impacted settings', 'CNV-003/S1 Re-verify only'];
  const extraScope = names(repo, ['CNV-002', 'SET-002']).map((title) => file(scopedTestPath(title), [passed(title)], 1000));
  const historical = [
    ...f.rows.map((row, i) => file(`tests/s${i + 1}.test.ts`, [row], 1000)),
    ...extra.map((title, i) => file(`tests/${['conv', 'settings', 'verify'][i]}.test.ts`, [passed(title)], 1000)),
    ...extraScope,
    ...paths.map((path) => file(path, [passed('Unrelated runner test')], 1000)),
    file(OTHER, [passed('Dominant file')], 90000),
  ];
  f.results('full', [], { files: historical });
  await seed(f);
  append(repo, 'tests/from-base.test.ts', '\n// Changed since the retained report.\n');
  commit(f.fx, 'Sync tests before branching');
  const mergeBase = gitOk(f.fx, 'rev-parse', 'HEAD');
  gitOk(f.fx, 'switch', '-qc', 'ticket/' + TASK);
  const original = readFileSync(join(repo, PRV_FEATURE), 'utf8');
  put(repo, PRV_FEATURE, original.replace(/### S2:[\s\S]*?(?=### S3:)/, '')
    .replace('### S3:', '### S8:').replace('### S1: Fallback enabled', '### S1: Fallback configured')
    .replace('## Rules', '### S9: New fallback case\nGiven a fallback is configured\nWhen the provider rate-limits\nThen the fallback is called\n\n## Rules'));
  gitOk(f.fx, 'commit', '-qm', 'Approve the changed scenarios', '--', PRV_FEATURE);
  await start(f, 'implementer');
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  const currentCommand = join(f.scratch, 'current-scenario-command');
  config(base, (cfg) => {
    cfg.scenarioTestCommand = `touch ${quote(currentCommand)} && ${String(cfg.scenarioTestCommand)}`;
  });
  append(base, 'tests/base-tip-only.test.ts', '\n// Different on main only.\n');
  commit(f.fx, 'Diverged base tip', base);
  expect(gitOk(f.fx, 'merge-base', 'HEAD', 'main')).toBe(mergeBase);
  expect(gitOk(f.fx, 'rev-parse', 'main')).not.toBe(mergeBase);
  append(repo, 'tests/edited.test.ts', '\n// Unstaged.\n');
  put(repo, 'tests/staged.test.ts', '// New scenario tests.\n');
  gitOk(f.fx, 'add', 'tests/staged.test.ts');
  put(repo, 'tests/untracked.test.ts', '// Untracked.\n');
  put(repo, 'tests/ignored.test.ts', '// Ignored.\n');
  rmSync(join(repo, 'tests/deleted.test.ts'));
  editCode(repo);
  const current = names(repo, ['PRV-002']).map(passed);
  f.results('scenario', [], { files: [
    file('tests/s1.test.ts', [current[0] ?? passed('PRV-002/S1 Fallback configured'), passed('A second test in the same file')]),
    file('tests/s4.test.ts', current.filter(({ title }) => title.startsWith('PRV-002/S4'))),
    file('tests/staged.test.ts', current.filter(({ title }) => /PRV-002\/S[89]\b/.test(title))),
    ...extraScope,
  ] });
  const before = f.calls().length;
  const out = await check(f);
  callsSince(f, before, ['scenario'], [
    'tests/always.test.ts', 'tests/edited.test.ts', 'tests/from-base.test.ts',
    'tests/s1.test.ts', 'tests/s2.test.ts', 'tests/s3.test.ts', 'tests/s4.test.ts',
    'tests/staged.test.ts', 'tests/untracked.test.ts', ...extraScope.map(({ name }) => name),
  ].sort());
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  expect(existsSync(currentCommand)).toBe(true);
}, TIMEOUT);

it('PIP-041/S1 The selected files cover the ticket and its test changes (violated scenario scopes the whole feature)', async () => {
  const bug = 'BUG-301';
  const siblings = 'tests/fallback-siblings.test.ts';
  const f = scenarioFixture({ setup(dir) {
    setTicket(dir, bug, (text) => withHistory(text, [testsDone]));
    put(dir, siblings, '// Separate file for the other scenarios of the violated feature.\n');
  } });
  const selected = [file(FIRST, f.rows.filter(({ title }) => title.startsWith('PRV-002/S3 ')), 1000),
    file(siblings, f.rows.filter(({ title }) => !title.startsWith('PRV-002/S3 ')), 1000)];
  f.results('full', [], { files: [...selected, ...inventory([]).slice(1)] });
  f.results('scenario', [], { files: selected });
  await seed(f);
  await start(f, 'implementer', bug);
  editCode(f.fx.repo);
  const before = f.calls().length;
  const out = await check(f, 'implementer', bug);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST, siblings]);
}, TIMEOUT);

it('PIP-041/S2 A finished full report must describe a commit in the branch', async () => {
  const f = scenarioFixture();
  const earlier = gitOk(f.fx, 'rev-parse', 'HEAD');
  append(f.fx.repo, CODE, '\n// Second ancestor.\n');
  commit(f.fx, 'Second ancestor');
  const olderTree = join(f.scratch, 'older');
  gitOk(f.fx, 'worktree', 'add', '--detach', '-q', olderTree, earlier);
  // 90% is over the default limit of 0.8 and 70% is within it.
  f.results('full', [], { files: inventory(f.rows, 90000, 10000) });
  await seed(f, f.fx.repo, '2026-10-27T12:00:00.001Z');
  f.results('full', [], { files: inventory(f.rows, 70000, 30000) });
  await seed(f, olderTree, '2026-10-27T12:00:00.002Z');
  editCode(olderTree);
  commit(f.fx, 'Sibling commit', olderTree);
  f.results('full', [], { files: inventory(f.rows, 90000, 10000) });
  await seed(f, olderTree, '2026-10-27T12:00:00.003Z');
  await start(f, 'implementer');
  const before = f.calls().length;
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
  rmSync(store(f), { recursive: true, force: true });
  put(store(f), 'broken.json', '{"incomplete":');
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before + 1, ['full']);
}, TIMEOUT);

it('PIP-041/S3 Scenario names select all their files', async () => {
  const matches = ['tests/a.test.ts', 'tests/b.test.ts', 'tests/c.test.ts', 'tests/retired.test.ts', 'tests/same-title.test.ts'];
  const f = scenarioFixture({ setup(dir) {
    for (const path of [...matches, 'tests/false-matches.test.ts']) put(dir, path, '// Runner inventory.\n');
    const source = readFileSync(join(dir, PRV_FEATURE), 'utf8');
    put(dir, PRV_FEATURE, source.replace(/### S2:[\s\S]*?## Rules/, '## Rules'));
    put(dir, 'spec/modules/providers/features/PRV-003-retiring.md', `---
id: PRV-003
title: An old provider path
module: providers
status: active
---
## Intent
Keep an old provider path.

## Behaviour
### S2: Old fallback
Given an old provider
When a reply starts
Then the old path runs

## Rules
None

## Out of scope
None
`);
  } });
  const titles = ['PRV-002/S1 One', 'PRV-002 S1 One', 'test_PRV_002_S1_one', 'PRV-003 S2', 'PRV-002/S1 One'];
  const files = matches.map((path, i) => file(path, [passed(titles[i] ?? ''), ...(i === 0 ? [passed('PRV-002/S1 Another')] : [])], 1000));
  f.results('full', [], { files: [
    ...files,
    file('tests/false-matches.test.ts', ['PRV-002/S10', 'PRV-002/R1', 'fallback PRV-002/S1'].map(passed), 1000),
    file(OTHER, [passed('unrelated')], 90000),
  ] });
  f.results('scenario', [], { files });
  await seed(f);
  gitOk(f.fx, 'switch', '-qc', 'ticket/' + TASK);
  gitOk(f.fx, 'rm', 'spec/modules/providers/features/PRV-003-retiring.md');
  gitOk(f.fx, 'commit', '-qm', 'Approve retirement of the old scenario');
  await start(f, 'implementer');
  const before = f.calls().length;
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before, ['scenario'], matches);
}, TIMEOUT);

it.each(['unchanged missing', 'new mapped', 'new missing', 'wrong file for new match', 'stale mapped'] as const)(
  'PIP-041/S4 Missing scope coverage falls back to the full command (%s)', async (variant) => {
    const f = scenarioFixture();
    const newTest = 'tests/new.test.ts';
    const missing = f.rows.at(-1);
    expect(missing).toBeDefined();
    const mapped = f.rows.slice(0, -1);
    if (variant !== 'stale mapped') f.results('full', [], { files: inventory(mapped) });
    await seed(f);
    await start(f, 'implementer');
    if (variant.startsWith('new') || variant === 'wrong file for new match') put(f.fx.repo, newTest, '// Added during the ticket.\n');
    f.results('scenario', [], { files: [
      file(FIRST, variant === 'wrong file for new match' ? f.rows : mapped),
      ...(variant === 'new mapped' && missing ? [file(newTest, [missing])] : []),
    ] });
    f.results('full', [], { files: inventory(f.rows) });
    const before = f.calls().length;
    expect.soft(checkJson(await check(f)).ok).toBe(true);
    const modes = variant === 'unchanged missing' ? ['full'] as const
      : variant === 'new mapped' ? ['scenario'] as const : ['scenario', 'full'] as const;
    callsSince(f, before, [...modes]);
  }, TIMEOUT);

it.each([
  ['unchanged missing', 'check-report'], ['unchanged missing', 'advance'],
  ['new missing', 'check-report'], ['new missing', 'advance'],
] as const)(
  'PIP-041/S4 Missing scope coverage falls back to the full command (check refuses, %s, then %s)', async (variant, later) => {
    const lint = (scratch: string) => `test ! -f ${quote(join(scratch, 'lint-fails'))} || { echo 'src/app.ts:3 unused'; exit 1; }`;
    const f = scenarioFixture({ configure(cfg, _selected, _full, scratch) { cfg.checkCommands = [lint(scratch)]; } });
    const problem = `${lint(f.scratch)} fails (exit 1): src/app.ts:3 unused`;
    const notice = variant === 'unchanged missing'
      ? ' (tests did not run because this check failed)' : ' (full tests did not run because this check failed)';
    // Only the selected command may run while the check refuses: none for an unchanged test set.
    const refusedModes = variant === 'unchanged missing' ? [] : ['scenario'] as const;
    const mapped = f.rows.slice(0, -1);
    f.results('full', [], { files: inventory(mapped) });
    await seed(f);
    await start(f, 'implementer');
    if (variant === 'new missing') put(f.fx.repo, 'tests/new.test.ts', '// Added during the ticket.\n');
    f.results('scenario', [], { files: [file(FIRST, mapped)] });
    f.results('full', [], { files: inventory(f.rows) });
    put(f.scratch, 'lint-fails', '');

    let before = f.calls().length;
    const checked = await check(f);
    expect.soft(checked.code, checked.stdout + checked.stderr).toBe(1);
    expect.soft(checkJson(checked).problems).toContain(problem + notice);
    callsSince(f, before, [...refusedModes]);
    expect.soft(existsSync(f.kept(TASK)), 'check-report keeps no stage-tree result').toBe(false);

    before = f.calls().length;
    const refused = await advance(f);
    expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect.soft(refused.stderr).toContain(`- ${problem}${notice}\n`);
    expect.soft(refused.stderr).not.toMatch(/^tests: reused/m);
    callsSince(f, before, [...refusedModes]);
    expect.soft(existsSync(f.kept(TASK)), 'advance keeps no stage-tree result').toBe(false);

    rmSync(join(f.scratch, 'lint-fails'));
    before = f.calls().length;
    const passing = later === 'check-report' ? await check(f) : await advance(f);
    expect.soft(passing.code, passing.stdout + passing.stderr).toBe(0);
    callsSince(f, before, variant === 'unchanged missing' ? ['full'] : ['scenario', 'full']);
  }, TIMEOUT);

it.each([
  'at the limit', 'empty and skipped timed', 'over the limit', 'tip limit reached', 'tip limit passed', 'limit of one',
  'missing executed timing', 'missing failed suite timing', 'zero total',
] as const)(
  'PIP-041/S5 Compare the selected file seconds with the limit (%s)', async (variant) => {
    const empty = 'tests/empty.test.ts';
    const skipped = 'tests/skipped.test.ts';
    const f = scenarioFixture({
      setup(dir) { for (const path of [empty, skipped]) put(dir, path, '// No executed tests.\n'); },
      configure(cfg) {
        cfg.alwaysRunTestGlobs = [empty, skipped];
        if (variant === 'limit of one') cfg.maxSelectedShare = 1;
      },
    });
    const times = { 'zero total': 0, 'over the limit': 80001, 'tip limit reached': 50000, 'tip limit passed': 55000, 'limit of one': 100000 };
    const selectedTime = variant in times ? times[variant as keyof typeof times] : 80000;
    const otherTime = variant === 'zero total' ? 0 : 100000 - selectedTime;
    const noExecutionTime = variant === 'empty and skipped timed' ? 90000 : undefined;
    const history = [
      file(FIRST, f.rows, variant === 'missing executed timing' ? undefined : selectedTime),
      ...(variant === 'missing executed timing' ? [] : [file('./' + FIRST, f.rows, 0)]),
      file(OTHER, [passed('Unrelated passing test')], otherTime),
      file(empty, [], noExecutionTime, variant === 'missing failed suite timing' ? 'Cannot load suite' : undefined),
      file(skipped, [pending('Skipped')], noExecutionTime),
    ];
    f.results('full', [], { files: history, code: variant === 'missing failed suite timing' ? 1 : 0 });
    if (variant === 'missing failed suite timing') {
      expect.soft((await f.fx.spec('', 'test')).code).toBe(1);
    } else await seed(f);
    await start(f, 'implementer');
    if (variant === 'tip limit reached' || variant === 'tip limit passed') {
      // Only the base tip sets the limit, after the ticket diverged.
      const base = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
      config(base, (cfg) => { cfg.maxSelectedShare = 0.5; });
      commit(f.fx, 'Lower the limit at the base tip', base);
    }
    const newTest = 'tests/new.test.ts';
    put(f.fx.repo, newTest, '// No historical time.\n');
    const before = f.calls().length;
    f.results('full', [], { files: inventory(f.rows) });
    expect.soft(checkJson(await check(f)).ok).toBe(true);
    const selected = ['at the limit', 'empty and skipped timed', 'tip limit reached', 'limit of one'].includes(variant);
    callsSince(f, before, [selected ? 'scenario' : 'full'], selected ? [FIRST, empty, newTest, skipped] : []);
  }, TIMEOUT);

it.each(['add', 'edit', 'delete', 'rename', 'base tip clears glob', 'base tip adds glob', 'ticket clears glob', 'empty selection', 'outside root'] as const)(
  'PIP-041/S6 A shared path forces the full command (%s)', async (variant) => {
    const setup = 'tests/setup.ts';
    const f = scenarioFixture({
      setup(dir) {
        if (variant !== 'add') put(dir, setup, '// Shared setup.\n');
        if (variant === 'empty selection') setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', 'touches: [CNV-003]'));
        if (variant === 'outside root') {
          put(dir, 'outside.txt', 'Outside the project.\n');
          put(dir, 'app/keep', 'Configured project.\n');
          for (const path of ['src', 'tests', 'tickets']) renameSync(join(dir, path), join(dir, 'app', path));
        }
      },
      configure(cfg) {
        cfg.fullSuiteGlobs = variant === 'base tip adds glob' ? ['package*.json'] : [setup, 'package*.json'];
        if (variant === 'outside root') cfg.projectRoot = '../app';
      },
    });
    await seed(f);
    if (variant === 'outside root') {
      const flags = ['--tickets', join(f.fx.repo, 'app/tickets')];
      const started = await f.fx.spec('', 'ticket', 'start', TASK, 'implementer', ...flags);
      expect.soft(started.code, started.stdout + started.stderr).toBe(0);
      append(f.fx.repo, 'outside.txt', 'Modified on the ticket.\n');
      const before = f.calls().length;
      const out = await f.fx.spec(message('implementer'), 'check-report', 'implementer', TASK, '--format', 'json', ...flags);
      expect.soft(out.code, out.stdout + out.stderr).toBe(0);
      expect.soft(callsSince(f, before, ['full'], [])[0]?.cwd).toBe(realpathSync(join(f.fx.repo, 'app')));
      return;
    }
    await start(f, 'implementer');
    if (variant === 'base tip clears glob' || variant === 'base tip adds glob') {
      const base = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
      config(base, (cfg) => { cfg.fullSuiteGlobs = variant === 'base tip adds glob' ? [setup, 'package*.json'] : []; });
      commit(f.fx, 'Change only the tip config', base);
    }
    if (variant === 'ticket clears glob') {
      config(f.fx.repo, (cfg) => { cfg.fullSuiteGlobs = []; });
      commit(f.fx, 'Clear the globs on the ticket branch');
    }
    if (variant === 'add') put(f.fx.repo, 'package-test.json', '{}\n');
    else if (variant === 'delete') rmSync(join(f.fx.repo, setup));
    else if (variant === 'rename') gitOk(f.fx, 'mv', setup, 'tests/new-setup.ts');
    else if (variant !== 'empty selection') append(f.fx.repo, setup, '\n// Changed fixture setup.\n');
    else editCode(f.fx.repo);
    const before = f.calls().length;
    expect.soft(checkJson(await check(f)).ok).toBe(true);
    if (variant === 'base tip clears glob') callsSince(f, before, ['scenario'], [FIRST, setup]);
    else callsSince(f, before, ['full'], []);
  }, TIMEOUT);

it.each(['literal paths', 'escaped path'] as const)('PIP-041/S10 Selected arguments are literal and stay inside the project (%s)', async (variant) => {
  const tricky = "tests/it's $(touch INJECTED) [a b].test.ts";
  const dash = '-test.ts';
  const mixed = 'tests/MixedCase.test.ts';
  const outside = 'tests/outside.test.ts';
  const f = scenarioFixture({ setup(dir) {
    for (const path of [tricky, dash, mixed]) put(dir, path, '// Real files.\n');
  } });
  put(f.scratch, 'outside.test.ts', '// Outside the repository.\n');
  symlinkSync(join(f.scratch, 'outside.test.ts'), join(f.fx.repo, outside));
  commit(f.fx, 'Track external test symlink');
  const selected = [file(tricky, f.rows, 1000), file(dash, [passed('Dash')], 1000),
    file(join(f.fx.repo, mixed), [passed('Mixed')], 1000)];
  f.results('full', [], { files: [
    ...(variant === 'literal paths' ? selected : [file(outside, f.rows, 1000)]),
    file(OTHER, [passed('unrelated')], 90000),
  ] });
  f.results('scenario', [], { files: selected });
  if (variant === 'literal paths') {
    // Include each path even though only one contains the scope scenario.
    config(f.fx.repo, (cfg) => { cfg.alwaysRunTestGlobs = ['-test.ts', mixed]; });
    commit(f.fx, 'Always run the mixed-case and leading-dash files');
  }
  await seed(f);
  await start(f, 'implementer');
  const alias = join(f.scratch, 'alias');
  symlinkSync(f.fx.repo, alias, 'dir');
  const before = f.calls().length;
  for (let run = 0; run < 2; run++) {
    const out = await cli(alias, join(alias, 'spec'), message('implementer'), ['check-report', 'implementer', TASK, ...(run > 0 ? ['--fresh'] : []), '--format', 'json']);
    expect(out.code, out.stderr).not.toBe(2);
    expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
    const modes = variant === 'literal paths' ? ['scenario'] as const : ['full'] as const;
    const [call] = callsSince(f, before + run, [...modes], variant === 'literal paths' ? ['./' + dash, mixed, tricky] : []);
    expect.soft(call?.cwd).toBe(realpathSync(f.fx.repo));
    expect.soft(isAbsolute(call?.report ?? '')).toBe(true);
    expect.soft(existsSync(call?.report ?? '')).toBe(false);
  }
  expect.soft(new Set(f.calls().slice(before).map(({ report }) => report)).size).toBe(2);
  expect(existsSync(join(f.fx.repo, 'INJECTED'))).toBe(false);
}, TIMEOUT);

it('PIP-041/S14 A changed task must actually execute a test', async () => {
  const f = scenarioFixture();
  await seed(f);
  await start(f, 'implementer');
  editCode(f.fx.repo);
  f.results('scenario', [], { files: [file(FIRST, f.rows.map(({ title }) => pending(title)))] });
  f.results('full', [], { code: 1, files: [file(FIRST, [failed('Full suite fails')])] });
  const before = f.calls().length;
  const out = await check(f);
  callsSince(f, before, ['scenario', 'full', 'full'], [FIRST]);
  expect.soft(checkJson(out).problems).toContain('tests fail (exit 1): Full suite fails');
}, TIMEOUT);

it('PIP-041/S17 Tests synced from the base branch are selected', async () => {
  const f = scenarioFixture();
  await seed(f);
  const second = 'tests/second.test.ts';
  put(f.fx.repo, second, '// Another test titled PRV-002/S1.\n');
  commit(f.fx, 'Add a second test on the base');
  await start(f, 'implementer');
  runningBaseline(f);
  expect(gitOk(f.fx, 'diff', 'main', '--', second)).toBe('');
  f.results('scenario', [], { files: [file(FIRST, f.rows), file(second, [passed('PRV-002/S1 A second test')])] });
  const before = f.calls().length;
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST, second]);
}, TIMEOUT);

it.each(['screen', 'invariant', 'decision'] as const)(
  'PIP-041/S34 A shared screen does not select every feature that cites it (%s)', async (kind) => {
    const setFeature = 'spec/modules/settings/features/SET-001-enable-providers.md';
    const setFile = 'tests/SET-001.test.ts';
    const cnvFile = 'tests/CNV-001.test.ts';
    const uiFile = 'spec/ui/UI-001-fallback-notice.md';
    const invFile = 'spec/core/invariants.md';
    const adrFile = 'spec/decisions/ADR-002-fallback-opt-in.md';
    const prvContracts = 'spec/modules/providers/contracts.md';
    const sharedId = kind === 'screen' ? 'UI-001' : kind === 'invariant' ? 'INV-001' : 'ADR-002';
    const f = scenarioFixture({
      setup(dir) {
        setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', `touches: [PRV-002, ${sharedId}]`));
        if (kind === 'screen') {
          const set = readFileSync(join(dir, setFeature), 'utf8');
          put(dir, setFeature, set
            .replace('invariants: [INV-001]\n', 'invariants: [INV-001]\nui: [UI-001]\n')
            .replace('Then providers.ProviderConfig lists "gpt" as enabled', 'Then providers.ProviderConfig lists "gpt" as enabled\nAnd UI-001 is shown'));
        } else if (kind === 'decision') {
          const set = readFileSync(join(dir, setFeature), 'utf8');
          put(dir, setFeature, set.replace('invariants: [INV-001]\n', 'invariants: [INV-001]\ndecisions: [ADR-002]\n'));
          const contracts = readFileSync(join(dir, prvContracts), 'utf8');
          put(dir, prvContracts, contracts.replace('Decisions: ADR-002\n', ''));
        }
      },
    });
    const repo = f.fx.repo;
    f.results('full', [], { files: [
      file(FIRST, f.rows, 1000),
      file(setFile, names(repo, ['SET-001']).map(passed), 1000),
      file(cnvFile, names(repo, ['CNV-001']).map(passed), 1000),
      file(OTHER, [passed('unrelated smoke')], 97000),
    ] });
    await seed(f);
    await start(f, 'implementer');
    const impact = await f.fx.spec('', 'impact', TASK, '--format', 'json');
    const reach = safeJson<{ mustChange: { id: string; scenarios: string[] }[] }>(impact.stdout)?.mustChange;
    expect(reach?.find(({ id }) => id === 'SET-001')?.scenarios.length ?? 0, impact.stdout + impact.stderr).toBeGreaterThan(0);

    const beforeUnedited = f.calls().length;
    const unedited = await check(f);
    expect.soft(checkJson(unedited).ok, unedited.stdout + unedited.stderr).toBe(true);
    callsSince(f, beforeUnedited, ['scenario'], [FIRST]);

    if (kind === 'screen') {
      put(repo, uiFile, readFileSync(join(repo, uiFile), 'utf8').replace('Switched to {fallback}', 'Moved to {fallback}'));
      put(repo, PRV_FEATURE, readFileSync(join(repo, PRV_FEATURE), 'utf8').replace('Switched to gpt', 'Moved to gpt'));
      gitOk(f.fx, 'commit', '-qm', 'Edit UI-001 copy and PRV-002/S1', '--', uiFile, PRV_FEATURE);
    } else if (kind === 'invariant') {
      put(repo, invFile, readFileSync(join(repo, invFile), 'utf8').replace('This holds for the active provider and for the fallback.', 'This holds for both active and fallback providers.'));
      put(repo, PRV_FEATURE, readFileSync(join(repo, PRV_FEATURE), 'utf8').replace('And "gpt" is never called (INV-001, R1)', 'And "gpt" receives no request (INV-001, R1)'));
      gitOk(f.fx, 'commit', '-qm', 'Edit INV-001 and PRV-002/S4', '--', invFile, PRV_FEATURE);
    } else {
      put(repo, adrFile, readFileSync(join(repo, adrFile), 'utf8').replace('The app never picks a fallback on its own.', 'The workspace never picks a fallback on its own.'));
      put(repo, PRV_FEATURE, readFileSync(join(repo, PRV_FEATURE), 'utf8').replace('Then "gpt" is called with the same messages as "claude"', 'Then "gpt" receives the same messages as "claude"'));
      gitOk(f.fx, 'commit', '-qm', 'Edit ADR-002 and PRV-002/S1', '--', adrFile, PRV_FEATURE);
    }

    const beforeEdited = f.calls().length;
    const edited = await check(f);
    expect.soft(checkJson(edited).ok, edited.stdout + edited.stderr).toBe(true);
    callsSince(f, beforeEdited, ['scenario'], [FIRST]);
  }, TIMEOUT);

it('PIP-041/S34 A shared screen does not select every feature that cites it (touches only UI-001)', async () => {
  const setFeature = 'spec/modules/settings/features/SET-001-enable-providers.md';
  const setFile = 'tests/SET-001.test.ts';
  const f = scenarioFixture({
    setup(dir) {
      const set = readFileSync(join(dir, setFeature), 'utf8');
      put(dir, setFeature, set
        .replace('invariants: [INV-001]\n', 'invariants: [INV-001]\nui: [UI-001]\n')
        .replace('Then providers.ProviderConfig lists "gpt" as enabled', 'Then providers.ProviderConfig lists "gpt" as enabled\nAnd UI-001 is shown'));
      setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', 'touches: [UI-001]'));
    },
  });
  const repo = f.fx.repo;
  f.results('full', [], { files: [
    file(FIRST, f.rows, 1000),
    file(setFile, names(repo, ['SET-001']).map(passed), 1000),
    file(OTHER, [passed('unrelated smoke')], 98000),
  ] });
  await seed(f);
  await start(f, 'implementer');
  const impact = await f.fx.spec('', 'impact', TASK, '--format', 'json');
  const reach = safeJson<{ mustChange: { id: string; scenarios: string[] }[] }>(impact.stdout)?.mustChange;
  expect(reach?.find(({ id }) => id === 'PRV-002')?.scenarios.length ?? 0, impact.stdout + impact.stderr).toBeGreaterThan(0);
  expect(reach?.find(({ id }) => id === 'SET-001')?.scenarios.length ?? 0, impact.stdout + impact.stderr).toBeGreaterThan(0);
  editCode(repo);
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['full'], []);
}, TIMEOUT);

it.each(['committed', 'staged', 'unstaged'] as const)('PIP-041/S19 A change to config.json forces the full command (%s)', async (placement) => {
  const f = scenarioFixture({ configure(cfg) { cfg.fullSuiteGlobs = []; } });
  await seed(f);
  await start(f, 'implementer');
  runningBaseline(f);
  const before = f.calls().length;
  expect.soft(checkJson(await check(f)).ok).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
  appendFileSync(join(f.fx.repo, CONFIG), '\n');
  if (placement === 'staged') gitOk(f.fx, 'add', CONFIG);
  if (placement === 'committed') commit(f.fx, 'Whitespace-only config change');
  const after = f.calls().length;
  const out = await check(f);
  // The separate stage path guard may also report an uncommitted config edit.
  expect.soft(checkJson(out).problems, out.stdout).not.toEqual(expect.arrayContaining([
    expect.stringMatching(/tests fail|test command gave no results/),
  ]));
  callsSince(f, after, ['full'], []);
}, TIMEOUT);

it('PIP-041/S19 A change to config.json forces the full command (base fails and ticket passes)', async () => {
  const f = scenarioFixture({ configure(cfg) { cfg.fullSuiteGlobs = []; cfg.flakyRerun = false; } });
  await seed(f);
  await start(f, 'implementer');
  runningBaseline(f);
  const ticketCommand = join(f.scratch, 'ticket-ran');
  config(f.fx.repo, (cfg) => { cfg.testCommand = `touch ${quote(ticketCommand)} && printf '%s' '{"testResults":[{"assertionResults":[{"title":"ticket passes","status":"passed"}]}]}' > "{report}"`; });
  commit(f.fx, 'Ticket substitutes a passing full command');
  f.results('full', [failed('The base full run fails')], { code: 1 });
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(checkJson(out).problems).toContain('tests fail (exit 1): The base full run fails');
  callsSince(f, before, ['full'], []);
  expect(existsSync(ticketCommand)).toBe(false);
}, TIMEOUT);

it.each(['unreadable blob', 'missing', 'invalid', 'newer format'] as const)('PIP-041/S20 Unavailable base config stops the stage before any test command (%s)', async (variant) => {
  const f = scenarioFixture();
  await seed(f);
  await start(f, 'implementer');
  editCode(f.fx.repo);
  expect(checkJson(await check(f))).toMatchObject({ ok: true });
  expect(existsSync(f.kept(TASK))).toBe(true);
  const repo = f.fx.repo;
  const hash = gitOk(f.fx, 'rev-parse', 'main:' + CONFIG);
  const object = join(repo, '.git', 'objects', hash.slice(0, 2), hash.slice(2));
  const hidden = join(f.scratch, 'config-blob');
  if (variant === 'unreadable blob') renameSync(object, hidden);
  else {
    const base = join(f.scratch, 'base');
    gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
    if (variant === 'missing') rmSync(join(base, CONFIG));
    else config(base, (cfg) => {
      if (variant === 'invalid') cfg.scenarioTestCommand = '';
      else cfg.formatVersion = 999;
    });
    commit(f.fx, 'Make the resolved base config unavailable', base);
  }
  const turn = vi.spyOn(testTurns, 'runTestCommandWithTurn');
  try {
    if (variant === 'unreadable blob') expect(f.fx.git('show', 'main:' + CONFIG).code).not.toBe(0);
    const fork = gitOk(f.fx, 'merge-base', 'HEAD', 'main');
    expect(gitOk(f.fx, 'diff', '--name-only', fork)).toContain(CODE);
    expect(gitOk(f.fx, 'diff', '--name-only', fork)).not.toContain(relative(repo, join(repo, CONFIG)));
    const before = f.calls().length;
    const checks = f.checkCount();
    const commandProblem = 'cannot read stage policy from committed config spec/config.json on main'
      + (variant === 'newer format' ? ' (sync the ticket worktree with main to update its pinned CLI)' : '');
    const advanced = await cli(repo, 'spec', message('implementer'), ['ticket', 'advance', TASK, '--report', '-', '--format', 'json']);
    expect.soft(advanced.code, advanced.stdout + advanced.stderr).toBe(3);
    expect.soft(safeJson(advanced.stdout)).toMatchObject({ status: 'in_progress', next: null });
    expect.soft(safeJson<{ problems: string[] }>(advanced.stdout)?.problems[0]).toBe(commandProblem);
    const out = await check(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(1);
    expect.soft(checkJson(out)).toMatchObject({ ok: false });
    const problems = checkJson(out).problems;
    expect.soft(problems[0]).toBe(commandProblem);
    const checkCommand = problems.findIndex((problem) => problem.includes('cannot read stage check commands'));
    const paths = problems.findIndex((problem) => problem.includes("could not establish the stage's path policy"));
    const review = problems.findIndex((problem) => problem.includes('final review: cannot determine ticket changes'));
    expect.soft(checkCommand).toBeGreaterThan(0);
    expect.soft(paths).toBeGreaterThan(checkCommand);
    expect.soft(review).toBeGreaterThan(paths);
    expect.soft(f.fx.ticket(TASK)).toMatchObject({ stage: 'implementer', status: 'in_progress', history: [] });
    expect.soft(f.checkCount()).toBe(checks);
    callsSince(f, before, []);
    expect(turn).not.toHaveBeenCalled();
  } finally {
    turn.mockRestore();
    if (variant === 'unreadable blob') renameSync(hidden, object);
  }
}, TIMEOUT);
