import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDir } from '../helpers';
import {
  GENERATED, OVER_BUDGET, REVIEW_ALL, cli, commit, config, diffGroup, expectListing, expectPatches, gitPatch,
  gitText, listing, makeRepo, onTicket, patches, put, replay, rev, reviewer, reviewerBudgets, rows, setBaseBudget, tokens,
} from './reviewer-diff-helpers';

it('PIP-016/S4 Nothing changed', async () => {
  const repo = makeRepo('review-empty');
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, 'NOTES.md', 'Outside the review scope\n');
  const notes = commit(repo, 'notes only');
  expect(diffGroup(await reviewer(repo))).toBe('`git diff main...HEAD` on src/**, tests/**: no changes');

  put(repo, 'AGENTS.md', 'Review the project rules.\n');
  config(repo, { reviewRiskGlobs: ['src/critical/**'] });
  commit(repo, 'change only machinery');
  for (const baseArgs of [[], ['--base', 'main']]) {
    const out = await cli(repo, ['brief', 'reviewer', 'TASK-101', ...baseArgs]);
    const diff = diffGroup(out.stdout);
    expect.soft(out.code, out.stderr).toBe(0);
    expect.soft(patches(diff), baseArgs.join(' ') || 'default base').toContain('+Review the project rules.');
    expect.soft(patches(diff), baseArgs.join(' ') || 'default base').toContain('+    "src/critical/**"');
  }

  gitText(repo, 'reset', '--hard', notes);
  const built = '.spec/bin/spec.cjs';
  put(repo, built, 'one generated line\n');
  const tip = commit(repo, 'only a built-in generated file', built);
  const diff = diffGroup(await reviewer(repo));
  expectListing(diff, GENERATED, repo, base, tip, [[built, '+1 / -0']]);
  expect(diff).toContain(REVIEW_ALL);
  expect(diff).not.toContain(': no changes');
  expect(patches(diff)).toBe('');

  config(repo, { codeGlobs: [], testGlobs: [] });
  const source = 'src/unscoped.ts';
  put(repo, source, 'covered by the committed base globs\n');
  const changedScopeTip = commit(repo, 'empty the checkout globs and add source');
  const baseScopeDiff = diffGroup(await reviewer(repo));
  expect(baseScopeDiff.split('\n')[0]).toBe('`git diff main...HEAD` on src/**, tests/**');
  expectListing(baseScopeDiff, GENERATED, repo, base, changedScopeTip, [[built, '+1 / -0']]);
  expectPatches(baseScopeDiff, gitPatch(repo, base, changedScopeTip, source, 'spec/config.json'));
});

it('PIP-016/S7 Generated files are listed even outside the code and test globs', async () => {
  const built = '.spec/bin/spec.cjs';
  const plugin = 'plugin/scripts/spec.cjs';
  const legacy = 'tests/legacy/generated.ts';
  const bundle = 'src/gen/bundle.js';
  const app = 'src/app.ts';
  const repo = makeRepo('review-generated', (dir) => {
    config(dir, {
      generated: { globs: ['src/gen/**', 'plugin/scripts/**'], command: 'touch rebuilt.txt' },
      generatedGlobs: [bundle, 'tests/legacy/**'],
    });
    put(dir, plugin, 'old plugin\n');
    put(dir, legacy, 'old first\nold second\n');
    put(dir, app, 'old app\n');
  });
  put(repo, built, 'old built-in\n');
  const base = commit(repo, 'track the built-in bundle', built);
  onTicket(repo);
  put(repo, built, 'new built-in\n');
  put(repo, plugin, 'new plugin\n');
  put(repo, bundle, 'first\nsecond\nthird\n');
  rmSync(join(repo, legacy));
  put(repo, app, 'new app\n');
  const tip = commit(repo, 'change ordinary and generated paths');

  const diff = diffGroup(await reviewer(repo));
  expect(patches(diff).trimEnd()).toBe(gitPatch(repo, base, tip, app).trimEnd());
  expectListing(diff, GENERATED, repo, base, tip, [[built, '+1 / -1'], [plugin, '+1 / -1'], [bundle, '+3 / -0'], [legacy, '+0 / -2']]);
  expect(diff).toContain(REVIEW_ALL);
  expect(existsSync(join(repo, 'rebuilt.txt'))).toBe(false);
});

