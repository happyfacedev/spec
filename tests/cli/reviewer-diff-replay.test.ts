import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { git } from '../../src/io/git';
import { tempDir } from '../helpers';
import {
  DIFF_FLAGS, GENERATED, OVER_BUDGET, REVIEW_ALL, cli, commands, commit, config, diffGroup, expectListing,
  gitPatch, gitText, makeRepo, onTicket, patches, put, replay, replayCommand, rev, reviewer, reviewerBudgets, setBaseBudget,
} from './reviewer-diff-helpers';

it('PIP-016/S13 A second brief does not change the comparison the first one is reviewing', async () => {
  const firstFile = 'src/first.ts';
  const secondFile = 'src/second.ts';
  const repo = makeRepo('review-moving-refs', (dir) => { config(dir, { generated: { globs: [firstFile] } }); });
  const oldBase = rev(repo, 'main');
  onTicket(repo);
  put(repo, firstFile, 'first at old tip\n');
  put(repo, secondFile, 'second at old tip\n');
  const oldTip = commit(repo, 'old ticket tip');
  gitText(repo, 'checkout', '-qb', 'future-base', 'main');
  config(repo, { generated: { globs: [secondFile] } });
  const newBase = commit(repo, 'new base globs');
  gitText(repo, 'checkout', '-qb', 'future-ticket');
  put(repo, firstFile, 'first at new tip\nanother first line\n');
  put(repo, secondFile, 'second at new tip\nanother second line\n');
  const newTip = commit(repo, 'new ticket tip');
  gitText(repo, 'checkout', '-q', 'ticket/TASK-101');

  const child = process.getBuiltinModule('node:child_process');
  const actualSpawn = child.spawnSync;
  let moved = false;
  const spawn = vi.spyOn(child, 'spawnSync').mockImplementation((...args) => {
    const [command, argv] = args;
    // The first comparison read is a deterministic boundary between resolving the refs and using them.
    if (!moved && command === 'git' && Array.isArray(argv) && argv.includes('diff')) {
      moved = true;
      gitText(repo, 'update-ref', 'refs/heads/main', newBase, oldBase);
      gitText(repo, 'update-ref', 'refs/heads/ticket/TASK-101', newTip, oldTip);
    }
    return actualSpawn(...args);
  });
  const first = await reviewer(repo).finally(() => { spawn.mockRestore(); });
  expect(moved).toBe(true);
  const second = await reviewer(repo);

  const firstDiff = diffGroup(first);
  const secondDiff = diffGroup(second);
  const [firstReplay = ''] = expectListing(firstDiff, GENERATED, repo, oldBase, oldTip, [[firstFile, '+1 / -0']]);
  expectListing(secondDiff, GENERATED, repo, newBase, newTip, [[secondFile, '+2 / -0']]);
  expect(patches(firstDiff).trimEnd()).toBe(gitPatch(repo, oldBase, oldTip, secondFile).trimEnd());
  expect(patches(secondDiff).trimEnd()).toBe(gitPatch(repo, newBase, newTip, firstFile).trimEnd());
  expect(replay(firstReplay, tempDir('spec-review-moved-refs-outside-'))).toBe(gitPatch(repo, oldBase, oldTip, firstFile));
});

