// BUG-011: spec plan and spec next compare the same footprints (TKT-011/R9), so a ticket the plan lists
// under now is one spec next admits, and a ticket next holds for an overlap is in the plan's later list
// after the same ticket, with the reason next gives.
import { expect, it } from 'vitest';
import {
  CONTRACT, CONTRACTS, FIRST, LIMIT, RETRIES, SECOND, TIMEOUT, approved, feature, featurePath, memberRepo, scenario, settings,
} from './member-overlap-fixture';
import { commit, delegate, next, ticket, write } from './next-waits-fixture';
import { history, plan } from './overlap-fixture';

const TEST_TIMEOUT = 60_000;
const FEATURE = 'OPT-003';
const FEATURE_PATH = featurePath(FEATURE);
const reads = (text: string) => feature(FEATURE, [scenario(1, text)], { links: [`reads: [${CONTRACT}]`] });
const plain = (text: string) => feature(FEATURE, [scenario(1, text)]);

/**
 * The field repro. FIRST is running its spec-writer stage and its recorded spec diff edits a feature;
 * SECOND has an approved spec review, tester next, and its recorded spec diff adds a member to a contract that feature reads.
 * `base` is the feature when both branches start, `main` is the feature on the base branch by the time FIRST branches.
 */
function pair(base: string, main: string, edited: string) {
  const r = memberRepo(
    { [FIRST]: { touches: [FEATURE] }, [SECOND]: { touches: [CONTRACT] } },
    (dir) => { write(dir, FEATURE_PATH, base); },
  );
  const younger = r.checkout(
    SECOND,
    { history: approved(SECOND), changed: [RETRIES] },
    { [CONTRACTS]: settings([LIMIT, TIMEOUT, RETRIES]) },
  );
  if (main !== base) {
    write(r.fx.repo, FEATURE_PATH, main);
    commit(r.fx.repo, 'The base branch changes the feature', FEATURE_PATH);
  }
  const older = r.checkout(
    FIRST,
    { status: 'in_progress', stage: 'spec-writer', history: history(FIRST, 'spec-writer'), changed: [`${FEATURE}/S1`] },
    { [FEATURE_PATH]: edited },
  );
  return { ...r, older, younger };
}

it('TKT-011/S2 Reach alone adds no wait or note in plan or next', async () => {
  const r = pair(reads(`it reads ${CONTRACT}`), reads(`it reads ${CONTRACT}`), reads(`it reads ${CONTRACT} again`));

  for (const asked of [[], [SECOND], [SECOND, FIRST]]) {
    const { out, result } = await plan(r.fx.repo, ...asked);
    expect(out.code, out.stderr).toBe(0);
    const label = `plan ${asked.join(' ') || '(all)'}`;
    expect.soft(result.now.find(({ id }) => id === SECOND), label).toMatchObject({ stage: 'tester', wave: 1, after: [] });
    expect.soft(result.later.map(({ id }) => id), label).not.toContain(SECOND);
  }

  const out = await next(r.fx.repo, SECOND);
  expect.soft(out.code, out.stderr || out.stdout).toBe(0);
  if (out.code === 0) delegate(out, SECOND, 'tester');
  expect.soft(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'tester' });
}, TEST_TIMEOUT);

it('TKT-011/S2 Reach alone adds no wait or note when the base moves after the proposal branched', async () => {
  const cases = [
    { label: 'the base branch dropped the read', base: reads('it reads A'), main: plain('it does A'), edited: plain('it does B') },
    { label: 'the base branch added the read', base: plain('it does A'), main: reads('it reads A'), edited: reads('it reads B') },
  ];
  for (const { label, base, main, edited } of cases) {
    const r = pair(base, main, edited);
    const { out, result } = await plan(r.fx.repo, SECOND);
    expect(out.code, label + ': ' + out.stderr).toBe(0);
    expect.soft(result.now.find(({ id }) => id === SECOND), label).toMatchObject({ wave: 1, after: [] });
    expect.soft(result.later.map(({ id }) => id), label).not.toContain(SECOND);
    const start = await next(r.fx.repo, SECOND);
    expect.soft(start.code, `${label}: ${start.stderr || start.stdout}`).toBe(0);
    if (start.code === 0) delegate(start, SECOND, 'tester');
    expect.soft(ticket(r.younger, SECOND), label).toMatchObject({ status: 'in_progress', stage: 'tester' });
  }
}, TEST_TIMEOUT);
