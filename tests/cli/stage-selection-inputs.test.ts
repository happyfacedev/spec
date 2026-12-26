import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { saveReport } from '../../src/io/report-store';
import { writeFixtureReport } from '../helpers';
import {
  advance, append, check, checkJson, cli, commit, config, failed, gitOk, message, missing, passed, proposal, put, quote,
  selectionFixture, setTicket, start, testsDone, withHistory, PROP, PRV, SET, SMOKE, TASK, TIMEOUT,
} from './stage-selection-fixture';
import { testGitEnv } from '../git-environment';
import { preSettingsBundle } from '../pinned-cli';

const edit = (dir: string) => { append(dir, 'src/app.ts', '\n// Ticket edit\n'); };
const running = 'tests: running the test command';

it('FMT-002/S23 Stage test selection is opt-in', async () => {
  const fullOnly = selectionFixture({ select: false });
  await start(fullOnly, 'implementer');
  edit(fullOnly.fx.repo);
  expect(checkJson(await check(fullOnly))).toMatchObject({ ok: true });
  expect(fullOnly.modes()).toEqual(['full']);
  expect(fullOnly.calls()[0]).toMatchObject({ base: '', args: [] });

  const selected = selectionFixture();
  await start(selected, 'implementer');
  edit(selected.fx.repo);
  expect(checkJson(await check(selected))).toMatchObject({ ok: true });
  expect(selected.modes()).toEqual(['selected']);

  const lint = await selected.fx.spec('', 'lint');
  expect(lint.code, lint.stdout + lint.stderr).toBe(0);
  // Pin an actual pre-selection bundle so an afterMerge rebuild cannot change this assertion.
  const oldBundle = preSettingsBundle().toString('utf8');
  put(selected.scratch, 'old-spec.cjs', oldBundle);
  const pinned = spawnSync(process.execPath, [join(selected.scratch, 'old-spec.cjs'), 'lint', '--root', join(selected.fx.repo, 'spec')], {
    cwd: selected.fx.repo, encoding: 'utf8', env: testGitEnv({ ...process.env, SPEC_CLI_DELEGATED: '1' }),
  });
  expect(pinned.status).not.toBe(0);
  expect(pinned.stdout + pinned.stderr).toMatch(/stageTestCommand/);

  for (const stageCommand of [
    'run-related --outputFile={report}', 'run-related {report} --base={base}',
    'run-related {report} prefix{files}', "run-related {report} '{files}'",
    'run-related "{report}"', 'run-related {report} {file}', 42, '  ', 'run-related {files}',
    String.raw`run-related $'escaped\' {report} '`,
    "run-related $'x'{report}",
  ]) {
    const f = selectionFixture({ select: false });
    await start(f, 'implementer');
    edit(f.fx.repo);
    config(f.fx.repo, (cfg) => { cfg.stageTestCommand = stageCommand; });
    const bad = await f.fx.spec('', 'lint');
    expect(bad.code, JSON.stringify(stageCommand)).toBe(1);
    expect(bad.stdout + bad.stderr).toContain('stageTestCommand');
    const rejected = await check(f);
    expect(rejected.code).not.toBe(0);
    expect(rejected.stdout + rejected.stderr).toContain('stageTestCommand');
    expect(f.calls()).toEqual([]);
  }
}, TIMEOUT);

it.each([
  "run-related $'x' {report}",
  String.raw`run-related $'it\'s' {report}`,
  "run-related {report} $'x' {files}",
])('FMT-002/S23 Stage test selection is opt-in: accepts %s', async (stageCommand) => {
  const f = selectionFixture({ configure(cfg) { cfg.stageTestCommand = stageCommand; } });
  const lint = await f.fx.spec('', 'lint');
  expect(lint.code, lint.stdout + lint.stderr).toBe(0);
}, TIMEOUT);

