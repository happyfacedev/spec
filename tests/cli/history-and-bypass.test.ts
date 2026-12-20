import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { run } from '../../src/cli/run';
import { gitFixture, tempDir } from '../helpers';
import { asPerson } from '../person-terminal-helpers';

const openedAt = '2026-10-27T12:00:00.000Z';
const expiresAt = '2026-10-27T13:00:00.000Z';
const reason = 'repair the base checkout';

function historyFixture(enforceSince?: string, history = true) {
  const fx = gitFixture('spec-ins023', {
    setup: (repo) => {
      writeFileSync(join(repo, 'spec/config.json'), JSON.stringify({
        formatVersion: 3, testCommand: 'npm test', baseBranch: 'main', enforceSince, enforce: { history },
      }));
    },
  });
  const git = (...args: string[]) => {
    const out = fx.git(...args);
    expect(out.code, out.stderr).toBe(0);
    return out.stdout.trim();
  };
  return { ...fx, git };
}

function bypassAt(cwd: string, now: string, ...args: string[]) {
  return run({
    argv: ['bypass', ...args, '--root', join(cwd, 'spec')],
    env: { CLAUDECODE: '1' },
    cwd,
    scriptPath: undefined,
    now: () => now,
  });
}

/** The person opens a bypass from their own terminal, with no agent marker (INS-025/S5). */
function personBypassAt(cwd: string, now: string, ...args: string[]) {
  return asPerson(() => run({
    argv: ['bypass', ...args, '--root', join(cwd, 'spec')],
    env: {},
    cwd,
    scriptPath: undefined,
    now: () => now,
  }));
}

function expectUsage(out: { code: number; stdout: string; stderr: string }, firstLine: string) {
  expect(out).toMatchObject({ code: 2, stdout: '' });
  expect(out.stderr.split('\n')[0]).toBe(firstLine);
}

it('INS-023/S1 History flags select the first-parent range', async () => {
  const fx = historyFixture('baseline');
  fx.git('tag', 'baseline', 'HEAD');
  fx.git('checkout', '-qb', 'selected');
  fx.git('commit', '--allow-empty', '-qm', 'selected first parent');
  fx.git('tag', 'first-parent', 'HEAD');
  fx.git('checkout', '-qb', 'side', 'baseline');
  fx.git('commit', '--allow-empty', '-qm', 'side parent');
  fx.git('checkout', '-q', 'selected');
  fx.git('merge', '--no-ff', '-qm', 'merge side', 'side');
  fx.git('checkout', '-q', 'main');

  const args = ['verify-history', '--base', 'selected'];
  expect(await fx.spec('', ...args, '--since', 'first-parent')).toEqual({
    stdout: 'history clean (1 first-parent commits checked on selected)\n', stderr: '', code: 0,
  });
  for (const [since, scanned, flags] of [['baseline', 2, []], ['first-parent', 1, ['--since', 'first-parent']]] as const) {
    const out = await fx.spec('', ...args, ...flags, '--format', 'json');
    expect(out).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(out.stdout)).toMatchObject({ since, base: 'selected', scanned, offenders: [] });
  }

  const full = historyFixture();
  // With no baseline the root commit also gets verified. Leave the local spec outside the history.
  full.git('update-ref', '-d', 'refs/heads/main');
  full.git('rm', '-qrf', '--cached', '.');
  writeFileSync(join(full.repo, 'README.history.md'), 'Initial ungoverned file.\n');
  full.git('add', 'README.history.md');
  full.git('commit', '-qm', 'initial documentation');
  full.git('commit', '--allow-empty', '-qm', 'another first parent');
  const out = await full.spec('', 'verify-history', '--format', 'json');
  expect(out).toMatchObject({ code: 0, stderr: '' });
  expect(JSON.parse(out.stdout)).toMatchObject({ since: null, base: 'main', scanned: 2, offenders: [] });
});

it('INS-023/S2 History verification checks usage even when disabled', async () => {
  const fx = historyFixture(undefined, false);
  expectUsage(await fx.spec('', 'verify-history', 'main', '--format', 'json'),
    'usage: spec verify-history [--since <ref>] [--base <ref>] [--format json]');
  expect(await fx.spec('', 'verify-history')).toEqual({ stdout: 'history enforcement disabled\n', stderr: '', code: 0 });
  const out = await fx.spec('', 'verify-history', '--format', 'json');
  expect(out).toMatchObject({ code: 0, stderr: '' });
  expect(JSON.parse(out.stdout)).toEqual({ enabled: false, offenders: [] });
});

