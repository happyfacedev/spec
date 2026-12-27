import { expect, vi } from 'vitest';
import { invariants, witnesses } from '../../models/workspace/scenarios.invariants';
import type { Role } from '../../src/core/schemas';
import { git } from '../../src/io/git';
import {
  CONTRACT, CONTRACTS, FIRST, LIMIT, SAME, SIBLING, approved, limitEdit, memberRepo,
} from './member-overlap-fixture';
import { commit, config, delegate, entry, g, hook, invoke, next, read, replace, ticket, ticketPath, write } from './next-waits-fixture';
import { CONTRACT as PROVIDER_ID, PROVIDER_CONTRACTS, finishedHistory, head, history, plan, start, wave } from './overlap-fixture';
import { partitionedIt } from './partitioned-it';
import { diffGroup, patches } from './reviewer-diff-helpers';

const it = partitionedIt(1);
const APP = 'src/app.ts';
const OTHER = 'TASK-903';
const TIMEOUT = 120_000;
const unavailable = (id: string) => id + ': committed branch edits are unavailable';
const mergeFirst = (id: string) => id + ' is done; merge ticket/' + id + ' first';
const unitReason = mergeFirst(FIRST);
const pathReason = mergeFirst(SIBLING);
const REMOTE_BASE = 'refs/remotes/origin/main';
const AMBIGUOUS_BASE = 'base ref origin/main is ambiguous (refs/heads/origin/main, refs/remotes/origin/main); set baseBranch to the full ref';
const tagBase = (base: string) => `format.Config.baseBranch names a tag (${base}). Configure a branch instead`;
const openStage = { status: 'open', stage: null };
const running = { status: 'in_progress', stage: 'implementer' } as const;
const edit = { [APP]: 'export const updated = 1;\n' };
const app = (dir: string) => {
  config(dir, { codeGlobs: ['src/**'] });
  write(dir, APP, 'export const original = 0;\n');
};
const taskHistory = (id: string) => history(id, 'implementer', 'reviewer').map((record) => ({
  ...record, verdict: record.role === 'reviewer' ? 'changes' as const : null,
}));

type Plan = Awaited<ReturnType<typeof plan>>['result'];
type Observation = Extract<Parameters<(typeof invariants)[number]['violations']>[0], { baseMissing: boolean }>;
type Decision = Observation['plan'];
type Blockers = NonNullable<ReturnType<typeof entry>['blockers']>;
const textOf = (blockers?: Blockers) => blockers?.map(({ text }) => text).join('\n') ?? '';
const containsTicket = (entries: readonly { id: string }[], id: string) => entries.some((row) => row.id === id);

function assertPathModel(observation: Observation, witness?: { name: string; facts?: Record<string, boolean> }) {
  const invariant = invariants.find(({ name }) => name === 'plan and live stage admission require committed paths to decide overlap');
  if (!invariant) throw new Error('Missing committed path evidence invariant');
  expect.soft(Reflect.apply(invariant.violations, invariant, [observation])).toEqual([]);
  if (witness) {
    const example = witnesses.find(({ name }) => name === witness.name);
    if (!example) throw new Error('Missing workspace witness ' + witness.name);
    expect.soft(Reflect.apply(example.reached, example, [{ ...observation, ...witness.facts }])).toBe(true);
  }
}

function expectBlocked(result: Plan, id: string, reason: string) {
  expect.soft(result.blocked).toContainEqual({ id, reason });
  expect.soft(containsTicket([...result.running, ...result.now, ...result.later], id)).toBe(false);
}

function expectUnitWait(result: Plan) {
  expect.soft(result.later.find(({ id }) => id === SAME)?.after).toEqual([{ id: FIRST, reason: unitReason }]);
  expect.soft(containsTicket([...result.running, ...result.now, ...result.blocked], SAME)).toBe(false);
}

