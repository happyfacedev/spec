import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_SPEC, REPO, gitFixture, tempDir as makeTempDir, trackChild } from '../helpers';
import { run } from '../../src/cli/run';
import { testGitEnv } from '../git-environment';
import { laterCli } from './later-cli-fixture';
import { waitFor } from './stage-selection-fixture';

const PLUGIN = join(REPO, 'plugin/scripts/spec');
const PACKAGE_VERSION = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { version: string }).version;
const [MAJOR, MINOR, PATCH] = PACKAGE_VERSION.split('.').map(Number);
const NEWER_VERSION = `${MAJOR ?? 0}.${MINOR ?? 0}.${(PATCH ?? 0) + 1}`;
const OLDER_VERSION = '0.0.0';
const SESSION_START = ['hook', 'claude-code', 'session-start'];
const VERIFY_HISTORY = ['verify-history', '--since', 'HEAD', '--format', 'json'];
const tempDir = (): string => makeTempDir('spec-plugin-cli-');
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  delete env.SPEC_ROOT;
  delete env.CLAUDE_PROJECT_DIR;
  delete env.SPEC_CLI_DELEGATED;
  delete env.SPEC_PLUGIN_VERSION;
  return env;
};
const fixtureProject = (): string => {
  const repo = tempDir();
  cpSync(FIXTURE_SPEC, join(repo, 'spec'), { recursive: true });
  return repo;
};

function writePinnedLauncher(repo: string, lines: string[]): void {
  const bin = join(repo, '.spec/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'spec.cjs'), 'pinned');
  writeFileSync(join(bin, 'spec'), ['#!/usr/bin/env node', ...lines, ''].join('\n'), { mode: 0o755 });
}

function launch(launcher: string, repo: string, args: string[], input?: string, env = cleanEnv()) {
  return spawnSync(launcher, args, { cwd: repo, env: testGitEnv(env), input, encoding: 'utf8', timeout: 30_000 });
}

function sessionInput(repo: string, agent = 'main'): string {
  return JSON.stringify({ cwd: repo, agent });
}

function sessionContext(stdout: string): string {
  return (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
}

function upgradeHint(newer: string, older: string): string {
  return `spec plugin ${newer} is newer than this project's ${older}: edit/commit/history enforcement needs upgrade; run .spec/bin/spec upgrade`;
}

function writeSessionPin(repo: string, context: string): void {
  const output = JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } });
  writePinnedLauncher(repo, [
    `if (process.argv[2] === '--version') process.stdout.write('spec ${OLDER_VERSION}\\n');`,
    `else if (process.env.SPEC_PLUGIN_VERSION === ${JSON.stringify(PACKAGE_VERSION)}) process.stdout.write(${JSON.stringify(output)});`,
    "else { process.stderr.write('missing plugin version'); process.exitCode = 1; }",
  ]);
}

