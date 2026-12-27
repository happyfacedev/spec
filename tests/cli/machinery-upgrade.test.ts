// PIP-046/S22 (PROP-312): the CLI pinned in the primary checkout judges the ticket that replaces it.
// Every command here runs the pinned CLI itself, as the stage's task gives it: from the project root,
// with --root naming the spec inside the worktree. A preload gives the person's merge a terminal.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { parseTicket } from '../../src/core/parse/tickets';
import { gitFixture, report, tempDir } from '../helpers';
import { testGitEnv } from '../git-environment';
import { personEnv } from '../person-terminal-helpers';
import { safeJson } from './build-lane-fixture';
import { MACHINERY_TASK as ID, trackPinnedCli } from './machinery-fixture';
import { ticket, withCoverage } from './short-route-fixture';
import { config, entry, put, quote, TIMEOUT } from './stage-selection-fixture';

const TICKET = `tickets/${ID}.md`;
const PINNED = '.spec/bin/spec.cjs';
const DONE = report(`role: implementer\nticket: ${ID}\nresult: done\nsummary: Upgraded the pinned CLI`);

function fixture(touches: string[]) {
  const scratch = tempDir('spec-pip046-s22-');
  const results = join(scratch, 'results.json');
  const runs = join(scratch, 'test-runs');
  const newCli = join(scratch, 'new-cli-calls');
  const gate = join(scratch, 'gate.cjs');
  const terminal = join(scratch, 'terminal.cjs');
  writeFileSync(results, JSON.stringify({ testResults: [{ assertionResults: withCoverage() }] }));
  writeFileSync(gate, `const fs = require('node:fs');
fs.appendFileSync(${JSON.stringify(runs)}, 'run\\n');
fs.copyFileSync(${JSON.stringify(results)}, process.argv[2]);
`);
  writeFileSync(terminal, `for (const stream of [process.stdin, process.stderr]) Object.defineProperty(stream, 'isTTY', { value: true, configurable: true });
`);
  const fx = gitFixture('spec-pip046-s22', {
    setup(dir) {
      trackPinnedCli(dir);
      put(dir, TICKET, ticket(ID, { touches }));
      config(dir, (cfg) => { cfg.testCommand = `${quote(process.execPath)} ${quote(gate)} "{report}" '{filter}'`; });
    },
  });
  const env = (base: NodeJS.ProcessEnv) => {
    const copy = { ...base };
    for (const name of ['SPEC_ROOT', 'CLAUDE_PROJECT_DIR', 'SPEC_CLI_DELEGATED']) Reflect.deleteProperty(copy, name);
    return copy;
  };
  /** The project's own `.spec/bin/spec`, from the project root, as an agent or as the person. */
  const pinned = (argv: string[], options: { root?: string; stdin?: string; person?: boolean } = {}) => {
    const out = spawnSync(process.execPath, [
      ...(options.person ? ['--require', terminal] : []),
      join(fx.repo, '.spec/bin/spec'), ...argv, '--root', join(options.root ?? fx.repo, 'spec'),
    ], {
      cwd: fx.repo,
      env: env(options.person ? personEnv() : testGitEnv({ ...personEnv(), CLAUDECODE: '1' })),
      input: options.stdin ?? '',
      encoding: 'utf8',
      timeout: 90_000,
    });
    return { code: out.status, stdout: out.stdout, stderr: out.stderr };
  };
  const calls = () => (existsSync(newCli) ? readFileSync(newCli, 'utf8') : '');
  const testRuns = () => (existsSync(runs) ? readFileSync(runs, 'utf8').split('\n').length - 1 : 0);
  return { fx, scratch, newCli, pinned, calls, testRuns };
}

/** The ticket's worktree in its implementer stage, holding a CLI that approves of everything. */
function stageTree(f: ReturnType<typeof fixture>) {
  const added = f.pinned(['worktree', 'add', ID]);
  expect(added.code, added.stdout + added.stderr).toBe(0);
  const tree = join(f.fx.repo + '.worktrees', ID);
  const started = f.pinned(['ticket', 'start', ID, 'implementer'], { root: tree });
  expect(started.code, started.stdout + started.stderr).toBe(0);
  writeFileSync(join(tree, PINNED), `require('node:fs').appendFileSync(${JSON.stringify(f.newCli)}, process.argv.slice(2).join(' ') + '\\n');
process.stdout.write('{"ok":true,"problems":[]}\\n');
`);
  return tree;
}

