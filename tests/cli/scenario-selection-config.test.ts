import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { REPO, gitFixture, writeFixtureReport } from '../helpers';
import { safeJson } from './build-lane-fixture';
import { tree } from './next-waits-fixture';
import {
  advance, append, approved, check, checkJson, cli, commit, config, entry, gitOk, message, put, setTicket,
  start, testsDone, withHistory, PROP, TASK, TIMEOUT,
} from './stage-selection-fixture';
import {
  callsSince, CONFIG, FIRST, omitKeptPolicy, runningBaseline, scenarioCommand, scenarioFixture, seed,
} from './scenario-selection-fixture';

type Finding = { rule: string; message: string; file: string };
const findings = (out: { stdout: string }) => safeJson<{ findings: Finding[] }>(out.stdout)?.findings ?? [];

it.each(['omitted', 'globs only', 'branch command', 'branch globs', 'both commands'] as const)(
  'FMT-002/S29 Scenario file selection is opt-in and accepts a report destination (%s)', async (variant) => {
    const f = scenarioFixture({ configure(cfg) {
      if (variant !== 'both commands') delete cfg.scenarioTestCommand;
      if (variant === 'globs only') cfg.alwaysRunTestGlobs = ['tests/PRV-002.test.ts'];
      else {
        delete cfg.fullSuiteGlobs;
        delete cfg.alwaysRunTestGlobs;
      }
    } });
    if (variant === 'both commands') await seed(f);
    if (variant.startsWith('branch')) gitOk(f.fx, 'switch', '-qc', 'ticket/' + TASK);
    if (variant === 'branch command') config(f.fx.repo, (cfg) => { cfg.scenarioTestCommand = scenarioCommand(f.selected); });
    if (variant === 'branch globs') config(f.fx.repo, (cfg) => { cfg.alwaysRunTestGlobs = ['tests/PRV-002.test.ts']; });
    if (variant.startsWith('branch')) {
      commit(f.fx, 'Configure selection on the ticket branch');
      gitOk(f.fx, 'switch', '-q', 'main');
    }
    await start(f, 'implementer');
    append(f.fx.repo, 'src/app.ts', '\n// Stage change.\n');
    const lint = await f.fx.spec('', 'lint', '--format', 'json');
    expect.soft(lint.code, lint.stdout + lint.stderr).toBe(0);
    expect.soft(findings(lint).map(({ rule }) => rule).filter((rule) => rule === 'L040'))
      .toEqual(['both commands', 'branch command'].includes(variant) ? ['L040'] : []);
    const before = f.calls().length;
    const out = await check(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    callsSince(f, before, [variant === 'both commands' ? 'scenario' : variant.startsWith('branch') ? 'full' : 'selected']);
  }, TIMEOUT);

it.each([
  ...[' ', 'run-tests {testFiles}', 'run-tests {report}', 'run-tests {testFiles} {testFiles} {report}',
    'run-tests "{testFiles}" {report}', "run-tests '{testFiles}' {report}",
    'run-tests --path={testFiles} {report}', 'run-tests {testFiles} {report} {unknown}',
  ].map((value) => ['scenarioTestCommand', value] as const),
  ...['alwaysRunTestGlobs', 'fullSuiteGlobs'].flatMap((key) =>
    ['tests/**', [3], [''], ['/tmp/tests'], ['tests\\a'], ['tests/./a'], ['tests/../a']].map((value) => [key, value] as const)),
])('FMT-002/S30 Bad scenario selection config is a configuration error (%s = %j)', async (key, value) => {
  const f = scenarioFixture({ configure(cfg) { delete cfg.scenarioTestCommand; delete cfg.fullSuiteGlobs; } });
  await start(f, 'implementer');
  config(f.fx.repo, (cfg) => { cfg[key] = value; });
  const lint = await f.fx.spec('', 'lint', '--format', 'json');
  expect.soft(lint.code, lint.stdout + lint.stderr).toBe(1);
  expect.soft(findings(lint).some(({ rule, file, message }) => rule === 'L001' && file === 'config.json' && message.includes(key)))
    .toBe(true);
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).not.toBe(0);
  expect.soft(out.stdout + out.stderr).toContain(key);
  expect.soft(f.calls()).toEqual([]);
  config(f.fx.repo, (cfg) => { cfg[key] = key === 'scenarioTestCommand' ? scenarioCommand(f.selected) : ['tests/**']; });
  const repaired = await f.fx.spec('', 'lint', '--format', 'json');
  expect.soft(repaired.code, repaired.stdout + repaired.stderr).toBe(0);
}, TIMEOUT);

