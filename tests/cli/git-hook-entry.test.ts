import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { testGitEnv } from '../git-environment';
import { REPO, gitFixture } from '../helpers';
import { asPerson } from '../person-terminal-helpers';

const hooks = ['pre-commit', 'pre-merge-commit', 'commit-msg'] as const;
const path = 'spec/core/overview.md';
const bypassLog = '.spec/bypasses.jsonl';
const message = 'A governed change\n';
const silent = { code: 0, stdout: '', stderr: '' };
const governedRefusal = {
  stdout: '', code: 1,
  stderr: 'spec refused this base-branch commit: governed paths are staged (spec/core/overview.md). Work through a ticket, or ask the person whether to open a bypass (`.spec/bin/spec bypass "<reason>"`).\n',
};

function command(cwd: string, executable: string, args: string[]) {
  const out = spawnSync(executable, args, { cwd, env: testGitEnv(), encoding: 'utf8' });
  return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

function hookFixture() {
  const fx = gitFixture('spec-git-hook-entry');
  const git = (...args: string[]) => {
    const out = fx.git(...args);
    expect(out.code, out.stderr).toBe(0);
    return out.stdout.trim();
  };
  writeFileSync(join(fx.repo, path), 'A changed overview\n');
  git('add', '--', path);
  return { ...fx, git };
}

it('INS-007/S14 Git hooks call the CLI entry', async () => {
  const fx = hookFixture();
  const scriptPath = join(REPO, 'plugin/scripts/spec');
  const installed = await run({ argv: ['init', fx.repo, '--name', 'chat'], env: {}, cwd: fx.repo, scriptPath });
  expect(installed.code, installed.stderr).toBe(0);
  fx.git('checkout', '-qb', 'ticket/TASK-101');
  const pin = join(fx.repo, '.spec/bin/spec');
  const original = pin + '-original';
  const recorded = join(fx.repo, '.git/hook-argv.json');
  renameSync(pin, original);
  writeFileSync(pin, [
    '#!/usr/bin/env node',
    "const { spawnSync } = process.getBuiltinModule('node:child_process');",
    "const { writeFileSync } = process.getBuiltinModule('node:fs');",
    'const args = process.argv.slice(2);',
    `writeFileSync(${JSON.stringify(recorded)}, JSON.stringify(args));`,
    `process.exitCode = spawnSync(${JSON.stringify(original)}, args, {stdio: 'inherit'}).status ?? 1;`,
    '',
  ].join('\n'), { mode: 0o755 });

  const msg = join(fx.repo, '.git/HOOK_TEST_MESSAGE');
  for (const hook of hooks) {
    writeFileSync(msg, message);
    const args = hook === 'commit-msg' ? [msg] : [];
    const hooked = command(fx.repo, 'git', ['hook', 'run', hook, '--', ...args]);
    const afterHook = readFileSync(msg, 'utf8');
    const hookArgs = JSON.parse(readFileSync(recorded, 'utf8')) as string[];
    expect(hookArgs.slice(0, 3 + args.length)).toEqual(['hook', 'git', hook, ...args]);
    writeFileSync(msg, message);
    expect(command(fx.repo, pin, hookArgs)).toEqual(silent);
    expect(hooked).toEqual(silent);
    const expected = hook === 'commit-msg' ? `${message}\nSpec-Ticket: TASK-101\n` : message;
    expect(afterHook).toBe(expected);
    expect(readFileSync(msg, 'utf8')).toBe(expected);
  }
});

it('INS-007/S15 An incorrect Git hook command line is refused', async () => {
  const fx = gitFixture('spec-hook-usage');
  for (const args of [[], ['post-commit'], ['commit-msg'], ['pre-commit', 'extra'], ['pre-merge-commit', 'extra']]) {
    const out = await fx.spec('', 'hook', 'git', ...args);
    expect(out, args.join(' ')).toMatchObject({ code: 2, stdout: '' });
    expect(out.stderr.split('\n')[0]).toBe('usage: spec hook git <pre-commit|pre-merge-commit|commit-msg> [<message-file>]');
  }
});

it('INS-007/S16 A Git hook returns its commit check', async () => {
  const fx = hookFixture();
  for (const hook of hooks.slice(0, 2)) expect(await fx.spec('', 'hook', 'git', hook)).toEqual(governedRefusal);
  fx.git('checkout', '-qb', 'ticket/TASK-101');
  for (const hook of hooks.slice(0, 2)) expect(await fx.spec('', 'hook', 'git', hook)).toEqual(silent);
  fx.git('checkout', '-q', 'main');
  fx.git('reset', '-q', 'HEAD', '--', path);
  writeFileSync(join(fx.repo, 'README.hook.md'), 'An ungoverned file\n');
  fx.git('add', 'README.hook.md');
  for (const hook of hooks.slice(0, 2)) expect(await fx.spec('', 'hook', 'git', hook)).toEqual(silent);
});

it('INS-007/S17 Commit-msg writes the message file supplied by Git', async () => {
  const fx = hookFixture();
  const relativePath = 'messages/new-message';
  const msg = join(fx.repo, relativePath);
  mkdirSync(join(fx.repo, 'messages'));
  const ticketMessage = `${message}\nSpec-Ticket: TASK-101\n`;
  fx.git('checkout', '-qb', 'ticket/TASK-101');
  for (const file of [relativePath, msg]) {
    writeFileSync(msg, message);
    const args = [
      join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'),
      'hook', 'git', 'commit-msg', file, '--root', join(fx.repo, 'spec'),
    ];
    expect(command(fx.repo, process.execPath, args)).toEqual(silent);
    expect(readFileSync(msg, 'utf8')).toBe(ticketMessage);
    expect(command(fx.repo, process.execPath, args)).toEqual(silent);
    expect(readFileSync(msg, 'utf8')).toBe(ticketMessage);
  }

  fx.git('checkout', '-q', 'main');
  expect(await asPerson(() => fx.spec('', 'bypass', 'a base repair', '--format', 'json'))).toMatchObject({ code: 0, stderr: '' });
  expect(await fx.spec('', 'hook', 'git', 'pre-commit')).toEqual(silent);
  const log = join(fx.repo, bypassLog);
  const entry = JSON.parse(readFileSync(log, 'utf8')) as { id: string; scope: { parent: string; paths: string[] } };
  writeFileSync(msg, message);
  expect(await fx.spec('', 'hook', 'git', 'commit-msg', msg)).toEqual(silent);
  expect(readFileSync(msg, 'utf8')).toBe(`${message}\nSpec-Bypass: ${entry.id}\n`);

  entry.scope.paths = ['spec/core/glossary.md'];
  writeFileSync(log, JSON.stringify(entry) + '\n');
  fx.git('add', '--', bypassLog);
  writeFileSync(msg, message);
  expect(await fx.spec('', 'hook', 'git', 'commit-msg', msg)).toEqual({
    code: 1, stdout: '', stderr: `Spec-Bypass ${entry.id} does not match the commit's parent and paths\n`,
  });
  expect(readFileSync(msg, 'utf8')).toBe(message);
});

it('INS-007/S18 Commit-msg refuses extra positional arguments', async () => {
  const fx = hookFixture();
  fx.git('checkout', '-qb', 'ticket/TASK-101');
  const msg = join(fx.repo, 'commit-message');
  const missing = join(fx.repo, 'missing-commit-message');
  writeFileSync(msg, message);

  const { stderr } = await fx.spec('', 'hook', 'git', 'pre-commit', 'extra');
  const usage = { code: 2, stdout: '', stderr };
  for (const file of [msg, missing]) {
    await expect.soft(fx.spec('', 'hook', 'git', 'commit-msg', file, 'extra'), file).resolves.toEqual(usage);
  }
  expect(readFileSync(msg, 'utf8')).toBe(message);
});

it('INS-007/S19 Commit-msg refuses a missing or unreadable message file', async () => {
  const fx = hookFixture();
  const missing = join(fx.repo, 'missing-commit-message');
  const unreadable = join(fx.repo, 'unreadable-commit-message');
  // Root can read a mode-000 file. A directory at the message path still cannot be read as a file.
  if (process.getuid?.() === 0) mkdirSync(unreadable);
  else writeFileSync(unreadable, message, { mode: 0o000 });

  const refusal = {
    code: 1, stdout: '', stderr: 'spec hook git commit-msg: cannot read the commit message file\n',
  };
  const checkPaths = async (state: string) => {
    for (const file of [missing, unreadable]) {
      await expect.soft(fx.spec('', 'hook', 'git', 'commit-msg', file), `${state}: ${file}`).resolves.toEqual(refusal);
    }
  };

  expect(await asPerson(() => fx.spec('', 'bypass', 'a base repair', '--format', 'json'))).toMatchObject({ code: 0, stderr: '' });
  expect(await fx.spec('', 'hook', 'git', 'pre-commit')).toEqual(silent);
  await checkPaths('base branch with a staged bypass');
  fx.git('reset', '-q', 'HEAD', '--', path, bypassLog);
  await checkPaths('base branch without a staged governed change');

  fx.git('checkout', '-qb', 'ticket/TASK-101');
  await checkPaths('ticket branch without a staged governed change');
  fx.git('add', '--', path);
  await checkPaths('ticket branch with a staged governed change');
});