function sectionsFor(stdout: string, id: string) {
  return stdout.split(/^## /m).filter((part) => part.split('\n').some((line) => line.startsWith('- ' + id + ' ') || line.startsWith('- ' + id + ':')));
}

type Fault = { kind: 'paths' | 'ancestor'; tip: string } | { kind: 'ref' | 'tip'; ref: string };

// Inject a Git read error at the evidence boundary while keeping the live ticket and its recorded stage readable.
async function withGitErrors<T>(
  faults: readonly Fault[],
  run: () => Promise<T>,
  exists?: { code: 129 | 2; checked: string[]; ref?: string },
): Promise<T> {
  const child = process.getBuiltinModule('node:child_process');
  const realSpawn = child.spawnSync;
  const mock = vi.spyOn(child, 'spawnSync').mockImplementation((...args) => {
    const [command, argv] = args;
    if (command !== 'git' || !Array.isArray(argv)) return realSpawn(...args);
    const existsAt = argv.indexOf('--exists');
    if (exists !== undefined && argv.includes('show-ref') && existsAt >= 0) {
      const ref = String(argv[existsAt + 1]);
      exists.checked.push(ref);
      if (exists.ref === undefined || exists.ref === ref) {
        return {
          pid: 0, output: [], signal: null, status: exists.code, stdout: '',
          stderr: exists.code === 129 ? "error: unknown option `exists'\n" : '',
        };
      }
    }
    const result = realSpawn(...args);
    const failed = faults.some((fault) => {
      switch (fault.kind) {
        case 'paths':
          return (argv.includes('--name-only') || argv.includes('--name-status'))
            && (argv.includes('diff-tree') || argv.includes('diff')) && argv.includes(fault.tip);
        case 'ancestor':
          return argv.includes('merge-base') && !argv.includes('--is-ancestor') && argv.includes(fault.tip);
        case 'ref':
          return (argv.includes('rev-parse') || argv.includes('show-ref'))
            && argv.some((arg: unknown) => arg === fault.ref || arg === fault.ref + '^{commit}');
        case 'tip':
          return argv.includes('rev-parse') && argv.includes(fault.ref + '^{commit}');
      }
    });
    return failed ? { ...result, status: 128, stdout: '', stderr: 'fatal: unable to read Git evidence\n' } : result;
  });
  try {
    return await run();
  } finally {
    mock.mockRestore();
  }
}

const earlierTask = (id: string) => taskHistory(id).map((record, i) => ({ ...record, at: `2026-10-28T0${7 + i}:00:00.000Z` }));
const doneTask = (hour: number) => ({
  status: 'done' as const,
  history: history(SIBLING, 'implementer', 'reviewer').map((record, i) =>
    ({ ...record, at: `2026-10-28T${String(hour + i)}:00:00.000Z` })),
});
const doneProposal = {
  status: 'done' as const,
  history: finishedHistory(FIRST).map((record, i) => ({ ...record, at: `2026-10-28T${String(13 + i)}:00:00.000Z` })),
};

function sharedTasks({ status = 'open', third = false }: { status?: 'open' | 'done' | 'in_progress'; third?: boolean } = {}) {
  const r = memberRepo({
    [SIBLING]: { touches: ['OPT-002'] },
    [SAME]: { touches: ['OPT-003'] },
    ...(third ? { [OTHER]: { touches: ['ORD-001'] } } : {}),
  }, app);
  const older = r.checkout(SIBLING, status === 'done' ? doneTask(14) : { ...(status === 'in_progress' ? running : {}), history: taskHistory('PROP-201') }, edit);
  // The same line differently, so the two branches clash in a trial merge (PIP-027/R4).
  const younger = r.checkout(SAME, { history: earlierTask(SAME) }, { [APP]: 'export const updated = 2;\n' });
  const other = third ? r.checkout(OTHER, doneTask(12), edit) : null;
  return { ...r, older, younger, other };
}

type AdmissionFixture = { fx: ReturnType<typeof memberRepo>['fx']; dir: string; id: string };
type Wait = { ticket: string; reason: string };

function stageTicket({ fx, dir, id }: AdmissionFixture) {
  const checkout = g(fx.repo, 'worktree', 'list', '--porcelain').split('\n\n')
    .find((record) => record.split('\n').includes('branch refs/heads/ticket/' + id))?.split('\n')[0]?.slice('worktree '.length);
  return ticket(checkout ?? dir, id);
}

async function refusal(
  repo: ReturnType<typeof memberRepo>,
  dir: string,
  id: string,
  diagnostic: string,
  waitingFor?: Wait,
) {
  const remainsOpen = () => {
    const state = stageTicket({ fx: repo.fx, dir, id });
    expect.soft(state).toMatchObject(openStage);
    return state?.status === 'open' && state.stage === null;
  };
  const { out, result } = await plan(repo.fx.repo, id);
  expect.soft(out.code, out.stderr).toBe(0);
  remainsOpen();
  const text = await invoke(repo.fx.repo, ['plan', id]);
  expect.soft(text.code, text.stderr).toBe(0);
  remainsOpen();
  const sections = sectionsFor(text.stdout, id);
  expect.soft(sections).toHaveLength(1);
  if (waitingFor === undefined) {
    expectBlocked(result, id, diagnostic);
    expect.soft(sections[0]).toMatch(/^Needs a person/);
    expect.soft(sections[0]).toContain('- ' + id + ': ' + diagnostic);
  } else {
    expect.soft(result.later.find((row) => row.id === id)?.after).toEqual([{ id: waitingFor.ticket, reason: waitingFor.reason }]);
    expect.soft(containsTicket([...result.running, ...result.now, ...result.blocked], id)).toBe(false);
    expect.soft(sections[0]).toMatch(/^Later/);
    expect.soft(sections[0]).toContain(waitingFor.reason);
  }
  const offered = await wave(repo.fx.repo);
  expect.soft(offered.out.code, offered.out.stderr).toBe(0);
  expect.soft(offered.result.map(({ ticket }) => ticket)).not.toContain(id);
  remainsOpen();
  const planRefused = waitingFor === undefined
    ? result.blocked.some(({ id: blocked, reason }) => blocked === id && reason === diagnostic)
    : result.later.some((row) => row.id === id && row.after.some(({ reason }) => reason === diagnostic));
  const direct = await start(dir, id, 'implementer');
  expect.soft(direct.code, direct.stderr).toBe(1);
  expect.soft(direct.stderr).toContain(diagnostic);
  if (waitingFor) expect.soft(direct.stderr).toContain(waitingFor.ticket);
  if (!remainsOpen()) return { planRefused, admissionRefused: false };

  const named = await next(repo.fx.repo, id);
  const response = entry(named);
  expect.soft(named.code, named.stderr || named.stdout).toBe(1);
  expect.soft(response.action).toBe(waitingFor ? 'waiting' : 'error');
  if (waitingFor === undefined) {
    expect.soft(response.blockers ?? []).toContainEqual(expect.objectContaining({ text: diagnostic }));
  } else {
    expect.soft(response.reason?.kind).toBe('overlap');
    expect.soft(textOf(response.blockers)).toContain(waitingFor.reason);
  }
  const admissionRefused = (waitingFor ? response.reason?.kind === 'overlap' : response.action === 'error')
    && textOf(response.blockers).includes(diagnostic);
  if (!remainsOpen()) return { planRefused, admissionRefused };

  const agent = await hook(repo.fx, id);
  expect.soft(agent.decision, agent.reason).toBe('deny');
  expect.soft(agent.reason).toContain(waitingFor?.ticket ?? diagnostic);
  remainsOpen();
  return { planRefused, admissionRefused };
}

async function offersStage(make: () => AdmissionFixture, role: Role) {
  const { fx, dir, id } = make();
  const { out, result } = await plan(fx.repo, id);
  expect.soft(out.code, out.stderr).toBe(0);
  expect.soft(result.now).toContainEqual(expect.objectContaining({ id, stage: role, after: [] }));
  const text = await invoke(fx.repo, ['plan', id]);
  expect.soft(text.code, text.stderr).toBe(0);
  expect.soft(sectionsFor(text.stdout, id)).toHaveLength(1);
  expect.soft(sectionsFor(text.stdout, id)[0]).toMatch(/^Start now/);
  const offered = await wave(fx.repo);
  expect.soft(offered.out.code, offered.out.stderr).toBe(0);
  expect.soft(offered.result).toContainEqual(expect.objectContaining({ ticket: id, role }));

  const stage = { status: 'in_progress', stage: role };
  const direct = await start(dir, id, role);
  expect.soft(direct.code, direct.stderr || direct.stdout).toBe(0);
  expect.soft(direct.stderr).not.toContain('base ref');
  expect.soft(ticket(dir, id)).toMatchObject(stage);

  const named = make();
  const reply = await next(named.fx.repo, id);
  expect.soft(reply.code, reply.stderr || reply.stdout).toBe(0);
  const response = entry(reply);
  expect.soft(response).toMatchObject({ action: 'delegate', ticket: id, role });
  expect.soft(reply.stderr).not.toContain('base ref');
  expect.soft(ticket(response.worktree ?? named.dir, id)).toMatchObject(stage);

  const agent = make();
  const decision = await hook(agent.fx, id);
  expect.soft(decision.decision, decision.reason).toBe('allow');
  expect.soft(decision.reason).not.toContain('base ref');
  expect.soft(stageTicket(agent)).toMatchObject(stage);
}

it('PIP-045/S1 Unreadable committed paths hold a file-changing start', async () => {
  for (const kind of ['contender paths', 'candidate paths', 'ancestor', 'ref', 'both contenders']) {
    const r = sharedTasks({ status: 'done', third: kind === 'both contenders' });
    // The Given: the two committed edits of src/app.ts clash.
    expect(trialMerge(r.fx.repo, head(r.older), head(r.younger))).toBe(1);
    let faults: Fault[] = [{ kind: 'paths', tip: head(r.older) }];
    let failed = SIBLING;
    if (kind === 'candidate paths') {
      failed = SAME;
      faults = [{ kind: 'paths', tip: head(r.younger) }];
    } else if (kind === 'ancestor') {
      faults = [{ kind, tip: head(r.older) }];
    } else if (kind === 'ref') {
      faults = [{ kind, ref: 'refs/heads/ticket/' + SIBLING }];
    } else if (r.other !== null) {
      faults.unshift({ kind: 'paths', tip: head(r.other) });
    }

    const refused = await withGitErrors(faults, () => refusal(r, r.younger, SAME, unavailable(failed)));
    if (kind !== 'contender paths') continue;

    // Keep the readable control on the initial state even when a regression starts the stage.
    const control = ticket(r.younger, SAME)?.status === 'open' ? r : sharedTasks({ status: 'done' });
    const restored = await plan(control.fx.repo, SAME);
    expect(restored.out.code, restored.out.stderr).toBe(0);
    expect.soft(restored.result.later.find(({ id }) => id === SAME)?.after).toContainEqual({ id: SIBLING, reason: pathReason });
    const named = entry(await next(control.fx.repo, SAME));
    expect.soft(named.reason?.kind).toBe('overlap');
    const evidence = { pathComparisonRequired: true, pathEvidence: 'unavailable', unitOverlapHolds: false } as const;
    const decision = (held: boolean): Decision => ({ ...evidence, outcome: held ? 'refused-for-paths' : 'other' });
    assertPathModel({
      baseMissing: false, plan: decision(refused.planRefused), admission: decision(refused.admissionRefused),
    }, {
      name: 'an unreadable done branch holds a file-changing start until evidence is readable',
      facts: {
        contenderDone: ticket(control.older, SIBLING)?.status === 'done',
        evidenceRestored: restored.result.later.some(({ id, after }) => id === SAME && after.some(({ reason }) => reason === pathReason)),
        overlapWaitAfter: named.reason?.kind === 'overlap',
      },
    });
  }
}, TIMEOUT);

it('PIP-045/S2 Unreadable committed paths refuse nothing when no done ticket needs them', async () => {
  for (const status of ['open', 'in_progress'] as const) {
    for (const failed of ['contender', 'candidate', 'both']) {
      for (const command of ['start', 'next']) {
        const r = sharedTasks({ status });
        const faults: Fault[] = [];
        if (failed !== 'candidate') faults.push({ kind: 'paths', tip: head(r.older) });
        if (failed !== 'contender') faults.push({ kind: 'paths', tip: head(r.younger) });
        await withGitErrors(faults, async () => {
          const { out, result } = await plan(r.fx.repo, SIBLING, SAME);
          expect.soft(out.code, out.stderr).toBe(0);
          const row = result.now.find(({ id }) => id === SAME);
          expect.soft(row, failed).toMatchObject({ wave: 1, after: [] });
          expect.soft(row ?? {}, failed).not.toHaveProperty('notes');
          if (command === 'start') {
            const started = await start(r.younger, SAME, 'implementer');
            expect.soft(started.code, started.stderr).toBe(0);
          } else {
            expect(delegate(await next(r.fx.repo, SAME), SAME, 'implementer')).not.toHaveProperty('notes');
          }
          expect.soft(ticket(r.younger, SAME)).toMatchObject(running);
        });
      }
    }
  }

  const cases = [
    { kind: 'absent', id: SAME, role: 'implementer' },
    { kind: 'empty', id: SAME, role: 'implementer' },
    { kind: 'absorbed', id: SAME, role: 'implementer' },
    { kind: 'merged', id: SAME, role: 'implementer' },
    { kind: 'spec-review', id: FIRST, role: 'spec-review' },
    { kind: 'reviewer', id: SAME, role: 'reviewer' },
  ] as const;
  for (const { kind, id, role } of cases) {
    for (const command of ['start', 'next']) {
      const r = memberRepo({ [SIBLING]: { touches: ['OPT-002'] }, [id]: { touches: ['OPT-003'] } }, app);
      const older = r.checkout(SIBLING, kind === 'absorbed' ? { history: taskHistory('PROP-201') } : doneTask(14), edit);
      const records = kind === 'spec-review' ? history(id, 'spec-writer')
        : kind === 'reviewer' ? history(id, 'implementer') : taskHistory(id);
      const dir = kind === 'absent' ? r.fx.repo : r.checkout(id, { history: records }, kind === 'empty' ? {} : edit);
      const list = () => plan(r.fx.repo, SIBLING, id);
      const assertNow = async (fault: Fault) => {
        const { out, result } = await withGitErrors([fault], list);
        expect.soft(out.code, out.stderr).toBe(0);
        expect.soft(result.now, kind).toContainEqual(expect.objectContaining({ id, stage: role, wave: 1, after: [] }));
        expect.soft(result.now.find((row) => row.id === id) ?? {}, kind).not.toHaveProperty('notes');
      };

      if (kind === 'absorbed') {
        replace(older, ticketPath(SIBLING), 'status: open', 'status: absorbed\nabsorbed_into: TASK-902');
        commit(older, 'Record the absorbed ticket', ticketPath(SIBLING));
      } else if (kind === 'merged') {
        g(r.fx.repo, 'merge', '-q', 'ticket/' + SIBLING);
      }
      const fault = { kind: 'paths', tip: head(older) } as const;
      await assertNow(fault);
      let stageDir = dir;
      if (command === 'start') {
        const out = await withGitErrors([fault], () => start(dir, id, role));
        expect.soft(out.code, kind + ': ' + (out.stderr || out.stdout)).toBe(0);
      } else {
        const result = delegate(await withGitErrors([fault], () => next(r.fx.repo, id)), id, role);
        stageDir = result.worktree ?? dir;
      }
      expect.soft(ticket(stageDir, id)).toMatchObject({ status: 'in_progress', stage: role });
    }
  }
}, TIMEOUT);

it('PIP-045/S3 A decisive unit overlap gives a wait even with unreadable paths', async () => {
  for (const disjointContender of [false, true]) {
    const r = memberRepo({
      [FIRST]: { touches: [PROVIDER_ID] }, [SAME]: { touches: [PROVIDER_ID] },
      ...(disjointContender ? { [OTHER]: { touches: ['ORD-001'] } } : {}),
    }, app);
    const older = r.checkout(FIRST, doneProposal, {
      ...edit,
      [PROVIDER_CONTRACTS]: read(r.fx.repo, PROVIDER_CONTRACTS).replace('Names one fake provider.', 'Identifies one fake provider.'),
    });
    const younger = r.checkout(SAME, { history: earlierTask(SAME) }, edit);
    const unavailableDir = disjointContender
      ? r.checkout(OTHER, doneTask(12), edit) : older;
    await withGitErrors([{ kind: 'paths', tip: head(unavailableDir) }], async () => {
      const { out, result } = await plan(r.fx.repo, SAME);
      expect.soft(out.code, out.stderr).toBe(0);
      expectUnitWait(result);
      const direct = await start(younger, SAME, 'implementer');
      expect.soft(direct.code, direct.stderr).toBe(1);
      expect.soft(direct.stderr).toContain(unitReason);
      const named = await next(r.fx.repo, SAME);
      const response = entry(named);
      expect.soft(named.code, named.stderr || named.stdout).toBe(1);
      expect.soft(response).toMatchObject({ action: 'waiting', reason: { kind: 'overlap' } });
      expect.soft(textOf(response.blockers)).toContain(unitReason);
      expect.soft(ticket(younger, SAME)).toMatchObject(openStage);
      const decision = (unitWait: boolean): Decision => ({
        pathComparisonRequired: false, pathEvidence: 'unavailable', unitOverlapHolds: true, outcome: unitWait ? 'unit-wait' : 'other',
      });
      assertPathModel({
        baseMissing: false,
        plan: decision(result.later.some(({ id, after }) => id === SAME && after.some(({ reason }) => reason === unitReason))),
        admission: decision(response.reason?.kind === 'overlap' && textOf(response.blockers).includes(unitReason)),
      }, { name: 'an unavailable path list leaves an established unit wait in place' });
    });
  }
}, TIMEOUT);

/** The exit code of a trial merge: 0 is clean, 1 is a conflict (PIP-027/R4). */
const trialMerge = (repo: string, ours: string, theirs: string) => git(repo, ['merge-tree', '--write-tree', ours, theirs]).code;

const appLines = (first: number, last: number) =>
  `export const first = ${first};\n\nexport const middle = 0;\n\nexport const last = ${last};\n`;
const pathWait = { ticket: SIBLING, reason: pathReason };

function basePathRepo(baseBranch: string) {
  const r = memberRepo({ [SIBLING]: { touches: ['OPT-002'] }, [SAME]: { touches: ['OPT-003'] } }, (dir) => {
    config(dir, { baseBranch, codeGlobs: ['src/**'] });
    write(dir, APP, appLines(0, 0));
  });
  const older = r.checkout(SIBLING, doneTask(14), { [APP]: appLines(1, 0) });
  const dir = r.checkout(SAME, { history: earlierTask(SAME) }, { [APP]: appLines(2, 0) });
  return { ...r, older, dir, id: SAME };
}

/** Take the landed ticket's line back out, so the candidate can sync with a base that holds that ticket. */
function restoreApp(repo: string) {
  write(repo, APP, appLines(0, 0));
  commit(repo, 'Restore the shared line', APP);
}

function remotePathRepo(baseBranch: string, options: { tag?: boolean; local?: boolean; landedRemotely?: boolean; absent?: boolean } = {}) {
  const r = basePathRepo(baseBranch);
  const repo = r.fx.repo;
  const fork = head(repo);
  let remoteTip = fork;
  if (options.landedRemotely) {
    g(repo, 'switch', '-qc', 'landed', 'refs/heads/ticket/' + SIBLING);
    restoreApp(repo);
    remoteTip = head(repo);
    g(repo, 'switch', '-q', 'main');
  } else {
    g(repo, 'merge', '--ff-only', 'refs/heads/ticket/' + SIBLING);
    restoreApp(repo);
  }
  if (!options.absent) g(repo, 'update-ref', REMOTE_BASE, remoteTip);
  g(repo, 'update-ref', 'refs/spec/base', fork);
  if (options.tag) g(repo, 'tag', 'origin/main', 'refs/heads/main');
  if (options.local) g(repo, 'branch', 'origin/main', 'refs/heads/main');
  return r;
}

async function checkMissingMain(namesContract: boolean) {
  const r = memberRepo({ [FIRST]: { touches: [LIMIT] }, [SIBLING]: { touches: ['OPT-002', ...(namesContract ? [CONTRACT] : [])] } }, app);
  const older = r.checkout(FIRST, { status: 'in_progress', stage: 'tester', history: approved(FIRST) }, {
    [CONTRACTS]: limitEdit, [APP]: 'export const older = 1;\n',
  });
  const younger = r.checkout(SIBLING, {}, { 'src/second.ts': 'export const younger = 2;\n' });
  for (const dir of [older, younger]) {
    const base = g(dir, 'merge-base', 'main', 'HEAD');
    expect(g(dir, 'diff-tree', '-r', '--name-only', '--no-commit-id', base, 'HEAD')).toContain('src/');
  }
  const mainTip = head(r.fx.repo);
  g(r.fx.repo, 'branch', '-m', 'not-main');
  expect(git(r.fx.repo, ['show-ref', '--verify', '--quiet', 'refs/heads/main']).code).toBe(1);
  const refused = await refusal(r, younger, SIBLING, 'base ref main does not exist');
  const decision = (refusedForBase: boolean): Decision => ({
    pathComparisonRequired: false, pathEvidence: 'readable', unitOverlapHolds: namesContract,
    outcome: refusedForBase ? 'refused-naming-base' : 'other',
  });
  assertPathModel({ baseMissing: true, plan: decision(refused.planRefused), admission: decision(refused.admissionRefused) });
  g(r.fx.repo, 'update-ref', REMOTE_BASE, mainTip);
  await refusal(r, younger, SIBLING, 'base ref main does not exist');
}

it('PIP-045/S4 The configured ref determines the base for overlap (missing main without explicit contract scope)', () =>
  checkMissingMain(false), TIMEOUT);

it('PIP-045/S4 The configured ref determines the base for overlap (missing main with explicit contract scope)', () =>
  checkMissingMain(true), TIMEOUT);

it('PIP-045/S4 The configured ref determines the base for overlap (shared-path waits)', async () => {
  for (const [base, options] of [
    ['origin/main', {}],
    [REMOTE_BASE, {}],
    ['refs/spec/base', {}],
    ['origin/main', { tag: true }],
    [REMOTE_BASE, { tag: true, local: true }],
  ] as const) {
    const r = remotePathRepo(base, options);
    // The Given: the two branches clash, and the candidate can sync with local main cleanly.
    expect(trialMerge(r.fx.repo, head(r.older), head(r.dir))).toBe(1);
    expect(trialMerge(r.fx.repo, 'refs/heads/main', head(r.dir))).toBe(0);
    await refusal(r, r.dir, SAME, pathReason, pathWait);
    if (base === 'origin/main' && 'tag' in options) {
      const reviewer = await invoke(r.older, ['brief', 'reviewer', SIBLING]);
      expect.soft(reviewer.code, reviewer.stderr).toBe(0);
      expect.soft(patches(diffGroup(reviewer.stdout))).toContain('diff --git a/src/app.ts b/src/app.ts');
      expect.soft(patches(diffGroup(reviewer.stdout))).toContain('+export const first = 1;');
    }
  }
}, TIMEOUT);

it('PIP-045/S4 The configured ref determines the base for overlap (base refusals and startable stages)', async () => {
  const ambiguous = remotePathRepo('origin/main', { tag: true, local: true });
  await refusal(ambiguous, ambiguous.dir, SAME, AMBIGUOUS_BASE);
  for (const base of ['refs/heads/origin/main', 'main']) {
    await offersStage(() => remotePathRepo(base, { tag: true, local: true }), 'implementer');
  }
  await offersStage(() => remotePathRepo('origin/main', { landedRemotely: true }), 'implementer');

  const missing = remotePathRepo('origin/main', { absent: true });
  await refusal(missing, missing.dir, SAME, 'base ref origin/main does not exist');
}, TIMEOUT);

it('PIP-045/S5 A tag or revision expression cannot supply the configured base', async () => {
  for (const local of [false, true]) {
    for (const base of ['release', 'refs/tags/release']) {
      const r = basePathRepo(base);
      g(r.fx.repo, 'tag', 'release', 'refs/heads/main');
      if (local) g(r.fx.repo, 'branch', 'release', 'refs/heads/main');
      if (local && base === 'release') {
        await refusal(r, r.dir, SAME, pathReason, pathWait);
      } else {
        await refusal(r, r.dir, SAME, tagBase(base));
      }
    }
  }
  const revision = basePathRepo('main~1');
  const fork = head(revision.fx.repo);
  g(revision.fx.repo, 'commit', '--allow-empty', '-qm', 'Advance main by one commit');
  expect(g(revision.fx.repo, 'rev-parse', 'main~1')).toBe(fork);
  await refusal(revision, revision.dir, SAME, 'base ref main~1 does not exist');
}, TIMEOUT);

it('PIP-045/S6 An unsupported Git ref check gives a version refusal', async () => {
  const version = 'Git 2.43 or later is required to check branch refs';
  const oldGit = { code: 129, checked: [] as string[] } as const;
  const contenderRef = 'refs/heads/ticket/' + SIBLING;
  const candidateRef = 'refs/heads/ticket/' + SAME;
  const unreadableContender = [{ kind: 'tip', ref: contenderRef }] as const;
  const absent = (baseBranch = 'main') => {
    const r = memberRepo({
      [SIBLING]: { touches: ['OPT-002'] }, [SAME]: { touches: ['OPT-003'], history: earlierTask(SAME) },
    }, (dir) => {
      app(dir);
      config(dir, { baseBranch });
    });
    r.checkout(SIBLING, doneTask(14), edit);
    return { ...r, dir: r.fx.repo, id: SAME };
  };
  const r = absent();
  await withGitErrors([], () => refusal(r, r.dir, SAME, version), oldGit);
  expect.soft(oldGit.checked).toContain(candidateRef);

  const present = basePathRepo('main');
  const contenderProbe = { code: 129, checked: [] as string[] } as const;
  await withGitErrors(unreadableContender, () => refusal(present, present.dir, SAME, version), contenderProbe);
  expect.soft(contenderProbe.checked).toContain(contenderRef);

  const supported = { code: 2, checked: [] as string[], ref: candidateRef } as const;
  await withGitErrors([], () => offersStage(absent, 'implementer'), supported);
  expect.soft(supported.checked).toContain(candidateRef);

  const unit = memberRepo({
    [FIRST]: { touches: [PROVIDER_ID] }, [SAME]: { touches: [PROVIDER_ID], history: earlierTask(SAME) },
  }, app);
  unit.checkout(FIRST, doneProposal, {
    ...edit,
    [PROVIDER_CONTRACTS]: read(unit.fx.repo, PROVIDER_CONTRACTS).replace('Names one fake provider.', 'Identifies one fake provider.'),
  });
  await withGitErrors([], () => refusal(unit, unit.fx.repo, SAME, unitReason, { ticket: FIRST, reason: unitReason }), oldGit);

  for (const [id, role, records] of [
    [FIRST, 'spec-review', history(FIRST, 'spec-writer')],
    [SAME, 'reviewer', history(SAME, 'implementer')],
  ] as const) {
    const review = () => {
      const r = memberRepo({ [SIBLING]: { touches: ['OPT-002'] }, [id]: { touches: ['OPT-003'] } }, app);
      r.checkout(SIBLING, doneTask(14), edit);
      const dir = r.checkout(id, { history: records }, edit);
      return { ...r, dir, id };
    };
    await withGitErrors(unreadableContender, () => offersStage(review, role), oldGit);
  }

  const readable = basePathRepo('main');
  const checked = { code: 129, checked: [] as string[] } as const;
  await withGitErrors([], () => refusal(readable, readable.dir, SAME, pathReason, pathWait), checked);
  expect.soft(checked.checked).not.toContain(candidateRef);
  expect.soft(checked.checked).not.toContain(contenderRef);

  const missing = absent();
  g(missing.fx.repo, 'branch', '-m', 'not-main');
  await withGitErrors([], () => refusal(missing, missing.dir, SAME, 'base ref main does not exist'), oldGit);
  const tag = absent('release');
  g(tag.fx.repo, 'tag', 'release');
  await withGitErrors([], () => refusal(tag, tag.dir, SAME, tagBase('release')), oldGit);
}, TIMEOUT);
