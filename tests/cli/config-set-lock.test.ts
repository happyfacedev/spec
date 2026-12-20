import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { gitFixture, LINT_BASE, tempDir, trackChild } from '../helpers';
import { CONFIG_LOCK, configCli, configFiles, EXPIRES_AT, holdConfigLock, OPENED_AT, readConfig, SHARED, ticketCheckout } from './config-set-helpers';
import { configProbe } from './config-set-probe';
import { testGitEnv } from '../git-environment';
import { asPerson } from '../person-terminal-helpers';

it('INS-016/S24 Overlapping sets check and write under the common Git lock', async () => {
  for (const phase of ['active', 'expire-while-waiting', 'expire-after-read', 'expire-before-publish', 'dead-holder']) {
    const fx = gitFixture('prop154-lock', { fixture: LINT_BASE });
    const main = realpathSync(fx.repo);
    const checkout = ticketCheckout(fx);
    const root = join(main, 'spec');
    const common = join(main, '.git');
    const control = tempDir('prop154-lock-barriers-');
    writeFileSync(join(control, 'first-clock'), OPENED_AT);
    writeFileSync(join(control, 'second-clock'), OPENED_AT);
    const opened = await asPerson(() => configCli(main, ['bypass', 'overlapping config changes']));
    expect(opened.code, opened.stderr).toBe(0);
    const initial = readConfig(main);
    const first = configProbe(main, root, common, control, 'first', 'name', 'shop_next');
    let second: ReturnType<typeof configProbe> | undefined;
    const release = (event: string) => { writeFileSync(join(control, event), ''); };
    const expire = () => { writeFileSync(join(control, 'second-clock'), EXPIRES_AT); };
    try {
      const writing = await first.reached('write');
      expect(writing).toMatchObject({ readBeforeLock: false, releasedBeforeWrite: false });
      expect.soft(writing.lock, 'lock in the common Git directory').toBe(join(common, CONFIG_LOCK));
      const heldLock = writing.lock;
      if (!heldLock) throw new Error('first config set did not report a lock');
      expect(existsSync(heldLock)).toBe(true);
      expect(readFileSync(heldLock, 'utf8').trim().split(/\s+/)[0]).toBe(String(first.child.pid));
      expect(readConfig(main)).toEqual(initial);

      second = configProbe(checkout, root, common, control, phase, 'checkCommands', '["echo check"]');
      const waiting = await second.reached('contended');
      expect(waiting).toMatchObject({ lock: heldLock, readBeforeLock: false });
      if (phase === 'dead-holder') {
        const abandoned = readFileSync(heldLock, 'utf8');
        expect(first.child.kill('SIGKILL')).toBe(true);
        expect((await first.done).code).toBeNull();
        expect(readFileSync(heldLock, 'utf8')).toBe(abandoned);
        expect(readConfig(main)).toEqual(initial);
        release('contended');
        const takeover = await second.done;
        expect(takeover.code, takeover.stderr).toBe(0);
        expect(readConfig(main)).toEqual({ ...initial, checkCommands: ['echo check'] });
        expect(existsSync(heldLock)).toBe(false);
        continue;
      }
      if (phase === 'expire-while-waiting') expire();
      release('write');
      const saved = await first.done;
      expect(saved.code, saved.stderr).toBe(0);
      const firstText = readFileSync(join(main, SHARED), 'utf8');
      expect(readConfig(main)).toEqual({ ...initial, name: 'shop_next' });
      release('contended');

      if (phase !== 'expire-while-waiting') {
        expect((await second.reached('read')).config).toBe(firstText);
        if (phase === 'expire-after-read') {
          expire();
          release('read');
        }
      }

      let temporary: string | undefined;
      if (phase === 'expire-before-publish') {
        const staged = await second.reached('staged');
        temporary = staged.temporary;
        expect(staged.lock).toBe(writing.lock);
        expect(staged.lock && existsSync(staged.lock)).toBe(true);
        if (!temporary) throw new Error('config set did not report its staged replacement');
        expect(JSON.parse(readFileSync(temporary, 'utf8'))).toEqual({ ...initial, name: 'shop_next', checkCommands: ['echo check'] });
        expect(readFileSync(join(main, SHARED), 'utf8')).toBe(firstText);
        expire();
        release('staged');
      }

      const result = await second.done;
      if (temporary) expect(existsSync(temporary)).toBe(false);
      if (phase === 'active') {
        expect(result.code, result.stderr).toBe(0);
        expect(await second.reached('write')).toMatchObject({ lock: writing.lock, readBeforeLock: false, releasedBeforeWrite: false });
        expect(readConfig(main)).toEqual({ ...initial, name: 'shop_next', checkCommands: ['echo check'] });
      } else {
        expect(result.code, result.stderr).toBe(1);
        expect(result.stderr.split('\n')[0]).toBe('spec/config.json is governed on main; open a bypass first: spec bypass "<reason up to 72 characters>"');
        expect(readFileSync(join(main, SHARED), 'utf8')).toBe(firstText);
      }
    } finally {
      for (const event of ['write', 'contended', 'read', 'staged']) release(event);
      await Promise.all([first.done, second?.done]);
    }
  }
}, 120_000);

