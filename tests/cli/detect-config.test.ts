import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { type Config, ConfigSchema, FORMAT_VERSION } from '../../src/core/schemas';
import { gitFixture, LINT_BASE, REPO, tempDir } from '../helpers';
import { configCli, configFiles, holdConfigLock, readConfig, SHARED, ticketCheckout } from './config-set-helpers';
import { earlyConfigSet } from './config-set-probe';
import { testGitEnv } from '../git-environment';

const made: string[] = [];
function project(): string {
  const dir = tempDir('spec-s4-');
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const cli = (cwd: string, argv: string[], env: Record<string, string | undefined> = {}) =>
  run({ argv, cwd, env, scriptPath: undefined });

describe('CLI-008 detect and config set', () => {
  it('CLI-008/S1 Detect an empty repository without a spec', async () => {
    const cwd = project();
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({ state: 'empty', dirty: false, git: false, stacks: [], harness: null, missingModels: [], models: [], editMode: 'default' });
  });

  it('CLI-008/S2 Detect stack defaults and current Git state', async () => {
    const cwd = project();
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ devDependencies: { vitest: '^5.0.0' } }));
    execFileSync('git', ['init', '-q', '-b', 'main'], { env: testGitEnv(), cwd });
    execFileSync('git', ['config', 'user.name', 'Test'], { env: testGitEnv(), cwd });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { env: testGitEnv(), cwd });
    execFileSync('git', ['add', 'package.json'], { env: testGitEnv(), cwd });
    execFileSync('git', ['commit', '-q', '-m', 'fixture'], { env: testGitEnv(), cwd });
    writeFileSync(join(cwd, 'src.ts'), 'export {}\n');
    const out = await cli(cwd, ['detect', '--format', 'json'], { ASTRO_RUN_ID: 'run-1' });
    expect(out.code).toBe(0);
    const detected = JSON.parse(out.stdout) as { state: string; dirty: boolean; git: boolean; baseBranch?: string; harness: string | null; stacks: { name: string; manifest: string; testCommand: string; codeGlobs: string[]; testGlobs: string[] }[] };
    expect(detected).toMatchObject({ state: 'code', dirty: true, git: true, baseBranch: 'main', harness: 'astro' });
    expect(detected.stacks).toHaveLength(1);
    expect(detected.stacks[0]).toMatchObject({ name: 'node', manifest: 'package.json', codeGlobs: ['src/**'], testGlobs: ['tests/**'] });
    expect(detected.stacks[0]?.testCommand).toContain('vitest run');
  });

  it('CLI-008/S3 Recognize a current spec and the Claude Code harness', async () => {
    const cwd = project();
    mkdirSync(join(cwd, 'spec'));
    writeFileSync(join(cwd, 'spec/config.json'), '{}');
    const out = await cli(cwd, ['detect', '--format', 'json'], { CLAUDECODE: '1' });
    expect(JSON.parse(out.stdout)).toMatchObject({ state: 'spec', harness: 'claude-code' });
  });

  it('CLI-008/S4 Recognize a legacy skill installation', async () => {
    const cwd = project();
    const skill = join(cwd, '.claude/skills/shop-spec');
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, 'skill.json'), JSON.stringify({ specRoot: 'spec' }));
    mkdirSync(join(cwd, 'spec'));
    writeFileSync(join(cwd, 'spec/config.json'), '{}');
    expect(existsSync(join(cwd, '.spec/bin/spec.cjs'))).toBe(false);
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(JSON.parse(out.stdout)).toMatchObject({ state: 'legacy-spec' });
  });

  it('CLI-008/S5 Set a shared config value without reformatting other keys', async () => {
    const original = [
      '{',
      '\t"name" : "shop",',
      '\t"delegation": {"claude-code": {"reviewer" : "sonnet", "tester": "haiku"}},',
      '\t"testCommand" : "npm test",',
      '\t"formatVersion": 2',
      '}',
      '',
    ].join('\n');
    const cwd = ticketCheckout(gitFixture('prop154-s5', {
      fixture: LINT_BASE,
      setup: (repo) => { writeFileSync(join(repo, SHARED), original); },
    }));
    const out = await configCli(cwd, ['config', 'set', 'delegation.claude-code.reviewer', 'opus', '--format', 'json']);
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ path: SHARED, key: 'delegation.claude-code.reviewer', value: 'opus' });
    expect(readFileSync(join(cwd, SHARED), 'utf8')).toBe(original.replace('"sonnet"', '"opus"'));
  });

  it('CLI-008/S6 Save a personal delegation override', async () => {
    const cwd = project();
    const spec = join(cwd, 'spec');
    mkdirSync(spec);
    const config = join(spec, 'config.json');
    const original = '{\n  "formatVersion": 2,\n  "name": "shop",\n  "testCommand": "npm test"\n}\n';
    writeFileSync(config, original);
    writeFileSync(join(spec, '.gitignore'), '_generated/\nkeep\n');
    const out = await cli(cwd, ['config', 'set', 'delegation.claude-code.reviewer', 'opus', '--local', '--root', spec]);
    expect(out.code).toBe(0);
    expect(JSON.parse(readFileSync(join(spec, 'config.local.json'), 'utf8'))).toEqual({ delegation: { 'claude-code': { reviewer: 'opus' } } });
    expect(readFileSync(config, 'utf8')).toBe(original);
    expect(readFileSync(join(spec, '.gitignore'), 'utf8')).toBe('_generated/\nkeep\nconfig.local.json\n');
    expect(existsSync(config)).toBe(true);
  });

  it('CLI-008/S9 Unrecognized code asks for a stack', async () => {
    const cwd = project();
    writeFileSync(join(cwd, 'README.md'), 'a readme does not identify a stack\\n');
    writeFileSync(join(cwd, 'src.ts'), 'export {}\\n');
    const out = await cli(cwd, ['detect', '--format', 'json']);
    const detected = JSON.parse(out.stdout) as { state: string; stacks: { name: string; manifest: string; testCommand: string }[] };
    expect(detected.state).toBe('code');
    expect(detected.stacks[0]).toMatchObject({ name: 'other', manifest: 'unknown' });
    expect(detected.stacks[0]?.testCommand).toContain('configure testCommand');
  });

  it('CLI-008/S8 Detect Jest from the Node manifest', async () => {
    const cwd = project();
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ devDependencies: { jest: '^30.0.0' } }));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(JSON.parse(out.stdout)).toMatchObject({
      stacks: [{ name: 'node', testCommand: 'npx jest -t "{filter}" --json --outputFile="{report}"' }],
    });
  });

  it('CLI-008/S10 Detect Flutter at the root and in a nested app', async () => {
    const root = project();
    writeFileSync(join(root, 'pubspec.yaml'), 'name: root_app\nenvironment:\n  sdk: ">=3.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n');
    const rootOut = await cli(root, ['detect', '--format', 'json']);
    const rootDetection = JSON.parse(rootOut.stdout) as { stacks: { name: string; manifest: string }[] };
    expect(rootDetection.stacks[0]).toMatchObject({ name: 'flutter', manifest: 'pubspec.yaml' });

    const nested = project();
    mkdirSync(join(nested, 'apps/mobile'), { recursive: true });
    writeFileSync(join(nested, 'apps/mobile/pubspec.yaml'), 'name: mobile_app\nenvironment:\n  sdk: ">=3.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n');
    const nestedOut = await cli(nested, ['detect', '--format', 'json']);
    const nestedDetection = JSON.parse(nestedOut.stdout) as { stacks: { name: string; manifest: string; codeGlobs: string[]; worktreeSetup?: string }[] };
    expect(nestedDetection.stacks[0]).toMatchObject({
      name: 'flutter',
      manifest: 'apps/mobile/pubspec.yaml',
      codeGlobs: ['apps/mobile/lib/**'],
      worktreeSetup: 'cd "apps/mobile" && flutter pub get',
    });
  });

  it('CLI-008/S11 Detect Jest from a cross-env script', async () => {
    const cwd = project();
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { test: 'cross-env CI=1 jest --runInBand' } }));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(JSON.parse(out.stdout)).toMatchObject({
      stacks: [{ name: 'node', testCommand: 'npx jest -t "{filter}" --json --outputFile="{report}"' }],
    });
  });

  it('CLI-008/S12 Text detection prints real line breaks', async () => {
    const cwd = project();
    writeFileSync(join(cwd, 'src.ts'), 'export {}\n');
    const out = await cli(cwd, ['detect']);
    // One line for each detection field, the new cli.Detection.models among them, and the final newline.
    const lines = out.stdout.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines.at(-1)).toBe('');
    // With no active harness the models field reports none (CLI-008/R13).
    expect(lines.filter((line) => line.startsWith('models:'))).toEqual(['models: none']);
    expect(out.stdout).toContain('edit mode: default\n');
    expect(out.stdout).not.toContain('\\n');
    expect(out.stdout).toContain('state: code\ngit:');
    expect(out.stdout).toContain('missing models: none');
    expect(out.stdout.endsWith('\n')).toBe(true);
  });

  it('CLI-008/S13 Ignore operating-system and editor metadata when detecting an empty repository', async () => {
    const cwd = project();
    writeFileSync(join(cwd, '.DS_Store'), 'metadata');
    writeFileSync(join(cwd, 'Thumbs.db'), 'metadata');
    writeFileSync(join(cwd, '.editorconfig'), 'root = true\n');
    mkdirSync(join(cwd, '.claude'));
    mkdirSync(join(cwd, '.idea'));
    mkdirSync(join(cwd, '.vscode'));
    writeFileSync(join(cwd, '.claude/settings.json'), '{}');
    writeFileSync(join(cwd, '.idea/workspace.xml'), '<project/>');
    writeFileSync(join(cwd, '.vscode/settings.json'), '{}');
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ state: 'empty', git: false, dirty: false });
  });

  it('CLI-008/S14 Set an underscore-containing project name', async () => {
    const cwd = ticketCheckout(gitFixture('prop154-s14', { fixture: LINT_BASE }));
    const out = await configCli(cwd, ['config', 'set', 'name', 'chat_app', '--format', 'json']);
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ key: 'name', value: 'chat_app' });
    expect(readConfig(cwd)).toMatchObject({ name: 'chat_app' });
  });

  it('CLI-008/S15 Detect a legacy skill with an underscore slug', async () => {
    const cwd = project();
    const skill = join(cwd, '.claude/skills/chat_app-spec');
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, 'skill.json'), JSON.stringify({ specRoot: 'spec' }));
    mkdirSync(join(cwd, 'spec'));
    writeFileSync(join(cwd, 'spec/config.json'), '{}');
    expect(existsSync(join(cwd, '.spec/bin/spec.cjs'))).toBe(false);
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(JSON.parse(out.stdout)).toMatchObject({ state: 'legacy-spec' });
  });

  it('CLI-008/S16 Set schema keys without flattening multi-line values', async () => {
    const checkCommands = '[\n\t\t"npm test"\n\t]';
    const generated = '{\n\t\t"globs": ["dist/**"],\n\t\t"command": "npm run build"\n\t}';
    const original = [
      '{',
      '\t"formatVersion": 2,',
      '\t"name" : "shop",',
      '\t"testCommand": "npm test",',
      `\t"checkCommands" : ${checkCommands},`,
      `\t"generated": ${generated},`,
      '\t"budgets": {"size.skill": 20},',
      '\t"enforce": {"history": true}',
      '}',
      '',
    ].join('\n');
    const cwd = ticketCheckout(gitFixture('prop154-s16', {
      fixture: LINT_BASE,
      setup: (repo) => { writeFileSync(join(repo, SHARED), original); },
    }));
    const config = join(cwd, SHARED);
    const cases = {
      checkCommands: ['npm run lint', 'npm run typecheck'],
      protectedGlobs: ['src/**'],
      budgets: { 'size.feature': 250 },
      maxParallel: 2,
      maxTestRuns: 2,
      generated: { globs: ['out/**'] },
      enforce: { edits: false },
      delegation: { astro: { reviewer: 'reviewer' } },
    };
    for (const [key, value] of Object.entries(cases)) {
      writeFileSync(config, original);
      const out = await configCli(cwd, ['config', 'set', key, JSON.stringify(value), '--format', 'json']);
      expect.soft(out.code, `${key}: ${out.stderr.split('\n')[0]}`).toBe(0);
      if (out.code !== 0) continue;
      expect(JSON.parse(out.stdout)).toMatchObject({ key, value });
      expect(readConfig(cwd)[key], key).toEqual(value);
      const lint = await configCli(cwd, ['lint', '--format', 'json']);
      const { findings } = JSON.parse(lint.stdout) as { findings: { rule: string }[] };
      expect(findings.filter(({ rule }) => rule === 'L001'), key).toEqual([]);

      const saved = readFileSync(config, 'utf8');
      if (key === 'checkCommands') {
        expect.soft(saved).toBe(original.replace(checkCommands, '[\n\t\t"npm run lint",\n\t\t"npm run typecheck"\n\t]'));
      } else if (key === 'generated') {
        const at = original.indexOf(generated);
        const prefix = original.slice(0, at);
        const suffix = original.slice(at + generated.length);
        expect(saved.startsWith(prefix)).toBe(true);
        expect(saved.endsWith(suffix)).toBe(true);
        expect(saved.slice(prefix.length, -suffix.length)).toMatch(/^\{\n\t\t"globs"[\s\S]*\n\t\}$/);
      } else if (key === 'maxParallel') {
        expect(saved).toBe(original.replace('"enforce": {"history": true}\n}', '"enforce": {"history": true},\n\t"maxParallel": 2\n}'));
      }
    }
  });

  it('CLI-008/S16 Every shared ConfigSchema key can be set and passes lint', async () => {
    const initial = { testCommand: 'echo original' };
    const cwd = ticketCheckout(gitFixture('prop154-schema-keys', {
      fixture: LINT_BASE,
      setup: (repo) => { writeFileSync(join(repo, SHARED), JSON.stringify(initial)); },
    }));
    const values = {
      formatVersion: FORMAT_VERSION,
      name: 'shop_app',
      projectRoot: '..',
      tickets: { adapter: 'files', dir: 'tickets' },
      baseBranch: 'main',
      worktrees: '../shop.worktrees',
      worktreeSetup: 'true',
      afterMerge: 'true',
      generated: { globs: ['dist/**'], command: 'true' },
      dispatchCommand: 'true',
      maxParallel: 2,
      maxTestRuns: 2,
      maxHandoffs: 5,
      testTimeout: 1200,
      mergeTestTimeout: 1800,
      testLoad: { max1m: 3.5, max5m: 4.5, maxWaitSeconds: 30 },
      flakyRerun: false,
      models: { small: 'sonnet', large: 'opus', threshold: 10 },
      delegation: { 'claude-code': { 'spec-writer': 'opus', tester: 'sonnet', implementer: 'sonnet', reviewer: 'opus' } },
      enforce: { edits: true, commits: true, history: true, bypass: 'person' },
      enforceSince: 'HEAD',
      testCommand: 'echo changed',
      stageTestCommand: 'test -n {report}',
      scenarioTestCommand: 'run-tests {testFiles} --outputFile="{report}"',
      alwaysRunTestGlobs: ['tests/smoke.test.ts'],
      fullSuiteGlobs: ['package*.json'],
      checkCache: 'strict',
      checkCommands: [
        'true',
        { command: 'true', stages: 'all' },
        { command: 'true', stages: 'protocol', protocolGlobs: ['locks/**'] },
        { command: 'true', stages: 'intent', protocolGlobs: ['models/**/*.invariants.ts'] },
      ],
      codeGlobs: ['src/**'],
      reviewRiskGlobs: ['src/gate/**'],
      specGlobs: ['intent/**'],
      testGlobs: ['tests/**'],
      protectedGlobs: ['docs/**'],
      generatedGlobs: ['legacy-dist/**'],
      budgets: { 'size.feature': 250 },
      maxSelectedShare: 0.8,
      testFunctions: ['testUi'],
    } satisfies Omit<{ [K in keyof Config]-?: NonNullable<Config[K]> }, 'checkCommands'>
      & { checkCommands: readonly unknown[]; testLoad: unknown };

    const expected: Record<string, unknown> = { ...initial };
    for (const key of Object.keys(ConfigSchema.shape) as (keyof Config)[]) {
      const value = values[key];
      const input = typeof value === 'string' ? value : JSON.stringify(value);
      const out = await configCli(cwd, ['config', 'set', key, input, '--format', 'json']);
      expect.soft(out.code, `${key}: ${out.stderr.split('\n')[0]}`).toBe(0);
      if (out.code !== 0) continue;
      expect(JSON.parse(out.stdout), key).toMatchObject({ path: SHARED, key, value, local: false });
      expected[key] = value;
      expect(readConfig(cwd), key).toEqual(expected);

      const lint = await configCli(cwd, ['lint', '--format', 'json']);
      expect(lint.code, `${key}: ${lint.stdout}${lint.stderr}`).toBe(0);
      const { findings } = JSON.parse(lint.stdout) as { findings: { severity: string }[] };
      // The schema still accepts deprecated keys, for which lint warns rather than failing.
      expect(findings.filter(({ severity }) => severity === 'error'), key).toEqual([]);
    }
  }, 60_000);

  it.each(['claude-sonnet-5-5', 'inherit', 'opus-4'])('CLI-008/S31 Detect treats invalid model %s as missing', async (model) => {
    const cwd = project();
    const spec = join(cwd, 'spec');
    mkdirSync(spec);
    writeFileSync(join(spec, 'config.json'), JSON.stringify({
      formatVersion: 2,
      testCommand: 'npm test',
      delegation: { 'claude-code': { implementer: 'opus', reviewer: model } },
    }));
    const out = await cli(cwd, ['detect', '--format', 'json'], { CLAUDECODE: '1' });
    const detected = JSON.parse(out.stdout) as { harness: string | null; missingModels: string[] };
    expect(out.code).toBe(0);
    expect(detected.harness).toBe('claude-code');
    expect(detected.missingModels).toContain('reviewer');
    expect(readFileSync(join(import.meta.dirname, '../../plugin/skills/spec/SKILL.md'), 'utf8')).toContain('detect.missingModels');
  });

  it('CLI-008/S17 Detect reports roles missing for the active harness', async () => {
    const cwd = project();
    const spec = join(cwd, 'spec');
    mkdirSync(spec);
    writeFileSync(join(spec, 'config.json'), JSON.stringify({ formatVersion: 2, testCommand: 'npm test', delegation: { 'claude-code': { implementer: 'opus' } } }));
    const out = await cli(cwd, ['detect', '--format', 'json'], { CLAUDECODE: '1' });
    const detected = JSON.parse(out.stdout) as { harness: string | null; missingModels: string[] };
    expect(detected).toMatchObject({ harness: 'claude-code', missingModels: ['spec-writer', 'tester', 'reviewer'] });
  });

  function delegationCheckout() {
    return ticketCheckout(gitFixture('prop154-delegation', { fixture: LINT_BASE }));
  }

  async function savesDelegation(cwd: string, harness: string, role: string, model: string, ...flags: string[]) {
    const key = `delegation.${harness}.${role}`;
    const out = await configCli(cwd, ['config', 'set', key, model, ...flags, '--format', 'json']);
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ key, value: model });
    expect(readConfig(cwd)).toMatchObject({ delegation: { [harness]: { [role]: model } } });
  }

  async function refusesDelegation(harness: string, role: string, model: string, message: string, ...flags: string[]) {
    const cwd = delegationCheckout();
    const before = configFiles(cwd);
    const out = await configCli(cwd, ['config', 'set', `delegation.${harness}.${role}`, model, ...flags]);
    expect(out.code, out.stderr).toBe(2);
    expect(out.stderr.startsWith(message), out.stderr).toBe(true);
    expect(configFiles(cwd)).toEqual(before);
  }

  it('CLI-008/S19 Config set refuses a custom harness without --force', async () => {
    await refusesDelegation('custom-harness', 'implementer', 'custom',
      'unsupported delegation harness custom-harness; pass --force to configure a custom harness');

    const fx = gitFixture('prop175-blank-harness', { fixture: LINT_BASE });
    const cwd = ticketCheckout(fx);
    const before = configFiles(cwd);
    const lock = holdConfigLock(fx.repo);
    const out = await earlyConfigSet(cwd, fx.repo, 'delegation', '{"   ":{"implementer":"custom"}}', '--force');
    expect(out.code, out.stderr).toBe(2);
    expect.soft(out.lockAttempt, 'a blank harness is an argument error').toBeUndefined();
    expect.soft(out.targetRead).toBe(false);
    expect(configFiles(cwd)).toEqual(before);
    expect(readFileSync(lock.path, 'utf8')).toBe(lock.bytes);
  });

  it('CLI-008/S20 Config set allows a custom harness with --force', async () => {
    const cases = [
      { args: ['delegation.custom-harness.implementer', 'custom', '--force'], harness: 'custom-harness', roles: { implementer: 'custom' } },
      { args: ['delegation. custom-harness .implementer', 'custom', '--force'], harness: 'custom-harness', roles: { implementer: 'custom' } },
      { args: ['delegation. claude-code .reviewer', 'opus'], harness: 'claude-code', roles: { reviewer: 'opus' } },
      { args: ['delegation', '{" astro ":{"reviewer":"reviewer"}}'], harness: 'astro', roles: { reviewer: 'reviewer' } },
    ];
    for (const { args, harness, roles } of cases) {
      const cwd = delegationCheckout();
      const out = await configCli(cwd, ['config', 'set', ...args]);
      expect(out.code, out.stderr).toBe(0);
      expect.soft(readConfig(cwd).delegation, args[0]).toEqual({ [harness]: roles });
      if (harness !== 'custom-harness') continue;
      const lint = await configCli(cwd, ['lint', '--format', 'json']);
      expect(lint.code, lint.stderr).toBe(0);
      const findings = (JSON.parse(lint.stdout) as { findings: { rule: string; severity: string; message: string }[] }).findings;
      expect(findings.some((item) => item.rule === 'L029' && item.severity === 'warning' && item.message.includes('custom-harness'))).toBe(true);
    }
  });

  it('CLI-008/S21 Config set accepts Claude Code sonnet', async () => {
    await savesDelegation(delegationCheckout(), 'claude-code', 'reviewer', 'sonnet');
  });

  it('CLI-008/S22 Config set accepts Claude Code opus', async () => {
    await savesDelegation(delegationCheckout(), 'claude-code', 'reviewer', 'opus');
  });

  it('CLI-008/S23 Config set refuses inherit', async () => {
    await refusesDelegation('claude-code', 'reviewer', 'inherit',
      'unsupported Claude Code model inherit; use sonnet, opus, haiku or fable');
  });

  it('CLI-008/S24 Config set refuses a full Claude model ID', async () => {
    await refusesDelegation('claude-code', 'reviewer', 'claude-haiku-4-5',
      'unsupported Claude Code model claude-haiku-4-5; use sonnet, opus, haiku or fable');
  });

  it('CLI-008/S25 --force does not bypass Claude Code model validation', async () => {
    await refusesDelegation('claude-code', 'reviewer', 'opus-4',
      'unsupported Claude Code model opus-4; use sonnet, opus, haiku or fable', '--force');
  });

  it('CLI-008/S26 A pinned current CLI supersedes a leftover legacy skill', async () => {
    const cwd = ticketCheckout(gitFixture('prop154-s26', {
      fixture: LINT_BASE,
      setup: (repo) => {
        const skill = join(repo, '.claude/skills/shop-spec');
        mkdirSync(skill, { recursive: true });
        writeFileSync(join(skill, 'skill.json'), JSON.stringify({ specRoot: 'spec' }));
        mkdirSync(join(repo, '.spec/bin'), { recursive: true });
        writeFileSync(join(repo, '.spec/bin/spec.cjs'), '');
      },
    }));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code, out.stderr).toBe(0);
    expect(JSON.parse(out.stdout)).toMatchObject({ state: 'spec' });
  });

  it('CLI-008/S27 Config set accepts Claude Code haiku', async () => {
    await savesDelegation(delegationCheckout(), 'claude-code', 'reviewer', 'haiku');
  });

  it('CLI-008/S28 Config set accepts Claude Code fable', async () => {
    await savesDelegation(delegationCheckout(), 'claude-code', 'reviewer', 'fable');
  });

  it('CLI-008/S29 Astro delegation stores free-form delegate role names', async () => {
    await savesDelegation(delegationCheckout(), 'astro', 'implementer', 'flutter-implementer');
  });

  it('CLI-008/S30 Invalid SPEC_HARNESS produces no active harness or missing models', async () => {
    const cwd = project();
    mkdirSync(join(cwd, 'spec'));
    writeFileSync(join(cwd, 'spec/config.json'), JSON.stringify({
      formatVersion: 2,
      testCommand: 'npm test',
      delegation: { 'claude-code': { implementer: 'opus' } },
    }));
    const out = await cli(cwd, ['detect', '--format', 'json'], { SPEC_HARNESS: 'custom', CLAUDECODE: '1' });
    const detected = JSON.parse(out.stdout) as { harness: string | null; missingModels: string[] };
    expect(out.code).toBe(0);
    expect(detected.harness).toBeNull();
    expect(detected.missingModels).toEqual([]);
  });

  const settings = (cwd: string, file: string, content: string) => {
    mkdirSync(join(cwd, '.claude'), { recursive: true });
    writeFileSync(join(cwd, '.claude', file), content);
  };
  const mode = (value: unknown) => JSON.stringify({ permissions: { defaultMode: value } });

  it('CLI-008/S33 Detect reports the personal edit mode before the shared one', async () => {
    const cwd = project();
    const local = mode('acceptEdits');
    const shared = mode('plan');
    settings(cwd, 'settings.local.json', local);
    settings(cwd, 'settings.json', shared);
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect((JSON.parse(out.stdout) as { editMode: string }).editMode).toBe('acceptEdits');
    const text = await cli(cwd, ['detect']);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout.split('\n').filter((line) => line.startsWith('edit mode:'))).toEqual(['edit mode: acceptEdits']);
    expect(readFileSync(join(cwd, '.claude/settings.local.json'), 'utf8')).toBe(local);
    expect(readFileSync(join(cwd, '.claude/settings.json'), 'utf8')).toBe(shared);
  });

  it('CLI-008/S34 Detect falls back to the shared edit mode, then to default', async () => {
    const cwd = project();
    settings(cwd, 'settings.json', mode('plan'));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    const detected = JSON.parse(out.stdout) as { editMode: string; harness: string | null };
    expect(detected.editMode).toBe('plan');
    expect(detected.harness).toBeNull();
    const bare = project();
    settings(bare, 'settings.json', JSON.stringify({ permissions: {} }));
    const none = await cli(bare, ['detect', '--format', 'json']);
    expect((JSON.parse(none.stdout) as { editMode: string }).editMode).toBe('default');
    const empty = project();
    expect((JSON.parse((await cli(empty, ['detect', '--format', 'json'])).stdout) as { editMode: string }).editMode).toBe('default');
  });

  it('CLI-008/S35 A broken settings file sets no edit mode', async () => {
    const cwd = project();
    settings(cwd, 'settings.local.json', '{ not json');
    settings(cwd, 'settings.json', mode('acceptEdits'));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect((JSON.parse(out.stdout) as { editMode: string }).editMode).toBe('acceptEdits');
    for (const bad of [42, '']) {
      const other = project();
      settings(other, 'settings.local.json', mode(bad));
      settings(other, 'settings.json', JSON.stringify({}));
      const res = await cli(other, ['detect', '--format', 'json']);
      expect((JSON.parse(res.stdout) as { editMode: string }).editMode).toBe('default');
    }
  });

  const put = (cwd: string, rel: string, content: string) => {
    mkdirSync(join(cwd, rel, '..'), { recursive: true });
    writeFileSync(join(cwd, rel), content);
  };
  const vitestPkg = JSON.stringify({ devDependencies: { vitest: '^5.0.0' } });
  const flutterPubspec = 'name: mobile_app\nenvironment:\n  sdk: ">=3.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n';
  const manifests = (stdout: string) => (JSON.parse(stdout) as { stacks: { manifest: string }[] }).stacks.map((s) => s.manifest).sort();

  it('CLI-008/S36 Detect skips manifests under fixture, test and example folders', async () => {
    const cwd = project();
    put(cwd, 'package.json', vitestPkg);
    put(cwd, 'apps/mobile/pubspec.yaml', flutterPubspec);
    put(cwd, 'fixtures/dart-mini/pubspec.yaml', 'name: mini\nenvironment:\n  sdk: ">=3.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n');
    put(cwd, 'tests/fixtures/py/requirements.txt', 'pytest\n');
    put(cwd, 'Examples/go.mod', 'module example.com/demo\n');
    execFileSync('git', ['init', '-q', '-b', 'main'], { env: testGitEnv(), cwd });
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect(manifests(out.stdout)).toEqual(['apps/mobile/pubspec.yaml', 'package.json']);
  });

  it('CLI-008/S37 Detect skips manifests the config test globs match', async () => {
    const cwd = project();
    put(cwd, 'package.json', vitestPkg);
    put(cwd, 'e2e/app/package.json', vitestPkg);
    put(cwd, 'spec/config.json', JSON.stringify({ formatVersion: 2, name: 'shop', testCommand: 'npm test', testGlobs: ['tests/**', 'e2e/**'] }));
    const out = await cli(cwd, ['detect', '--format', 'json']);
    expect(out.code).toBe(0);
    expect(manifests(out.stdout)).toEqual(['package.json']);

    const broken = project();
    put(broken, 'package.json', vitestPkg);
    put(broken, 'e2e/app/package.json', vitestPkg);
    put(broken, 'spec/config.json', '{ not json');
    const res = await cli(broken, ['detect', '--format', 'json']);
    expect(res.code).toBe(0);
    expect(manifests(res.stdout)).toEqual(['e2e/app/package.json', 'package.json']);
  });

  it('CLI-008/S38 Init and upgrade add command rules only for the project\'s own stacks', async () => {
    const allowed = (repo: string) =>
      (JSON.parse(readFileSync(join(repo, '.claude/settings.json'), 'utf8')) as { permissions: { allow: string[] } }).permissions.allow;
    const shop = (): string => {
      const repo = project();
      put(repo, 'package.json', vitestPkg);
      put(repo, 'fixtures/dart-mini/pubspec.yaml', 'name: mini\nenvironment:\n  sdk: ">=3.0.0"\ndependencies:\n  flutter:\n    sdk: flutter\n');
      put(repo, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(go test *)'] } }));
      execFileSync('git', ['init', '-q', '-b', 'main'], { env: testGitEnv(), cwd: repo });
      execFileSync('git', ['config', 'user.name', 'Test'], { env: testGitEnv(), cwd: repo });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { env: testGitEnv(), cwd: repo });
      execFileSync('git', ['add', '-A'], { env: testGitEnv(), cwd: repo });
      execFileSync('git', ['commit', '-q', '-m', 'baseline'], { env: testGitEnv(), cwd: repo });
      return repo;
    };
    const scriptPath = join(REPO, 'plugin/scripts/spec');
    const check = (rules: string[]) => {
      expect(rules).toContain('Bash(npx vitest *)');
      expect(rules.filter((r) => r.startsWith('Bash(dart ') || r.startsWith('Bash(flutter '))).toEqual([]);
      expect(rules).toContain('Bash(go test *)');
    };

    const init = shop();
    const inited = await run({ argv: ['init', '.', '--name', 'shop', '--stack', 'node', '--format', 'json'], env: {}, cwd: init, scriptPath });
    expect(inited.code, inited.stderr).toBe(0);
    check(allowed(init));

    const upgrade = shop();
    const first = await run({ argv: ['init', '.', '--name', 'shop', '--stack', 'node', '--format', 'json'], env: {}, cwd: upgrade, scriptPath });
    expect(first.code, first.stderr).toBe(0);
    put(upgrade, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(go test *)'] } }));
    const upgraded = await run({ argv: ['upgrade', '.', '--from', join(REPO, 'plugin/scripts'), '--format', 'json'], env: {}, cwd: upgrade, scriptPath });
    expect(upgraded.code, upgraded.stderr).toBe(0);
    check(allowed(upgrade));
  });

  it('CLI-008/S7 Invalid sets report validation errors before the bypass check', async () => {
    const fx = gitFixture('prop154-s7', {
      fixture: LINT_BASE,
      setup: (repo) => {
        writeFileSync(join(repo, SHARED), JSON.stringify({
          formatVersion: 2, name: 'shop', baseBranch: 'main', testCommand: 'npm test', enforce: { edits: true },
        }));
      },
    });
    const checkout = ticketCheckout(fx);
    const cases: [string[], string][] = [
      [['protectedGlob', '["src/**"]'], 'unknown or unsupported config key protectedGlob; did you mean protectedGlobs?'],
      [['delegation.claude-code.reviwer', 'opus'], 'unknown delegation role reviwer; did you mean reviewer?'],
      [['checkCommands', '[0]'], 'config.json checkCommands.0: Invalid input: expected string, received number'],
      [['checkCommands', 'not-json'], 'checkCommands must be a JSON array, for example ["npm run lint"]'],
      [['name', 'shop', '--local'], '--local is allowed only for delegation.<harness>.<role> and unavailableModels.<sonnet|opus|haiku|fable>'],
    ];
    for (const [i, cwd] of [fx.repo, checkout].entries()) {
      const before = configFiles(cwd);
      const status = () => fx.git('-C', cwd, 'status', '--porcelain', '--untracked-files=all').stdout;
      const beforeStatus = status();
      const where = i === 0 ? 'main' : 'ticket worktree';
      for (const [argv, message] of cases) {
        const lock = argv[1] === 'not-json' ? holdConfigLock(fx.repo) : undefined;
        try {
          const probed = lock ? await earlyConfigSet(cwd, fx.repo, ...argv) : undefined;
          if (lock && probed) {
            expect.soft(probed.lockAttempt, where).toBeUndefined();
            expect.soft(probed.targetChecked, where).toBe(false);
            expect.soft(probed.targetRead, where).toBe(false);
            expect(readFileSync(lock.path, 'utf8')).toBe(lock.bytes);
          }
          const out = probed ?? await configCli(cwd, ['config', 'set', ...argv]);
          expect.soft(out.code, `${where}: ${argv.join(' ')}`).toBe(2);
          expect.soft(out.stderr.slice(0, message.length), where).toBe(message);
          expect(configFiles(cwd)).toEqual(before);
          expect(status()).toBe(beforeStatus);
        } finally {
          if (lock) rmSync(lock.path);
        }
      }
    }
  });
});