it('PIP-016/S8 A legacy install has no extra built-in generated paths', async () => {
  const root = '.claude/skills/chat-spec';
  const legacy = ['scripts/spec', 'index.md', '_generated/graph.json'].map((path) => root + '/' + path);
  const built = '.spec/bin/spec.cjs';
  const repo = makeRepo('review-legacy', (dir) => {
    mkdirSync(join(dir, '.claude/skills'), { recursive: true });
    rmSync(join(dir, root), { recursive: true, force: true });
    renameSync(join(dir, 'spec'), join(dir, root));
    config(dir, { projectRoot: '../../..', codeGlobs: [root + '/**'], testGlobs: [] }, root);
  });
  for (const file of [...legacy, built]) put(repo, file, 'old\n');
  const base = commit(repo, 'track legacy and built-in files', ...legacy, built);
  onTicket(repo);
  for (const file of [...legacy, built]) put(repo, file, 'new\n');
  const tip = commit(repo, 'change legacy and built-in files');

  const diff = diffGroup(await reviewer(repo, { root }));
  expectPatches(diff, ...legacy.map((path) => gitPatch(repo, base, tip, path)));
  expectListing(diff, GENERATED, repo, base, tip, [[built, '+1 / -1']]);
});

it('PIP-016/S9 When the patch is too large, the highest line counts go first', async () => {
  const long = 'src/long.ts';
  const middle = 'tests/middle.ts';
  const small = 'src/small.ts';
  const repo = makeRepo('review-size-order', (dir) => {
    put(dir, long, 'old line\n'.repeat(7));
    put(dir, middle, 'old line\n'.repeat(3));
    put(dir, small, 'old line\n');
  });
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, long, 'new line\n'.repeat(8));
  put(repo, middle, 'new line\n'.repeat(4));
  put(repo, small, 's'.repeat(600) + '\n');
  const tip = commit(repo, 'changes ordered differently by size and line counts');
  const smallPatch = gitPatch(repo, base, tip, small);
  expect(smallPatch.length).toBeGreaterThan(gitPatch(repo, base, tip, long).length);
  setBaseBudget(repo, tokens(smallPatch));

  const diff = diffGroup(await reviewer(repo));
  expectListing(diff, OVER_BUDGET, repo, base, tip, [[long, '+8 / -7'], [middle, '+4 / -3']]);
  expect(patches(diff).trimEnd()).toBe(smallPatch.trimEnd());

  const twoPatches = gitPatch(repo, base, tip, middle, small);
  setBaseBudget(repo, tokens(twoPatches));
  const more = diffGroup(await reviewer(repo));
  expectListing(more, OVER_BUDGET, repo, base, tip, [[long, '+8 / -7']]);
  expectPatches(more, twoPatches);
});

it('PIP-016/S10 A move still exposes the governed source removal', async () => {
  const handwritten = 'src/handwritten.ts';
  const output = 'src/gen/output.ts';
  const before = 'tests/before.ts';
  const after = 'docs/after.ts';
  const repo = makeRepo('review-moves', (dir) => {
    config(dir, { ...reviewerBudgets(1), generated: { globs: ['src/gen/**'] } });
    put(dir, handwritten, 'handwritten first\nhandwritten second\n');
    put(dir, before, 'test first\ntest second\n');
  });
  const base = rev(repo, 'main');
  onTicket(repo);
  mkdirSync(join(repo, 'src/gen'), { recursive: true });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  gitText(repo, 'mv', handwritten, output);
  gitText(repo, 'mv', before, after);
  const tip = commit(repo, 'move one source to generated and one test out of scope');

  const diff = diffGroup(await reviewer(repo));
  const [added = ''] = expectListing(diff, GENERATED, repo, base, tip, [[output, '+2 / -0']]);
  const [removed = ''] = expectListing(diff, OVER_BUDGET, repo, base, tip, [[handwritten, '+0 / -2'], [before, '+0 / -2']]);
  expect(diff).not.toContain(after);
  const outside = tempDir('spec-review-moves-outside-');
  expect(replay(added, outside)).toBe(gitPatch(repo, base, tip, output));
  expect(replay(removed, outside)).toBe(gitPatch(repo, base, tip, handwritten));
});