it('PIP-026/S1 Both stage check entry points use the selected command', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  edit(f.fx.repo);
  const checked = await check(f);
  expect(checkJson(checked)).toMatchObject({ ok: true, problems: [] });
  expect(checked.stderr).toContain(running);
  expect(f.modes()).toEqual(['selected']);
  rmSync(f.kept(TASK), { force: true });
  const recorded = await advance(f);
  expect(recorded.code, recorded.stdout + recorded.stderr).toBe(0);
  expect(recorded.stdout).toContain('next: reviewer');
  expect(recorded.stderr).toContain(running);
  expect(f.modes()).toEqual(['selected', 'selected']);

  for (const intake of ['file', 'stdin', 'stored', 'hook']) {
    const main = selectionFixture();
    const delegated = await main.fx.spec('', 'next', TASK, '--format', 'json');
    expect(delegated.code, delegated.stdout + delegated.stderr).toBe(0);
    const { worktree } = JSON.parse(delegated.stdout) as { worktree: string };
    edit(worktree);
    const input = message('implementer');
    const file = join(main.scratch, 'final.md');
    writeFixtureReport(file, input);
    const hookCheck = await cli(worktree, 'spec', '', ['check-report', 'implementer', TASK, '--report-file', file]);
    expect(hookCheck.stdout, hookCheck.stderr).toBe('report ok\n');
    expect(main.modes()).toEqual(['selected']);
    rmSync(main.kept(TASK), { force: true });
    if (intake === 'stored') saveReport(worktree, TASK, input);
    const args = intake === 'file' ? ['--report-file', file] : intake === 'stdin' ? ['--report', '-'] : [];
    if (intake === 'hook') {
      const out = await main.fx.spec(JSON.stringify({
        cwd: main.fx.repo, hook_event_name: 'SubagentStop', last_assistant_message: input,
      }), 'hook', 'claude-code', 'subagent-stop');
      expect(out.code, out.stdout + out.stderr).toBe(0);
      const live = await main.fx.spec('', 'show', TASK);
      expect(live.stdout).toMatch(/^status: open$/m);
      expect(live.stdout).toContain('Finished the stage');
    } else {
      const out = await main.fx.spec(intake === 'stdin' ? input : '', 'ticket', 'advance', TASK, ...args, '--format', 'json');
      expect(out.code, out.stdout + out.stderr).toBe(0);
      expect(JSON.parse(out.stdout)).toMatchObject({ next: 'reviewer' });
    }
    expect(main.calls()).toEqual(expect.arrayContaining([expect.objectContaining({ mode: 'selected', cwd: realpathSync(worktree) })]));
    expect(main.modes()).toEqual(['selected', 'selected']);
  }

  const optedOut = selectionFixture({ select: false });
  const delegated = await optedOut.fx.spec('', 'next', TASK, '--format', 'json');
  expect(delegated.code, delegated.stdout + delegated.stderr).toBe(0);
  const { worktree } = JSON.parse(delegated.stdout) as { worktree: string };
  config(worktree, (cfg) => { cfg.stageTestCommand = optedOut.selected; cfg.flakyRerun = false; });
  gitOk(optedOut.fx, '-C', worktree, 'add', 'spec/config.json');
  gitOk(optedOut.fx, '-C', worktree, 'commit', '-qm', 'Configure selected checks only on the ticket branch');
  edit(worktree);
  for (const entry of ['check', 'advance']) {
    optedOut.flaky(SMOKE);
    optedOut.results('selected', [failed(SMOKE)], { code: 1 });
    const input = message('implementer');
    const out = entry === 'check'
      ? await cli(worktree, 'spec', input, ['check-report', 'implementer', TASK, '--format', 'json'])
      : await optedOut.fx.spec(input, 'ticket', 'advance', TASK, '--report', '-');
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    expect.soft(out.stderr).toContain(`flaky: ${SMOKE} failed, then passed on the rerun`);
    rmSync(optedOut.kept(TASK), { force: true });
  }
  expect.soft(optedOut.modes()).toEqual(['full', 'full', 'full', 'full']);
  expect.soft(optedOut.calls().every(({ cwd }) => cwd === realpathSync(worktree))).toBe(true);

  const noRerun = selectionFixture();
  const task = await noRerun.fx.spec('', 'next', TASK, '--format', 'json');
  expect(task.code, task.stdout + task.stderr).toBe(0);
  const { worktree: checkedTree } = JSON.parse(task.stdout) as { worktree: string };
  edit(checkedTree);
  config(noRerun.fx.repo, (cfg) => { cfg.flakyRerun = false; });
  commit(noRerun.fx, 'Disable the rerun on the base tip only');
  noRerun.results('selected', [failed(SMOKE)], { code: 1, flipTo: true });
  put(noRerun.scratch, 'selected-rerun.json', JSON.stringify({ testResults: [{ assertionResults: [{ title: SMOKE, status: 'passed' }] }] }));
  const origin = await noRerun.fx.spec(message('implementer'), 'ticket', 'advance', TASK, '--report', '-');
  expect.soft(origin.code, origin.stdout + origin.stderr).toBe(1);
  expect.soft(origin.stderr).toContain(`tests fail (exit 1): ${SMOKE}`);
  expect(noRerun.modes()).toEqual(['selected']);
}, TIMEOUT);