it('INS-023/S3 History command reports verification errors', async () => {
  const fx = historyFixture();
  for (const [base, since, error] of [
    ['missing-base', 'HEAD', 'base ref missing-base does not exist'],
    ['main', 'missing-baseline', 'invalid --since ref missing-baseline'],
  ] as const) {
    const args = ['verify-history', '--base', base, '--since', since];
    expect(await fx.spec('', ...args)).toEqual({ code: 1, stdout: '', stderr: `spec verify-history: ${error}\n` });
    const out = await fx.spec('', ...args, '--format', 'json');
    expect(out).toMatchObject({ code: 1, stderr: '' });
    expect(JSON.parse(out.stdout)).toMatchObject({ since, base, scanned: 0, offenders: [], error });
  }
});

it('INS-024/S1 Inspect or cancel the current bypass', async () => {
  const { repo } = gitFixture('spec-ins024-status');
  const invoke = (...args: string[]) => bypassAt(repo, openedAt, ...args);
  for (const format of ['text', 'json']) {
    expect(await personBypassAt(repo, openedAt, reason)).toMatchObject({ code: 0, stderr: '' });
    const state = JSON.parse(readFileSync(join(repo, '.git/spec-bypass.json'), 'utf8')) as { id: string };
    const active = { active: true, id: state.id, reason, expiresAt };
    for (const now of [openedAt, '2026-10-27T12:30:00.000Z']) {
      expect(await bypassAt(repo, now, '--status')).toEqual({
        code: 0, stderr: '', stdout: `bypass active: ${state.id} · ${reason} · expires ${expiresAt}\n`,
      });
      const out = await bypassAt(repo, now, '--status', '--format', 'json');
      expect(out).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(out.stdout)).toMatchObject(active);
    }

    const cancelled = await invoke('--cancel', '--format', format);
    expect(cancelled).toMatchObject({ code: 0, stderr: '' });
    if (format === 'text') expect(cancelled.stdout).toBe('bypass cancelled\n');
    else expect(JSON.parse(cancelled.stdout)).toEqual({ cancelled: true });

    for (const [mode, inactive] of [['--status', { active: false }], ['--cancel', { cancelled: false }]] as const) {
      expect(await invoke(mode)).toEqual({ code: 0, stderr: '', stdout: 'no active bypass\n' });
      const out = await invoke(mode, '--format', 'json');
      expect(out).toMatchObject({ code: 0, stderr: '' });
      expect(JSON.parse(out.stdout)).toEqual(inactive);
    }
  }
});

it('INS-024/S2 Bypass usage rejects incompatible modes or the wrong reason count', async () => {
  const { repo } = gitFixture('spec-ins024-usage');
  expectUsage(await bypassAt(repo, openedAt, '--status', '--cancel'), 'use either --status or --cancel');
  for (const args of [[], ['one', 'two']]) {
    expectUsage(await bypassAt(repo, openedAt, ...args), 'usage: spec bypass "<reason>" | --status | --cancel');
  }
});

it('INS-024/S3 Bypass state is shared and expiry is checked on access', async () => {
  const fx = gitFixture('spec-ins024-shared');
  expect(await personBypassAt(fx.repo, openedAt, reason)).toMatchObject({ code: 0, stderr: '' });
  const linked = join(tempDir('spec-ins024-worktrees-'), 'linked');
  const added = fx.git('worktree', 'add', '-qb', 'linked', linked);
  expect(added.code, added.stderr).toBe(0);
  const file = join(fx.repo, '.git/spec-bypass.json');
  const state = JSON.parse(readFileSync(file, 'utf8')) as { id: string };
  expect(state.id).toMatch(/^BYPASS-[0-9a-f]{32}$/);
  expect(state).toMatchObject({
    reason, createdAt: openedAt, expiresAt,
    who: { user: 'test', agent: null, approvedByPerson: true }, openedByPerson: true,
  });
  for (const cwd of [fx.repo, linked]) {
    const out = await bypassAt(cwd, '2026-10-27T12:59:59.999Z', '--status', '--format', 'json');
    expect(out).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(out.stdout)).toMatchObject({ active: true, id: state.id, reason, expiresAt });
  }
  const expired = await bypassAt(linked, expiresAt, '--status', '--format', 'json');
  expect(expired).toMatchObject({ code: 0, stderr: '' });
  expect(JSON.parse(expired.stdout)).toEqual({ active: false });
  expect(existsSync(file)).toBe(false);
});