it('PIP-016/S11 Ties, binary counts and a budget too small for any patch', async () => {
  const a = 'src/a.ts';
  const b = 'src/b.ts';
  const binary = 'src/data.bin';
  const repo = makeRepo('review-ties', (dir) => { config(dir, { testGlobs: [] }); });
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, a, 'new a\n');
  put(repo, b, 'new b\n');
  put(repo, binary, Buffer.from([0, 1, 2, 0, 3]));
  const tip = commit(repo, 'add two equal text patches and one binary patch');
  expect(gitPatch(repo, base, tip, a).length).toBe(gitPatch(repo, base, tip, b).length);
  const kept = gitPatch(repo, base, tip, b, binary);
  setBaseBudget(repo, tokens(kept));

  const diff = diffGroup(await reviewer(repo));
  expectListing(diff, OVER_BUDGET, repo, base, tip, [[a, '+1 / -0']]);
  expectPatches(diff, kept);
  expect(diff).not.toContain(GENERATED);

  setBaseBudget(repo, 1);
  const none = diffGroup(await reviewer(repo));
  expect(patches(none)).toBe('');
  expectListing(none, OVER_BUDGET, repo, base, tip, [[a, '+1 / -0'], [b, '+1 / -0'], [binary, 'binary (line counts unavailable)']]);
  expect(none).not.toContain('+0 / -0');
});

it('PIP-016/S12 Replay treats paths and config as data', async () => {
  const symlink = 'src/link.ts';
  const differentCase = 'src/Bundle.ts';
  const target = 'src/gen/target.ts';
  const tricky = "src/a' $notes [x].ts";
  const decoy = "src/a' $notes x.ts";
  const fixture = makeRepo('review-literal', (dir) => {
    config(dir, {
      ...reviewerBudgets(1), testGlobs: [],
      generated: { globs: ['src/bundle.ts', 'src/gen/**'] },
    });
    put(dir, target, 'generated target\n');
    put(dir, '.gitattributes', 'src/*.ts diff=record\n');
  });
  const outside = realpathSync(tempDir('spec-review-literal-outside-'));
  const outsideTarget = 'src/bundle.ts';
  put(outside, outsideTarget, 'target outside the ticket worktree\n');
  const repo = join(outside, "ticket's checkout");
  gitText(fixture, 'worktree', 'add', '-qb', 'ticket/TASK-101', repo);
  const alias = join(outside, 'ticket-alias');
  symlinkSync(repo, alias, 'dir');
  const base = rev(repo, 'main');
  symlinkSync('gen/target.ts', join(repo, symlink));
  symlinkSync(join(outside, outsideTarget), join(repo, differentCase));
  put(repo, tricky, 'literal brackets\n');
  put(repo, decoy, 'glob decoy\n');
  const tip = commit(repo, 'change a link, a case variant, and literal shell and Git characters');
  put(repo, 'driver.sh', '#!/bin/sh\nprintf "invoked\\n" > driver-ran.txt\n');
  gitText(repo, 'config', 'diff.record.command', 'sh ./driver.sh');
  gitText(repo, 'config', 'diff.record.textconv', 'sh ./driver.sh');

  const diff = diffGroup(await reviewer(alias, { cwd: outside }));
  const ordinaryRows = rows(listing(diff, OVER_BUDGET));
  expect(ordinaryRows, 'the committed path does not inherit the generated status of its target').toContainEqual([symlink, '+1 / -0']);
  expect(ordinaryRows, 'the outside-target symlink is listed by its case-sensitive committed path').toContainEqual([differentCase, '+1 / -0']);
  const replayCommands = expectListing(diff, OVER_BUDGET, repo, base, tip, [
    [differentCase, '+1 / -0'], [tricky, '+1 / -0'], [decoy, '+1 / -0'], [symlink, '+1 / -0'],
  ]);
  expect(diff).not.toContain(GENERATED);
  expect(patches(diff)).toBe('');
  const actual = replay(replayCommands[1] ?? '', outside);
  expect(actual).toBe(gitPatch(repo, base, tip, tricky));
  expect(actual).toContain('+literal brackets');
  expect(actual).not.toContain('glob decoy');
  expect(existsSync(join(repo, 'driver-ran.txt'))).toBe(false);
});
