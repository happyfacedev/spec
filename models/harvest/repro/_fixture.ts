import { gitEnvironment } from '../../../src/io/git-environment';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { stringify } from 'yaml';
import { run } from '../../../src/cli/run';
import type { Out } from '../../../src/cli/output';
import type { Role } from '../../../src/core/schemas';

const repo = resolve(import.meta.dirname, '../../..');
const fixture = join(repo, 'fixtures/chat-mini');

export function print(label: string, value: unknown): void {
  console.log(label + ' ' + JSON.stringify(value));
}

export function finish(observed: unknown, expected: unknown): void {
  print('Observed', observed);
  print('Expected', expected);
  const mismatch = !isDeepStrictEqual(observed, expected);
  console.log(mismatch ? 'Mismatch reproduced' : 'Mismatch absent');
  process.exitCode = mismatch ? 0 : 1;
}

export async function inTemp(check: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'spec-harvest-'));
  try {
    await check(dir);
  } catch (error) {
    console.error(error);
    process.exitCode = 2;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function cli(dir: string, argv: readonly string[], input = ''): Promise<Out> {
  return run({
    cwd: dir, argv: [...argv], env: {}, scriptPath: undefined, stdin: () => Promise.resolve(input),
    now: () => '2026-12-16T00:00:00Z',
  });
}

export function setupProject(dir: string, config: Record<string, unknown> = {}): void {
  mkdirSync(dir, { recursive: true });
  cpSync(join(fixture, 'spec'), join(dir, 'spec'), { recursive: true });
  cpSync(join(fixture, 'tickets'), join(dir, 'tickets'), { recursive: true });
  const file = join(dir, 'spec/config.json');
  const defaults: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!defaults || typeof defaults !== 'object') throw new Error('Invalid fixture config');
  writeFileSync(file, JSON.stringify({
    ...defaults, testCommand: 'printf "%s\n" "<testsuite/>" > "{report}"', ...config,
  }));
}

export function git(dir: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: dir, env: gitEnvironment('target'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function initGit(dir: string): void {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'Harvest fixture');
  git(dir, 'config', 'user.email', 'harvest@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'core.quotePath', 'true');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'Fixture');
}

export function write(dir: string, path: string, text: string): void {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

export async function start(dir: string, ticket: string, role: Role): Promise<void> {
  const out = await cli(dir, ['ticket', 'start', ticket, role]);
  if (out.code !== 0) throw new Error('Start failed: ' + out.stderr);
}

export async function checkReport(dir: string, role: Role, ticket: string, fields: Record<string, unknown> = {}): Promise<Out> {
  const message = '~~~report\n' + stringify({ role, ticket, result: 'done', summary: 'Probe', ...fields }) + '~~~\n';
  return cli(dir, ['check-report', role, ticket, '--format', 'json'], message);
}

export function reportResult(out: Out): { ok: boolean; problems: string[]; report: unknown } {
  if (!out.stdout) throw new Error('Expected JSON report result: ' + out.stderr);
  return JSON.parse(out.stdout) as ReturnType<typeof reportResult>;
}

export function firstLine(text: string): string {
  return text.split('\n')[0] ?? '';
}

export function cliScenarioUsage(scenario: 'S1' | 'S17'): string {
  const spec = readFileSync(join(repo, 'spec/modules/cli/features/CLI-001-run-a-command.md'), 'utf8');
  const section = spec.split('\n### ' + scenario + ':')[1]?.split('\n### ')[0];
  const usage = section?.split('\n```text\n')[1]?.split('\n```')[0];
  if (!usage) throw new Error('No usage block in CLI-001/' + scenario);
  return usage + '\n';
}

export function localize(dir: string, text: string): string {
  return text.replaceAll(dir + '/', '<tmp>/').replaceAll(dir, '<tmp>');
}