it('PIP-016/S14 An incomplete comparison is not an empty diff', async () => {
  const repo = makeRepo('review-incomplete');
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, 'src/a-good.ts', 'readable patch\n');
  put(repo, 'src/z-missing.ts', 'this committed blob will be missing\n');
  const tip = commit(repo, 'make an in-scope change with an unreadable blob');
  const blob = rev(repo, 'HEAD:src/z-missing.ts');
  rmSync(join(repo, '.git/objects', blob.slice(0, 2), blob.slice(2)));
  const failed = git(repo, ['diff', ...DIFF_FLAGS, base, tip, '--', 'src']);
  expect(failed.code).not.toBe(0);
  const firstError = failed.stderr.trim().split('\n')[0] ?? '';
  expect(firstError).toBeTruthy();

  const diff = diffGroup(await reviewer(repo));
  expect(diff).toBe('`git diff main...HEAD` on src/**, tests/**: unavailable (' + firstError + ')');
  expect(patches(diff)).toBe('');
  expect(commands(diff)).toEqual([]);

  const option = '--all';
  const child = process.getBuiltinModule('node:child_process');
  const spawn = vi.spyOn(child, 'spawnSync');
  try {
    const out = await cli(repo, ['brief', 'reviewer', 'TASK-101', '--base=' + option]);
    expect(out.code).toBe(0);
    const unavailable = diffGroup(out.stdout);
    expect(unavailable).toMatch(/^`git diff --all\.\.\.HEAD` on src\/\*\*, tests\/\*\*: unavailable(?: \([^\n]+\))?$/);
    expect(commands(unavailable)).toEqual([]);
    expect(patches(unavailable)).toBe('');
    const unsafe = spawn.mock.calls.some(([command, argv]) => command === 'git' && Array.isArray(argv) &&
      argv.some((arg: unknown, i) => typeof arg === 'string' && arg.startsWith(option) &&
        !argv.slice(0, i).some((before) => before === '--end-of-options' || before === '--')));
    expect(unsafe, 'Git must not receive the supplied base as an active option').toBe(false);
  } finally {
    spawn.mockRestore();
  }
});

it('PIP-016/S15 The command, skill and delegated task show the same omitted changes', async () => {
  const ordinary = 'src/ordinary.ts';
  const built = '.spec/bin/spec.cjs';
  const prompt = '---\nrole: reviewer\ndescription: Review a ticket.\ncapabilities: [read, spec]\nchanged: leave empty\n---\nCheck the implementation against the spec.\n';
  const promptPath = 'spec/roles/reviewer.md';
  const repo = makeRepo('review-entry-points', (dir) => {
    config(dir, reviewerBudgets(1));
    put(dir, promptPath, prompt);
    const file = 'tickets/TASK-101.md';
    put(dir, file, readFileSync(join(dir, file), 'utf8').replace('history: []',
      'history:\n  - { at: "2026-10-28T10:00:00.000Z", role: implementer, result: done, summary: Implemented, verdict: null, assumed: [] }'));
  });
  const base = rev(repo, 'main');
  const worktree = join(repo + '.worktrees', 'TASK-101');
  gitText(repo, 'worktree', 'add', '-qb', 'ticket/TASK-101', worktree);
  put(worktree, ordinary, 'ordinary patch\n');
  put(worktree, built, 'generated patch\n');
  const tip = commit(worktree, 'implement TASK-101', built);
  const next = await cli(repo, ['next', 'TASK-101', '--format', 'json']);
  expect(next.code, next.stderr).toBe(0);
  const entry = JSON.parse(next.stdout) as { role: string; task: string; worktree: string };
  expect(entry.role).toBe('reviewer');
  expect(entry.worktree).toBe(worktree);
  expect(typeof entry.task).toBe('string');
  const direct = diffGroup(await reviewer(worktree));
  const skill = await cli(worktree, ['brief', '--stdin'], { stdin: 'reviewer TASK-101\n' });
  expect(skill.code, skill.stderr).toBe(0);
  for (const diff of [direct, diffGroup(skill.stdout), diffGroup(entry.task)]) {
    expectListing(diff, OVER_BUDGET, worktree, base, tip, [[ordinary, '+1 / -0']]);
    expectListing(diff, GENERATED, worktree, base, tip, [[built, '+1 / -0']]);
    expect(diff).toContain(REVIEW_ALL);
    expect(patches(diff)).toBe('');
    expect(diff).toBe(direct);
  }
  expect(readFileSync(join(worktree, promptPath), 'utf8')).toBe(prompt);
  expect(readFileSync(join(repo, promptPath), 'utf8')).toBe(prompt);
});

