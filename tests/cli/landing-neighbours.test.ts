import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkClosure, coordinatorBranch, head, historyClean, landingProject, openBypass, parents,
  recordedBatch, ticketPath, trailers } from './landing-fixture';
import { APP, FIRST, LIMIT, SECOND, finish, g, gitAt, merge, noCandidate } from './merge-candidate-fixture';
import { loadClock, loadLines, virtualLoad } from './test-load-fixture';

it('INS-015/S14 Bypass state is scoped to one governed base-branch commit', async () => {
  const { f, tree, base, candidate, bypass } = await recordedBatch();
  const candidateStatus = await f.spec(['bypass', '--status'], { cwd: tree, specRoot: join(tree, 'spec') });
  expect(candidateStatus.code, candidateStatus.stderr).toBe(0);
  expect.soft((await f.spec(['bypass', '--status'])).stdout).toContain(`bypass active: ${bypass}`);
  const open = await f.spec(['bypass', '--approved-by-person', 'cannot replace approval'], { cwd: tree, specRoot: join(tree, 'spec') });
  expect(open.code, open.stdout + open.stderr).toBe(1);
  expect(head(f)).toBe(base);
  expect((await f.spec(['bypass', '--status'])).stdout).toContain(`bypass active: ${bypass}`);

  g(f.repo, 'merge', '--ff-only', candidate);
  expect((await f.spec(['bypass', '--status'])).stdout).toBe('no active bypass\n');
}, LIMIT);

it('INS-015/S18 A ticket completion merge validates every governed side commit', async () => {
  const { f, base, first, second, candidate, bypass } = await recordedBatch();
  expect(parents(f, candidate)).toEqual([base, first, second]);
  expect(trailers(f, first)).toEqual([]);
  expect(trailers(f, second)).toEqual([]);
  expect(trailers(f, candidate)).toEqual([`Spec-Bypass: ${bypass}`]);
  g(f.repo, 'merge', '--ff-only', candidate);
  await historyClean(f);
}, LIMIT);

it('INS-016/S1 Ticket completion is carried by its branch', async () => {
  const { f, base, first, second, candidate } = await recordedBatch();
  const tree = g(f.repo, 'rev-parse', `${candidate}^{tree}`);
  const forged = g(f.repo, 'commit-tree', tree, '-p', base, '-p', first, '-p', second,
    '-m', `Pretend this is a ticket completion\n\nSpec-Ticket: ${FIRST}`);
  const refused = await f.spec(['verify-history', '--base', forged]);
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(refused.stdout).toContain(forged.slice(0, 7));
  checkClosure(f, candidate, FIRST, first);
  checkClosure(f, candidate, SECOND, second);
  g(f.repo, 'merge', '--ff-only', candidate);
  await historyClean(f);
}, LIMIT);

it('INS-016/S5 Merge commits add no ungenerated governed content', async () => {
  const { f, base, first, second, candidate } = await recordedBatch();
  const clean = g(f.repo, 'merge-tree', '--write-tree', first, second);
  const closure = g(f.repo, 'rev-parse', `${candidate}:${ticketPath(FIRST)}`);
  expect(g(f.repo, 'rev-parse', `${clean}:${ticketPath(FIRST)}`)).not.toBe(closure);

  const unauthorized = g(f.repo, 'commit-tree', `${candidate}^{tree}`, '-p', base, '-p', first, '-p', second,
    '-m', 'Same governed changes without a bypass trailer');
  const refused = await f.spec(['verify-history', '--base', unauthorized]);
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(refused.stdout).toContain(unauthorized.slice(0, 7));
  g(f.repo, 'merge', '--ff-only', candidate);
  await historyClean(f);
}, LIMIT);

it('INS-021/S1 A resolution trailer proves only an exact close with prior evidence', async () => {
  const { f, base, second, candidate } = await recordedBatch();
  expect(gitAt(f.repo, 'merge-base', '--is-ancestor', second, base).status).toBe(1);
  expect(parents(f, candidate)[2]).toBe(second);
  checkClosure(f, candidate, SECOND, second);
  g(f.repo, 'merge', '--ff-only', candidate);
  await historyClean(f);
}, LIMIT);