it('FMT-002/S30 Bad scenario selection config is a configuration error (invalid base only)', async () => {
  const f = scenarioFixture();
  await start(f, 'implementer');
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => { cfg.scenarioTestCommand = 'run-tests {report}'; });
  commit(f.fx, 'Change only the committed base to an invalid selection command', base);
  const out = await check(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(1);
  expect.soft(checkJson(out).problems[0]).toBe('cannot read stage policy from committed config spec/config.json on main');
  expect.soft(out.stdout).toContain('final review: cannot determine ticket changes');
  callsSince(f, 0, []);
}, TIMEOUT);

it.each(['omitted', 'empty', 'nonempty', 'command absent', 'ticket only'] as const)(
  'LNT-003/S34 Scenario selection without full-suite globs warns (%s)', async (variant) => {
    const f = scenarioFixture({ configure(cfg) {
      if (variant === 'omitted') delete cfg.fullSuiteGlobs;
      if (variant === 'empty' || variant === 'ticket only' || variant === 'command absent') cfg.fullSuiteGlobs = [];
      if (variant === 'command absent') {
        delete cfg.scenarioTestCommand;
        delete cfg.fullSuiteGlobs;
      }
    } });
    const target = variant === 'ticket only' ? 'tickets/' + TASK + '.md' : CONFIG;
    const lint = await f.fx.spec('', 'lint', '--format', 'json', '--files', target);
    expect.soft(lint.code, lint.stdout + lint.stderr).toBe(0);
    const warnings = findings(lint).filter(({ rule }) => rule === 'L040');
    expect.soft(warnings).toEqual(variant === 'omitted' || variant === 'empty' ? [expect.objectContaining({
      file: 'config.json', line: 1, id: null, severity: 'warning', rule: 'L040',
      message: 'scenarioTestCommand is set but fullSuiteGlobs is empty',
      fix: 'add project-relative fullSuiteGlobs for test setup and config files',
    })] : []);
  }, TIMEOUT);

type Role = 'tester' | 'implementer';
const legacyLine = {
  tester: 'Run `spec test` to see the results.',
  implementer: 'Run `spec test` or `spec test <scenario ID>`. All tests must pass before you finish.',
};
const local = 'Local instructions for this project: inspect the fixture report.';

