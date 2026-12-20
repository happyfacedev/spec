import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, LINT_BASE, tempDir } from '../helpers';
import { type ConfigFixture, configCli, configFiles, EXPIRES_AT, holdConfigLock, IGNORE, LOCAL, readConfig, SHARED, ticketCheckout } from './config-set-helpers';
import { earlyConfigSet } from './config-set-probe';
import { asPerson } from '../person-terminal-helpers';

const decisions = 'spec/decisions';
const bypassState = '.git/spec-bypass.json';
const governedMessage = (branch = 'main') =>
  `spec/config.json is governed on ${branch}; open a bypass first: spec bypass "<reason up to 72 characters>"`;
const agent = { ASTRO_RUN_ID: 'config-set-test' };

function fixture(enforce = { edits: true } as { edits: boolean; commits?: boolean; history?: boolean; bypass?: 'person' }, branch = 'main') {
  const fx = gitFixture('prop154-gate', {
    fixture: LINT_BASE,
    setup: (repo) => {
      writeFileSync(join(repo, SHARED), JSON.stringify({ ...readConfig(repo), baseBranch: branch, enforce }, null, 2) + '\n');
      writeFileSync(join(repo, IGNORE), '_generated/\nkeep\n');
    },
  });
  if (branch !== 'main') gitOk(fx, 'branch', '-m', branch);
  return fx;
}

function gitOk(fx: ConfigFixture, ...args: string[]) {
  const out = fx.git(...args);
  expect(out.code, out.stderr).toBe(0);
  return out.stdout;
}

function snapshot(fx: ConfigFixture, cwd = fx.repo) {
  return {
    config: configFiles(cwd),
    status: gitOk(fx, '-C', cwd, 'status', '--porcelain', '--untracked-files=all'),
  };
}

function set(cwd: string, key: string, value: string, flags: string[] = [], options: Parameters<typeof configCli>[2] = {}) {
  return configCli(cwd, ['config', 'set', key, value, ...flags, '--format', 'json'], options);
}

async function personBypass(cwd: string, ...args: string[]) {
  // A non-interactive CLI invocation is considered an agent; simulate a terminal person (INS-025/R4).
  return asPerson(() => configCli(cwd, ['bypass', ...args, '--format', 'json']));
}

/** The person issues a one-use approval for an agent's bypass (INS-025/S1). */
async function personApproval(cwd: string) {
  const out = await asPerson(() => configCli(cwd, ['bypass', '--approve']));
  expect(out, 'person approval').toEqual({ code: 0, stdout: 'bypass approval available for one use within one hour\n', stderr: '' });
}

async function status(cwd: string) {
  const out = await configCli(cwd, ['bypass', '--status', '--format', 'json']);
  expect(out.code, out.stderr).toBe(0);
  return JSON.parse(out.stdout) as { active: boolean; expiresAt?: string };
}

function expectGoverned(out: { code: number; stderr: string }, branch = 'main') {
  expect.soft(out.code, out.stderr).toBe(1);
  expect.soft(out.stderr.split('\n')[0]).toBe(governedMessage(branch));
}

