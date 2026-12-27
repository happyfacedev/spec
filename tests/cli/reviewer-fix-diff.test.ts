import { expect, it } from 'vitest';
import { PROP, commit, g, read, replace, write } from './next-waits-fixture';
import { cli, commands, diffGroup, expectPatches, gitPatch, replayCommand } from './reviewer-diff-helpers';
import { FIX_CODE, FIX_INDEX, FIX_SCENARIO, FIX_SPEC, FIX_TEST, FIX_TEST_EDIT, fixFallbackCode, fixReviewFixture, strengthenFallbackTest } from './review-fix-fixture';

const SPEC = 'Spec';
const REPAIR = 'Tests the implementer changed';
const TESTER = 'Tests the tester changed';
const CODE = 'Code';
const OTHER = 'src/other.ts';
const RETRY = 'src/retry.ts';
const MANIFEST = 'package.json';
const HEADINGS = /^### (.+)$/gm;

const headings = (diff: string) => [...diff.matchAll(HEADINGS)].map((match) => match[1]);
const section = (diff: string, name: string) => ('\n' + diff).split(`\n### ${name}\n`)[1]?.split('\n### ')[0] ?? '';

async function review(wt: string) {
  const out = await cli(wt, ['brief', 'reviewer', PROP]);
  expect(out.code, out.stderr).toBe(0);
  return diffGroup('\n' + out.stdout);
}

it('PIP-016/S23 Tests the implementer changed are shown apart', async () => {
  const unlisted = fixReviewFixture('review-before-listed-edits', { listed: false });
  const f = fixReviewFixture('review-listed-edits');
  const ordinary = await review(unlisted.wt);
  expect(ordinary).not.toContain(`### ${REPAIR}`);
  expectPatches(ordinary, gitPatch(unlisted.wt, unlisted.base(), unlisted.implemented, FIX_CODE, FIX_TEST));

  const diff = await review(f.wt);
  const listedPatch = gitPatch(f.wt, f.tested, f.implemented, FIX_TEST);
  const ordinaryPatch = gitPatch(f.wt, f.base(), f.implemented, FIX_CODE, FIX_TEST);
  expect.soft(headings(diff)).toContain(REPAIR);
  expect.soft(diff).toContain(`- ${FIX_TEST}: ${FIX_SCENARIO}`);
  expect.soft(diff.indexOf(`### ${REPAIR}`)).toBeLessThan(diff.indexOf(listedPatch.trimEnd()));
  expect.soft(diff.indexOf(listedPatch.trimEnd())).toBeLessThan(diff.indexOf(`diff --git a/${FIX_CODE}`));
  expectPatches(diff, listedPatch, ordinaryPatch);
});

it.each([false, true])('PIP-016/S24 The review after a fix stage reads the fix in three groups (code only: %s)', async (codeOnly) => {
  const f = fixReviewFixture('review-fix-groups');
  f.changes();
  write(f.fx.repo, OTHER, 'export const baseOnly = true;\n');
  const base = commit(f.fx.repo, 'Advance main independently', OTHER);
  g(f.wt, 'merge', '-q', '--no-edit', 'main');
  const parent = g(f.wt, 'rev-parse', 'HEAD');
  fixFallbackCode(f.wt);
  const files = [FIX_CODE];
  if (!codeOnly) {
    replace(f.wt, FIX_SPEC, 'The fallback is used only when it is enabled in this workspace',
      'Use the configured fallback only when it is enabled in this workspace');
    strengthenFallbackTest(f.wt);
    write(f.wt, FIX_INDEX, 'Rebuilt spec index\n');
    // Neither a code nor a test path of the project, but the fix changed it.
    replace(f.wt, MANIFEST, '"vitest run"', '"vitest run --bail 1"');
    files.push(FIX_SPEC, FIX_TEST, FIX_INDEX, MANIFEST);
  }
  const fixed = f.record('implementer', { reviewRequired: true, ...(codeOnly ? {} : { testEdits: [FIX_TEST_EDIT] }) }, ...files);

  const diff = await review(f.wt);
  expect.soft(headings(diff)).toEqual(codeOnly ? [CODE] : [SPEC, REPAIR, CODE]);
  expectPatches(section(diff, CODE), gitPatch(f.wt, parent, fixed, FIX_CODE, MANIFEST));
  if (!codeOnly) {
    expectPatches(section(diff, SPEC), gitPatch(f.wt, parent, fixed, FIX_SPEC));
    expectPatches(section(diff, REPAIR), gitPatch(f.wt, parent, fixed, FIX_TEST));
    expect.soft(section(diff, REPAIR)).toContain(`- ${FIX_TEST}: ${FIX_SCENARIO}`);
  }
  const full = replayCommand(f.wt, base, fixed);
  expect.soft(commands(diff).at(-1)).toBe(full);
  expect.soft(diff.indexOf(full)).toBeGreaterThan(diff.indexOf(`### ${CODE}`));
  for (const hidden of [OTHER, FIX_INDEX, '+export const stop = { retryAfterMs: 500, stopReason: "unknown" };', '+  expect(stop.retryAfterMs).toBe(500);']) {
    expect.soft(diff).not.toContain(hidden);
  }
});

it.each([false, true])('PIP-016/S25 A fix that took a hand-off is shown whole (spec-writer detour: %s)', async (detour) => {
  const f = fixReviewFixture('review-fix-handoff');
  const reviewed = f.changes();
  fixFallbackCode(f.wt);
  const paths = [FIX_CODE];
  if (detour) {
    const scenario = '### S5: An enabled fallback is called\nGiven the active provider and a fallback are enabled\n'
      + 'When the active provider rate-limits\nThen the fallback is called (R1)\n\n';
    write(f.wt, FIX_SPEC, read(f.wt, FIX_SPEC).replace('## Rules', scenario + '## Rules'));
    paths.push(FIX_SPEC);
  }
  const handed = f.record('implementer', {
    result: 'blocked', blockers: [{ cites: [FIX_SCENARIO], tests: true, text: 'Prove the assertion on the pre-implementation code.' }],
  }, ...paths);
  if (detour) {
    f.record('spec-writer', { result: 'reopened' });
    f.record('spec-writer');
    f.record('spec-review', { verdict: 'approve' });
  }
  strengthenFallbackTest(f.wt);
  const tested = f.record('tester', { passed: false }, FIX_TEST);
  write(f.wt, RETRY, 'export const retry = true;\n');
  const fixed = f.record('implementer', { reviewRequired: true }, RETRY);

  const diff = await review(f.wt);
  if (detour) {
    expect.soft(headings(diff)).not.toContain(TESTER);
    expectPatches(diff, gitPatch(f.wt, f.base(), fixed, FIX_CODE, FIX_TEST, RETRY));
  } else {
    expect.soft(headings(diff)).toEqual([TESTER, CODE]);
    expectPatches(section(diff, TESTER), gitPatch(f.wt, handed, tested, FIX_TEST));
    const code = section(diff, CODE);
    expectPatches(code, gitPatch(f.wt, reviewed, handed, FIX_CODE), gitPatch(f.wt, tested, fixed, RETRY));
    expect.soft(code.indexOf(`diff --git a/${FIX_CODE}`)).toBeLessThan(code.indexOf(`diff --git a/${RETRY}`));
    expect.soft(diff).not.toContain('+export const stop = { retryAfterMs: 500, stopReason: "unknown" };');
    expect.soft(diff).not.toContain('+  expect(stop.retryAfterMs).toBe(500);');
  }
});