it('PIP-026/S2 The runner receives the merge base and each changed path as data', async () => {
  const f = selectionFixture({
    setup(dir) {
      for (const path of ['Delete.md', 'Rename me.md', 'staged.md', 'unstaged.md', 'base-only.md']) put(dir, path, 'original\n');
      append(dir, '.gitignore', '\nignored.md\n');
    },
    configure(cfg) { cfg.baseBranch = 'trunk'; },
  });
  const { fx } = f;
  gitOk(fx, 'branch', 'trunk');
  gitOk(fx, 'config', 'core.precomposeunicode', 'true');
  const base = gitOk(fx, 'rev-parse', 'HEAD');
  await start(f, 'implementer');
  const tricky = "notes/it's $(touch INJECTED) $HOME [x].md";
  const tracked = ['src/app.ts', 'Delete.md', 'Rename me.md', 'Renamed.md'];
  edit(fx.repo);
  rmSync(join(fx.repo, 'Delete.md'));
  gitOk(fx, 'mv', 'Rename me.md', 'Renamed.md');
  commit(fx, 'Committed edit, deletion, and rename');
  const trunk = join(f.scratch, 'trunk');
  gitOk(fx, 'worktree', 'add', '-q', trunk, 'trunk');
  append(trunk, 'base-only.md', 'upstream\n');
  commit(fx, 'Only the base changed this file', trunk);

  append(fx.repo, 'staged.md', 'staged\n');
  gitOk(fx, 'add', 'staged.md');
  append(fx.repo, 'unstaged.md', 'unstaged\n');
  for (const name of [tricky, 'notes/résumé.md', '-option.md', 'ignored.md']) put(fx.repo, name, 'new\n');
  symlinkSync(join(trunk, 'base-only.md'), join(fx.repo, 'NotesLink.md'));
  const alias = join(f.scratch, 'alias');
  symlinkSync(fx.repo, alias, 'dir');
  mkdirSync(join(fx.repo, '.claude/skills'), { recursive: true });
  append(fx.repo, '.git/info/exclude', '\n/.claude/skills/chat\n');
  symlinkSync(join(fx.repo, 'spec'), join(fx.repo, '.claude/skills/chat'), 'dir');

  for (const root of ['spec', join(alias, 'spec'), '.claude/skills/chat']) {
    const out = await cli(fx.repo, root, message('implementer'), ['check-report', 'implementer', TASK, '--format', 'json']);
    expect(checkJson(out), out.stderr).toMatchObject({ ok: true });
    const call = f.calls().at(-1);
    expect(call).toMatchObject({ mode: 'selected', cwd: realpathSync(fx.repo), shell: '/bin/sh', base });
    expect(isAbsolute(call?.report ?? '')).toBe(true);
    // Starting a stage can itself edit a tracked ticket file; include it if so.
    const ticketPath = 'tickets/' + TASK + '.md';
    const ticketChanged = gitOk(fx, 'diff', '--name-only', base, '--', ticketPath) !== '';
    expect([...(call?.args ?? [])].sort()).toEqual([...tracked, 'staged.md', 'unstaged.md', tricky, 'notes/résumé.md', 'NotesLink.md',
      './-option.md', ...(ticketChanged ? [ticketPath] : [])].sort());
    expect(existsSync(join(fx.repo, 'INJECTED'))).toBe(false);
  }
  expect(f.modes()).toEqual(['selected', 'selected', 'selected']);
  expect(new Set(f.calls().map((call) => call.report)).size).toBe(3);
}, TIMEOUT);