it('INS-016/S18 Setting governed shared config on the base requires an active bypass', async () => {
  const fx = fixture();
  const base = fx.repo;
  const checkout = ticketCheckout(fx);
  const alias = join(tempDir('prop154-root-link-'), 'alias');
  symlinkSync(join(base, 'spec'), alias, 'dir');
  const before = snapshot(fx);
  const ticketBefore = snapshot(fx, checkout);
  const targets = [
    { cwd: base, flags: [] },
    { cwd: base, flags: ['--force'] },
    { cwd: checkout, flags: [], root: relative(checkout, join(base, 'spec')) },
    { cwd: checkout, flags: [], root: join(base, 'spec') },
    { cwd: checkout, flags: [], root: alias },
  ];
  for (const { cwd, flags, root } of targets) {
    expectGoverned(await set(cwd, 'maxParallel', '2', flags, root === undefined ? {} : { root }));
    expect(snapshot(fx)).toEqual(before);
    expect(snapshot(fx, checkout)).toEqual(ticketBefore);
    expect(existsSync(join(base, bypassState))).toBe(false);
  }

  const other = fixture({ edits: true }, 'trunk');
  const otherBefore = snapshot(other);
  expectGoverned(await set(other.repo, 'maxParallel', '2'), 'trunk');
  expect(snapshot(other)).toEqual(otherBefore);
  expect(existsSync(join(other.repo, bypassState))).toBe(false);

  const local = await set(base, 'delegation.claude-code.reviewer', 'opus', ['--local']);
  expect(local.code, local.stderr).toBe(0);
  expect(JSON.parse(local.stdout)).toMatchObject({ path: LOCAL, local: true, value: 'opus' });
  expect(readConfig(base, LOCAL)).toMatchObject({ delegation: { 'claude-code': { reviewer: 'opus' } } });
  expect(readFileSync(join(base, SHARED), 'utf8')).toBe(before.config[0]);
  expect(readFileSync(join(base, IGNORE), 'utf8')).toBe('_generated/\nkeep\nconfig.local.json\n');
  expect(existsSync(join(base, bypassState))).toBe(false);

  const inTicket = await set(base, 'maxParallel', '2', [], { root: join(checkout, 'spec') });
  expect(inTicket.code, inTicket.stderr).toBe(0);
  expect(readConfig(checkout)).toMatchObject({ maxParallel: 2 });
  expect(readFileSync(join(base, SHARED), 'utf8')).toBe(before.config[0]);
  expect(existsSync(join(base, bypassState))).toBe(false);

  const opened = await personBypass(base, 'emergency config change');
  expect(opened.code, opened.stderr).toBe(0);
  const active = await status(base);
  expect(active).toMatchObject({ active: true, expiresAt: EXPIRES_AT });
  const first = await set(base, 'maxParallel', '2');
  expect(first.code, first.stderr).toBe(0);
  expect(readConfig(base)).toMatchObject({ maxParallel: 2 });
  expect(await status(base)).toEqual(active);
  const second = await set(base, 'maxTestRuns', '2');
  expect(second.code, second.stderr).toBe(0);
  expect(readConfig(base)).toMatchObject({ maxParallel: 2, maxTestRuns: 2 });
  expect(await status(base)).toEqual(active);

  const saved = snapshot(fx);
  expectGoverned(await set(base, 'maxParallel', '3', [], { now: () => EXPIRES_AT }));
  expect(snapshot(fx)).toEqual(saved);
});

it('INS-016/S20 Every shared set on the base needs a bypass even when edit enforcement is off', async () => {
  const fx = fixture({ edits: false });
  const checkout = ticketCheckout(fx);
  const before = snapshot(fx);
  const refused = await set(fx.repo, 'maxParallel', '2');
  expectGoverned(refused);
  expect.soft(snapshot(fx)).toEqual(before);
  expect(existsSync(join(fx.repo, bypassState))).toBe(false);

  const baseBeforeTicketSet = snapshot(fx);
  const inTicket = await set(fx.repo, 'maxParallel', '2', [], { root: join(checkout, 'spec') });
  expect(inTicket.code, inTicket.stderr).toBe(0);
  expect(readConfig(checkout)).toMatchObject({ maxParallel: 2 });
  expect(snapshot(fx)).toEqual(baseBeforeTicketSet);
  expect(existsSync(join(fx.repo, bypassState))).toBe(false);

  const opened = await personBypass(fx.repo, 'approved config change');
  expect(opened.code, opened.stderr).toBe(0);
  const saved = await set(fx.repo, 'maxParallel', '2');
  expect(saved.code, saved.stderr).toBe(0);
  expect(readConfig(fx.repo)).toMatchObject({ maxParallel: 2 });
});