it('PIP-016/S16 A non-ASCII path is listed and replayed as its literal name', async () => {
  const path = 'src/café.ts';
  const repo = makeRepo('review-unicode', (dir) => {
    config(dir, reviewerBudgets(1));
    put(dir, path, 'before café\n');
  });
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, path, 'after café\n');
  const tip = commit(repo, 'edit a non-ASCII path');
  const expectedPatch = gitPatch(repo, base, tip, path);
  const quotedHeader = 'diff --git "a/src/caf\\303\\251.ts" "b/src/caf\\303\\251.ts"';
  expect(expectedPatch).toContain(quotedHeader);

  const omitted = diffGroup(await reviewer(repo));
  const [command = ''] = expectListing(omitted, OVER_BUDGET, repo, base, tip, [[path, '+1 / -1']]);
  expect(omitted).not.toContain('caf\\303\\251.ts');
  expect(replay(command, tempDir('spec-review-unicode-outside-'))).toBe(expectedPatch);
  expect(gitText(repo, 'config', 'core.quotePath').trim()).toBe('true');

  setBaseBudget(repo, 22_500);
  const inline = diffGroup(await reviewer(repo));
  expect(patches(inline).trimEnd()).toBe(expectedPatch.trimEnd());
  expect(patches(inline)).toContain(quotedHeader);
  expect(gitText(repo, 'config', 'core.quotePath').trim()).toBe('true');
});

it('PIP-016/S17 A project in a repository subfolder', async () => {
  const inside = 'app/gen/bundle.js';
  const outside = 'other/gen/bundle.js';
  const repo = makeRepo('review-project-subfolder', (dir) => {
    config(dir, { projectRoot: '../app', generated: { globs: ['gen/**'] } });
    put(dir, inside, 'old app bundle\n');
    put(dir, outside, 'old other bundle\n');
    // Both the ticket store and config-relative paths are under projectRoot.
    put(dir, 'app/tickets/TASK-101.md', readFileSync(join(dir, 'tickets/TASK-101.md'), 'utf8'));
  });
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, inside, 'new app bundle\n');
  put(repo, outside, 'new other bundle\n');
  const tip = commit(repo, 'edit matching names inside and outside the project');

  const cwd = tempDir('spec-review-project-outside-');
  const diff = diffGroup(await reviewer(repo, { cwd }));
  const [command = ''] = expectListing(diff, GENERATED, repo, base, tip, [[inside, '+1 / -1']]);
  expect(diff).not.toContain(outside);
  expect(patches(diff)).toBe('');
  expect(replay(command, cwd)).toBe(gitPatch(repo, base, tip, inside));
});

it('PIP-016/S18 The base revision supplies generated globs and reviewer budgets', async () => {
  const bundle = 'src/gen/bundle.js';
  const ordinary = 'src/handwritten.ts';
  const repo = makeRepo('review-base-settings', (dir) => { config(dir, { baseBranch: 'release' }); });
  const base = rev(repo, 'main');
  onTicket(repo);
  config(repo, { ...reviewerBudgets(1, 1), baseBranch: 'main', generated: { globs: [ordinary] } });
  put(repo, bundle, 'generated on ticket\n');
  put(repo, ordinary, 'handwritten on ticket\n');
  const tip = commit(repo, 'ticket tries to replace review settings');
  gitText(repo, 'checkout', '-qb', 'release', 'main');
  config(repo, { ...reviewerBudgets(22_500, 20_000), generated: { globs: ['src/gen/**'] } });
  put(repo, 'src/base-only.ts', 'not part of the ticket\n');
  commit(repo, 'selected base supplies different review settings');
  gitText(repo, 'checkout', '-q', 'ticket/TASK-101');

  const brief = await reviewer(repo);
  const diff = diffGroup(brief);
  expect(diff).toContain('`git diff release...HEAD` on src/**, tests/**');
  expectListing(diff, GENERATED, repo, base, tip, [[bundle, '+1 / -0']]);
  expect(diff).not.toContain(OVER_BUDGET);
  expect(patches(diff).trimEnd()).toBe(gitPatch(repo, base, tip, ordinary).trimEnd());
  expect(brief).not.toContain('> Warning');
});