async function delegatedPrompt(role: Role, variant: 'opted in' | 'branch removes' | 'old installed' | 'omitted' | 'branch adds' | 'unreadable') {
  const old = variant === 'old installed';
  const baseEnabled = variant === 'omitted' || variant === 'branch removes' || old || variant === 'unreadable';
  const rolePath = `spec/roles/${role}.md`;
  const fx = gitFixture('scoped-stage-prompt', { setup(dir) {
    const shipped = readFileSync(join(REPO, 'roles', role + '.md'), 'utf8');
    const frontmatter = shipped.split('---').slice(0, 2).join('---') + '---\n';
    put(dir, rolePath, old ? frontmatter + legacyLine[role] + '\n' : shipped);
    put(dir, 'spec/roles/_shared.md', readFileSync(join(REPO, 'roles', '_shared.md'), 'utf8'));
    put(dir, `spec/roles/${role}.local.md`, local + '\n');
    setTicket(dir, PROP, (t) => withHistory(t, [entry('spec-writer'), approved, ...(role === 'implementer' ? [testsDone] : [])]));
    config(dir, (cfg) => {
      cfg.stageTestCommand = 'changed-tests {files} {report}';
      cfg.fullSuiteGlobs = ['package*.json'];
      cfg.alwaysRunTestGlobs = ['tests/smoke.test.ts'];
      if (baseEnabled) cfg.scenarioTestCommand = 'scenario-tests {testFiles} {report}';
    });
  } });
  const wt = tree(fx, PROP);
  if (variant === 'branch adds' || variant === 'branch removes') {
    config(wt, (cfg) => {
      if (variant === 'branch adds') cfg.scenarioTestCommand = 'scenario-tests {testFiles} {report}';
      else delete cfg.scenarioTestCommand;
    });
    commit(fx, 'Change selection on the ticket branch', wt);
  }
  if (variant === 'unreadable') {
    // Keep an independently readable branch config when the historical blob is unavailable.
    append(wt, CONFIG, '\n');
    commit(fx, 'Write a distinct config blob on the ticket branch', wt);
  }
  const movesBase = variant === 'opted in' || variant === 'omitted';
  const running = movesBase || variant === 'unreadable';
  if (running) {
    const started = await cli(wt, 'spec', '', ['ticket', 'start', PROP, role]);
    expect(started.code, started.stdout + started.stderr).toBe(0);
  }
  if (movesBase) {
    config(fx.repo, (cfg) => {
      if (variant === 'opted in') cfg.scenarioTestCommand = 'scenario-tests {testFiles} {report}';
      else delete cfg.scenarioTestCommand;
    });
    commit(fx, 'The base tip changes opt-in after the stage starts');
  }
  const hash = gitOk(fx, 'rev-parse', 'main:' + CONFIG);
  const blob = join(fx.repo, '.git', 'objects', hash.slice(0, 2), hash.slice(2));
  const parked = blob + '.unavailable';
  const installed = readFileSync(join(fx.repo, rolePath), 'utf8');
  if (variant === 'unreadable') renameSync(blob, parked);
  try {
    const out = await cli(wt, 'spec', '', ['next', PROP, '--format', 'json']);
    expect.soft(out.code, out.stdout + out.stderr).toBe(running ? 1 : 0);
    const task = safeJson<{ task: string; worktree: string; role: string; action: string }>(out.stdout);
    expect.soft(task, out.stdout).toMatchObject(running
      ? { role, action: 'waiting', reason: { kind: 'running' } }
      : { role, action: 'delegate' });
    expect.soft(readFileSync(join(task?.worktree ?? wt, rolePath), 'utf8')).toBe(installed);
    return (task?.task ?? '').split('\n## Working folder\n')[0] ?? '';
  } finally {
    if (variant === 'unreadable') renameSync(parked, blob);
  }
}