describe('CLI-001 plugin handover', () => {
  it('CLI-001/S18 Git commands from verify-history inherit neither handover value', () => {
    const { repo } = gitFixture('spec-handover-git');
    const pin = join(repo, '.spec/bin/spec');
    const launcher = readFileSync(pin, 'utf8');
    const bin = tempDir();
    const pinLog = join(bin, 'pin-pid');
    const gitLog = join(bin, 'git-env');
    writeFileSync(pin, launcher.replace('\n', `\nprocess.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(pinLog)}, String(process.pid));\n`));
    const path = cleanEnv().PATH ?? '';
    writeFileSync(join(bin, 'git'), [
      '#!/usr/bin/env node',
      "const { appendFileSync } = require('node:fs');",
      "const { spawnSync } = require('node:child_process');",
      'const { SPEC_CLI_DELEGATED, SPEC_PLUGIN_VERSION } = process.env;',
      `appendFileSync(${JSON.stringify(gitLog)}, JSON.stringify({ parent: process.ppid, command: process.argv[2], SPEC_CLI_DELEGATED, SPEC_PLUGIN_VERSION }) + '\\n');`,
      `const git = spawnSync('git', process.argv.slice(2), { stdio: 'inherit', env: { ...process.env, PATH: ${JSON.stringify(path)} } });`,
      'process.exitCode = git.status ?? 1;',
      '',
    ].join('\n'), { mode: 0o755 });
    const env = { ...cleanEnv(), PATH: `${bin}${delimiter}${path}`, SPEC_PLUGIN_VERSION: NEWER_VERSION };
    for (const [source, guard] of [[pin, '1'], [PLUGIN, 'caller']] as const) {
      writeFileSync(pinLog, '');
      writeFileSync(gitLog, '');
      const result = launch(source, repo, VERIFY_HISTORY, undefined, { ...env, SPEC_CLI_DELEGATED: guard });
      expect(result.status, result.stderr).toBe(0);
      const invocations = readFileSync(gitLog, 'utf8').trim().split('\n').filter(Boolean)
        .map((line) => JSON.parse(line) as { parent: number; command: string });
      const pinPid = Number(readFileSync(pinLog, 'utf8'));
      expect(invocations.some(({ parent, command }) => parent === pinPid && command === 'rev-list'), `history scan ran via ${source}`).toBe(true);
      for (const invocation of invocations) {
        expect(invocation).not.toHaveProperty('SPEC_CLI_DELEGATED');
        expect(invocation).not.toHaveProperty('SPEC_PLUGIN_VERSION');
      }
    }
  });

  it('CLI-001/S19 Overlapping session-start calls keep their own plugin versions', async () => {
    const { repo } = gitFixture('spec-handover-overlap');
    const pin = join(repo, '.spec/bin/spec');
    const input = sessionInput(repo);
    const baseline = launch(pin, repo, SESSION_START, input);
    expect(baseline.status, baseline.stderr).toBe(0);
    const context = sessionContext(baseline.stdout);
    expect(context.trim()).not.toBe('');
    expect(context).not.toContain('spec plugin ');

    // Signal only after the actual CLI has tried to read from the still-open stdin pipe.
    const ready = join(tempDir(), 'stdin-waiting');
    const launcher = readFileSync(pin, 'utf8');
    const probe = [
      'const stdin = process.stdin;',
      'const originalRead = stdin.read;',
      'stdin.read = function (...args) {',
      '  const value = originalRead.apply(this, args);',
      '  if (value === null && !this.readableEnded) {',
      '    stdin.read = originalRead;',
      `    process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(ready)}, '');`,
      '  }',
      '  return value;',
      '};',
    ].join('\n');
    writeFileSync(pin, launcher.replace('\n', `\n${probe}\n`));

    const first = trackChild(spawn(pin, SESSION_START, {
      cwd: repo, env: testGitEnv({ ...cleanEnv(), SPEC_PLUGIN_VERSION: NEWER_VERSION }), stdio: ['pipe', 'pipe', 'pipe'],
    }));
    let stdout = '';
    let stderr = '';
    first.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    first.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const finished = new Promise<number | null>((resolve, reject) => {
      first.once('close', resolve);
      first.once('error', reject);
    });
    try {
      await waitFor(() => existsSync(ready), finished, 'the first session-start is waiting for stdin', 30_000);
      const secondVersion = `${(MAJOR ?? 0) + 1}.0.0`;
      const second = launch(pin, repo, SESSION_START, input, { ...cleanEnv(), SPEC_PLUGIN_VERSION: secondVersion });
      expect(second.status, second.stderr).toBe(0);
      expect([first.exitCode, first.signalCode]).toEqual([null, null]);
      first.stdin.end(input);
      const code = await finished;
      expect(code, stderr).toBe(0);
      const lines = context.split('\n');
      expect(sessionContext(stdout).split('\n')).toEqual([...lines, upgradeHint(NEWER_VERSION, PACKAGE_VERSION)]);
      expect(sessionContext(second.stdout).split('\n')).toEqual([...lines, upgradeHint(secondVersion, PACKAGE_VERSION)]);
    } finally {
      if (first.exitCode === null) first.kill();
    }
  }, 90_000);

  it('CLI-001/S20 Only the exact guard value prevents a repeat handover', async () => {
    const repo = fixtureProject();
    const received = join(tempDir(), 'handover');
    writePinnedLauncher(repo, [
      `if (process.argv[2] === '--version') process.stdout.write('spec ${PACKAGE_VERSION}\\n');`,
      `else require('node:fs').appendFileSync(${JSON.stringify(received)}, JSON.stringify(process.env.SPEC_CLI_DELEGATED) + '\\n');`,
    ]);
    const invoke = (guard?: string) => run({
      argv: SESSION_START, cwd: repo, scriptPath: PLUGIN,
      env: guard === undefined ? cleanEnv() : { ...cleanEnv(), SPEC_CLI_DELEGATED: guard },
      stdin: () => Promise.resolve(sessionInput(repo)),
    });

    const local = await invoke('1');
    expect(local.code, local.stderr).toBe(0);
    expect(sessionContext(local.stdout)).not.toBe('');
    expect(existsSync(received)).toBe(false);
    const guards = [undefined, '', '01', 'true'];
    for (const [index, guard] of guards.entries()) {
      const delegated = await invoke(guard);
      expect(delegated.code, delegated.stderr).toBe(0);
      expect(readFileSync(received, 'utf8').trim().split('\n'), `incoming guard: ${String(guard)}`)
        .toEqual(Array<string>(index + 1).fill('"1"'));
    }
  });

  it('CLI-001/S21 Version, detect, init and upgrade stay with the plugin launcher', () => {
    const repo = fixtureProject();
    const pinCalls = join(tempDir(), 'pinned-commands');
    writePinnedLauncher(repo, [
      `require('node:fs').appendFileSync(${JSON.stringify(pinCalls)}, process.argv[2] + '\\n');`,
      `if (process.argv[2] === '--version') process.stdout.write('spec ${OLDER_VERSION}\\n');`,
    ]);
    const env = { ...cleanEnv(), SPEC_HARNESS: 'claude-code', HOME: tempDir(), SPEC_PLUGIN_ROOT: '' };
    const roles = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer'];
    expect(launch(PLUGIN, repo, ['--version'])).toMatchObject({ status: 0, stdout: `spec ${PACKAGE_VERSION}\n` });

    // Setup invokes the absolute installed launcher for this same command before a spec exists.
    for (const [project, state] of [[repo, 'spec'], [tempDir(), 'empty']] as const) {
      const out = launch(PLUGIN, project, ['detect', '--format', 'json'], undefined, env);
      expect(out.status, out.stderr).toBe(0);
      expect(JSON.parse(out.stdout)).toMatchObject({
        state, git: false, dirty: false, stacks: [], harness: 'claude-code', editMode: 'default',
        missingModels: ['spec-writer', 'tester', 'implementer', 'reviewer'],
        models: roles.map((role) => ({ role, model: null, effort: null, skipped: [] })),
      });
    }
    const init = launch(PLUGIN, repo, ['init']);
    expect(init.status).toBe(2);
    expect(init.stderr).toMatch(/^usage: spec init <repo> --name <project>/);
    expect(existsSync(pinCalls)).toBe(false);

    const upgrade = launch(PLUGIN, repo, ['upgrade'], undefined, env);
    expect(upgrade.status, upgrade.stderr).toBe(0);
    expect(upgrade.stdout).toContain(`upgraded .spec/bin/spec ${OLDER_VERSION} → ${PACKAGE_VERSION}`);
    // Upgrade may query the old version while doing its own work.
    expect(readFileSync(pinCalls, 'utf8').split('\n')).not.toContain('upgrade');
  });

  it('CLI-001/S22 Missing or non-newer versions leave session-start context as it was', () => {
    const { repo } = gitFixture('spec-handover-non-newer');
    const pin = join(repo, '.spec/bin/spec');
    const input = sessionInput(repo);
    const baseline = launch(pin, repo, SESSION_START, input);
    expect(baseline.status, baseline.stderr).toBe(0);
    const context = sessionContext(baseline.stdout);
    expect(context.trim()).not.toBe('');
    expect(context).not.toContain('spec plugin ');
    for (const version of ['', `v${NEWER_VERSION}`, PACKAGE_VERSION, OLDER_VERSION]) {
      const out = launch(pin, repo, SESSION_START, input, { ...cleanEnv(), SPEC_PLUGIN_VERSION: version });
      expect(out.status, out.stderr).toBe(0);
      expect(sessionContext(out.stdout), `incoming version: ${version}`).toBe(context);
    }
  });

  it('CLI-001/S23 The version cannot add a hint outside session-start context', async () => {
    const { repo } = gitFixture('spec-handover-other-command');
    const pin = join(repo, '.spec/bin/spec');
    const invoke = (argv: string[], input: string, env: NodeJS.ProcessEnv) =>
      run({ argv, cwd: repo, scriptPath: pin, stdin: () => Promise.resolve(input), env });
    const newer = { ...cleanEnv(), SPEC_PLUGIN_VERSION: NEWER_VERSION };
    const edit = JSON.stringify({ cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, 'spec/config.json') } });
    const beforeEdit = ['hook', 'claude-code', 'before-edit'];
    const editBaseline = await invoke(beforeEdit, edit, cleanEnv());
    expect(JSON.parse(editBaseline.stdout)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(await invoke(beforeEdit, edit, newer)).toEqual(editBaseline);

    const historyBaseline = await invoke(VERIFY_HISTORY, '', cleanEnv());
    expect(historyBaseline.code, historyBaseline.stderr).toBe(0);
    expect(JSON.parse(historyBaseline.stdout)).toMatchObject({ scanned: 0, offenders: [] });
    expect(await invoke(VERIFY_HISTORY, '', newer)).toEqual(historyBaseline);

    const subagent = sessionInput(repo, 'subagent');
    expect((await invoke(SESSION_START, subagent, cleanEnv())).stdout).toBe('');
    expect((await invoke(SESSION_START, subagent, newer)).stdout).toBe('');
  });

  it('CLI-001/S24 The plugin replaces an existing session-start upgrade hint in place', () => {
    const repo = fixtureProject();
    const preceding = 'Project workflow stays here.';
    const following = 'Ticket counts stay here.';
    writeSessionPin(repo, [preceding, upgradeHint(NEWER_VERSION, OLDER_VERSION), following].join('\n'));
    const out = launch(PLUGIN, repo, SESSION_START, sessionInput(repo));
    expect(out.status, out.stderr).toBe(0);
    expect(sessionContext(out.stdout).split('\n')).toEqual([preceding, upgradeHint(PACKAGE_VERSION, OLDER_VERSION), following]);
  });
});

