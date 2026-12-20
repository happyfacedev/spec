import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { baseline, openBypass, ticketPath } from './landing-fixture';
import { g } from './merge-candidate-fixture';
import { limit, notice, passed, suspended, turnFixture, turnWait, waiting, type Cli } from './ordered-turn-fixture';

const ticket = 'TASK-101';
const landArgs = ['land', ticket];
const ref = `ticket/${ticket}`;
const mergeRefs = (repo: string) => g(repo, 'for-each-ref', '--format=%(refname)', 'refs/spec/merge/');
async function expectNotice(cli: Cli, line: string) {
  try {
    await notice(cli, line);
  } catch {
    expect(cli.stderr, cli.stderr.split('\n')[0]).toContain(line);
  }
}
const prepare = (f: ReturnType<typeof turnFixture>) => {
  g(f.repo, 'tag', baseline, 'main');
  const tree = f.worktree(ticket, ticket);
  writeFileSync(join(tree, 'coordinator-work.md'), 'work to land\n');
  g(tree, 'add', 'coordinator-work.md');
  g(tree, 'commit', '-qm', 'Coordinator work');
  return tree;
};

it('WSP-012/S5 Landing shares the merge lock and the test turn', async () => {
  const f = turnFixture({ flakyRerun: false, enforceSince: baseline, enforce: { history: true } });
  try {
    const tree = prepare(f);
    f.candidate();
    const base = g(f.repo, 'rev-parse', 'main');
    const tip = g(f.repo, 'rev-parse', ref);
    const original = readFileSync(join(tree, ticketPath(ticket)), 'utf8');
    await openBypass(f.repo);
    const holder = f.start('holder', ['test'], { cwd: f.worktree('holder') });
    await f.started('holder', holder);
    const earlier = f.start('earlier', ['test']);
    await waiting(f, earlier, { command: 'spec test' });
    const landing = f.start('landing', landArgs);
    await expectNotice(landing, `spec merge: ${turnWait}`);
    await waiting(f, landing, { command: 'spec merge' });
    const mergeLock = join(f.repo, '.git/spec/merge.lock');
    expect(existsSync(mergeLock)).toBe(true);
    const before = mergeRefs(f.repo);
    const worktrees = g(f.repo, 'worktree', 'list', '--porcelain');
    const merge = f.start('merge', ['merge', 'TASK-103'], { env: { SPEC_MERGE_LOCK_TIMEOUT_MS: '100' } });
    const stage = f.start('stage', ['ticket', 'start', ticket, 'implementer'], { cwd: tree });
    const refused = await merge.done;
    expect(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect(refused.stdout + refused.stderr).toMatch(/merge lock|another merge|merge.*running/i);
    expect(mergeRefs(f.repo)).toBe(before);
    expect(g(f.repo, 'worktree', 'list', '--porcelain')).toBe(worktrees);
    const started = await stage.done;
    expect(started.code, started.stdout + started.stderr).not.toBe(0);
    expect(g(tree, 'rev-parse', 'HEAD')).toBe(tip);
    expect(g(f.repo, 'rev-parse', ref)).toBe(tip);
    expect(readFileSync(join(tree, ticketPath(ticket)), 'utf8')).toBe(original);
    expect(g(f.repo, 'rev-parse', 'main')).toBe(base);
    expect(f.names()).toEqual(['start-holder-1']);

    f.finish('holder');
    await passed(holder);
    await f.started('landing', landing);
    expect(f.holders()).toEqual([landing.pid]);
    expect(f.held(landing)).toMatchObject({ command: 'spec merge', location: 'main' });
    const holderLocation = `in the main checkout (pid ${landing.pid})\n`;
    await notice(earlier, holderLocation);
    expect(earlier.stderr).toContain(`spec test: ${turnWait} "spec merge" ${holderLocation}`);
    const old = f.start('old', ['test'], { cwd: tree, pinned: f.installPinnedCli() });
    await notice(old, holderLocation);
    expect(f.names()).toEqual(['start-holder-1', 'start-landing-1']);

    f.finish('landing');
    await passed(landing);
    // Either waiter may win after the land releases the turn. Let both finish.
    f.finish('earlier');
    f.finish('old');
    await Promise.all([passed(earlier), passed(old)]);
  } finally { await f.clean(); }

  const unavailable = turnFixture({ flakyRerun: false, enforceSince: baseline, enforce: { history: true } });
  try {
    prepare(unavailable);
    await openBypass(unavailable.repo);
    const base = g(unavailable.repo, 'rev-parse', 'main');
    // A regular file in place of the held-turn directory makes admission unverifiable.
    writeFileSync(unavailable.turns, 'no readable turn directory\n');
    const accessNotice = `spec merge: cannot keep a required test turn in ${unavailable.turns}; waiting for access`;
    const landing = unavailable.start('landing', landArgs, { stop: accessNotice });
    await notice(landing, accessNotice);
    await suspended(landing);
    expect(unavailable.names()).toEqual([]);
    expect(g(unavailable.repo, 'rev-parse', 'main')).toBe(base);
  } finally { await unavailable.clean(); }
}, limit);

it('PIP-009/S15 The turn is shared by the main checkout and every worktree', async () => {
  const f = turnFixture({ enforceSince: baseline, enforce: { history: true } });
  try {
    const tree = prepare(f);
    await openBypass(f.repo);
    const holder = f.start('holder', ['test'], { cwd: tree });
    await f.started('holder', holder);
    const landing = f.start('landing', landArgs);
    await notice(landing, `on ${ticket} (pid ${holder.pid})\n`);
    expect(landing.stderr).toContain(`spec merge: ${turnWait} "spec test" on ${ticket} (pid ${holder.pid})\n`);
    expect(f.names()).toEqual(['start-holder-1']);
    f.finish('holder');
    await passed(holder);
    await f.started('landing', landing);
    const records = readdirSync(f.turns).filter((file) => /^\d+$/.test(file));
    expect(records).toEqual([String(landing.pid)]);
    expect(f.held(landing)).toMatchObject({ command: 'spec merge' });
    f.finish('landing');
    await passed(landing);
  } finally { await f.clean(); }
}, limit);
