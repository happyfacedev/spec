import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { git } from '../../src/io/git';
import { saveStageStart } from '../../src/io/ticket-state';
import { report, tempDir } from '../helpers';
import { FIRST, SECOND, feature, featurePath, memberRepo } from './member-overlap-fixture';
import { commit, config, entry, g, invoke, next, ticket, tree, write } from './next-waits-fixture';
import { finishedHistory, head, history, setState } from './overlap-fixture';
import { diffGroup, group, patches } from './reviewer-diff-helpers';
import { quote } from './stage-selection-fixture';
import { raceAtAdmission } from './start-barrier';

const BASE = 'origin/release';
const REMOTE = 'refs/remotes/' + BASE;
const PATH = 'src/app.ts';
const FEATURE = 'OPT-001';
const FEATURE_FILE = featurePath(FEATURE);
const SHARED_UNIT = FEATURE + '/S1';
const CONFIG = 'spec/config.json';
const PROPOSAL = SECOND;
const OTHER = FIRST;

const caseText = (n: number, title: string) =>
  `### S${n}: ${title}\nGiven a request\nWhen the request runs\nThen it returns a response`;
const initialCase = caseText(1, 'Initial request');
const proposalTitle = 'Proposal verifies a queued request';
const releaseTitle = 'Release verifies an immediate request';
const contenderTitle = 'Other ticket verifies a deferred request';
const lines = (first: number, last: number) =>
  `export const first = ${first};\n\nexport const middle = 0;\n\nexport const last = ${last};\n`;

function committedBaseFixture(sharedUnit = false) {
  const marker = join(tempDir('committed-base-check-'), 'base');
  const check = { command: `printf '%s' "$SPEC_CHECK_BASE" >> ${quote(marker)}`, stages: 'all' };
  const { fx } = memberRepo({ [PROPOSAL]: { touches: [FEATURE] }, [OTHER]: { touches: ['OPT-002'] } }, (dir) => {
    config(dir, { baseBranch: BASE, codeGlobs: ['src/**'], checkCommands: [check] });
    write(dir, PATH, lines(0, 0));
    write(dir, FEATURE_FILE, feature(FEATURE, [initialCase]));
  });
  const repo = fx.repo;
  const fork = head(repo);
  g(repo, 'switch', '-qc', 'release-fixture');
  write(repo, FEATURE_FILE, feature(FEATURE, [initialCase, caseText(2, releaseTitle)]));
  const release = commit(repo, 'Release adds its own scenario', FEATURE_FILE);
  g(repo, 'update-ref', REMOTE, release);
  g(repo, 'switch', '-q', 'main');
  write(repo, 'main-note.txt', 'Local main advanced independently of release.\n');
  commit(repo, 'Advance local main before forking the proposal', 'main-note.txt');

  const proposal = tree(fx, PROPOSAL);
  const other = tree(fx, OTHER);
  g(other, 'reset', '--hard', release);
  const records = (id: string) => history(id, 'spec-writer', 'spec-review').map((record, i) =>
    i === 0 ? { ...record, routingBase: BASE } : record);
  const proposalTouches = [FEATURE];
  const otherTouches = ['OPT-002'];
  const approved = records(PROPOSAL);
  const proposalInitial = sharedUnit ? initialCase.replace('returns a response', 'returns a queued response') : initialCase;
  const otherInitial = sharedUnit ? initialCase.replace('returns a response', 'returns a deferred response') : initialCase;

  config(proposal, { baseBranch: 'side', codeGlobs: ['src/providers/**'] });
  write(proposal, PATH, lines(1, 0));
  write(proposal, FEATURE_FILE, feature(FEATURE, [proposalInitial, caseText(2, proposalTitle)]));
  const proposalTip = setState(proposal, PROPOSAL, {
    status: 'in_progress', stage: 'spec-review', history: approved.slice(0, 1), touches: proposalTouches,
  }, CONFIG, PATH, FEATURE_FILE);
  saveStageStart(proposal, PROPOSAL, 'spec-review', '2026-10-28T13:00:00Z', null, 1, BASE, undefined, proposalTip);

  write(other, PATH, lines(2, 0));
  write(other, FEATURE_FILE, feature(FEATURE, [otherInitial, caseText(2, releaseTitle), caseText(3, contenderTitle)]));
  setState(other, OTHER, { history: records(OTHER), touches: otherTouches }, PATH, FEATURE_FILE);
  saveStageStart(other, OTHER, 'spec-review', '2026-10-28T13:00:00Z', null, 1, BASE);

  g(repo, 'switch', '-qc', 'side', proposalTip);
  g(repo, 'merge', '-q', '--no-ff', '-s', 'ours', '-m', 'Side includes both topic branches', 'ticket/' + OTHER);
  g(repo, 'tag', BASE, 'refs/heads/side');
  g(repo, 'switch', '-q', 'main');
  return { fx, repo, fork, release, proposal, other, marker, approved, proposalTouches };
}