describe('INS-014 Claude Code plugin CLI', () => {
  it('INS-014/S8 Project commands defer to the pinned CLI', () => {
    const fx = gitFixture('spec-handover-pinned');
    const launcher = join(tempDir(), 'launcher');
    symlinkSync(PLUGIN, launcher);
    expect(existsSync(join(launcher, '../../.claude-plugin/plugin.json'))).toBe(false);
    expect(existsSync(join(realpathSync(launcher), '../../.claude-plugin/plugin.json'))).toBe(true);
    const later = laterCli();
    expect(later.version).not.toBe(PACKAGE_VERSION);
    writePinnedLauncher(fx.repo, [
      "const fs = process.getBuiltinModule('node:fs');",
      'const argv = process.argv.slice(2);',
      "const stdin = argv[0] === 'brief' ? fs.readFileSync(0, 'utf8') : null;",
      'const { SPEC_CLI_DELEGATED, SPEC_PLUGIN_VERSION } = process.env;',
      'process.stdout.write(JSON.stringify({ argv, stdin, SPEC_CLI_DELEGATED, SPEC_PLUGIN_VERSION }));',
      "process.stderr.write('delegated stderr');",
      "process.exitCode = argv[0] === 'brief' ? 7 : 1;",
    ]);
    const calls = [
      { argv: ['brief', '--stdin', '--format', 'json'], input: 'payload from hook\n', status: 7 },
      { argv: VERIFY_HISTORY, input: null, status: 1 },
    ];
    const caller = { ...cleanEnv(), SPEC_PLUGIN_VERSION: later.version };
    for (const env of [caller, { ...caller, SPEC_CLI_DELEGATED: 'true' }]) {
      for (const { argv, input, status } of calls) {
        const out = launch(launcher, fx.repo, argv, input ?? undefined, env);
        expect(out).toMatchObject({ status, stderr: 'delegated stderr' });
        expect(JSON.parse(out.stdout)).toEqual({ argv, stdin: input, SPEC_CLI_DELEGATED: '1', SPEC_PLUGIN_VERSION: PACKAGE_VERSION });
      }
    }

    // The pinned release ships a different tester prompt from the plugin.
    const tester = 'spec/roles/tester.md';
    const original = readFileSync(join(fx.repo, tester), 'utf8');
    expect(original).not.toBe(later.tester);
    const since = fx.git('rev-parse', 'HEAD').stdout.trim();
    const accepted = 'roles: install the pinned prompt';
    const refused = 'roles: install a different prompt under the pin version';
    for (const [subject, prompt] of [[accepted, later.tester], [refused, original]] as const) {
      writeFileSync(join(fx.repo, tester), prompt);
      expect(fx.git('add', tester).code).toBe(0);
      const commit = fx.git('-c', 'core.hooksPath=/dev/null', 'commit', '--no-verify', '-q', '-m', `${subject}\n\nSpec-Roles: ${later.version}`);
      expect(commit.code, commit.stderr).toBe(0);
    }
    for (const file of ['spec', 'spec.cjs']) cpSync(join(later.bin, file), join(fx.repo, '.spec/bin', file));
    const checked = launch(PLUGIN, fx.repo, ['verify-history', '--since', since, '--format', 'json'], undefined, caller);
    expect(checked).toMatchObject({ status: 1, stderr: '' });
    const history = JSON.parse(checked.stdout) as { scanned: number; offenders: { subject: string }[] };
    expect(history.scanned).toBe(2);
    expect(history.offenders.map(({ subject }) => subject)).toEqual([refused]);
  }, 300_000);

  it('INS-014/S11 A non-plugin launcher keeps its own CLI', async () => {
    const { repo } = gitFixture('spec-handover-normal-launcher');
    const launcher = join(repo, 'bin/spec');
    mkdirSync(join(repo, 'bin'));
    cpSync(PLUGIN, launcher);
    // The marker is next to the symlink, while the actual launcher is outside that layout.
    const marked = tempDir();
    mkdirSync(join(marked, '.claude-plugin'));
    writeFileSync(join(marked, '.claude-plugin/plugin.json'), '{}');
    mkdirSync(join(marked, 'scripts'));
    const link = join(marked, 'scripts/spec');
    symlinkSync(launcher, link);
    const delegated = join(tempDir(), 'delegated');
    writePinnedLauncher(repo, [`require('node:fs').writeFileSync(${JSON.stringify(delegated)}, '');`]);
    const out = await run({ argv: VERIFY_HISTORY, env: cleanEnv(), cwd: repo, scriptPath: link });
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ base: 'main', scanned: 0, offenders: [] });
    expect(existsSync(delegated)).toBe(false);
  });

  it('INS-014/S14 A deferred next command does not wait for open stdin', async () => {
    const repo = fixtureProject();
    const bin = join(repo, '.spec/bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'spec.cjs'), '');
    writeFileSync(join(bin, 'spec'), "process.stdout.write('delegated next');");
    const child = trackChild(spawn(PLUGIN, ['next', '--format', 'json'], { cwd: repo, env: testGitEnv(cleanEnv()), stdio: ['pipe', 'pipe', 'pipe'] }));
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; timedOut: boolean }>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve({ code: null, signal: null, timedOut: true });
      }, 2_000);
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal, timedOut: false });
      });
    });
    expect(result.timedOut, stderr).toBe(false);
    expect(result.code, `${stderr}\n${stdout}`).toBe(0);
    expect(stdout).toBe('delegated next');
  });

  it('INS-014/S9 A newer plugin warns inside session-start JSON', () => {
    const repo = fixtureProject();
    const context = ['Project workflow', 'Ticket counts'];
    writeSessionPin(repo, context.join('\n'));
    const input = sessionInput(repo);
    const pinned = launch(join(repo, '.spec/bin/spec'), repo, SESSION_START, input, {
      ...cleanEnv(), SPEC_PLUGIN_VERSION: PACKAGE_VERSION,
    });
    expect(pinned.status, pinned.stderr).toBe(0);
    expect(sessionContext(pinned.stdout)).toBe(context.join('\n'));

    const out = launch(PLUGIN, repo, SESSION_START, input);
    expect(out.status, out.stderr).toBe(0);
    expect(sessionContext(out.stdout).split('\n')).toEqual([...context, upgradeHint(PACKAGE_VERSION, OLDER_VERSION)]);
  });

  it('INS-015/S22 A newer plugin keeps old pinned hooks silent and asks for upgrade', () => {
    const repo = fixtureProject();
    const bin = join(repo, '.spec/bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'spec.cjs'), 'pinned');
    writeFileSync(join(bin, 'spec'), [
      '#!/usr/bin/env node',
      "const args = process.argv.slice(2);",
      "if (args[0] === '--version') process.stdout.write('spec 0.0.1\\n');",
      "else if (args[2] === 'session-start') process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'ticket workflow' } }) + '\\n');",
      "else { process.stderr.write('unknown hook event ' + args[2] + '; events: session-start\\n'); process.exitCode = 1; }",
      '',
    ].join('\n'));
    const unknown = spawnSync(PLUGIN, ['hook', 'claude-code', 'before-edit'], { cwd: repo, env: testGitEnv(cleanEnv()), input: '{}', encoding: 'utf8' });
    expect(unknown).toMatchObject({ status: 0, stdout: '', stderr: '' });
    // The new events stay silent too, for a payload that is not a spec stage request.
    const agent = (prompt: string) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { prompt, subagent_type: 'general-purpose' } });
    const unrelated: [string, string][] = [
      ['before-agent', agent('Explore the repo')],
      ['before-handback', JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', tool_input: { message: 'Done.' } })],
      ['subagent-start', JSON.stringify({ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'general-purpose' })],
      ['subagent-stop', JSON.stringify({ hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'general-purpose', last_assistant_message: 'Done.' })],
    ];
    for (const [event, input] of unrelated) {
      expect(spawnSync(PLUGIN, ['hook', 'claude-code', event], { cwd: repo, env: testGitEnv(cleanEnv()), input, encoding: 'utf8' }), event).toMatchObject({ status: 0, stdout: '', stderr: '' });
    }
    // Except a before-agent spec stage request, which is refused and names the upgrade (INS-020/S20).
    const stageRequest = spawnSync(PLUGIN, ['hook', 'claude-code', 'before-agent'], { cwd: repo, env: testGitEnv(cleanEnv()), input: agent('spec:TASK-101'), encoding: 'utf8' });
    expect(stageRequest.status).toBe(0);
    expect(stageRequest.stdout, `a refusal on stdout; stderr: ${stageRequest.stderr}`).not.toBe('');
    const refusal = (JSON.parse(stageRequest.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;
    expect(refusal.permissionDecision).toBe('deny');
    expect(refusal.permissionDecisionReason.startsWith('spec could not prepare TASK-101: ')).toBe(true);
    expect(refusal.permissionDecisionReason).toContain('.spec/bin/spec upgrade');
    const session = spawnSync(PLUGIN, ['hook', 'claude-code', 'session-start'], { cwd: repo, env: testGitEnv(cleanEnv()), input: '{}', encoding: 'utf8' });
    expect(session.status).toBe(0);
    const context = (JSON.parse(session.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    expect(context).toContain('edit/commit/history enforcement needs upgrade');
    expect(context).toContain('.spec/bin/spec upgrade');
  });

  it('INS-016/S17 A failing pinned CLI does not block a shell command', async () => {
    const failure = 'cannot load workspace\n';
    const command = 'npm test';
    // A project whose pinned CLI fails the way an older one does while loading its workspace; with `exit0` it refuses with exit 0 instead.
    const pinnedProject = (exit0: boolean): string => {
      const repo = fixtureProject();
      const bin = join(repo, '.spec/bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, 'spec.cjs'), 'pinned');
      writeFileSync(join(bin, 'spec'), exit0
        ? "process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'refused by pinned' } }) + '\\n');\n"
        : "process.stderr.write('cannot load workspace\\n'); process.exitCode = 1;\n");
      return repo;
    };
    const hook = (repo: string, event: string, input: string) =>
      run({ argv: ['hook', 'claude-code', event], env: cleanEnv(), cwd: repo, scriptPath: PLUGIN, stdin: () => Promise.resolve(input) });
    const claude = (tool: string) => JSON.stringify({ tool_name: tool, tool_input: { command, file_path: 'src/app.ts' } });
    const astro = JSON.stringify({ astro_tool_name: 'mcp__astro__bash', astro_tool_input: { command } });

    // Then the launcher emits nothing on stdout and stderr and exits 0, for a Claude Code Bash payload and an Astro bash payload (R19).
    const failing = pinnedProject(false);
    const bothNamesShell = JSON.stringify({ tool_name: 'Bash', astro_tool_name: 'mcp__astro__bash', tool_input: { command }, astro_tool_input: { command } });
    for (const input of [claude('Bash'), astro, bothNamesShell]) {
      expect(await hook(failing, 'before-edit', input), input).toEqual({ stdout: '', stderr: '', code: 0 });
    }
    // But an edit tool keeps the failure and the pinned CLI's stderr.
    for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
      expect(await hook(failing, 'before-edit', claude(tool)), tool).toEqual({ stdout: '', stderr: failure, code: 1 });
    }
    // A payload that is not plainly a shell payload keeps the failure.
    const notShell = [
      'not json',
      JSON.stringify({ tool_input: { command } }),
      JSON.stringify({ tool_name: 'Edit', astro_tool_name: 'mcp__astro__bash', tool_input: { command }, astro_tool_input: { command } }),
      claude('bash'),
      // Conflicting tool names keep the failure in both directions, whatever the input looks like.
      JSON.stringify({ tool_name: 'Read', astro_tool_name: 'mcp__astro__bash', tool_input: { command }, astro_tool_input: { command } }),
      JSON.stringify({ tool_name: 'Bash', astro_tool_name: 'mcp__astro__read', tool_input: { command }, astro_tool_input: { command } }),
      JSON.stringify({ tool_name: 'Bash', astro_tool_name: 'mcp__astro__edit', tool_input: { file_path: 'src/app.ts' }, astro_tool_input: { file_path: 'src/app.ts' } }),
      JSON.stringify({ tool_name: 'Bash', astro_tool_name: 'mcp__astro__write', tool_input: { command, file_path: 'src/app.ts' } }),
      JSON.stringify({ tool_name: 'Read', astro_tool_name: 'mcp__astro__bash', astro_tool_input: { file_path: 'src/app.ts' } }),
    ];
    for (const input of notShell) {
      expect(await hook(failing, 'before-edit', input), input).toEqual({ stdout: '', stderr: failure, code: 1 });
    }
    // The same failure on another hook event keeps the failure.
    expect(await hook(failing, 'after-edit', claude('Bash'))).toEqual({ stdout: '', stderr: failure, code: 1 });
    // A refusal the pinned CLI gives with exit 0 reaches the caller unchanged.
    const refusing = pinnedProject(true);
    const refusal = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'refused by pinned' } };
    for (const input of [claude('Bash'), astro]) {
      const out = await hook(refusing, 'before-edit', input);
      expect(out.code).toBe(0);
      expect(out.stderr).toBe('');
      expect(JSON.parse(out.stdout)).toEqual(refusal);
    }
  }, 60_000);

  it('INS-014/S13 A delegated hook spawn failure is non-blocking', () => {
    const repo = fixtureProject();
    const bin = join(repo, '.spec/bin');
    mkdirSync(bin, { recursive: true });
    cpSync(PLUGIN, join(bin, 'spec'));
    writeFileSync(join(bin, 'spec.cjs'), "process.kill(process.pid, 'SIGTERM');\n");
    const hook = spawnSync(PLUGIN, ['hook', 'claude-code', 'session-start'], { cwd: repo, env: testGitEnv(cleanEnv()), input: '{}', encoding: 'utf8' });
    expect(hook).toMatchObject({ status: 0, stdout: '' });
    expect(hook.stderr).toContain('spec: could not run');
    expect(hook.stderr.trimEnd().split('\n')).toHaveLength(1);
    const agent = (prompt: string) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { prompt, subagent_type: 'general-purpose' } });
    const unrelated = spawnSync(PLUGIN, ['hook', 'claude-code', 'before-agent'], { cwd: repo, env: testGitEnv(cleanEnv()), input: agent('Explore the repo'), encoding: 'utf8' });
    expect(unrelated).toMatchObject({ status: 0, stdout: '' });
    expect(unrelated.stderr.trimEnd().split('\n')).toHaveLength(1);
    // A spec stage request is refused instead (INS-020/S20).
    const stageRequest = spawnSync(PLUGIN, ['hook', 'claude-code', 'before-agent'], { cwd: repo, env: testGitEnv(cleanEnv()), input: agent('spec:TASK-101'), encoding: 'utf8' });
    expect(stageRequest.status).toBe(0);
    expect(stageRequest.stdout, `a refusal on stdout; stderr: ${stageRequest.stderr}`).not.toBe('');
    const refusal = (JSON.parse(stageRequest.stdout) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }).hookSpecificOutput;
    expect(refusal.permissionDecision).toBe('deny');
    expect(refusal.permissionDecisionReason.startsWith('spec could not prepare TASK-101: ')).toBe(true);
    const command = spawnSync(PLUGIN, ['show', 'PRV-002/S3'], { cwd: repo, env: testGitEnv(cleanEnv()), encoding: 'utf8' });
    expect(command).toMatchObject({ status: 1, stdout: '' });
    expect(command.stderr).toContain('spec: could not run');
  });

  it('INS-014/S12 Old-layout hooks only ask to migrate on session-start', () => {
    const repo = fixtureProject();
    const session = spawnSync(PLUGIN, ['hook', 'claude-code', 'session-start'], { cwd: repo, env: testGitEnv(cleanEnv()), input: '{}', encoding: 'utf8' });
    expect(session.status).toBe(0);
    const context = (JSON.parse(session.stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput.additionalContext;
    expect(context).toBe(`spec here uses an older layout; ask Claude to run "${realpathSync(PLUGIN)}" upgrade to migrate`);
    const subagent = spawnSync(PLUGIN, ['hook', 'claude-code', 'session-start'], { cwd: repo, env: testGitEnv(cleanEnv()), input: JSON.stringify({ agent: 'subagent', run_id: 'old-layout', cwd: repo }), encoding: 'utf8' });
    expect(subagent).toMatchObject({ status: 0, stdout: '', stderr: '' });
    const events: [string, string][] = [
      ['before-delegate', JSON.stringify({ tool_name: 'Agent', tool_input: { subagent_type: 'implementer', prompt: 'TASK-101' } })],
      ['after-edit', JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'spec/config.json' } })],
      ['before-finish', JSON.stringify({ agent_type: 'implementer', last_assistant_message: 'done' })],
    ];
    for (const [event, input] of events) {
      const out = spawnSync(PLUGIN, ['hook', 'claude-code', event], { cwd: repo, env: testGitEnv(cleanEnv()), input, encoding: 'utf8' });
      expect(out).toMatchObject({ status: 0, stdout: '', stderr: '' });
    }
    expect(readFileSync(join(repo, 'spec/config.json'), 'utf8')).toContain('formatVersion');
    expect(readFileSync(join(repo, 'spec/roles/implementer.md'), 'utf8')).toContain('role: implementer');
    expect(existsSync(join(repo, '.spec/bin/spec.cjs'))).toBe(false);
    expect(existsSync(join(repo, '.claude/agents/implementer.md'))).toBe(false);
  });

  it('INS-014/S10 A user-wide plugin hook with no project spec is silent', () => {
    const out = spawnSync(PLUGIN, ['hook', 'claude-code', 'session-start'], { cwd: tempDir(), env: testGitEnv(cleanEnv()), input: '', encoding: 'utf8' });
    expect(out).toMatchObject({ status: 0, stdout: '', stderr: '' });
  });
});