it('INS-016/S21 Only a person-opened bypass can remove the base\'s person-only policy', async () => {
  const protectedPolicy = { edits: false, bypass: 'person' } as const;
  const fx = fixture(protectedPolicy);
  const replacement = { edits: false };
  const change = (repo: string, env: Record<string, string> = {}) => set(repo, 'enforce', JSON.stringify(replacement), [], { env });

  const before = snapshot(fx);
  await personApproval(fx.repo);
  const request = await configCli(fx.repo, ['bypass', 'agent request'], { env: agent });
  expect(request).toEqual({ code: 1, stdout: '', stderr: 'project policy is person-only; agents cannot open a bypass\n' });
  expectGoverned(await change(fx.repo, agent));
  expect(snapshot(fx)).toEqual(before);
  expect(existsSync(join(fx.repo, bypassState))).toBe(false);

  // Under the earlier default policy the agent opened its bypass with the person's approval.
  const earlier = fixture({ edits: false });
  await personApproval(earlier.repo);
  const existing = await configCli(earlier.repo, ['bypass', 'earlier agent request'], { env: agent });
  expect(existing.code, existing.stderr).toBe(0);
  // Change the fixture policy without spending the earlier agent's bypass.
  writeFileSync(join(earlier.repo, SHARED), JSON.stringify({ ...readConfig(earlier.repo), enforce: protectedPolicy }, null, 2) + '\n');
  expect(await status(earlier.repo)).toMatchObject({ active: true });
  const previous = snapshot(earlier);
  expectGoverned(await change(earlier.repo, agent));
  expect(snapshot(earlier)).toEqual(previous);
  expectGoverned(await set(earlier.repo, 'maxParallel', '2', [], { env: agent }));
  expect.soft(snapshot(earlier)).toEqual(previous);

  const opened = await personBypass(fx.repo, 'person approved enforcement change');
  expect(opened.code, opened.stderr).toBe(0);
  const saved = await change(fx.repo, agent);
  expect(saved.code, saved.stderr).toBe(0);
  expect(readConfig(fx.repo).enforce).toEqual(replacement);
});

it('INS-016/S22 Detached HEAD at the configured base tip is guarded', async () => {
  const fx = fixture();
  gitOk(fx, 'checkout', '--detach', 'main');
  const before = snapshot(fx);
  expectGoverned(await set(fx.repo, 'maxParallel', '2'));
  expect(snapshot(fx)).toEqual(before);
  expect(existsSync(join(fx.repo, bypassState))).toBe(false);
});

it('INS-016/S23 Detached HEAD away from the configured base tip can write', async () => {
  const fx = fixture();
  gitOk(fx, 'commit', '--allow-empty', '-qm', 'advance the base branch');
  gitOk(fx, 'checkout', '--detach', 'main^');
  const out = await set(fx.repo, 'maxParallel', '2');
  expect(out.code, out.stderr).toBe(0);
  expect(JSON.parse(out.stdout)).toMatchObject({ path: SHARED, key: 'maxParallel', value: 2 });
  expect(readConfig(fx.repo)).toMatchObject({ maxParallel: 2 });
  expect(existsSync(join(fx.repo, bypassState))).toBe(false);
});

it('INS-016/S25 Config set refuses to write through a symlink', async () => {
  for (const location of ['main', 'main with bypass', 'ticket'] as const) {
    for (const config of [SHARED, LOCAL]) {
      for (const kind of ['inside', 'outside', 'dangling'] as const) {
        const fx = fixture();
        const cwd = location === 'ticket' ? ticketCheckout(fx) : fx.repo;
        if (location === 'main with bypass') {
          const opened = await personBypass(cwd, 'emergency config change');
          expect(opened.code, opened.stderr).toBe(0);
        }

        const path = join(cwd, config);
        const original = config === SHARED ? readFileSync(path, 'utf8') : '{}\n';
        const target = join(kind === 'outside' ? tempDir('prop175-link-target-') : cwd, 'target.json');
        if (kind !== 'dangling') writeFileSync(target, original);
        rmSync(path, { force: true });
        const link = relative(join(cwd, 'spec'), target);
        symlinkSync(link, path);
        const lock = holdConfigLock(fx.repo);
        const before = snapshot(fx, cwd);

        const label = `${location}, ${config}, ${kind} target`;
        const args = config === SHARED ? ['maxParallel', '2'] : ['delegation.claude-code.reviewer', 'opus', '--local'];
        // Explicit --root in the probe means a dangling shared link need not support root discovery.
        const out = await earlyConfigSet(cwd, fx.repo, ...args);
        expect.soft(out.code, label).toBe(1);
        expect.soft(out.stderr.split('\n')[0], label).toBe(`${config} is a symlink; not written`);
        expect.soft(out.lockAttempt, label).toBeUndefined();
        expect.soft(out.targetRead, label).toBe(false);
        const isLink = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
        expect.soft(isLink, label).toBe(true);
        if (isLink) expect(readlinkSync(path), label).toBe(link);
        expect.soft(existsSync(target) ? readFileSync(target, 'utf8') : null, label).toBe(kind === 'dangling' ? null : original);
        expect.soft(snapshot(fx, cwd), label).toEqual(before);
        expect(readFileSync(lock.path, 'utf8'), label).toBe(lock.bytes);
      }
    }
  }
}, 90_000);

