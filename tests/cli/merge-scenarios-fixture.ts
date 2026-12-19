// WSP-006: spec merge, scenario by scenario, on throwaway git copies of chat-mini. The project's test
// command is a script outside the repo that writes a vitest-style report, so each scenario says what
// the tests did on the merged result (and on the rerun). Tickets are made by hand: the ticket file
// is on main as open, and its branch flips it to done.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, vi } from 'vitest';
import { git } from '../../src/io/git';
import { testGitEnv } from '../git-environment';
import { gitFixture, tempDir, trackChild } from '../helpers';
import { quote } from './stage-selection-fixture';

export type Fx = ReturnType<typeof gitFixture>;
const made: Fx[] = [];
export const scratch = realpathSync(tempDir('spec-merge-'));
afterAll(() => {
  for (const fx of made) {
    git(fx.repo, ['worktree', 'prune']);
    rmSync(`${realpathSync(fx.repo)}.worktrees`, { recursive: true, force: true });
    fx.cleanup();
  }
  rmSync(scratch, { recursive: true, force: true });
}, 120_000);

export const TITLE = 'CNV-003/S1 Copy a message';
type Tests = 'pass' | 'fail' | 'flaky' | 'exit1' | 'mismatch';
export let counter = 0;
export const nextRunNumber = () => ++counter;

/** A test command that writes a report: all pass; the test fails; it fails then passes on the rerun; exit 1 with no failed test. */
function testCommand(kind: Tests, title = TITLE): string {
  const dir = join(scratch, String(++counter));
  mkdirSync(dir);
  const count = join(dir, 'count');
  const script = join(dir, 'tests.sh');
  const status = { pass: 'passed', fail: 'failed', flaky: '$([ "$n" -ge 2 ] && echo passed || echo failed)', exit1: 'passed', mismatch: '$([ "$n" -ge 2 ] && echo passed || echo failed)' }[kind];
  const code = { pass: '0', fail: '1', flaky: '$([ "$n" -ge 2 ] && echo 0 || echo 1)', exit1: '1', mismatch: '$([ "$n" -ge 2 ] && echo 0 || echo 1)' }[kind];
  const body = (name: string, status: string) => JSON.stringify({ testResults: [{ assertionResults: [{ title: name, status }] }] });
  writeFileSync(
    script,
    [
      `n=$(cat '${count}' 2>/dev/null || echo 0)`,
      'n=$((n+1))',
      ...(kind === 'flaky' ? [`git rev-parse HEAD >> '${join(dir, 'checked')}'`] : []),
      `echo $n > '${count}'`,
      `while [ -f '${dir}'/hold-"$n" ]; do sleep 0.05; done`,
      kind === 'exit1'
        ? `echo '{"testResults":[{"assertionResults":[]}]}' > "$1"`
        : `if [ "${status}" = passed ]; then printf '%s' ${quote(body(kind === 'mismatch' ? 'Copy a different message' : title, 'passed'))} > "$1"; else printf '%s' ${quote(body(title, 'failed'))} > "$1"; fi`,
      `exit ${code}`,
      '',
    ].join('\n'),
  );
  return `sh '${script}' "{report}"`;
}

const ticketMd = (id: string, title: string, extra = '') =>
  `---\nid: ${id}\ntype: task\ntitle: ${title}\nstatus: open\nstage: null\ntouches: [CNV-003]\nviolates: []\nchanged: []\nquestions: []\nhistory: []\n---\n${extra}Body.\n`;