it('PIP-026/S2 The runner receives the merge base and each changed path as data (non-UTF-8 filename)', async ({ skip }) => {
  const f = selectionFixture({
    configure(cfg, selected, _full, scratch) {
      // Node's process.argv is already decoded. Capture the shell arguments before that boundary.
      cfg.stageTestCommand = `printf '%s\\000' {files} > ${quote(join(scratch, 'file-arguments'))} && ${selected.replace(' {files}', '')}`;
    },
  });
  await start(f, 'implementer');
  commit(f.fx, 'Record the running ticket in the common baseline');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', gitOk(f.fx, 'rev-parse', 'HEAD'));

  const name = Buffer.concat([Buffer.from('notes-'), Buffer.from([0xff]), Buffer.from('.md')]);
  const path = Buffer.concat([Buffer.from(realpathSync(f.fx.repo) + '/'), name]);
  try {
    writeFileSync(path, 'untracked\n');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== 'EINVAL' && code !== 'EILSEQ') throw error;
    skip(`The fixture filesystem rejected a non-UTF-8 filename (${code})`);
    return;
  }

  try {
    const out = await check(f);
    expect(out.code, out.stdout + out.stderr).toBe(0);
    expect(f.modes()).toEqual(['selected']);
    const capture = join(f.scratch, 'file-arguments');
    expect(existsSync(capture)).toBe(true);
    expect(readFileSync(capture)).toEqual(Buffer.concat([name, Buffer.from([0])]));
  } finally {
    rmSync(path, { force: true });
  }
}, TIMEOUT);

it('PIP-026/S3 Changed-path selection needs changed paths (legacy mode)', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  commit(f.fx, 'Record the running ticket in the common baseline');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', gitOk(f.fx, 'rev-parse', 'HEAD'));
  expect(gitOk(f.fx, 'status', '--porcelain')).toBe('');
  expect(checkJson(await check(f))).toMatchObject({ ok: true });
  expect(f.calls()).toEqual([expect.objectContaining({ mode: 'full', base: '' })]);
  f.results('full', [failed(SMOKE)], { code: 1 });
  const failedCheck = await cli(f.fx.repo, 'spec', message('implementer'), ['check-report', 'implementer', TASK, '--fresh', '--format', 'json']);
  expect(failedCheck.code, failedCheck.stderr).not.toBe(2);
  expect(checkJson(failedCheck)).toMatchObject({ ok: false, problems: ['tests fail (exit 1): ' + SMOKE] });

  const bug = 'BUG-301';
  const p = selectionFixture({ setup(dir) {
    setTicket(dir, bug, (source) => withHistory(source, [testsDone]));
  } });
  await start(p, 'implementer', bug);
  commit(p.fx, 'Record the running bug in the common baseline');
  gitOk(p.fx, 'update-ref', 'refs/heads/main', gitOk(p.fx, 'rev-parse', 'HEAD'));
  const out = await check(p, 'implementer', bug);
  expect(checkJson(out).problems).toContain(missing('PRV-002/S3'));
  p.results('full', [passed('PRV-002/S3 Fallback provider also rate-limits')]);
  const bugPass = await cli(p.fx.repo, 'spec', message('implementer', bug), ['check-report', 'implementer', bug, '--fresh', '--format', 'json']);
  expect(bugPass.code, bugPass.stderr).not.toBe(2);
  expect(checkJson(bugPass)).toMatchObject({ ok: true, problems: [] });
  expect(p.modes()).toEqual(['full', 'full']);
}, TIMEOUT);

it('PIP-026/S12 Each untracked file in a new folder is its own argument', async () => {
  const f = selectionFixture();
  await start(f, 'implementer');
  commit(f.fx, 'Record the running ticket in the common baseline');
  gitOk(f.fx, 'update-ref', 'refs/heads/main', gitOk(f.fx, 'rev-parse', 'HEAD'));
  expect(gitOk(f.fx, 'status', '--porcelain')).toBe('');
  put(f.fx.repo, 'src/extra/a.ts', 'export const a = 1;\n');
  put(f.fx.repo, 'src/extra/b.ts', 'export const b = 2;\n');
  expect(checkJson(await check(f))).toMatchObject({ ok: true });
  expect(f.modes()).toEqual(['selected']);
  expect([...(f.calls()[0]?.args ?? [])].sort()).toEqual(['src/extra/a.ts', 'src/extra/b.ts']);
}, TIMEOUT);

