import { join } from 'node:path';
import { REPO, tempDir } from '../helpers';
import { PROP, commit, fixture, g, pinnedLayout, read, replace, ticketPath, tree, write } from './next-waits-fixture';
import { reviewerBudgets } from './reviewer-diff-helpers';
import { FALLBACK, ticket } from './short-route-fixture';

export const FIX_SCENARIO = 'PRV-002/S4';
export const FIX_RULE = 'PRV-002/R1';
export const FIX_TEST = 'tests/fallback.test.ts';
export const FIX_CODE = 'src/fallback.ts';
export const FIX_SPEC = FALLBACK;
export const FIX_INDEX = 'spec/index.md';
export const FIX_TEST_EDIT = { path: FIX_TEST, scenario: FIX_SCENARIO };

export function fixFallbackCode(wt: string) {
  replace(wt, FIX_CODE, 'stopReason: "unknown"', 'stopReason: "rate_limited"');
}

export function strengthenFallbackTest(wt: string) {
  const delayAssertion = '  expect(stop.retryAfterMs).toBe(500);\n';
  replace(wt, FIX_TEST, delayAssertion, `${delayAssertion}  expect(stop.stopReason).toBe('rate_limited');\n`);
}

export function fixReviewFixture(prefix: string, { listed = true, shippedPrompts = false } = {}) {
  let writtenSpec = '';
  const fx = fixture(prefix, [PROP], (dir) => {
    pinnedLayout(dir);
    writtenSpec = read(dir, FIX_SPEC);
    replace(dir, FIX_SPEC, /### S4: [\s\S]*?(?=## Rules\n)/, '');
    replace(dir, 'spec/config.json', /"budgets": \{\}/, '"budgets": ' + JSON.stringify(reviewerBudgets(8_000).budgets));
    if (shippedPrompts) {
      for (const role of ['_shared', 'implementer', 'reviewer']) {
        const path = `roles/${role}.md`;
        write(dir, `spec/${path}`, read(REPO, path));
      }
    }
    write(dir, ticketPath(PROP), ticket(PROP));
    write(dir, FIX_CODE, 'export const stop = { retryAfterMs: 300, stopReason: "unknown" };\n');
  });
  const wt = tree(fx, PROP, join(tempDir(`${prefix}-worktrees-`), PROP));
  const history: object[] = [];
  const record = (role: string, extra: object = {}, ...paths: string[]) => {
    history.push({ at: `2026-10-28T10:${String(history.length).padStart(2, '0')}:00.000Z`, role,
      result: 'done', summary: `Finished ${role}`, verdict: null, assumed: [], ...extra });
    write(wt, ticketPath(PROP), ticket(PROP, { history }));
    return commit(wt, `${PROP} ${role}: record stage`, ticketPath(PROP), ...paths);
  };

  write(wt, FIX_SPEC, writtenSpec);
  record('spec-writer', {}, FIX_SPEC);
  record('spec-review', { verdict: 'approve' });
  write(wt, FIX_TEST, `import { expect, it } from 'vitest';\nimport { stop } from '../src/fallback';\n\nit('${FIX_SCENARIO} Fallback provider not enabled', () => {\n  expect(stop.retryAfterMs).toBe(${listed ? 800 : 500});\n});\n`);
  const tested = record('tester', { passed: false }, FIX_TEST);
  replace(wt, FIX_CODE, 'retryAfterMs: 300', 'retryAfterMs: 500');
  if (listed) replace(wt, FIX_TEST, 'expect(stop.retryAfterMs).toBe(800)', 'expect(stop.retryAfterMs).toBe(500)');
  const implemented = record('implementer', { reviewRequired: true, ...(listed ? { testEdits: [FIX_TEST_EDIT] } : {}) }, FIX_CODE, FIX_TEST);
  const changes = () => record('reviewer', {
    verdict: 'changes',
    findings: [
      { cites: [FIX_RULE], class: 'C9', spec: true, text: 'Clarify that the configured fallback must be enabled.' },
      { cites: [FIX_SCENARIO], class: 'C7', tests: true, text: 'Assert the stop reason when the fallback is disabled.' },
    ],
  });
  const base = () => g(fx.repo, 'rev-parse', 'main');
  return { fx, wt, tested, implemented, record, changes, base };
}