export interface Opts {
  tests?: Tests;
  testTitle?: string;
  /** New tickets, as [id, title]. */
  tickets?: [string, string][];
  setup?: (dir: string) => void;
  /** The afterMerge command. */
  afterMerge?: string;
  generatedGlobs?: string[];
  /** The `generated` key, as format.GeneratedConfig. */
  generated?: { globs: string[]; command?: string };
}
/** An afterMerge command that appends "<cwd> <branch>" to a log outside the repo, then runs `lines`. */
export function afterMergeScript(lines: string[]): { command: string; log: string } {
  const dir = join(scratch, String(++counter));
  mkdirSync(dir);
  const log = join(dir, 'log');
  const script = join(dir, 'after.sh');
  writeFileSync(script, [`echo "$(pwd -P) $(git branch --show-current)" >> '${log}'`, ...lines, ''].join('\n'));
  return { command: `sh '${script}'`, log };
}
export function project(opts: Opts = {}): Fx {
  const fx = gitFixture('spec-merge', {
    setup: (dir) => {
      const config = join(dir, 'spec/config.json');
      const cfg = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
      cfg.testCommand = testCommand(opts.tests ?? 'pass', opts.testTitle);
      if (opts.afterMerge) cfg.afterMerge = opts.afterMerge;
      if (opts.generatedGlobs !== undefined) cfg.generatedGlobs = opts.generatedGlobs;
      if (opts.generated !== undefined) cfg.generated = opts.generated;
      writeFileSync(config, `${JSON.stringify(cfg, null, 2)}\n`);
      for (const [id, title] of opts.tickets ?? []) writeFileSync(join(dir, 'tickets', `${id}.md`), ticketMd(id, title));
      opts.setup?.(dir);
    },
  });
  made.push(fx);
  return fx;
}

export const read = (fx: Fx, path: string) => readFileSync(join(fx.repo, path), 'utf8');
export const write = (fx: Fx, path: string, text: string) => {
  mkdirSync(join(fx.repo, path, '..'), { recursive: true });
  writeFileSync(join(fx.repo, path), text);
};
/** Branch `ticket/<id>` from main, with the ticket done and `edit` applied; back on main. */
export function finish(fx: Fx, id: string, edit?: () => void) {
  fx.git('checkout', '-q', '-b', `ticket/${id}`);
  write(fx, `tickets/${id}.md`, read(fx, `tickets/${id}.md`).replace(/^status: .*$/m, 'status: done'));
  edit?.();
  fx.git('add', '-A');
  fx.git('commit', '-q', '-m', `${id}: done`);
  fx.git('checkout', '-q', 'main');
}
/** A commit on main. */
export function onMain(fx: Fx, edit: () => void) {
  edit();
  fx.git('add', '-A');
  fx.git('commit', '-q', '-m', 'main moves on');
}
export const head = (fx: Fx) => fx.git('rev-parse', 'HEAD').stdout.trim();
export const short = (fx: Fx) => fx.git('rev-parse', '--short', 'HEAD').stdout.trim();
export const clean = (fx: Fx) => fx.git('status', '--porcelain').stdout;
export const replaceIn = (fx: Fx, path: string, from: string | RegExp, to: string) => { write(fx, path, read(fx, path).replace(from, to)); };
export const mergeJson = async (fx: Fx, ...ids: string[]) => JSON.parse((await fx.spec('', 'merge', ...ids, '--format', 'json')).stdout) as Record<string, unknown>[];
export const EXPORT = 'src/conversation/export.ts';