it('PIP-046/S17 A ticket config edit cannot hide its committed changes', async () => {
  const f = committedBaseFixture();
  const brief = async (role: string) => {
    const out = await invoke(f.proposal, ['brief', role, PROPOSAL]);
    expect(out.code, out.stderr).toBe(0);
    return out.stdout;
  };
  const reviewer = patches(diffGroup(await brief('reviewer')));
  expect.soft(reviewer).toContain('+export const first = 1;');
  const specReview = patches(group(await brief('spec-review'), 'Spec delta'));
  expect.soft(specReview).toContain(`+### S2: ${proposalTitle}`);
  expect.soft(group(await brief('tester'), 'New in the spec')).toContain(`- OPT-001/S2 ${proposalTitle} (added)`);
  expect.soft(group(await brief('spec-writer'), 'IDs in flight')).toContain(`OPT-001/S3 (${OTHER})`);

  const ci = await invoke(f.proposal, ['lint', '--ci', '--format', 'json']);
  const lint = JSON.parse(ci.stdout || '{}') as { findings?: { rule: string; id: string }[] };
  expect.soft(ci.code, ci.stderr).toBe(1);
  expect.soft(lint.findings?.filter(({ rule }) => rule === 'L035') ?? []).toContainEqual(
    expect.objectContaining({ rule: 'L035', id: 'OPT-001/S2' }),
  );

  const review = report(`role: spec-review\nticket: ${PROPOSAL}\nresult: done\nsummary: Review the queued request\nverdict: approve`);
  const checkStage = () => invoke(f.proposal, ['check-report', 'spec-review', PROPOSAL, '--format', 'json'], { stdin: review });
  const check = await checkStage();
  expect.soft(check.code, check.stdout + check.stderr).toBe(0);
  expect(existsSync(f.marker), check.stdout + check.stderr).toBe(true);
  expect.soft(readFileSync(f.marker, 'utf8')).toBe(f.fork);

  for (const version of [undefined, 1]) {
    rmSync(f.marker, { force: true });
    g(f.repo, 'switch', '-q', 'release-fixture');
    config(f.repo, { formatVersion: version });
    const invalid = commit(f.repo, 'Change the committed release policy version', CONFIG);
    g(f.repo, 'update-ref', REMOTE, invalid);
    g(f.repo, 'switch', '-q', 'main');
    const problem = 'cannot read stage policy from committed config spec/config.json on ' + BASE;
    const diff = diffGroup(await brief('reviewer'));
    expect.soft(diff).toMatch(/unavailable/i);
    expect.soft(diff).toContain(problem);
    expect.soft(patches(diff)).toBe('');
    const refused = await checkStage();
    expect.soft(refused.code, refused.stdout + refused.stderr).toBe(1);
    expect.soft(refused.stdout + refused.stderr).toContain(problem);
    expect.soft(existsSync(f.marker)).toBe(false);
  }

  for (const [shared, reason] of [[false, PATH], [true, SHARED_UNIT]] as const) {
    const r = committedBaseFixture(shared);
    setState(r.proposal, PROPOSAL, { history: r.approved, touches: r.proposalTouches });
    // The Given: a trial merge of the two branches clashes in the code path (PIP-027/R4).
    const clash = git(r.repo, ['merge-tree', '--write-tree', '--name-only', head(r.proposal), head(r.other)]);
    expect(clash.code, clash.stderr).toBe(1);
    expect(clash.stdout.split('\n')).toContain(PATH);
    const otherScope = { touches: ['OPT-002'], history: r.approved.map((record, i) =>
      i === 0 ? { ...record, at: '2026-10-28T15:00:00.000Z' } : record) };
    setState(r.other, OTHER, { ...otherScope, status: 'in_progress', stage: 'tester' });
    const running = entry(await next(r.proposal, PROPOSAL));
    expect.soft(running).toMatchObject({
      action: 'delegate', role: 'tester', notes: [{ id: OTHER, reason: 'both change ' + reason }],
    });

    if (shared) continue;
    const raced = committedBaseFixture();
    setState(raced.proposal, PROPOSAL, { history: raced.approved, touches: raced.proposalTouches });
    const race = await raceAtAdmission(raced.repo, PROPOSAL, () => next(raced.proposal, PROPOSAL), () => {
      expect.soft(g(raced.proposal, 'merge-base', 'HEAD', REMOTE)).toBe(raced.release);
      expect.soft(raced.fx.git('-C', raced.proposal, 'merge-base', '--is-ancestor', 'refs/heads/side', 'HEAD').code).toBe(1);
      const later = finishedHistory(OTHER).map((record, i) => ({
        ...record, at: `2026-10-28T${String(15 + i)}:00:00.000Z`, ...(i === 0 ? { routingBase: BASE } : {}),
      }));
      setState(raced.other, OTHER, { status: 'done', touches: ['OPT-002'], history: later });
      return next(raced.repo, OTHER);
    });
    expect.soft(ticket(raced.other, OTHER)).toMatchObject({ status: 'done', stage: null });
    expect.soft(race.winner.code, race.winner.stderr).toBe(1);
    const response = entry(race.winner);
    expect.soft(response).toMatchObject({ action: 'waiting', reason: { kind: 'overlap', tickets: [OTHER] } });
    expect.soft(response.blockers).toContainEqual(expect.objectContaining({ text: OTHER + ' is done; merge ticket/' + OTHER + ' first' }));
    expect.soft(ticket(raced.proposal, PROPOSAL)).toMatchObject({ status: 'open', stage: null });
  }
}, 120_000);