it('INS-016/S27 Config set gives up after 60 seconds waiting for a live lock holder', async () => {
  const owner = trackChild(spawn(process.execPath, ['-e', 'setInterval(() => {}, 60000)'], { env: testGitEnv(), stdio: 'ignore' }));
  const pid = owner.pid;
  if (pid === undefined) throw new Error('test lock holder did not start');
  const shared = ['name', 'shop_next'];
  const local = ['delegation.claude-code.reviewer', 'opus', '--local'];
  const cases = [
    { setting: undefined, limit: 60_000, holder: pid, args: shared },
    { setting: '1.5', limit: 60_000, holder: pid, args: shared },
    { setting: '250', limit: 250, holder: pid, args: shared },
    { setting: '250', limit: 250, holder: 'unreadable', args: shared },
    { setting: '250', limit: 250, holder: pid, args: local },
  ];
  try {
    for (const { setting, limit, holder, args } of cases) {
      const fx = gitFixture('prop175-busy', { fixture: LINT_BASE });
      const checkout = ticketCheckout(fx);
      const lock = holdConfigLock(fx.repo, holder);
      const before = configFiles(checkout);
      const id = typeof holder === 'number' ? String(holder) : '?';
      const notice = `spec config set: waiting for the config lock held by pid ${id}`;
      const refusal = `spec config set: the config lock is held by pid ${id}; run it again when it ends`;
      const label = `timeout ${setting ?? 'default'}, pid ${id}, ${args[0]}`;
      const messages: string[] = [];
      const result: { out?: Awaited<ReturnType<typeof configCli>> } = {};

      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance', 'hrtime'] });
      try {
        void configCli(checkout, ['config', 'set', ...args], {
          env: setting === undefined ? {} : { SPEC_CONFIG_LOCK_TIMEOUT_MS: setting },
          stderr: (line) => { messages.push(line); },
        }).then((out) => { result.out = out; });

        await vi.advanceTimersByTimeAsync(0);
        expect.soft(messages.join('').trimEnd().split('\n'), label).toEqual([notice]);
        expect.soft(result.out, label).toBeUndefined();
        await vi.advanceTimersByTimeAsync(limit - 1);
        expect.soft(result.out, label).toBeUndefined();
        await vi.advanceTimersByTimeAsync(1);
        expect.soft(result.out?.code, label).toBe(1);
        expect.soft((messages.join('') + (result.out?.stderr ?? '')).trimEnd().split('\n'), label).toEqual([notice, refusal]);
        expect.soft(configFiles(checkout), label).toEqual(before);
        expect.soft(fx.git('-C', checkout, 'status', '--porcelain', '--untracked-files=all').stdout, label).toBe('');
        expect(readFileSync(lock.path, 'utf8'), label).toBe(lock.bytes);
        expect(owner.exitCode).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    }
  } finally {
    owner.kill();
  }

  const outside = tempDir('prop175-lock-no-git-');
  mkdirSync(join(outside, 'spec'));
  writeFileSync(join(outside, SHARED), '{"testCommand":"echo test"}\n');
  const messages: string[] = [];
  const out = await configCli(outside, ['config', 'set', ...shared], {
    env: { SPEC_CONFIG_LOCK_TIMEOUT_MS: '250' },
    stderr: (line) => { messages.push(line); },
  });
  expect(out.code, out.stderr).toBe(0);
  expect(out.stderr).toBe('');
  expect(messages).toEqual([]);
  expect(readConfig(outside)).toEqual({ testCommand: 'echo test', name: 'shop_next' });
  expect(existsSync(join(outside, '.git'))).toBe(false);
});