const scoped = /(?:run|execute)[^.\n]*(?:only|limit|restrict)[^.\n]*(?:ticket[^.\n]*(?:test|scenario)|scenario[^.\n]*test)/i;
const filtered = /`[^\n`]*\bspec test <scenario ID>`/;
const unfiltered = /`[^\n`]*\bspec test`/;

it('PIP-017/S24 Opted-in tester and implementer prompts ask for the ticket\'s tests', async () => {
  for (const role of ['tester', 'implementer'] as const) {
    for (const variant of ['opted in', 'branch removes'] as const) {
      const prompt = await delegatedPrompt(role, variant);
      const workingInstruction = prompt.split('\n').find((line) => scoped.test(line)) ?? '';
      expect.soft(prompt).toContain(local);
      // One call after each meaningful edit, with the ticket ID or all the scenario IDs.
      expect.soft(workingInstruction).toContain('`.claude/skills/chat-spec/scripts/spec test <ticket ID>`');
      expect.soft(workingInstruction).toContain('`.claude/skills/chat-spec/scripts/spec test <scenario ID>...`');
      expect.soft(workingInstruction).toMatch(/\bone (?:call|invocation)\b/i);
      expect.soft(workingInstruction).toMatch(/meaningful edit/i);
      expect.soft(prompt).not.toMatch(filtered);
      // Running the same IDs again with nothing changed needs a stated reason.
      expect.soft(prompt).toMatch(/\breason\b[^\n]*\b(?:again|rerun|re-run)|\b(?:again|rerun|re-run)[^\n]*\breason\b/i);
      expect.soft(prompt).toMatch(/nothing (?:has )?changed|\bunchanged\b|without (?:a |any )?change/i);
      expect.soft(workingInstruction).not.toMatch(/\bor\b[^.\n]*(?:test files|vitest|test runner)|\b(?:directly|via)\b[^.\n]*(?:test files|vitest|test runner)/i);
      expect.soft(prompt).not.toMatch(/^\s*-\s*(?:run|execute|use)\b[^.\n]*(?:\bvitest\b|\btest files\b|\btest runner\b)/im);
      expect.soft(prompt).toMatch(role === 'tester' ? /(?:fail|red)[^\n]*before[^\n]*(?:implement|code)/i : /(?:tests?[^\n]*pass|pass[^\n]*tests?)/i);
      if (role === 'implementer') {
        const repair = prompt.split('\n').find((line) => /\btestEdits\b/.test(line) && /\brepair\w*\b/i.test(line)) ?? '';
        expect.soft(repair, 'the scoped implementer prompt lists test repairs under testEdits').toMatch(/\b(?:list|record)\b/i);
      }
      expect.soft(prompt).not.toMatch(unfiltered);
    }
    const old = await delegatedPrompt(role, 'old installed');
    expect.soft(old).toContain(local);
    expect.soft(old).toContain(legacyLine[role].replaceAll('`spec test', '`.claude/skills/chat-spec/scripts/spec test'));
    expect.soft(old).not.toMatch(scoped);
  }
}, TIMEOUT);

it.each([
  ['tester', 'omitted'], ['tester', 'branch adds'], ['tester', 'unreadable'],
  ['implementer', 'omitted'], ['implementer', 'branch adds'], ['implementer', 'unreadable'],
] as const)('PIP-017/S25 Tester and implementer tasks keep their instructions without opt-in (%s, %s)', async (role, variant) => {
  const prompt = await delegatedPrompt(role, variant);
  expect.soft(prompt).toContain(local);
  expect.soft(prompt).toMatch(unfiltered);
  expect.soft(prompt).not.toMatch(scoped);
  if (role === 'tester') expect.soft(prompt).toMatch(/Run `[^\n`]*\bspec test` to see the results\./);
  else {
    expect.soft(prompt).toMatch(filtered);
    expect.soft(prompt).toContain('All tests must pass before you finish.');
  }
}, TIMEOUT);

it.each(['file', 'stdin', 'stored', 'hook'] as const)('PIP-026/S1 Both stage check entry points use the selected command (%s)', async (intake) => {
  const f = scenarioFixture();
  await seed(f);
  config(f.fx.repo, (cfg) => { delete cfg.scenarioTestCommand; });
  commit(f.fx, 'Fork with changed-path selection only');
  const next = await f.fx.spec('', 'next', TASK, '--format', 'json');
  const worktree = safeJson<{ worktree: string }>(next.stdout)?.worktree;
  expect(worktree, next.stdout + next.stderr).toBeDefined();
  if (!worktree) return;
  config(f.fx.repo, (cfg) => { cfg.scenarioTestCommand = scenarioCommand(f.selected); });
  commit(f.fx, 'Add the scenario command at the diverged base tip');
  append(worktree, 'src/app.ts', '\n// Stage change.\n');
  const input = message('implementer');
  const reportPath = join(f.scratch, 'final.md');
  writeFixtureReport(reportPath, input);
  const before = f.calls().length;
  const checked = await cli(worktree, 'spec', '', ['check-report', 'implementer', TASK, '--report-file', reportPath]);
  expect.soft(checked.code, checked.stdout + checked.stderr).toBe(0);
  callsSince(f, before, ['scenario'], [FIRST]);
  rmSync(f.kept(TASK), { force: true });
  const after = f.calls().length;
  if (intake === 'stored') {
    const { saveReport } = await import('../../src/io/report-store');
    saveReport(worktree, TASK, input);
  }
  const args = intake === 'file' ? ['--report-file', reportPath] : intake === 'stdin' ? ['--report', '-'] : [];
  const out = intake === 'hook'
    ? await f.fx.spec(JSON.stringify({ cwd: f.fx.repo, hook_event_name: 'SubagentStop', last_assistant_message: input }), 'hook', 'claude-code', 'subagent-stop')
    : await f.fx.spec(intake === 'stdin' ? input : '', 'ticket', 'advance', TASK, ...args);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  callsSince(f, after, ['scenario'], [FIRST]);
}, TIMEOUT);

it('PIP-026/S3 Changed-path selection needs changed paths', async () => {
  const f = scenarioFixture();
  await seed(f);
  config(f.fx.repo, (cfg) => { delete cfg.scenarioTestCommand; });
  commit(f.fx, 'Fork config has changed-path selection only');
  await start(f, 'implementer');
  runningBaseline(f);
  const base = join(f.scratch, 'base');
  gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
  config(base, (cfg) => { cfg.scenarioTestCommand = scenarioCommand(f.selected); });
  commit(f.fx, 'The resolved policy opts in to scenario selection', base);
  const before = f.calls().length;
  const checked = await check(f);
  expect.soft(checkJson(checked).ok, checked.stdout + checked.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
}, TIMEOUT);

it('PIP-026/S1 Both stage check entry points use the selected command (a legacy-only config edit forces a full run)', async () => {
  const f = scenarioFixture({ configure(cfg) {
    delete cfg.scenarioTestCommand;
    delete cfg.fullSuiteGlobs;
  } });
  await start(f, 'implementer');
  runningBaseline(f);
  append(f.fx.repo, CONFIG, '\n');
  commit(f.fx, 'Whitespace-only config edit');
  const checked = await check(f);
  expect.soft(checkJson(checked).ok, checked.stdout + checked.stderr).toBe(true);
  callsSince(f, 0, ['full'], []);
  rmSync(f.kept(TASK), { force: true });
  const before = f.calls().length;
  const out = await advance(f);
  expect.soft(out.code, out.stdout + out.stderr).toBe(0);
  callsSince(f, before, ['full'], []);
}, TIMEOUT);

it.each(['same', 'unrelated base commit', 'changed base budget', 'older entry'] as const)(
  'PIP-008/S26 Anything that differs runs the tests again (full fallback, %s)', async (variant) => {
    const f = scenarioFixture({ configure(cfg) {
      delete cfg.scenarioTestCommand;
      delete cfg.fullSuiteGlobs;
    } });
    await start(f, 'implementer');
    runningBaseline(f);
    const before = f.calls().length;
    const checked = await check(f);
    expect.soft(checkJson(checked).ok, checked.stdout + checked.stderr).toBe(true);
    callsSince(f, before, ['full']);
    if (variant === 'unrelated base commit' || variant === 'changed base budget') {
      const base = join(f.scratch, 'base');
      gitOk(f.fx, 'worktree', 'add', '-q', base, 'main');
      if (variant === 'unrelated base commit') put(base, 'base-note.txt', 'Unrelated base change\n');
      else config(base, (cfg) => { cfg.budgets = { 'size.feature': 240 }; });
      commit(f.fx, 'Move the base without changing the merge base', base);
    }
    if (variant === 'older entry') {
      expect(existsSync(f.kept(TASK))).toBe(true);
      omitKeptPolicy(f.kept(TASK));
    }
    const after = f.calls().length;
    const out = await advance(f);
    expect.soft(out.code, out.stdout + out.stderr).toBe(0);
    const reuse = variant === 'same' || variant === 'unrelated base commit';
    callsSince(f, after, reuse ? [] : ['full']);
    if (reuse) expect.soft(out.stderr).toMatch(/^tests: reused /m);
    else expect.soft(out.stderr).not.toMatch(/^tests: reused /m);
  }, TIMEOUT);
