// BUG-011: spec plan and spec next compare the same footprints (TKT-011/R9), so a ticket the plan lists
// under now is one spec next admits, and a ticket next holds for an overlap is in the plan's later list
// after the same ticket, with the reason next gives.
import { expect, it } from 'vitest';
import {
  CONTRACT, CONTRACTS, FIRST, LIMIT, RETRIES, SECOND, TIMEOUT, approved, feature, featurePath, memberRepo, scenario, settings,
} from './member-overlap-fixture';
import { commit, entry, next, noStage, ticket, write } from './next-waits-fixture';
import { history, plan } from './overlap-fixture';

const TEST_TIMEOUT = 60_000;
const FEATURE = 'OPT-003';
const FEATURE_PATH = featurePath(FEATURE);
const reaches = `${FIRST} works on ${FEATURE}, which ${SECOND} reaches (reads ${CONTRACT} ← ${RETRIES})`;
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

it('TKT-011/S2 A proposal reaches what another ticket works on — the plan holds the proposal for the reason next gives', async () => {
  const r = pair(reads(`it reads ${CONTRACT}`), reads(`it reads ${CONTRACT}`), reads(`it reads ${CONTRACT} again`));

  for (const asked of [[], [SECOND], [SECOND, FIRST]]) {
    const { out, result } = await plan(r.fx.repo, ...asked);
    expect(out.code, out.stderr).toBe(0);
    const label = `plan ${asked.join(' ') || '(all)'}`;
    expect.soft(result.now.map((row) => row.id), label).not.toContain(SECOND);
    const row = result.later.find((item) => item.id === SECOND);
    expect.soft(row?.wave, label).toBe(2);
    expect.soft(row?.after, label).toEqual([{ id: FIRST, reason: expect.stringContaining(reaches) as unknown }]);
  }

  const held = entry(await next(r.fx.repo, SECOND));
  expect(held).toMatchObject({ ticket: SECOND, action: 'waiting', reason: { kind: 'overlap', tickets: [FIRST] } });
  expect(held.blockers?.map((b) => b.text).join('\n')).toContain(reaches);
  expect(ticket(r.younger, SECOND)).toMatchObject({ status: 'open', stage: null });
  noStage(r.younger, SECOND);
}, TEST_TIMEOUT);

it('TKT-011/S2 A proposal reaches what another ticket works on — plan and next agree when the base branch moved after the proposal branched', async () => {
  const cases = [
    { label: 'the base branch dropped the read', base: reads('it reads A'), main: plain('it does A'), edited: plain('it does B') },
    { label: 'the base branch added the read', base: plain('it does A'), main: reads('it reads A'), edited: reads('it reads B') },
  ];
  for (const { label, base, main, edited } of cases) {
    const r = pair(base, main, edited);
    const { out, result } = await plan(r.fx.repo, SECOND);
    expect(out.code, label + ': ' + out.stderr).toBe(0);
    const listed = result.now.some((row) => row.id === SECOND);
    const row = result.later.find((item) => item.id === SECOND);
    expect.soft(listed !== (row !== undefined), `${label}: the plan lists ${SECOND} in exactly one of now and later`).toBe(true);

    const answer = entry(await next(r.fx.repo, SECOND));
    const holds = answer.action === 'waiting';
    expect.soft(listed, `${label}: the plan lists ${SECOND} under now exactly when next admits it (next: ${answer.action})`).toBe(!holds);
    if (holds) {
      expect.soft(answer).toMatchObject({ reason: { kind: 'overlap', tickets: [FIRST] } });
      const why = answer.blockers?.map((b) => b.text).join('\n') ?? '';
      expect.soft(row?.after.map((a) => a.id), label).toEqual([FIRST]);
      expect.soft(why, label).toContain(row?.after[0]?.reason ?? 'no later entry');
    } else {
      expect.soft(ticket(r.younger, SECOND), label).toMatchObject({ status: 'in_progress', stage: 'tester' });
    }
  }
}, TEST_TIMEOUT);
