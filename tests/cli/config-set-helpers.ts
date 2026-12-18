import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { gitFixture } from '../helpers';

export type ConfigFixture = ReturnType<typeof gitFixture>;
export const SHARED = 'spec/config.json';
export const LOCAL = 'spec/config.local.json';
export const IGNORE = 'spec/.gitignore';
export const OPENED_AT = '2026-10-27T12:00:00.000Z';
export const EXPIRES_AT = '2026-10-27T13:00:00.000Z';
export const CONFIG_LOCK = 'spec/config.lock';

export function writeLocalConfig(repo: string, value: Record<string, unknown>, path = LOCAL) {
  const exclude = join(repo, '.git/info/exclude');
  if (!readFileSync(exclude, 'utf8').split('\n').includes('/' + path)) appendFileSync(exclude, '\n/' + path + '\n');
  writeFileSync(join(repo, path), JSON.stringify(value) + '\n');
}

export function holdConfigLock(repo: string, pid: number | string = process.pid) {
  const path = join(repo, '.git', CONFIG_LOCK);
  const bytes = `${pid} test-holder\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: 'wx' });
  return { path, bytes };
}

export function configCli(cwd: string, argv: string[], options: { root?: string; env?: Record<string, string>; now?: () => string; stderr?: (text: string) => void } = {}) {
  return run({
    argv: [...argv, '--root', options.root ?? join(cwd, 'spec')],
    cwd, env: options.env ?? {}, now: options.now ?? (() => OPENED_AT), scriptPath: undefined,
    ...(options.stderr ? { stderr: options.stderr } : {}),
  });
}

export function ticketCheckout(fx: ConfigFixture, id = 'PROP-201') {
  const checkout = join(`${fx.repo}.worktrees`, id);
  const added = fx.git('worktree', 'add', '-q', '-b', `ticket/${id}`, checkout);
  expect(added.code, added.stderr).toBe(0);
  return checkout;
}

export function configFiles(checkout: string) {
  return [SHARED, LOCAL, IGNORE].map((path) => {
    const file = join(checkout, path);
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  });
}

export function readConfig(checkout: string, path = SHARED): Record<string, unknown> {
  return JSON.parse(readFileSync(join(checkout, path), 'utf8')) as Record<string, unknown>;
}
