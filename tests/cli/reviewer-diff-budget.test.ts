import { expect, it } from 'vitest';
import {
  OVER_BUDGET, REVIEW_ALL, commit, config, diffGroup, expectListing, gitPatch, gitText, makeRepo, onTicket,
  patches, put, rev, reviewer, reviewerBudgets, setBaseBudget, tokens,
} from './reviewer-diff-helpers';

const withoutDiff = (brief: string) => brief.replace(/\n\n## Diff\n[\s\S]*?(?=\n\n## |$)/, '');
const withoutWarning = (brief: string) => brief.replace(/\n> Warning:[^\n]*/, '');
const secondLine = (brief: string) => brief.split('\n')[1];

it('PIP-013/S6 The reviewer warning counts listings, not inline patches', async () => {
  const ordinary = 'src/long.ts';
  const repo = makeRepo('review-warning', (dir) => { config(dir, reviewerBudgets(22_500, 20_000)); });
  const base = rev(repo, 'main');
  onTicket(repo);
  config(repo, { budgets: { 'brief.reviewer': 1 } });
  put(repo, ordinary, 'ordinary patch content\n'.repeat(2_000));
  const tip = commit(repo, 'oversize patch and untrusted reviewer budget');
  // The branch's own config is machinery, so it is shown too (PIP-071/R1).
  const configPath = 'spec/config.json';
  const [added, removed] = gitText(repo, 'diff', '--numstat', base, tip, '--', configPath).split('\t');
  const expectedPatch = gitPatch(repo, base, tip, configPath, ordinary);

  // Calibrate the threshold to the uncut brief, not to the length of a hard-coded fixture version.
  const baseline = await reviewer(repo);
  const ordinaryText = withoutWarning(withoutDiff(baseline));
  const textBudget = tokens(ordinaryText);
  expect(tokens(expectedPatch)).toBeGreaterThan(textBudget);
  setBaseBudget(repo, 1, textBudget);

  const omitted = await reviewer(repo);
  const diff = diffGroup(omitted);
  expectListing(diff, OVER_BUDGET, repo, base, tip, [[configPath, `+${added} / -${removed}`], [ordinary, '+2000 / -0']]);
  expect(patches(diff)).toBe('');
  expect(withoutWarning(withoutDiff(omitted))).toBe(ordinaryText);
  expect(ordinaryText).toContain('#### Consequences');
  const lines = diff.split('\n');
  const renderedListing = lines.slice(lines.findIndex((line) => line.includes(OVER_BUDGET)))
    .filter((line) => line !== REVIEW_ALL).join('\n').trimEnd();
  const warningCount = tokens(ordinaryText + renderedListing);
  expect(secondLine(omitted)).toBe(`> Warning: this brief is about ${warningCount} tokens, over the reviewer budget of ${textBudget}. Nothing required was dropped.`);

  setBaseBudget(repo, tokens(expectedPatch), textBudget);
  const inline = await reviewer(repo);
  expect(patches(diffGroup(inline)).trimEnd()).toBe(expectedPatch.trimEnd());
  expect(diffGroup(inline)).not.toContain(OVER_BUDGET);
  expect(withoutDiff(inline)).toBe(ordinaryText);
  expect(inline).not.toContain('> Warning');

  setBaseBudget(repo, tokens(expectedPatch), 1);
  const shrunk = await reviewer(repo);
  const shrunkCount = tokens(withoutWarning(withoutDiff(shrunk)));
  expect(secondLine(shrunk)).toBe(`> Warning: this brief is about ${shrunkCount} tokens, over the reviewer budget of 1. Nothing required was dropped.`);
  expect(patches(diffGroup(shrunk)).trimEnd()).toBe(expectedPatch.trimEnd());
});

it('PIP-013/S12 The default inline diff budget', async () => {
  const ordinary = 'src/boundary.ts';
  const repo = makeRepo('review-default-boundary', (dir) => { config(dir, { budgets: {} }); });
  const base = rev(repo, 'main');
  onTicket(repo);
  put(repo, ordinary, 'x\n');
  const sample = commit(repo, 'measure the Git header and hunk overhead');
  const overhead = gitPatch(repo, base, sample, ordinary).length - 1;
  const line = 'x'.repeat(90_000 - overhead);
  put(repo, ordinary, line + '\n');
  const boundary = commit(repo, 'exactly 90,000 patch characters');
  const expectedPatch = gitPatch(repo, base, boundary, ordinary);
  expect(expectedPatch).toHaveLength(90_000);
  const atLimit = diffGroup(await reviewer(repo));
  expect(patches(atLimit).trimEnd()).toBe(expectedPatch.trimEnd());
  expect(atLimit).not.toContain(OVER_BUDGET);

  put(repo, ordinary, line + 'x\n');
  const over = commit(repo, 'one character over the default budget');
  expect(gitPatch(repo, base, over, ordinary)).toHaveLength(90_001);
  const tooLarge = diffGroup(await reviewer(repo));
  expectListing(tooLarge, OVER_BUDGET, repo, base, over, [[ordinary, '+1 / -0']]);
  expect(patches(tooLarge)).toBe('');
});