it('TKT-013/S4 Resolve a clean running stage against a base commit', async () => {
  const f = landingProject();
  const before = head(f);
  const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'work resolved by this tip\n'); });
  const standalone = await f.spec(['ticket', 'close', FIRST, '--resolved-by', first]);
  expect(standalone.code, standalone.stdout + standalone.stderr).toBe(1);
  expect(head(f)).toBe(before);
  await openBypass(f.repo);
  const landed = await f.spec(['land', FIRST]);
  expect(landed.code, landed.stdout + landed.stderr).toBe(0);
  expect(parents(f, head(f))).toEqual([before, first]);
  checkClosure(f, head(f), FIRST, first);
  const lint = await f.spec(['lint']);
  expect(lint.code, lint.stdout + lint.stderr).toBe(0);
}, LIMIT);

it('WSP-011/S1 Only the tested commit lands', async () => {
  const ordinary = landingProject();
  const oldBase = head(ordinary);
  const done = finish(ordinary);
  const merged = await merge(ordinary);
  expect(merged.code, merged.stdout + merged.stderr).toBe(0);
  expect(parents(ordinary, head(ordinary))).toEqual([oldBase, done]);
  expect(trailers(ordinary, head(ordinary))).toEqual([`Spec-Ticket: ${FIRST}`]);
  expect(ordinary.events().map(({ head }) => head)).toEqual([head(ordinary)]);

  const f = landingProject();
  const base = head(f);
  const first = coordinatorBranch(f, FIRST, () => { f.write(APP, 'first change\n'); });
  const second = coordinatorBranch(f, SECOND, () => { f.write('src/other.ts', 'second change\n'); });
  const bypass = await openBypass(f.repo);
  const out = await f.spec(['land', FIRST, SECOND]);
  expect(out.code, out.stdout + out.stderr).toBe(0);
  const published = head(f);
  expect(parents(f, published)).toEqual([base, first, second]);
  expect(f.events()).toMatchObject([{ label: 'tests', head: published }]);
  expect(trailers(f, published)).toContain(`Spec-Bypass: ${bypass}`);
  expect(trailers(f, published).filter((line) => line.startsWith('Spec-Ticket:'))).toEqual([]);
  noCandidate(f);
}, LIMIT);

it('WSP-011/S23 Two merges wait for load without holding the merge lock', async () => {
  const f = landingProject({ configure(cfg) { cfg.testLoad = { max1m: 3.5, maxWaitSeconds: 120 }; } });
  coordinatorBranch(f, FIRST, () => { f.write(APP, 'landing load test\n'); });
  await openBypass(f.repo);
  const clock = loadClock();
  let load: [number, number, number] = [8, 9, 10];
  const stop = virtualLoad(() => load);
  let stderr = '';
  const state = { ended: false };
  const running = f.spec(['land', FIRST], { stderr(chunk) { stderr += chunk; } });
  void running.then(() => { state.ended = true; });
  try {
    await vi.waitUntil(() => state.ended || vi.getTimerCount() > 0, { timeout: 10_000 });
    expect(state.ended, state.ended ? (await running).stderr.split('\n')[0] : undefined).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(loadLines(stderr)).toEqual(['waiting for load 8.00/9.00 to fall below 3.5/off (60s waited)']);
    expect(existsSync(f.lock)).toBe(false);
    const turns = join(f.repo, '.git/spec-test-runs');
    expect(existsSync(turns) ? readdirSync(turns) : []).toEqual([]);
    expect(f.events()).toEqual([]);
    noCandidate(f);
  } finally {
    load = [0, 0, 0];
    if (vi.getTimerCount() > 0) await vi.advanceTimersByTimeAsync(120_000);
    await running;
    stop();
    clock();
  }
  const landed = await running;
  expect(landed.code, landed.stdout + stderr + landed.stderr).toBe(0);
  expect(f.events().map(({ head }) => head)).toEqual([head(f)]);
}, LIMIT);