it("PIP-016/S19 Invalid base settings use the defaults, not the ticket's replacements", async () => {
  const ordinary = 'src/app.ts';
  const built = '.spec/bin/spec.cjs';
  const repo = makeRepo('review-invalid-base', (dir) => { config(dir, { baseBranch: 'release' }); });
  gitText(repo, 'switch', '-qc', 'release');
  config(repo, { ...reviewerBudgets(0, -1), generated: { globs: ['../outside/**'] } });
  const base = commit(repo, 'release has invalid reviewer settings');
  gitText(repo, 'switch', '-q', 'main');
  const ticket = tempDir('review-invalid-base-ticket-');
  gitText(repo, 'worktree', 'add', '-qb', 'ticket/TASK-101', ticket, 'release');
  config(ticket, { ...reviewerBudgets(1, 1), generated: { globs: [ordinary] } });
  put(ticket, ordinary, 'ordinary work\n');
  put(ticket, built, 'built work\n');
  const tip = commit(ticket, 'ticket supplies valid but untrusted settings', built);

  const unavailable = diffGroup(await reviewer(ticket));
  expect.soft(unavailable).toMatch(/unavailable/i);
  expect.soft(unavailable).toContain('cannot read stage policy from committed config spec/config.json on release');
  expect.soft(unavailable).not.toContain('no changes');
  expect.soft(patches(unavailable)).toBe('');

  const explicit = await cli(ticket, ['brief', 'reviewer', 'TASK-101', '--base', 'release']);
  expect(explicit.code, explicit.stderr).toBe(0);
  const brief = explicit.stdout;
  const diff = diffGroup(brief);
  expectListing(diff, GENERATED, ticket, base, tip, [[built, '+1 / -0']]);
  expect(diff).not.toContain(OVER_BUDGET);
  expect(patches(diff).trimEnd()).toBe(gitPatch(ticket, base, tip, ordinary).trimEnd());
  expect(brief).not.toContain('> Warning');
});

it('PIP-016/S20 At most 200 omitted files get individual entries', async () => {
  const repo = makeRepo('review-listing-cap', (dir) => {
    config(dir, { ...reviewerBudgets(1), generated: { globs: ['gen/**'] } });
  });
  const base = rev(repo, 'main');
  onTicket(repo);
  const ordinary = Array.from({ length: 199 }, (_, i) => 'src/file-' + String(i).padStart(3, '0') + '.ts');
  const generated = ['gen/a.js', 'gen/b.js', 'gen/c.js'];
  for (const file of [...ordinary, ...generated].reverse()) put(repo, file, 'content for ' + file + '\n');
  const tip = commit(repo, 'add more than 200 omitted patches');

  const diff = diffGroup(await reviewer(repo));
  expect(diff).toContain(REVIEW_ALL);
  expect(patches(diff)).toBe('');
  expect(diff.indexOf(OVER_BUDGET)).toBeLessThan(diff.indexOf(GENERATED));
  expectListing(diff, OVER_BUDGET, repo, base, tip, ordinary.map((path) => [path, '+1 / -0']));
  expectListing(diff, GENERATED, repo, base, tip, [['gen/a.js', '+1 / -0']]);
  expect(diff).not.toContain('gen/b.js');
  expect(diff).not.toContain('gen/c.js');
  const truncated = diff.split('… and 2 more files')[1];
  expect(truncated).toBeDefined();
  const full = commands(truncated ?? '');
  const command = replayCommand(repo, base, tip);
  expect([[command], [command + ' --']]).toContainEqual(full);
  expect(replay(full[0] ?? '', tempDir('spec-review-cap-outside-'))).toBe(gitPatch(repo, base, tip));
});