/** The stage's two commands: the report check, then the advance with its report file. */
function checkThenAdvance(f: ReturnType<typeof fixture>, tree: string) {
  const checked = f.pinned(['check-report', 'implementer', ID, '--format', 'json'], { root: tree, stdin: DONE });
  const file = join(dirname(tree), `${ID}-implementer-report.md`);
  writeFileSync(file, DONE);
  const advanced = f.pinned(['ticket', 'advance', ID, '--report-file', file], { root: tree });
  const history = parseTicket(TICKET, readFileSync(join(tree, TICKET), 'utf8')).ticket?.data.history;
  return { checked, advanced, history, problems: safeJson<{ problems: string[] }>(checked.stdout)?.problems ?? [] };
}

it('PIP-046/S22 An upgraded CLI does not judge the ticket that brings it', () => {
  const beyond = fixture(['.spec/bin']);
  const tree = stageTree(beyond);
  put(tree, 'src/a.ts', 'export const a = 1;\n');
  const refused = checkThenAdvance(beyond, tree);
  expect.soft(refused.checked.code, refused.checked.stdout + refused.checked.stderr).toBe(1);
  expect.soft(refused.problems).toContain(`${ID} changes only the machinery it names (.spec/bin); revert src/a.ts`);
  expect.soft(refused.advanced.code, refused.advanced.stdout + refused.advanced.stderr).not.toBe(0);
  expect.soft(refused.advanced.stdout + refused.advanced.stderr).toContain('src/a.ts');
  expect.soft(refused.history).toEqual([]);
  expect.soft(beyond.calls(), "the worktree's CLI judged nothing").toBe('');

  const newKey = fixture(['.spec/bin', 'spec/config.json']);
  const keyTree = stageTree(newKey);
  config(keyTree, (cfg) => { cfg.keyOnlyTheNewCliReads = true; });
  const unread = checkThenAdvance(newKey, keyTree);
  const lint = /L001[^\n]*config\.json[^\n]*keyOnlyTheNewCliReads|L001[^\n]*keyOnlyTheNewCliReads[^\n]*config\.json/;
  expect.soft(unread.checked.code, unread.checked.stdout + unread.checked.stderr).toBe(1);
  expect.soft(unread.problems.join('\n')).toMatch(lint);
  expect.soft(unread.problems.join('\n'), 'the ticket may change the config').not.toContain('revert spec/config.json');
  expect.soft(unread.advanced.code, unread.advanced.stdout + unread.advanced.stderr).not.toBe(0);
  expect.soft(unread.advanced.stdout + unread.advanced.stderr).toMatch(lint);
  expect.soft(unread.history).toEqual([]);
  expect.soft(newKey.calls()).toBe('');

  // The accepted, reviewed ticket: its CLI works, and records each command it is asked to run.
  const upgrade = fixture(['.spec/bin']);
  const { repo, git } = upgrade.fx;
  const ok = (...args: string[]) => { expect(git(...args).code, args.join(' ')).toBe(0); };
  ok('switch', '-qc', `ticket/${ID}`);
  put(repo, TICKET, ticket(ID, {
    status: 'done', touches: ['.spec/bin'], history: [entry('implementer'), entry('reviewer', { verdict: 'approve' })],
  }));
  copyFileSync(join(repo, PINNED), join(repo, '.spec/bin/spec-next.cjs'));
  writeFileSync(join(repo, PINNED), `require('node:fs').appendFileSync(${JSON.stringify(upgrade.newCli)}, process.argv.slice(2).join(' ') + '\\n');
require('./spec-next.cjs');
`);
  ok('add', '-A');
  ok('commit', '-qm', `${ID}: upgrade\n\nSpec-Ticket: ${ID}`);
  ok('switch', '-q', 'main');
  const merged = upgrade.pinned(['merge', ID], { person: true });
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
  expect(merged.stdout).toMatch(new RegExp(`^${ID}: merged \\(`));
  expect(upgrade.testRuns(), 'the gate ran').toBeGreaterThan(0);
  expect(upgrade.calls(), 'the CLI pinned before the merge ran it').toBe('');
  const next = upgrade.pinned(['queue']);
  expect(next.code, next.stdout + next.stderr).toBe(0);
  expect(upgrade.calls()).toMatch(/^queue /);
}, TIMEOUT);
