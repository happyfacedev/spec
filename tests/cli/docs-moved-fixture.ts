import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { validTesterMutations } from '../helpers';
import { safeJson } from './build-lane-fixture';
import {
  DOCS, FALLBACK, FALLBACK_TEST, approval, baseRun, change, inspect, record, routeFixture, selectResults,
  type RouteFixture,
} from './short-route-fixture';
import { commit, entry, gitOk, passed, put, type Row } from './stage-selection-fixture';

export { DOCS, FALLBACK, FALLBACK_TEST, change, inspect, record };

export const OLD_ID = 'PRV-002/S2';
export const NEW_ID = 'PRV-004/S1';
export const OLD_TITLE = 'PRV-002/S2 Fallback disabled';
export const NEW_TITLE = 'PRV-004/S1 Fallback disabled';
export const MOVED_FEATURE = 'spec/modules/providers/features/PRV-004-stop-when-fallback-is-disabled.md';
export const NEEDS_CHANGED_TEST = 'docs lane: PRV-004/S1 needs a passing test that the branch added or changed';
export const MISSING_BASE_REPORT = 'docs lane: no complete coverage report for the resolved base';
export const MUTATIONS = validTesterMutations(NEW_ID);

export const S2_ASSERTION = 'expect(providers.gpt.calls).toEqual([]);';
export const S2_CHANGED_ASSERTION = 'expect(providers.gpt.calls).toHaveLength(0);';
export const S2_BODY = [
  "  const { app, providers } = setup({ enabled: ['claude', 'gpt'], fallback: null, keys, scripts: { claude: [rateLimit(500)] } });",
  "  const reply = ok(app.send('Hello'));",
  "  expect(reply.meta).toEqual({ stopReason: 'rate_limited', retryAfterMs: 500 });",
  `  ${S2_ASSERTION}`,
].join('\n');
export const S2_TEST = `it('${OLD_TITLE}', () => {\n${S2_BODY}\n});`;

export const output = (out: { stdout: string }) =>
  safeJson<{ ok?: boolean; problems?: string[]; status?: string; next?: string | null }>(out.stdout);

export interface MovedTesterOptions {
  setup?: (dir: string) => void;
  configure?: (cfg: Record<string, unknown>) => void;
  baseRows?: Row[] | null;
  basePath?: string;
  advanceBase?: (dir: string) => void;
  branchSpec?: (f: RouteFixture) => Promise<void> | void;
  uncovered?: string[];
}

export async function splitS2(f: RouteFixture, units: string[] = [OLD_ID]) {
  const out = await f.fx.spec('', 'split', 'PRV-002', ...units, '--into', 'Stop when fallback is disabled');
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const source = readFileSync(join(f.fx.repo, FALLBACK), 'utf8');
  expect(source).toContain('S2: PRV-004/S1');
}

export async function movedTester(opts: MovedTesterOptions = {}) {
  const uncovered = opts.uncovered ?? [NEW_ID];
  const f = routeFixture(DOCS, {
    lane: 'docs',
    stage: 'tester',
    history: [
      entry('spec-writer', { lane: 'docs', routingBase: 'main' }),
      approval({ uncoveredScenarios: uncovered }),
    ],
  }, {
    filterNames: true,
    setup: opts.setup,
    configure: opts.configure,
  });

  if (opts.advanceBase) {
    gitOk(f.fx, 'branch', `ticket/${DOCS}`);
    opts.advanceBase(f.fx.repo);
    commit(f.fx, 'Advance main during tester stage');
  }
  if (opts.baseRows !== null) {
    await baseRun(f, opts.baseRows ?? [passed(OLD_TITLE)], opts.basePath ?? FALLBACK_TEST);
  }
  gitOk(f.fx, 'switch', ...(opts.advanceBase ? ['-q'] : ['-qc']), `ticket/${DOCS}`);

  if (opts.branchSpec) await opts.branchSpec(f);
  else await splitS2(f);

  if (gitOk(f.fx, 'status', '--porcelain')) commit(f.fx, 'Move PRV-002/S2 to PRV-004/S1');
  put(f.fx.repo, `.git/spec/stages/${DOCS}.json`, JSON.stringify({
    stage: 'tester', started: '2026-10-27T12:00:00.000Z', routingBase: 'main',
  }));
  return f;
}

export function setBothTreeResults(f: RouteFixture, stageRows: Row[], path = FALLBACK_TEST, proofRows: Row[] = stageRows) {
  put(f.scratch, 'use-proof', realpathSync(f.fx.repo));
  selectResults(f, stageRows, path);
  f.results('proof', [], {
    code: proofRows.some(({ status }) => status === 'failed') ? 1 : 0,
    files: [{ name: path, status: 'passed', message: '', assertionResults: proofRows }],
  });
}

export function renameS2Test(f: RouteFixture, nextTitle = NEW_TITLE) {
  change(f.fx.repo, FALLBACK_TEST, OLD_TITLE, nextTitle);
}

export function expectRefusedAsUnchanged(checked: { code: number; stdout: string; stderr: string }, label?: string) {
  expect.soft(checked.code, label ?? checked.stdout + checked.stderr).toBe(1);
  expect.soft(output(checked), label).toMatchObject({ ok: false, problems: [NEEDS_CHANGED_TEST] });
}