async function expectArgumentRefusal(fx: ConfigFixture, args: string[], startsWith: string) {
  const before = snapshot(fx);
  const out = await earlyConfigSet(fx.repo, fx.repo, ...args);
  const label = args.join(' ');
  expect.soft(out.code, label).toBe(2);
  expect.soft(out.stderr.slice(0, startsWith.length), label).toBe(startsWith);
  expect.soft(out.lockAttempt, label).toBeUndefined();
  expect.soft(out.targetChecked, label).toBe(false);
  expect.soft(out.targetRead, label).toBe(false);
  expect(snapshot(fx)).toEqual(before);
}

it('INS-016/S26 An Astro model list is refused before checking the config file', async () => {
  const fx = fixture();
  const target = join(fx.repo, 'local-target.json');
  writeFileSync(target, '{}\n');
  const path = join(fx.repo, LOCAL);
  symlinkSync('../local-target.json', path);
  const lock = holdConfigLock(fx.repo);
  for (const list of ['[]', '[{"model":"reviewer"}]']) {
    for (const flags of [[], ['--force']]) {
      await expectArgumentRefusal(fx, ['delegation.astro.reviewer', list, '--local', ...flags],
        'config.local.json delegation.astro.reviewer: a list of models is accepted only under claude-code');
      expect(readlinkSync(path)).toBe('../local-target.json');
      expect(readFileSync(target, 'utf8')).toBe('{}\n');
      expect(readFileSync(lock.path, 'utf8')).toBe(lock.bytes);
    }
  }
});

it('INS-016/S28 A dotted enforcement member is not a settable key', async () => {
  const fx = fixture();
  const lock = holdConfigLock(fx.repo);
  await expectArgumentRefusal(fx, ['enforce.edits', 'false'], 'unknown or unsupported config key enforce.edits; did you mean enforce?');
  expect(readFileSync(lock.path, 'utf8')).toBe(lock.bytes);
});

it('INS-016/S29 A shared enforcement setting cannot be set with --local', async () => {
  const fx = fixture();
  const lock = holdConfigLock(fx.repo);
  await expectArgumentRefusal(fx, ['enforce', '{"edits":false}', '--local'],
    '--local is allowed only for delegation.<harness>.<role> and unavailableModels.<sonnet|opus|haiku|fable>');
  expect(readFileSync(lock.path, 'utf8')).toBe(lock.bytes);
});

it('INS-015/S34 Bypass help and the long-reason refusal state the same limit', async () => {
  const emoji = '🙂'.repeat(35);
  const reason = `${emoji}  ${emoji}`;
  const fx = fixture();
  const help = await configCli(fx.repo, ['bypass', '--help']);
  expect(help.code, help.stderr).toBe(0);
  expect.soft(help.stdout).toMatch(/\b(?:(?:at most|up to|maximum(?: of)?|limit(?: of)?)[: ]+72 characters|72-character limit)\b/i);

  const before = readdirSync(join(fx.repo, decisions));
  const opened = await personBypass(fx.repo, ` ${reason} `);
  expect.soft(opened.code, opened.stderr).toBe(0);
  if (opened.code === 0) {
    expect(await status(fx.repo)).toMatchObject({ active: true, reason });
    expect(readdirSync(join(fx.repo, decisions))).toEqual(before);
  }

  const fresh = fixture();
  const unchanged = snapshot(fresh);
  const long = await personBypass(fresh.repo, ` ${emoji}   ${emoji} `);
  expect(long.code, long.stderr).toBe(1);
  expect(long.stderr.trim()).toBe('the bypass reason must be at most 72 characters');
  expect(await status(fresh.repo)).toMatchObject({ active: false });
  expect(existsSync(join(fresh.repo, bypassState))).toBe(false);
  expect(snapshot(fresh)).toEqual(unchanged);
  expect(readdirSync(join(fresh.repo, decisions))).toEqual(before);
});
