import { execFile, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { REPO, report, tempDir, trackChild } from '../helpers';
import { preSettingsBundle } from '../pinned-cli';
import { testGitEnv } from '../git-environment';
import { commit, config, g, invoke, read, ticketPath, tree, write } from './next-waits-fixture';
import { overlapTicket } from './overlap-fixture';
import { ALP, CONTRACTS, INVARIANTS, LEFT, RIGHT, alp, alphaFeature, project, revise, rule1, scene } from './sync-renumber-fixture';

export const THIRD = 'PROP-203';
export const FOURTH = 'PROP-204';
export const branch = (id: string) => 'ticket/' + id;
export const specFile = (file: string) => file.slice('spec/'.length);

export function reservationProject(name: string, setup?: (dir: string) => void) {
  const fx = project(name, (dir) => {
    config(dir, { budgets: { 'brief.spec-writer': 30_000 } });
    for (const id of [THIRD, FOURTH]) write(dir, ticketPath(id), overlapTicket(id, { touches: ['ALP-001'] }));
    setup?.(dir);
  });
  const location = realpathSync(tempDir(name + '-trees-'));
  function checkout(id: string) {
    const dir = tree(fx, id, join(location, id));
    write(dir, `notes/${id}.txt`, 'Work in progress.\n');
    commit(dir, 'Start fixture branch');
    return dir;
  }
  return { fx, location, checkout };
}

export const reserveCommand = (cwd: string, scope: string, options?: Parameters<typeof invoke>[2]) =>
  invoke(cwd, ['reserve', scope], options);

export function issued(out: Awaited<ReturnType<typeof invoke>>, id: string) {
  expect(out.code, out.stderr || out.stdout).toBe(0);
  expect(out.stdout).toBe(id + '\n');
}

export async function reserve(cwd: string, scope: string, expected: string, options?: Parameters<typeof invoke>[2]) {
  issued(await reserveCommand(cwd, scope, options), expected);
}

interface Finding {
  rule: string;
  severity: string;
  file: string;
  line: number;
  id: string | null;
  message: string;
  fix: string;
}

export async function lint(cwd: string, ...args: string[]) {
  const out = await invoke(cwd, ['lint', '--format', 'json', ...args]);
  expect(out.stdout, out.stderr).not.toBe('');
  const { findings } = JSON.parse(out.stdout) as { findings: Finding[] };
  return { ...out, findings, reservations: findings.filter((finding) => finding.rule === 'L042') };
}

export const lineOf = (cwd: string, file: string, prefix: string) =>
  read(cwd, file).split('\n').findIndex((line) => line.startsWith(prefix)) + 1;

export const decisionPath = (id: string) => `spec/decisions/${id}-fixture.md`;
export const decision = (id: string, text: string) =>
  `---\nid: ${id}\ntitle: ${text}\nstatus: accepted\n---\n## Decision\n${text}.\n\n## Consequences\n- Keep the choice.\n\n## Context\nA fixture.\n\n## Alternatives\n- None.\n`;

export const invariant = (id: string, text: string) => `### ${id}: ${text}\nShown by: fixture audit\n${text}.\n`;
export function addInvariant(dir: string, id: string, text: string) {
  write(dir, INVARIANTS, read(dir, INVARIANTS).trimEnd() + '\n\n' + invariant(id, text));
}

export function addFeature(dir: string, id: string, title: string) {
  write(dir, alp(id), alphaFeature(id, [scene(1, title)]).replace(`title: Fixture ${id}`, `title: ${title}`));
}

export function ownershipFixture() {
  const { fx, location, checkout } = reservationProject('reservation-ownership', (dir) => {
    addInvariant(dir, 'INV-089', 'The existing widget constraint');
    write(dir, decisionPath('ADR-089'), decision('ADR-089', 'The existing widget choice'));
  });
  const owner = checkout(LEFT);
  const other = checkout(RIGHT);
  function author(dir: string, title: string) {
    addFeature(dir, 'ALP-002', title);
    addInvariant(dir, 'INV-090', title);
    write(dir, decisionPath('ADR-090'), decision('ADR-090', title));
    revise(dir, ALP, (text) => text.replace('R1)', 'R1, R2)').replace(rule1, '- R1: The stable widget is available.\n- R2: The widget is displayed.'));
    revise(dir, CONTRACTS, (text) => text.replace('Its size.', 'Its displayed size.') + '\n#### alpha.Widget.height\nIts height. Type: number\n');
    write(dir, 'spec/ui/UI-099-widget.md', '---\nid: UI-099\ntitle: Widget panel\nstatus: active\n---\n## Layout\nA panel.\n\n## States\n- Ready: display the widget.\n');
  }
  author(other, 'The independently authored widget');
  const claims = ['ALP-002', 'ALP-002/S1', 'INV-090', 'ADR-090'];
  write(other, ticketPath(RIGHT), overlapTicket(RIGHT, { touches: ['ALP-001'], changed: claims }));
  write(location, RIGHT + '-spec-writer-report.md', report(
    `role: spec-writer\nticket: ${RIGHT}\nresult: done\nsummary: Claims the four IDs\nchanged: [${claims.join(', ')}]`,
  ));
  async function authorAsOwner() {
    await reserve(owner, 'alpha', 'ALP-002');
    await reserve(owner, 'ALP-002', 'ALP-002/S1');
    await reserve(owner, 'INV', 'INV-090');
    await reserve(owner, 'ADR', 'ADR-090');
    author(owner, 'The reserved widget');
  }
  return { fx, location, owner, other, claims, author, authorAsOwner };
}

export function installOldPin(checkout: string) {
  const bin = join(checkout, '.spec/bin');
  mkdirSync(bin, { recursive: true });
  cpSync(join(REPO, 'plugin/scripts/spec'), join(bin, 'spec'));
  writeFileSync(join(bin, 'spec.cjs'), preSettingsBundle());
}

export function oldCli(cwd: string, ...args: string[]) {
  const out = spawnSync(process.execPath, [join(cwd, '.spec/bin/spec'), ...args], { encoding: 'utf8', cwd, env: testGitEnv() });
  if (out.error) throw out.error;
  return { code: out.status, stderr: out.stderr, stdout: out.stdout };
}

export function launch(cwd: string, root: string, ...args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((done, fail) => {
    const child = execFile(process.execPath, [join(REPO, 'node_modules/tsx/dist/cli.mjs'), join(REPO, 'src/cli/main.ts'),
      '--root', root, ...args], { cwd, env: testGitEnv(), timeout: 30_000 }, (error, stdout, stderr) => {
      if (!error) done({ code: 0, stdout, stderr });
      else if (typeof error.code === 'number') done({ code: error.code, stdout, stderr });
      else fail(new Error(error.message, { cause: error }));
    });
    trackChild(child);
  });
}

export function sharedFiles(repo: string) {
  const common = resolve(repo, g(repo, 'rev-parse', '--git-common-dir'));
  const files = readdirSync(common, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  return new Map(files.map((file) => [file, readFileSync(file, 'base64')]));
}