/** TASK-101 with its worktree, done on its branch there. */
export const withWorktree = async (extra?: (tree: string) => void, opts: Opts = {}) => {
  const fx = project(opts);
  expect((await fx.spec('', 'worktree', 'add', 'TASK-101')).code).toBe(0);
  const tree = `${realpathSync(fx.repo)}.worktrees/TASK-101`;
  const file = join(tree, 'tickets/TASK-101.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/^status: .*$/m, 'status: done'));
  git(tree, ['add', '-A']);
  git(tree, ['commit', '-q', '-m', 'TASK-101: done']);
  extra?.(tree);
  return { fx, tree };
};

export const runs = (log: string) => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

export function setMergeTests(dir: string, command: string) {
  const file = join(dir, 'spec/config.json');
  const cfg = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  cfg.testCommand = command;
  writeFileSync(file, JSON.stringify(cfg) + '\n');
}

/** Fails while `fail.mark` is in the candidate; `extra` runs first. */
export function markedTests(extra = '', named = true): string {
  const dir = join(scratch, String(++counter));
  mkdirSync(dir);
  const script = join(dir, 'tests.sh');
  const report = named
    ? `printf '{"testResults":[{"assertionResults":[{"title":"%s","status":"%s"}]}]}' '${TITLE}' "$s" > "$1"`
    : `printf '{"testResults":[{"assertionResults":[]}]}' > "$1"`;
  writeFileSync(script, [extra, 'if [ -f fail.mark ]; then s=failed; c=1; else s=passed; c=0; fi', report, 'exit $c', ''].join('\n'));
  return `sh '${script}' "{report}"`;
}

/** A project whose test command first runs `extra` in the main checkout, then fails while fail.mark is there. */
export const editingTests = (id: string, title: string, path: string, named = true) =>
  project({ tickets: [[id, title]], setup(dir) {
    const file = join(realpathSync(dir), path);
    setMergeTests(dir, markedTests(`echo '// edited while the tests ran' >> '${file}'`, named));
  } });

// WSP-006/R8: the merge takes the ticket's lock (after merge.lock) to remove the merged ticket's worktree.
export const common = (fx: Fx) => join(realpathSync(fx.repo), '.git/spec');
export const ticketLock = (fx: Fx) => join(common(fx), 'worktree-TASK-101.lock');
export const mergeLock = (fx: Fx) => join(common(fx), 'merge.lock');
export const failedMark = (fx: Fx) => join(common(fx), 'setup/TASK-101.failed');
export const recordFile = (fx: Fx) => join(common(fx), 'setup/TASK-101.txt');
export const text = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null);
const MIN = 60_000;
export const WAIT = 15 * MIN;
/**
 * The clock the lock waits read (nothing else in the merge reads Date.now). The first reading is the
 * merge-lock wait, which gets its lock at once; the second starts the ticket-lock wait, whose elapsed
 * time is then 0. It moves a minute per reading until the 14th minute, then a second, so the real
 * wait loop reaches its limit in seconds and `watch` sees every reading before the 15 minutes are over.
 */
export const waitClock = (watch: (elapsed: number) => void) => {
  let readings = 0;
  let now = Date.now();
  let start = now;
  let elapsed = 0;
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => {
    readings++;
    if (readings === 2) start = now;
    else if (readings > 2) now += elapsed < WAIT - MIN ? MIN : 1_000;
    elapsed = readings < 2 ? 0 : now - start;
    if (readings >= 2) watch(elapsed);
    return now;
  });
  return { readings: () => readings, elapsed: () => elapsed, stop: () => { spy.mockRestore(); } };
};
/** A live process holds the ticket's lock; `fx` has its worktree, and a seeded failed marker and setup record. */
export const holdTicketLock = (fx: Fx) => {
  const holder = trackChild(spawn('sleep', ['600'], { env: testGitEnv(), stdio: 'ignore' }));
  mkdirSync(join(common(fx), 'setup'), { recursive: true });
  writeFileSync(ticketLock(fx), `${String(holder.pid)} held\n`);
  writeFileSync(failedMark(fx), 'earlier-token\n');
  writeFileSync(recordFile(fx), 'vendor-modules\n');
  return holder;
};
/** An afterMerge that logs, when it runs, who holds merge.lock and the ticket's lock and which process started it. */
export const lockProbe = (fail = false) => {
  const dir = join(scratch, String(++counter));
  mkdirSync(dir);
  const probe = join(dir, 'locks');
  const script = join(dir, 'probe.sh');
  writeFileSync(script, [
    'c="$(git rev-parse --git-common-dir)/spec"',
    'm=absent; if [ -e "$c/merge.lock" ]; then m=$(cut -d" " -f1 "$c/merge.lock"); fi',
    't=absent; if [ -e "$c/worktree-TASK-101.lock" ]; then t=$(cut -d" " -f1 "$c/worktree-TASK-101.lock"); fi',
    `echo "$m $t $PPID" >> '${probe}'`,
    ...(fail ? ['echo probe failed', 'exit 1'] : []),
    '',
  ].join('\n'));
  return { command: `exec sh '${script}'`, seen: () => text(probe)?.trim().split('\n') ?? [] };
};