it('PIP-026/S13 A changed path outside the configured root forces a full stage run', async () => {
  for (const both of [true, false]) {
    const f = selectionFixture({
      setup(dir) {
        mkdirSync(join(dir, 'app'));
        renameSync(join(dir, 'tickets'), join(dir, 'app/tickets'));
        renameSync(join(dir, 'src'), join(dir, 'app/src'));
        put(dir, 'spec/notes.md', '# Notes\n');
      },
      select: false,
      configure(cfg) { cfg.projectRoot = '../app'; },
    });
    await start(f, 'implementer');
    config(f.fx.repo, (cfg) => { cfg.stageTestCommand = f.selected; });
    commit(f.fx, 'Enable stage selection');
    gitOk(f.fx, 'update-ref', 'refs/heads/main', gitOk(f.fx, 'rev-parse', 'HEAD'));
    append(f.fx.repo, 'spec/notes.md', '\nAdditional notes.\n');
    commit(f.fx, 'Edit notes outside the project');
    if (both) edit(join(f.fx.repo, 'app'));
    const flags = ['--tickets', join(f.fx.repo, 'app/tickets')];
    const args = both ? ['check-report', 'implementer', TASK] : ['ticket', 'advance', TASK, '--report', '-'];
    const out = await f.fx.spec(message('implementer'), ...args, ...flags);
    expect(f.calls()).toEqual([expect.objectContaining({ mode: 'full', cwd: realpathSync(join(f.fx.repo, 'app')), base: '', args: [] })]);
    // Full-only selection does not exempt the report from spec lint.
    expect(out.code, out.stdout + out.stderr).toBe(1);
    expect(out.stdout + out.stderr).toMatch(/lint is not clean: .*notes\.md:1 L002/);
  }
}, TIMEOUT);

it('PIP-009/S11 The command runs in the project root, in a shell, with a time limit', async () => {
  const f = selectionFixture();
  const fresh = await f.fx.spec('', 'test');
  expect(fresh.code, fresh.stdout + fresh.stderr).toBe(0);
  expect(f.calls()).toEqual([expect.objectContaining({ mode: 'full', cwd: realpathSync(f.fx.repo), shell: '/bin/sh' })]);

  f.results('full', [passed(SMOKE)], { timeout: true });
  vi.stubEnv('SPEC_TEST_RUN_TIMEOUT_MS', '1000');
  try {
    const timed = await f.fx.spec('', 'test');
    expect(timed.code).toBe(1);
    expect(timed.stderr.split('\n')).toContain('spec test: the test command timed out after 1s');
  } finally {
    vi.unstubAllEnvs();
  }
  expect(f.modes()).toEqual(['full', 'full', 'full']);
}, TIMEOUT);

it('PIP-023/S3 A run that covers its scenarios is accepted', async () => {
  const f = await proposal('implementer');
  f.results('selected', [passed(PRV), passed(SET)]);
  f.results('full', [failed(PRV)], { code: 1 });
  expect(checkJson(await check(f, 'implementer', PROP))).toMatchObject({ ok: true, problems: [] });
  expect(f.modes()).toEqual(['selected']);

  const bug = 'BUG-301';
  const unchanged = selectionFixture({ setup(dir) {
    setTicket(dir, bug, (source) => withHistory(source, [testsDone]));
  } });
  await start(unchanged, 'implementer', bug);
  commit(unchanged.fx, 'Put the running ticket in the common baseline');
  gitOk(unchanged.fx, 'update-ref', 'refs/heads/main', gitOk(unchanged.fx, 'rev-parse', 'HEAD'));
  expect(gitOk(unchanged.fx, 'diff', '--name-only', 'main')).toBe('');
  unchanged.results('full', [passed('PRV-002/S3 Fallback provider also rate-limits')]);
  expect(checkJson(await check(unchanged, 'implementer', bug))).toMatchObject({ ok: true, problems: [] });
  expect(unchanged.modes()).toEqual(['full']);

  const outside = await proposal('implementer', { setup: {
    setup(dir) {
      mkdirSync(join(dir, 'app'));
      renameSync(join(dir, 'tickets'), join(dir, 'app/tickets'));
      renameSync(join(dir, 'src'), join(dir, 'app/src'));
    },
    configure(cfg) { cfg.projectRoot = '../app'; },
  } });
  edit(join(outside.fx.repo, 'app'));
  outside.results('selected', [passed(PRV), passed(SET)]);
  outside.results('full', [passed(PRV)]);
  expect(checkJson(await check(outside, 'implementer', PROP))).toMatchObject({ ok: false, problems: [missing('SET-001/S4')] });
  outside.results('full', [passed(PRV), passed(SET)]);
  const outsidePass = await cli(outside.fx.repo, 'spec', message('implementer', PROP), ['check-report', 'implementer', PROP, '--fresh', '--format', 'json']);
  expect(outsidePass.code, outsidePass.stderr).not.toBe(2);
  expect(checkJson(outsidePass)).toMatchObject({ ok: true, problems: [] });
  expect(outside.modes()).toEqual(['full', 'full']);
}, TIMEOUT);
