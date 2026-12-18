import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import { testGitEnv } from '../git-environment';
import { tempDir, trackChild } from '../helpers';

export const DEFINITION = 'tickets/TASK-101.md';
export const EVENT_LOG = 'tickets/TASK-101.events.jsonl';
export const CONFIG = 'spec/config.json';
export const ATTRIBUTES = '.gitattributes';

export const STAGE = {
  at: '2026-12-16T08:30:00Z',
  role: 'implementer',
  result: 'done',
  summary: 'First stage',
  verdict: null,
  assumed: [],
};
export const NEXT_STAGE = { ...STAGE, at: '2026-12-16T13:00:00Z', summary: 'Second stage' };

export function ticketDefinition(id = 'TASK-101', status = 'open', fields = ''): string {
  return `---\nid: ${id}\ntype: task\ntitle: Audit ${id}\nstatus: ${status}\nstage: null\ntouches: [PRV-002]\n${fields}---\nTicket body for ${id}.\n`;
}

export function eventLog(...records: (typeof STAGE)[]): string {
  return records.map((record) => JSON.stringify({ ...record, kind: 'stage' }) + '\n').join('');
}

export function storageProject({ format = 3, store, files = {}, git = false, commit = git }: {
  format?: number | null;
  store?: Record<string, unknown>;
  files?: Record<string, string>;
  git?: boolean;
  commit?: boolean;
} = {}) {
  const repo = tempDir('spec-ticket-storage-');
  const runGit = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: testGitEnv(), encoding: 'utf8' }).trim();
  const write = (path: string, value: string) => {
    const fullPath = join(repo, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, value);
  };
  mkdirSync(join(repo, 'spec'));
  if (format !== null) {
    write(CONFIG, JSON.stringify({
      formatVersion: format, name: 'ticket-storage', tickets: store, baseBranch: 'main', testCommand: 'true',
    }) + '\n');
  }
  for (const [path, value] of Object.entries(files)) write(path, value);
  if (git) {
    runGit('init', '-q', '-b', 'main');
    runGit('config', 'user.name', 'Spec Tester');
    runGit('config', 'user.email', 'spec-tester@example.com');
    if (commit) {
      runGit('add', '-A');
      runGit('commit', '-qm', 'Fixture');
    }
  }
  return {
    repo, git: runGit, write,
    spec: (...argv: string[]) => storageCli(repo, ...argv),
    head: () => runGit('rev-parse', 'HEAD'),
    snapshot: () => storageSnapshot(repo),
  };
}

export function storageCli(repo: string, ...argv: string[]) {
  return run({
    argv: ['--root', join(repo, 'spec'), ...argv], cwd: repo, env: {}, scriptPath: undefined,
    now: () => '2026-12-17T00:00:00Z',
  });
}

function storageSnapshot(repo: string): Record<string, Buffer> {
  const root = join(repo, 'tickets');
  const paths = [CONFIG, ATTRIBUTES];
  if (existsSync(root)) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) paths.push(relative(repo, join(entry.parentPath, entry.name)));
    }
  }
  return Object.fromEntries(paths.filter((path) => existsSync(join(repo, path)))
    .map((path) => [path, readFileSync(join(repo, path))]));
}

export function lockOwner(cwd: string, ended = false) {
  const script = ended ? '' : 'setInterval(() => {}, 1000)';
  return trackChild(spawn(process.execPath, ['-e', script], { cwd, stdio: 'ignore' }));
}

export function holdLock(repo: string, name: string, pid: number | undefined): void {
  if (pid === undefined) throw new Error('The lock owner did not start');
  const path = join(repo, '.git/spec', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${pid}\n`);
}

type CliResult = Awaited<ReturnType<typeof storageCli>>;

export function expectRefusal(result: CliResult, message: string): void {
  expect(result).toEqual({ code: 1, stdout: '', stderr: message + '\n' });
}

export function expectUsageError(result: CliResult, message: string): void {
  expect(result.code, result.stderr).toBe(2);
  expect(result.stdout).toBe('');
  const [diagnostic, ...usage] = result.stderr.split('\n');
  expect(diagnostic).toBe(message);
  expect(usage.slice(0, 4)).toEqual(['', 'usage: spec <command> [options]', '', 'commands:']);
  expect(usage).toContain('options:');
}
