import { realpathSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { git } from '../../src/io/git';
import * as locks from '../../src/io/lock';
import {
  CONTRACT, CONTRACTS, FIRST, LIMIT, MODULE, RETRIES, SAME, SECOND, SIBLING, TIMEOUT,
  advanceMember, approved, feature, featurePath, limitEdit, memberRepo, scenario, settings,
} from './member-overlap-fixture';
import { commit, config, delegate, entry, g, hook, invoke, next, noStage, read, replace, ticket, ticketPath, wait, write } from './next-waits-fixture';
import {
  CONTRACT as PROVIDER_ID, PROVIDER_CONTRACTS, finishedHistory, head, history, mergeEntries, plan, setState, start, wave,
} from './overlap-fixture';

const TEST_TIMEOUT = 60_000;
const OPT2 = featurePath('OPT-002');
const OPT3 = featurePath('OPT-003');
const OPT4 = featurePath('OPT-004');
const reader = (id: string, unit: string) => feature(id, [scenario(1, `it reads ${unit}`)], { links: [`reads: [${unit}]`] });
const writer = (id: string, unit: string, other = false) => feature(
  id, [scenario(1, `it writes ${unit}`), ...(other ? [scenario(2, 'a receipt appears')] : [])], { links: [`writes: [${unit}]`] },
);

const running = { status: 'in_progress', stage: 'tester', history: approved(FIRST) } as const;
const task = (unit: string) => ({ touches: [unit] });
const ready = (id: string, changed?: string[]) => ({ history: approved(id), ...(changed ? { changed } : {}) });

type MemberRepo = ReturnType<typeof memberRepo>;
async function listing(r: MemberRepo, ...ids: string[]) {
  const { out, result } = await plan(r.fx.repo, ...ids);
  expect(out.code, out.stderr).toBe(0);
  return result;
}
type Plan = Awaited<ReturnType<typeof listing>>;
function startable(result: Plan, id: string, other = FIRST) {
  expect.soft(result.now.find((row) => row.id === id), id).toBeDefined();
  expect.soft(result.now.find((row) => row.id === id)?.after.map((row) => row.id) ?? [], id).not.toContain(other);
}
function held(result: Plan, id: string) {
  const reason = result.later.find((row) => row.id === id)?.after.find((row) => row.id === FIRST)?.reason;
  expect.soft(reason, id + ' waits for ' + FIRST).toBeTypeOf('string');
  return reason ?? '';
}
async function overlapWait(r: MemberRepo, id: string, dir: string, reason?: string) {
  const out = await next(r.fx.repo, id);
  const result = entry(out);
  const diagnostic = result.blockers?.map((b) => b.text).join('\n') ?? result.action;
  expect.soft(out.code, diagnostic).toBe(1);
  if (out.code === 1) {
    expect.soft(result, diagnostic).toMatchObject({ ticket: id, action: 'waiting', reason: { kind: 'overlap', tickets: [FIRST] } });
    if (reason) expect.soft(result.blockers?.map((b) => b.text).join('\n')).toContain(reason);
  }
  expect.soft(ticket(dir, id)).toMatchObject({ status: 'open', stage: null });
}

function runningMember(tickets: Parameters<typeof memberRepo>[0], options: {
  setup?: Parameters<typeof memberRepo>[1];
  touches?: string[];
  changed?: string[];
  content?: string | null;
} = {}) {
  const touches = options.touches ?? [CONTRACT];
  const r = memberRepo({ [FIRST]: { touches }, ...tickets }, options.setup);
  const older = r.checkout(FIRST);
  if (options.content === null) {
    unlinkSync(join(older, CONTRACTS));
  } else {
    write(older, CONTRACTS, options.content ?? limitEdit);
  }
  const tip = setState(older, FIRST, { ...running, touches, changed: options.changed ?? [LIMIT] }, CONTRACTS);
  return { ...r, older, tip };
}

it('PIP-031/S1 Sibling members do not hold up a start', async () => {
  for (const command of ['start', 'next', 'hook']) {
    const r = runningMember({ [SIBLING]: task('OPT-002') });
    const younger = r.checkout(SIBLING);
    const before = ticket(r.older, FIRST);
    if (command === 'start') {
      startable(await listing(r, FIRST, SIBLING), SIBLING);
      expect.soft((await wave(r.fx.repo)).result).toContainEqual(expect.objectContaining({ ticket: SIBLING, action: 'delegate', role: 'implementer' }));
      const out = await start(younger, SIBLING, 'implementer');
      expect.soft(out.code, out.stderr).toBe(0);
    } else if (command === 'next') {
      const out = await next(r.fx.repo, SIBLING);
      expect.soft(out.code, out.stderr || entry(out).blockers?.map((b) => b.text).join('\n')).toBe(0);
      if (out.code === 0) delegate(out, SIBLING, 'implementer');
    } else {
      const result = await hook(r.fx, SIBLING);
      expect.soft(result.decision, result.reason).toBe('allow');
      expect.soft(result.prompt ?? '').toContain('role: implementer');
    }
    expect.soft(ticket(younger, SIBLING)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(ticket(r.older, FIRST)).toEqual(before);
    expect(head(r.older)).toBe(r.tip);
  }
}, TEST_TIMEOUT);

it("PIP-031/S2 A feature's use of the changed member does not hold up a start", async () => {
  const cases = [
    { command: 'start' }, { command: 'next' }, { command: 'hook' },
    { command: 'start', setup: (base: string) => { write(base, OPT3, reader('OPT-003', CONTRACT)); } },
    { command: 'start', content: settings(undefined, 'Options for a queued request.'), changed: [CONTRACT] },
  ];
  for (const { command, setup, content, changed } of cases) {
    const r = runningMember({ [SAME]: task('OPT-003') }, { setup, content, changed });
    const dir = r.checkout(SAME);
    startable(await listing(r, FIRST, SAME), SAME);
    expect.soft((await wave(r.fx.repo)).result).toContainEqual(expect.objectContaining({ ticket: SAME, action: 'delegate', role: 'implementer' }));
    if (command === 'hook') {
      const hooked = await hook(r.fx, SAME);
      expect.soft(hooked.decision, hooked.reason).toBe('allow');
      expect.soft(hooked.prompt ?? '').toContain('role: implementer');
    } else {
      const out = await (command === 'start' ? start(dir, SAME, 'implementer') : next(r.fx.repo, SAME));
      expect.soft(out.code, out.stderr || out.stdout).toBe(0);
      if (command === 'next' && out.code === 0) delegate(out, SAME, 'implementer');
    }
    expect.soft(ticket(dir, SAME)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    expect(ticket(r.older, FIRST)).toMatchObject({ status: 'in_progress', stage: 'tester' });
  }

  const declared = runningMember({ [SAME]: { touches: ['OPT-003', LIMIT] } });
  const dir = declared.checkout(SAME);
  const reason = 'both change ' + LIMIT;
  expect.soft(held(await listing(declared, FIRST, SAME), SAME)).toBe(reason);
  const refused = await start(dir, SAME, 'implementer');
  expect.soft(refused.code, refused.stderr).toBe(1);
  expect.soft(refused.stderr).toContain(FIRST);
  expect.soft(refused.stderr).toContain(reason);
  await overlapWait(declared, SAME, dir, reason);
  noStage(dir, SAME);
}, TEST_TIMEOUT);

it("PIP-031/S2 A feature's use of the changed member does not hold up a start when the ticket tip moves before admission", async () => {
  const r = runningMember({ [SIBLING]: task('OPT-002') });
  const dir = r.checkout(SIBLING);
  const repoLock = join(realpathSync(r.fx.repo), '.git/spec/start.lock');
  const originalWait = locks.waitForLock;
  let updatedTip: string | undefined;
  const admission = vi.spyOn(locks, 'waitForLock').mockImplementation((path, ms) => {
    if (path === repoLock && updatedTip === undefined) {
      // The first overlap check saw a limit edit; the recheck must see this timeout edit.
      write(r.older, CONTRACTS, settings().replace('The value of timeout.', 'The maximum wait.'));
      updatedTip = commit(r.older, 'Change the edited member to timeout', CONTRACTS);
    }
    return originalWait(path, ms);
  });
  try {
    const out = await next(r.fx.repo, SIBLING);
    expect(updatedTip).toBeDefined();
    expect(updatedTip).not.toBe(r.tip);
    expect.soft(out.code, out.stderr || out.stdout).toBe(0);
    if (out.code === 0) delegate(out, SIBLING, 'implementer');
    expect.soft(ticket(dir, SIBLING)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
  } finally {
    admission.mockRestore();
  }
}, TEST_TIMEOUT);

const readLimit = `it reads ${LIMIT}`;
const readTimeout = `it reads ${TIMEOUT}`;
const numbered = (cases: string[], r1 = 'Limit requests.', r2 = 'Time requests.', extraRules: string[] = []) =>
  feature('OPT-003', cases, { rules: ['- R1: ' + r1, '- R2: ' + r2, ...extraRules] });
const firstReads = scenario(1, readLimit + ' (R1)');
const secondReads = scenario(2, readTimeout + ' (R2)');
const readingBoth = (r2?: string) => numbered([firstReads, secondReads], undefined, r2);

it('PIP-031/S3 Numbered scope does not turn a contract cite into a direct overlap', async () => {
  const proposal = 'PROP-902';
  const cases = [
    { delta: numbered([firstReads, scenario(2, readTimeout + ' before retrying (R2)')], undefined, 'Time retries.'), claims: ['OPT-003/S1'] },
    { delta: numbered([scenario(1, readLimit + ' before timing (R1)'), secondReads]), claims: ['OPT-003/S2'] },
    { delta: numbered([firstReads, secondReads, scenario(3, 'it yields a result (R1)')], 'Cap requests.') },
    { delta: numbered([firstReads, secondReads], undefined, `Check ${LIMIT} before timing.`) },
    {},
  ];
  for (const { delta, claims } of cases) {
    const r = runningMember({ [proposal]: task('OPT-003') }, { setup: (base) => { write(base, OPT3, readingBoth()); } });
    const dir = r.checkout(proposal, delta ? ready(proposal, claims) : undefined, delta ? { [OPT3]: delta } : {});
    startable(await listing(r, FIRST, proposal), proposal);
    const stage = delta ? 'tester' : 'spec-writer';
    const out = await next(r.fx.repo, proposal);
    expect.soft(out.code, out.stderr || out.stdout).toBe(0);
    if (out.code === 0) delegate(out, proposal, stage);
    expect.soft(ticket(dir, proposal)).toMatchObject({ status: 'in_progress', stage });
  }
}, TEST_TIMEOUT);

it('PIP-031/S3 Numbered scope does not turn a contract cite into a direct overlap when a scenario gains a read', async () => {
  const limitMax = LIMIT + 'Max';
  for (const [existingRead, before, after] of [
    [false, 'it produces a result', readLimit],
    [true, 'it produces a result', readLimit],
    [true, `it reads ${limitMax}`, `it reads ${limitMax}, then reads ${LIMIT}`],
  ] as const) {
    const first = existingRead ? firstReads : scenario(1, 'it caps the request (R1)');
    const r = runningMember({ [SECOND]: task('OPT-003') }, {
      setup: (base) => {
        write(base, CONTRACTS, settings([LIMIT, TIMEOUT, limitMax]));
        write(base, OPT3, numbered([first, scenario(2, before + ' (R2)')]));
      },
      content: settings([LIMIT, TIMEOUT, limitMax]).replace('The value of limit.', 'The upper bound.'),
    });
    r.checkout(SECOND, ready(SECOND, ['OPT-003/S2']), {
      [OPT3]: numbered([first, scenario(2, after + ' (R2)')]),
    });

    startable(await listing(r, FIRST, SECOND), SECOND);
    const out = await next(r.fx.repo, SECOND);
    expect.soft(out.code, out.stderr || out.stdout).toBe(0);
    if (out.code === 0) delegate(out, SECOND, 'tester');
  }
}, TEST_TIMEOUT);

it('PIP-031/S4 Independent member additions do not hold up work', async () => {
  const wholeUser = 'TASK-903';
  const setup = (base: string) => {
    write(base, CONTRACTS, settings([RETRIES]));
    write(base, featurePath('OPT-001'), writer('OPT-001', CONTRACT));
    write(base, OPT2, reader('OPT-002', RETRIES));
    write(base, OPT3, reader('OPT-003', CONTRACT));
  };
  for (const [member, command] of [[TIMEOUT, 'start'], [TIMEOUT, 'next'], [LIMIT, 'start'], [LIMIT, 'next']] as const) {
    const r = memberRepo({
      [FIRST]: task(CONTRACT), [SECOND]: task(CONTRACT), [SIBLING]: task('OPT-002'), [wholeUser]: task('OPT-003'),
    }, setup);
    const older = r.checkout(FIRST, ready(FIRST, [LIMIT, 'OPT-001']), { [CONTRACTS]: settings([RETRIES, LIMIT]) });
    const younger = r.checkout(SECOND, ready(SECOND, [member, 'OPT-001']), {
      [CONTRACTS]: settings([RETRIES, member]).replace(`The value of ${member.split('.').at(-1)}.`, 'The younger definition.'),
    });
    expect(read(younger, CONTRACTS)).toContain(`#### ${member}\nThe younger definition.`);
    const p = await listing(r, FIRST, SECOND);
    startable(p, FIRST, SECOND);
    startable(p, SECOND);
    const users = await listing(r, FIRST, wholeUser, SIBLING);
    startable(users, wholeUser);
    startable(users, SIBLING);

    setState(older, FIRST, { ...running, touches: [CONTRACT], changed: [LIMIT, 'OPT-001'] });
    const before = [head(older), head(younger), read(older, CONTRACTS), read(younger, CONTRACTS)];
    const out = command === 'start' ? await start(younger, SECOND, 'tester') : await next(r.fx.repo, SECOND);
    expect.soft(out.code, command === 'start' ? out.stderr : entry(out).blockers?.map((b) => b.text).join('\n')).toBe(0);
    if (command === 'next' && out.code === 0) delegate(out, SECOND, 'tester');
    expect.soft(ticket(younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'tester' });
    expect([head(older), head(younger), read(older, CONTRACTS), read(younger, CONTRACTS)]).toEqual(before);
  }
}, TEST_TIMEOUT);

it('PIP-031/S17 Recorded scope is compared with the configured remote-tracking base', async () => {
  const remoteRef = 'refs/remotes/origin/main';
  const description = 'Options for a recorded request.';
  function forkFromRemote(baseBranch: string) {
    const r = memberRepo({ [FIRST]: task(CONTRACT), [SECOND]: task(CONTRACT) }, (dir) => {
      config(dir, { baseBranch });
      write(dir, CONTRACTS, settings([RETRIES]));
      write(dir, featurePath('OPT-001'), writer('OPT-001', CONTRACT));
      write(dir, OPT2, reader('OPT-002', RETRIES));
      write(dir, OPT3, reader('OPT-003', CONTRACT));
    });
    g(r.fx.repo, 'switch', '--detach');
    write(r.fx.repo, CONTRACTS, settings([RETRIES], description));
    const remoteTip = commit(r.fx.repo, 'Clarify the contract before adding either member', CONTRACTS);
    g(r.fx.repo, 'update-ref', remoteRef, remoteTip);
    const older = r.checkout(FIRST, ready(FIRST, [LIMIT, 'OPT-001']), { [CONTRACTS]: settings([RETRIES, LIMIT], description) });
    const younger = r.checkout(SECOND, ready(SECOND, [TIMEOUT, 'OPT-001']), { [CONTRACTS]: settings([RETRIES, TIMEOUT], description) });
    g(r.fx.repo, 'switch', 'main');
    return { ...r, older, younger };
  }

  for (const base of ['origin/main', remoteRef]) {
    for (const request of ['start', 'next']) {
      const r = forkFromRemote(base);
      const p = await listing(r, FIRST, SECOND);
      startable(p, FIRST, SECOND);
      startable(p, SECOND, FIRST);

      setState(r.older, FIRST, { ...running, touches: [CONTRACT], changed: [LIMIT, 'OPT-001'] });
      const out = request === 'start' ? await start(r.younger, SECOND, 'tester') : await next(r.fx.repo, SECOND);
      expect.soft(out.code, out.stderr || out.stdout).toBe(0);
      if (request === 'next') expect.soft(entry(out)).toMatchObject({ ticket: SECOND, action: 'delegate', role: 'tester' });
      expect.soft(ticket(r.younger, SECOND)).toMatchObject({ status: 'in_progress', stage: 'tester' });
    }
  }

  const local = forkFromRemote('main');
  const p = await listing(local, FIRST, SECOND);
  startable(p, FIRST, SECOND);
  expect.soft(held(p, SECOND)).toBe('both change ' + CONTRACT);
}, TEST_TIMEOUT);

it('PIP-031/S4 Independent member additions do not hold up work on invariants and screens', async () => {
  const wholeInv = 'INV-007';
  const wholeScreen = 'UI-007';
  const siblingInv = 'INV-008';
  const siblingScreen = 'UI-008';
  const users = [['TASK-907', wholeInv], ['TASK-908', wholeScreen], ['TASK-909', siblingInv], ['TASK-910', siblingScreen]] as const;
  const r = runningMember(Object.fromEntries(users.map(([id, unit]) => [id, task(unit)])), {
    setup: (base) => {
      const file = 'spec/core/invariants.md';
      const invariant = (id: string, unit: string) => `\n\n### ${id}: Settings remain consistent\nApplies to: ${unit}\nThe settings remain consistent.\n`;
      write(base, file, read(base, file) + invariant(wholeInv, CONTRACT) + invariant(siblingInv, TIMEOUT));
      for (const [id, unit] of [[wholeScreen, CONTRACT], [siblingScreen, TIMEOUT]] as const) {
        write(base, `spec/ui/${id}-settings.md`, `---\nid: ${id}\ntitle: Settings\nstatus: active\nshows: [${unit}]\n---\n## Layout\nA settings panel.\n\n## States\n- Ready: the settings are visible.\n`);
      }
    },
    content: settings([LIMIT, TIMEOUT, RETRIES]),
    changed: [RETRIES],
  });
  const p = await listing(r, FIRST, ...users.map(([id]) => id));
  for (const [id] of users) startable(p, id);
}, TEST_TIMEOUT);

it('PIP-031/S5 Two proposals in one feature compare their numbered edits', async () => {
  const thirdRule = '- R3: Retry after a delay.';
  const editS2 = scenario(2, readTimeout + ' and retries (R2, R3)');
  const cases = [
    { delta: numbered([firstReads, editS2], undefined, undefined, [thirdRule]) },
    { delta: numbered([firstReads, secondReads, scenario(3, 'a retry runs (R3)')], undefined, undefined, [thirdRule]) },
    { delta: numbered([firstReads, scenario(2, readTimeout + ' and retries (R2)')], 'Keep the limit.'), reason: 'OPT-003/R1' },
    { delta: undefined },
  ];
  for (const { delta, reason } of cases) {
    const r = memberRepo({ [FIRST]: task('OPT-003'), [SECOND]: task('OPT-003') }, (base) => { write(base, OPT3, readingBoth()); });
    const older = r.checkout(FIRST, ready(FIRST, ['OPT-003/S3', 'OPT-003/R1']), {
      [OPT3]: numbered([firstReads, secondReads, scenario(3, 'the request is capped (R1)')], 'Cap the requests.'),
    });
    const younger = r.checkout(SECOND, delta ? ready(SECOND) : undefined, delta ? { [OPT3]: delta } : {});
    const p = await listing(r, FIRST, SECOND);
    startable(p, FIRST, SECOND);
    if (reason) expect.soft(held(p, SECOND)).toContain(reason);
    else startable(p, SECOND);

    setState(older, FIRST, { ...running, touches: ['OPT-003'], changed: ['OPT-003/S3', 'OPT-003/R1'] });
    if (delta) {
      if (reason) await overlapWait(r, SECOND, younger, reason);
      else {
        const out = await next(r.fx.repo, SECOND);
        expect.soft(out.code, out.stderr || entry(out).blockers?.map((b) => b.text).join('\n')).toBe(0);
        if (out.code === 0) delegate(out, SECOND, 'tester');
      }
    } else {
      delegate(await next(r.fx.repo, SECOND), SECOND, 'spec-writer');
    }
  }
}, TEST_TIMEOUT);

it('PIP-031/S6 Unreadable recorded spec scope falls back to whole units', async () => {
  const removeSpecBlob = (repo: string, dir: string, path: string) => {
    const tip = head(dir);
    const blob = g(dir, 'rev-parse', 'HEAD:' + path);
    unlinkSync(join(repo, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    expect(git(dir, ['cat-file', '-p', blob]).code).not.toBe(0);
    const base = g(dir, 'merge-base', 'main', tip);
    expect(g(dir, 'diff-tree', '-r', '--name-only', '--no-commit-id', base, tip).split('\n')).toContain(path);
  };
  const unreadable = runningMember({ [SIBLING]: task('OPT-002'), [SECOND]: task(CONTRACT) }, { touches: [LIMIT] });
  unreadable.checkout(SIBLING);
  removeSpecBlob(unreadable.fx.repo, unreadable.older, CONTRACTS);
  startable(await listing(unreadable, FIRST, SIBLING), SIBLING);

  unreadable.checkout(SECOND, ready(SECOND, [CONTRACT]), {
    [CONTRACTS]: settings(undefined, 'Options for a queued request.'),
  });
  expect.soft(held(await listing(unreadable, FIRST, SECOND), SECOND)).toBe('both change ' + CONTRACT);

  const proposal = 'PROP-902';
  const r = runningMember({ [proposal]: task('OPT-003') }, { setup: (base) => { write(base, OPT3, readingBoth()); } });
  const younger = r.checkout(proposal, ready(proposal, ['OPT-003/S1']), {
    [OPT3]: numbered([firstReads, scenario(2, readTimeout + ' before retrying (R2)')], undefined, 'Time retries.'),
  });
  removeSpecBlob(r.fx.repo, younger, OPT3);
  startable(await listing(r, FIRST, proposal), proposal);
  write(r.older, OPT3, numbered([scenario(1, readLimit + ' before timing (R1)'), secondReads]));
  commit(r.older, 'Edit a numbered unit in the feature with unreadable scope', OPT3);
  expect.soft(held(await listing(r, FIRST, proposal), proposal)).toBe('both change OPT-003');
}, TEST_TIMEOUT);

it('PIP-031/S7 Disjoint numbers do not separate feature-wide edits', async () => {
  const file = 'spec/modules/settings/features/SET-001-enable-providers.md';
  const one = scenario(1, 'a setting is stored');
  const spec = (n: number, invariant: string) => feature('SET-001', [one, scenario(n, 'a setting is read')], {
    module: 'settings', links: [`invariants: [${invariant}]`],
  });
  const r = memberRepo({ [FIRST]: task('SET-001'), [SECOND]: task('SET-001') }, (base) => {
    write(base, file, feature('SET-001', [one], { module: 'settings' }));
  });
  const older = r.checkout(FIRST, ready(FIRST, ['SET-001/S2']), { [file]: spec(2, 'INV-001') });
  const younger = r.checkout(SECOND, ready(SECOND, ['SET-001/S3']), { [file]: spec(3, 'INV-002') });
  const why = held(await listing(r, FIRST, SECOND), SECOND);
  expect.soft(why).toContain('SET-001');
  expect.soft(why).not.toContain('numbers would collide');
  setState(older, FIRST, { ...running, touches: ['SET-001'], changed: ['SET-001/S2'] });
  await overlapWait(r, SECOND, younger);
}, TEST_TIMEOUT);

it('PIP-031/S15 A direct spec unit match takes precedence over a shared path', async () => {
  const path = 'src/app.ts';
  const r = memberRepo({ [FIRST]: task(PROVIDER_ID), [SAME]: task(PROVIDER_ID) }, (dir) => {
    config(dir, { codeGlobs: ['src/**'] });
    write(dir, path, 'export const original = 0;\n');
  });
  r.checkout(FIRST, {
    ...running, stage: 'implementer', history: history('PROP-201', 'spec-writer', 'spec-review', 'tester'),
  }, {
    [PROVIDER_CONTRACTS]: read(r.fx.repo, PROVIDER_CONTRACTS).replace('Names one fake provider.', 'Identifies one fake provider.'),
    [path]: 'export const first = 1;\n',
  });
  const younger = r.checkout(SAME, {
    history: history(SAME, 'implementer', 'reviewer').map((record) => ({
      ...record, verdict: record.role === 'reviewer' ? 'changes' : null,
    })),
  }, { [path]: 'export const second = 2;\n' });

  const reason = 'both change ' + PROVIDER_ID;
  expect((await listing(r, FIRST, SAME)).later.find(({ id }) => id === SAME)).toMatchObject({
    wave: 2, after: [{ id: FIRST, reason }],
  });
  const direct = await start(younger, SAME, 'implementer');
  expect(direct.code, direct.stderr).toBe(1);
  expect(direct.stderr).toContain(reason);
  await overlapWait(r, SAME, younger, reason);
}, TEST_TIMEOUT);

it('PIP-031/S16 A shared path holds a stage until the done ticket merges', async () => {
  const path = 'src/app.ts';
  const r = memberRepo({ [SIBLING]: task('OPT-002'), [SAME]: task('OPT-003') }, (dir) => {
    config(dir, { codeGlobs: ['src/**'] });
    write(dir, path, 'export const original = 0;\n');
  });
  const earlier = r.checkout(SIBLING, {
    history: history('PROP-201', 'implementer', 'reviewer').map((record) => ({
      ...record, verdict: record.role === 'reviewer' ? 'changes' : null,
    })),
  }, { [path]: 'export const first = 1;\n' });
  r.checkout(SAME, { status: 'done', history: history(SAME, 'implementer', 'reviewer') }, {
    [path]: 'export const second = 2;\n',
  });

  const reason = 'TASK-902 is done; merge ticket/TASK-902 first';
  const note = 'TASK-901 waits on TASK-902; TASK-902 may merge first';
  const result = await listing(r, SIBLING, SAME);
  expect(result.later.find(({ id }) => id === SIBLING)).toMatchObject({ wave: 2, after: [{ id: SAME, reason }] });
  expect([...result.running, ...result.now, ...result.later, ...result.blocked].map(({ id }) => id)).not.toContain(SAME);
  expect(result.mergeNotes).toContainEqual({ id: SAME, reason: note });
  const text = await invoke(r.fx.repo, ['plan', SIBLING, SAME]);
  expect(text.code, text.stderr).toBe(0);
  const sections = text.stdout.split(/^## /m);
  expect(sections.find((section) => section.startsWith('Later'))).toMatch(/^- TASK-901 .*wave 2/m);
  expect(sections.find((section) => section.startsWith('Later'))).toContain('after TASK-902: ' + reason);
  expect(sections.find((section) => section.startsWith('Merge order'))?.split('\n')).toContain('- ' + note);

  const direct = await start(earlier, SIBLING, 'implementer');
  expect(direct.code, direct.stderr).toBe(1);
  expect(direct.stderr).toContain(reason);
  const waiting = wait(await next(r.fx.repo, SIBLING), SIBLING, 'overlap');
  expect(waiting.reason?.tickets).toEqual([SAME]);
  expect(waiting.blockers?.map(({ text }) => text).join('\n')).toContain(reason);
}, TEST_TIMEOUT);

it('PIP-031/S7 Disjoint numbers do not separate feature-wide edits — out-of-scope text', async () => {
  const r = memberRepo({ [FIRST]: task('OPT-003'), [SECOND]: task('OPT-003') }, (base) => {
    write(base, OPT3, readingBoth());
  });
  r.checkout(FIRST, ready(FIRST, ['OPT-003', 'OPT-003/S1']), {
    [OPT3]: numbered([scenario(1, readLimit + ' on entry (R1)'), secondReads])
      .replace('## Out of scope\nNone', '## Out of scope\n- Applying defaults across requests'),
  });
  r.checkout(SECOND, ready(SECOND, ['OPT-003/S2']), {
    [OPT3]: numbered([firstReads, scenario(2, readTimeout + ' before each retry (R2)')]),
  });

  const p = await listing(r, FIRST, SECOND);
  expect(p.later.find((row) => row.id === SECOND)?.after ?? []).toContainEqual({
    id: FIRST, reason: expect.stringContaining('OPT-003') as unknown,
  });
}, TEST_TIMEOUT);

it('PIP-031/S8 A writer added to scope is not an edit to its unrelated scenario', async () => {
  const id = 'TASK-904';
  const forScenario = (n: number, whole: boolean) => runningMember({ [id]: task('OPT-004/S' + String(n)) }, {
    changed: [LIMIT, 'OPT-004'],
    setup: (base) => {
      write(base, OPT4, whole
        ? feature('OPT-004', [scenario(1, 'a request ends'), scenario(2, 'a receipt appears')], { links: [`writes: [${CONTRACT}]`] })
        : writer('OPT-004', LIMIT, true));
    },
  });
  startable(await listing(forScenario(2, false), FIRST, id), id);
  startable(await listing(forScenario(1, false), FIRST, id), id);
  startable(await listing(forScenario(2, true), FIRST, id), id);
}, TEST_TIMEOUT);

it('PIP-031/S9 A sibling user can merge before the member change lands', async () => {
  const r = runningMember({ [SIBLING]: task('OPT-002') });
  const source = 'src/sibling.ts';
  const dir = r.checkout(SIBLING, { status: 'done', history: history(SIBLING, 'implementer', 'reviewer') }, { [source]: 'export const sibling = true;\n' });
  const siblingTip = head(dir);
  const landed = await invoke(r.fx.repo, ['merge', SIBLING, '--format', 'json']);
  expect.soft(landed.code, landed.stderr || landed.stdout).toBe(0);
  expect.soft(mergeEntries(landed)).toMatchObject([{ ticket: SIBLING, ok: true }]);
  expect.soft(git(r.fx.repo, ['merge-base', '--is-ancestor', siblingTip, 'HEAD']).code).toBe(0);
  expect(git(r.fx.repo, ['merge-base', '--is-ancestor', r.tip, 'HEAD']).code).toBe(1);

  const adjacent = settings(undefined, undefined, '\n');
  const p = memberRepo({ [FIRST]: task(LIMIT), [SECOND]: task(TIMEOUT) }, (base) => { write(base, CONTRACTS, adjacent); });
  p.checkout(FIRST, { status: 'done', history: finishedHistory(FIRST), changed: [LIMIT] }, {
    [CONTRACTS]: adjacent.replace('The value of limit.', 'The upper bound.'),
  });
  p.checkout(SECOND, { status: 'done', history: finishedHistory(SECOND), changed: [TIMEOUT] }, {
    [CONTRACTS]: adjacent.replace('#### ' + TIMEOUT + '\nThe value of timeout.', '####  ' + TIMEOUT + '\nThe maximum wait.'),
  });
  const first = await invoke(p.fx.repo, ['merge', FIRST, '--format', 'json']);
  expect(first.code, first.stderr || first.stdout).toBe(0);
  const before = head(p.fx.repo);
  const refused = await invoke(p.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect(refused.code).toBe(1);
  const [result] = mergeEntries(refused);
  expect(result).toMatchObject({ ticket: SECOND, ok: false });
  expect(result?.error).toMatch(/conflict/i);
  expect(result?.error).toContain(CONTRACTS);
  expect(result?.error).not.toContain('merge ' + FIRST + ' first');
  expect(head(p.fx.repo)).toBe(before);
}, TEST_TIMEOUT);

it('PIP-031/S10 Recording a member change does not add a sibling writer', async () => {
  const id = 'TASK-905';
  const r = memberRepo({ [FIRST]: task(LIMIT), [id]: task('OPT-005') }, (base) => {
    write(base, OPT4, writer('OPT-004', LIMIT));
    write(base, featurePath('OPT-005'), writer('OPT-005', TIMEOUT));
  });
  const dir = r.checkout(FIRST, { status: 'in_progress', stage: 'spec-writer' });
  write(dir, CONTRACTS, limitEdit);
  const out = await advanceMember(dir, FIRST, LIMIT, 'OPT-004/S1');
  expect(out.code, out.stderr || out.stdout).toBe(0);
  const changed = ticket(dir, FIRST)?.changed ?? [];
  expect.soft(changed).toContain('OPT-004');
  expect.soft(changed).not.toContain('OPT-005');
  expect.soft(out.stdout.split('\n').filter((line) => line.startsWith('scope:'))).toEqual(['scope: added OPT-004 to changed']);
  // Finish the read-only review in the fixture, so the file-changing stages are being compared.
  setState(dir, FIRST, { touches: [LIMIT], history: approved(FIRST), changed });
  startable(await listing(r, FIRST, id), id);
  setState(dir, FIRST, { touches: [LIMIT], history: approved(FIRST), changed: [...changed, CONTRACT] });
  startable(await listing(r, FIRST, id), id);
}, TEST_TIMEOUT);

it('PIP-031/S11 Unrecorded sibling declarations name the same whole contract', async () => {
  const r = memberRepo({ [FIRST]: task(LIMIT), [SECOND]: task(TIMEOUT) });
  const older = r.checkout(FIRST);
  const younger = r.checkout(SECOND);
  const p = await listing(r, FIRST, SECOND);
  startable(p, FIRST, SECOND);
  const reason = 'both name ' + CONTRACT;
  expect.soft(held(p, SECOND)).toBe(reason);
  const out = await start(older, FIRST, 'spec-writer');
  expect(out.code, out.stderr).toBe(0);
  await overlapWait(r, SECOND, younger, reason);
}, TEST_TIMEOUT);

it('PIP-031/S12 An unmapped module edit covers every feature in that module', async () => {
  const r = memberRepo({ [FIRST]: task('OPT-001'), [SIBLING]: task('OPT-002'), [SAME]: task('ORD-001') });
  const dir = r.checkout(FIRST);
  replace(dir, MODULE, 'Fixture module.', 'Fixture settings module.');
  setState(dir, FIRST, { touches: ['OPT-001'], history: approved(FIRST) }, MODULE);
  const p = await listing(r, FIRST, SIBLING, SAME);
  expect.soft(held(p, SIBLING)).toContain('OPT-002');
  startable(p, SAME);
}, TEST_TIMEOUT);

it('PIP-031/S13 A new use of an unmerged member still needs to pass lint', async () => {
  const r = memberRepo({ [FIRST]: task(CONTRACT), [SECOND]: task('OPT-002') }, (base) => {
    write(base, CONTRACTS, settings([TIMEOUT]));
    write(base, OPT3, feature('OPT-003', [scenario(1, 'a request starts')]));
  });
  const older = r.checkout(FIRST, ready(FIRST, [LIMIT]), { [CONTRACTS]: settings() });
  const younger = r.checkout(SECOND, ready(SECOND, ['OPT-002/S1']), {
    [OPT2]: feature('OPT-002', [scenario(1, `it reads ${TIMEOUT}\nAnd it reads ${LIMIT}`)], { links: [`reads: [${TIMEOUT}]`] }),
  });
  const p = await listing(r, FIRST, SECOND);
  expect.soft(p.later.find((row) => row.id === SECOND)?.after.map((row) => row.id) ?? []).not.toContain(FIRST);
  const lint = await invoke(younger, ['lint', '--format', 'json']);
  expect(lint.code).toBe(1);
  const { findings } = JSON.parse(lint.stdout) as { findings: { rule: string; file: string; message: string }[] };
  expect(findings).toContainEqual(expect.objectContaining({
    rule: 'L004', file: OPT2.slice('spec/'.length), message: expect.stringContaining(LIMIT) as unknown,
  }));
  setState(younger, SECOND, { status: 'done', touches: ['OPT-002'], history: finishedHistory(SECOND), changed: ['OPT-002/S1'] });
  const before = head(r.fx.repo);
  const refused = await invoke(r.fx.repo, ['merge', SECOND, '--format', 'json']);
  expect(refused.code).toBe(1);
  expect.soft(mergeEntries(refused)).toMatchObject([{
    ticket: SECOND, ok: false, error: 'after merging ticket/PROP-903 the spec has lint errors; ticket/PROP-903 stays unmerged',
  }]);
  expect(head(r.fx.repo)).toBe(before);
  expect(git(r.fx.repo, ['merge-base', '--is-ancestor', head(older), 'HEAD']).code).toBe(1);
}, TEST_TIMEOUT);

it.each([
  { label: 'a shared test path', path: 'tests/app.test.ts', shared: true, waits: true },
  { label: 'a shared code path', path: 'src/app.ts', shared: true, waits: true },
  { label: 'an excluded generated path', path: 'src/generated/app.ts', shared: true, waits: false },
  { label: 'a path edited on one branch and mentioned in ticket prose', path: 'tests/app.test.ts', shared: false, waits: false },
])('PIP-031/S14 A shared committed code or test path holds a stage — $label', async ({ path, shared, waits }) => {
  const review = (id: string) => history(id, 'implementer', 'reviewer').map((record) => ({
    ...record, verdict: record.role === 'reviewer' ? 'changes' as const : null,
  }));
  for (const command of ['start', 'next']) {
    const r = memberRepo({ [SIBLING]: task('OPT-002'), [SAME]: task('OPT-003') }, (dir) => {
      config(dir, { codeGlobs: ['src/**'], testGlobs: ['tests/**'], generated: { globs: ['src/generated/**'] } });
      write(dir, path, 'export const original = 0;\n');
    });
    r.checkout(SIBLING, { status: 'in_progress', stage: 'implementer', history: review(SIBLING) }, { [path]: 'export const first = 1;\n' });
    const dir = r.checkout(SAME, { history: review(SAME) }, shared ? { [path]: 'export const second = 2;\n' } : {});
    if (!shared) {
      replace(dir, ticketPath(SAME), 'Ticket body.', `The work mentions ${path}.`);
      commit(dir, 'Mention the test path in the ticket', ticketPath(SAME));
    }

    const p = await listing(r, SIBLING, SAME);
    const out = await (command === 'start' ? start(dir, SAME, 'implementer') : next(r.fx.repo, SAME));
    if (waits) {
      const reason = 'both change ' + path;
      expect.soft(p.later.find(({ id }) => id === SAME)).toMatchObject({ wave: 2, after: [{ id: SIBLING, reason }] });
      expect.soft(out.code, `${command}: ${out.stderr || out.stdout}`).toBe(1);
      if (command === 'start') {
        expect.soft(out.stderr).toContain(SIBLING);
        expect.soft(out.stderr).toContain(reason);
      } else {
        const response = entry(out);
        expect.soft(response).toMatchObject({ action: 'waiting', reason: { kind: 'overlap', tickets: [SIBLING] } });
        expect.soft(response.blockers?.map(({ text }) => text).join('\n') ?? '').toContain(reason);
      }
      expect.soft(ticket(dir, SAME)).toMatchObject({ status: 'open', stage: null });
    } else {
      expect.soft(p.now.find(({ id }) => id === SAME)).toMatchObject({ wave: 1, after: [] });
      expect.soft(out.code, `${command}: ${out.stderr || out.stdout}`).toBe(0);
      if (command === 'next' && out.code === 0) delegate(out, SAME, 'implementer');
      expect.soft(ticket(dir, SAME)).toMatchObject({ status: 'in_progress', stage: 'implementer' });
    }
  }
}, TEST_TIMEOUT);
