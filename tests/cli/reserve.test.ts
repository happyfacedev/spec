import { existsSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import * as locks from '../../src/io/lock';
import { commit, g, invoke, read, ticket, ticketPath, treeState, write } from './next-waits-fixture';
import { finishedHistory, head, history, overlapTicket, setState, start } from './overlap-fixture';
import { barrier } from './start-barrier';
import { atHour } from './merge-order-fixture';
import {
  ALP, INVARIANTS, LEFT, RIGHT, TIMEOUT, alp, alphaFeature, group, renumberTrailers, revise, rule1, scene,
} from './sync-renumber-fixture';
import {
  FOURTH, THIRD, addFeature, addInvariant, branch, decision, decisionPath, installOldPin, issued,
  launch, lineOf, lint, oldCli, ownershipFixture, reservationProject, reserve, reserveCommand, sharedFiles, specFile,
} from './reservation-fixture';

function addScenario(dir: string, file: string, n: number, title: string) {
  revise(dir, file, (text) => text.replace('## Rules', scene(n, title) + '## Rules'));
}

function addNumbers(dir: string, feature: string, first: number, second: number, record: string) {
  addFeature(dir, feature, 'A higher widget');
  addScenario(dir, ALP, first, 'A higher scenario in the first feature');
  addScenario(dir, alp('ALP-002'), second, 'A higher scenario in the second feature');
  addInvariant(dir, 'INV-' + record, 'Widget constraint ' + record);
  write(dir, decisionPath('ADR-' + record), decision('ADR-' + record, 'Widget choice ' + record));
}

it('PIP-052/S1 Reserve in each numbered scope', async () => {
  const { fx, checkout } = reservationProject('reservation-scopes', (dir) => {
    revise(dir, ALP, (text) => text.replace('status: active', 'status: active\nretired: [S6]'));
    write(dir, alp('ALP-002'), alphaFeature('ALP-002', [scene(3, 'Other widget')])
      .replace('status: active', 'status: active\nretired: [S7]'));
    write(dir, alp('ALP-003'), alphaFeature('ALP-003', ['None'])
      .replace('status: active', 'status: removed\nretired: [S1]'));
    addInvariant(dir, 'INV-090', 'Base widget constraint');
    write(dir, decisionPath('ADR-090'), decision('ADR-090', 'Base widget choice'));
  });
  const owner = checkout(LEFT);
  const legacy = checkout(RIGHT);
  addNumbers(owner, 'ALP-004', 8, 9, '091');
  addNumbers(legacy, 'ALP-005', 11, 13, '093');
  commit(legacy, 'Commit higher numbers without a reservation');
  const snapshot = async () => ({
    refs: g(fx.repo, 'show-ref'),
    checkouts: [fx.repo, owner, legacy].map((dir) =>
      treeState(dir, g(dir, 'ls-files', '--cached', '--others', '--exclude-standard', '--', 'spec', 'tickets').split('\n'))),
    version: (JSON.parse((await invoke(owner, ['show', 'alpha', '--format', 'json'])).stdout) as { spec: string }).spec,
  });
  const before = await snapshot();
  expect(before.version).toMatch(/^spec@[0-9a-f]{8}$/);

  for (const [scope, id] of [
    ['alpha', 'ALP-006'], ['ALP-001', 'ALP-001/S12'], ['ALP-002', 'ALP-002/S14'], ['INV', 'INV-094'], ['ADR', 'ADR-094'],
  ] as const) {
    await reserve(owner, scope, id);
    expect(await snapshot()).toEqual(before);
  }
  const json = await invoke(owner, ['reserve', 'ALP-001', '--format', 'json']);
  expect(json.code, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout)).toBe('ALP-001/S13');
  expect(await snapshot()).toEqual(before);

  await reserve(owner, 'ALP-006', 'ALP-006/S1');
  expect(await snapshot()).toEqual(before);
}, TIMEOUT);

it('PIP-052/S2 Concurrent writers receive distinct IDs', async () => {
  for (const spelling of ['absolute', 'relative', 'symlink', 'case'] as const) {
    const { fx, location, checkout } = reservationProject('reservation-race-' + spelling);
    const first = checkout(LEFT);
    const second = checkout(RIGHT);
    const alias = join(location, 'alias');
    symlinkSync(second, alias, 'dir');
    const caseAlias = join(location, RIGHT.toLowerCase());
    if (spelling === 'case' && (!existsSync(caseAlias) || realpathSync(caseAlias) !== second)) continue;
    const roots = {
      absolute: join(second, 'spec'),
      relative: relative(location, join(second, 'spec')),
      symlink: join(alias, 'spec'),
      case: join(caseAlias, 'spec'),
    };
    const secondRoot = roots[spelling];

    // Both child processes start before awaiting either result.
    const commands = await Promise.all([
      launch(location, join(first, 'spec'), 'reserve', 'ALP-001'),
      launch(location, secondRoot, 'reserve', 'ALP-001'),
    ]);
    expect(commands.map(({ stdout }) => stdout).toSorted(), commands.map(({ stderr }) => stderr).join('\n'))
      .toEqual(['ALP-001/S5\n', 'ALP-001/S6\n']);
    for (const [dir, out] of [[first, commands[0]], [second, commands[1]]] as const) {
      expect(out.code, out.stderr).toBe(0);
      addScenario(dir, ALP, Number(out.stdout.match(/\/S(\d+)/)?.[1]), 'A concurrent widget');
      expect((await lint(dir)).reservations).toEqual([]);
    }
    await reserve(first, 'ALP-001', 'ALP-001/S7');

    const clone = join(location, 'clone');
    g(location, 'clone', '--no-local', fx.repo, clone);
    g(clone, 'checkout', '-b', branch(LEFT), 'origin/' + branch(LEFT));
    await reserve(clone, 'ALP-001', 'ALP-001/S5');
  }
}, TIMEOUT);

it("PIP-052/S3 Lint checks the defining branch's ownership", async () => {
  const { fx, location, owner, other, claims, author, authorAsOwner } = ownershipFixture();
  const expected = [
    { id: 'INV-090', file: INVARIANTS, heading: '### INV-090:', scope: 'INV' },
    { id: 'ADR-090', file: decisionPath('ADR-090'), heading: '---', scope: 'ADR' },
    { id: 'ALP-002', file: alp('ALP-002'), heading: '---', scope: 'alpha' },
    { id: 'ALP-002/S1', file: alp('ALP-002'), heading: '### S1:', scope: 'ALP-002' },
  ].map(({ id, file, heading, scope }) => ({
    rule: 'L042', severity: 'warning', file: specFile(file), line: lineOf(other, file, heading), id,
    message: `${id} has no live reservation for this ticket branch`,
    fix: `run spec reserve ${scope} and use the returned ID in the definition and its references`,
  }));
  const assertUnreserved = async () => {
    const out = await lint(other);
    expect(out.code, out.stdout).toBe(0);
    expect(out.reservations).toHaveLength(expected.length);
    for (const warning of expected) expect(out.reservations).toContainEqual(warning);
  };
  await assertUnreserved();
  await authorAsOwner();
  expect((await lint(owner)).reservations).toEqual([]);
  await assertUnreserved();
  expect((await lint(other, '--files', 'spec/core/glossary.md')).reservations).toEqual([]);

  commit(owner, 'Finish the reserved definitions');
  g(fx.repo, 'merge', '-q', '--no-ff', branch(LEFT));
  const compared = await lint(other, '--base', 'main');
  expect(compared.reservations).toHaveLength(expected.length);
  for (const warning of expected) expect(compared.reservations).toContainEqual(warning);
  expect(compared.findings.filter(({ rule }) => rule === 'L035').map(({ id }) => id).toSorted()).toEqual(claims.toSorted());

  const candidate = join(location, 'candidate');
  g(fx.repo, 'worktree', 'add', '--detach', candidate, branch(RIGHT));
  author(candidate, 'A candidate widget');
  expect((await lint(candidate)).reservations).toEqual([]);
  addFeature(fx.repo, 'ALP-003', 'An addition on the base');
  expect((await lint(fx.repo)).reservations).toEqual([]);
}, TIMEOUT);

it('PIP-052/S4 Close or drop releases ownership without making the number reusable', async () => {
  const { fx, checkout } = reservationProject('reservation-release');
  const landing = checkout(LEFT);
  const closing = checkout(RIGHT);
  const dropping = checkout(THIRD);
  const writer = checkout(FOURTH);
  await reserve(landing, 'ALP-001', 'ALP-001/S5');
  await reserve(closing, 'ALP-001', 'ALP-001/S6');
  await reserve(dropping, 'ALP-001', 'ALP-001/S7');
  setState(landing, LEFT, { status: 'done', touches: ['ALP-001'], history: finishedHistory(LEFT) });
  const original = read(dropping, ALP);
  addScenario(dropping, ALP, 7, 'A definition that will be dropped');
  const definition = read(dropping, ALP);
  commit(dropping, 'Commit the reserved definition');
  expect((await lint(dropping)).reservations).toEqual([]);

  const advice = async () => group((await invoke(writer, ['brief', 'spec-writer', FOURTH])).stdout, 'IDs in flight');
  expect(await advice()).toContain(`ALP-001/S5 (${LEFT})`);
  expect(await advice()).toContain(`ALP-001/S6 (${RIGHT})`);
  const beforeLanding = head(fx.repo);
  g(fx.repo, 'merge', '-q', '--no-ff', branch(LEFT));
  installOldPin(fx.repo);
  const closed = oldCli(fx.repo, 'ticket', 'close', RIGHT, '--superseded-by', FOURTH);
  expect(closed.code, closed.stderr || closed.stdout).toBe(0);
  expect(g(closing, 'branch', '--show-current')).toBe(branch(RIGHT));
  write(dropping, ALP, original);
  commit(dropping, 'Drop the committed definition');

  const released = await advice();
  expect(released).not.toMatch(/ALP-001\/S[567] \(PROP-/);
  write(dropping, ALP, definition);
  expect((await lint(dropping)).reservations).toMatchObject([{ id: 'ALP-001/S7' }]);
  await reserve(writer, 'ALP-001', 'ALP-001/S8');

  // Restore the live ticket states to check that the releases survive recovery of the branches.
  g(fx.repo, 'reset', '--hard', beforeLanding);
  for (const [dir, id, n] of [[landing, LEFT, 5], [closing, RIGHT, 6]] as const) {
    const state = { touches: ['ALP-001'] };
    if (read(dir, ticketPath(id)) !== overlapTicket(id, state)) setState(dir, id, state);
    addScenario(dir, ALP, n, 'A restored ticket uses the old number');
    expect((await lint(dir)).reservations).toMatchObject([{ id: `ALP-001/S${n}` }]);
  }
}, TIMEOUT);

it('PIP-052/S5 Silence and elapsed time do not release an active claim', async () => {
  const { fx, location, checkout } = reservationProject('reservation-active');
  const drafting = checkout(LEFT);
  const done = checkout(RIGHT);
  const writer = checkout(THIRD);
  const before = sharedFiles(fx.repo);
  await reserve(drafting, 'ALP-001', 'ALP-001/S5');
  await reserve(done, 'ALP-001', 'ALP-001/S6');
  const old = new Date('2001-01-01T00:00:00Z');
  for (const [file, contents] of sharedFiles(fx.repo)) {
    if (before.get(file) !== contents) utimesSync(file, old, old);
  }
  setState(done, RIGHT, { status: 'done', touches: ['ALP-001'], history: finishedHistory(RIGHT) });
  const later = { now: '2036-10-30T12:00:00.000Z' };
  const draftTip = head(drafting);
  g(fx.repo, 'worktree', 'remove', drafting);
  expect(g(fx.repo, 'rev-parse', branch(LEFT))).toBe(draftTip);
  await reserve(writer, 'ALP-001', 'ALP-001/S7', later);

  const refPath = resolve(fx.repo, g(fx.repo, 'rev-parse', '--git-path', 'refs/heads/' + branch(LEFT)));
  let finalId = 'ALP-001/S8';
  writeFileSync(refPath, '1'.repeat(draftTip.length) + '\n');
  try {
    const out = await reserveCommand(writer, 'ALP-001', later);
    if (out.code === 0) {
      issued(out, 'ALP-001/S8');
      finalId = 'ALP-001/S9';
    } else {
      expect(out).toMatchObject({ code: 1, stdout: '' });
      expect(out.stderr).toMatch(/^spec reserve: /);
    }
  } finally {
    writeFileSync(refPath, draftTip + '\n');
  }
  g(fx.repo, 'worktree', 'add', drafting, branch(LEFT));
  addScenario(drafting, ALP, 5, 'The drafting writer returns');
  expect((await lint(drafting)).reservations).toEqual([]);
  const advice = await invoke(writer, ['brief', 'spec-writer', THIRD], later);
  expect(group(advice.stdout, 'IDs in flight')).toContain(`ALP-001/S6 (${RIGHT})`);
  g(fx.repo, 'worktree', 'remove', '--force', drafting);
  g(fx.repo, 'branch', '-D', branch(LEFT));
  await reserve(writer, 'ALP-001', finalId, later);
  g(fx.repo, 'worktree', 'add', '-b', branch(LEFT), join(location, 'recreated'), draftTip);
  const recreated = join(location, 'recreated');
  addScenario(recreated, ALP, 5, 'A recreated branch tries its old number');
  expect((await lint(recreated)).reservations).toMatchObject([{ id: 'ALP-001/S5' }]);
}, TIMEOUT);

it('PIP-052/S6 A failed reservation returns no ID', async () => {
  const { fx, location, checkout } = reservationProject('reservation-refusal');
  const owner = checkout(LEFT);
  const writer = checkout(RIGHT);
  const detached = join(location, 'detached');
  g(fx.repo, 'worktree', 'add', '--detach', detached);
  const refused = (out: Awaited<ReturnType<typeof invoke>>, reason: RegExp) => {
    expect(out, out.stderr).toMatchObject({ code: 1, stdout: '' });
    expect(out.stderr).toMatch(/^spec reserve: /);
    expect(out.stderr.slice('spec reserve: '.length)).toMatch(reason);
  };
  for (const args of [[], ['alpha', 'extra']]) {
    const out = await invoke(writer, ['reserve', ...args]);
    expect(out).toMatchObject({ code: 2, stdout: '' });
    expect(out.stderr.split('\n')[0]).toBe('usage: spec reserve <scope>');
  }
  const before = sharedFiles(fx.repo);
  await reserve(owner, 'alpha', 'ALP-002');
  const state = [...sharedFiles(fx.repo)].filter(([file, contents]) => before.get(file) !== contents);
  expect(state.length).toBeGreaterThan(0);
  refused(await reserveCommand(writer, 'no-such-scope'), /no-such-scope/i);
  refused(await reserveCommand(fx.repo, 'alpha'), /ticket|proposal|main/i);
  refused(await reserveCommand(detached, 'alpha'), /detached|ticket|proposal/i);
  expect([...sharedFiles(fx.repo)].filter(([file, contents]) => before.get(file) !== contents)).toEqual(state);

  g(fx.repo, 'branch', '-m', 'main', 'saved-base');
  try {
    refused(await reserveCommand(writer, 'alpha'), /base|main/i);
    const report = await lint(writer);
    expect(report.reservations).toMatchObject([{ rule: 'L042', file: 'config.json', line: 1, id: null, severity: 'warning' }]);
    expect(report.reservations[0]?.message).toMatch(/base|main/i);
  } finally {
    g(fx.repo, 'branch', '-m', 'saved-base', 'main');
  }

  try {
    for (const [file] of state) writeFileSync(file, 'damaged reservation data\n');
    refused(await reserveCommand(writer, 'alpha'), /reserv|state|data/i);
    const report = await lint(writer);
    expect(report.reservations).toMatchObject([{ rule: 'L042', file: 'config.json', line: 1, id: null, severity: 'warning' }]);
    expect(report.reservations[0]?.message).toMatch(/reserv|state|data/i);
    for (const [file] of state) expect(readFileSync(file, 'utf8')).toBe('damaged reservation data\n');
  } finally {
    for (const [file, contents] of state) writeFileSync(file, Buffer.from(contents, 'base64'));
  }
  await reserve(writer, 'alpha', 'ALP-003');
}, TIMEOUT);

function fallbackFixture(overlap = false) {
  const { fx, checkout } = reservationProject('reservation-fallback');
  const legacy = checkout(RIGHT);
  const owner = checkout(LEFT);
  addFeature(legacy, 'ALP-002', 'The legacy widget');
  if (overlap) revise(legacy, ALP, (text) => text.replace(rule1, '- R1: The legacy rule edit.'));
  const touched = overlap ? ['ALP-001/R1', 'ALP-002'] : ['ALP-002'];
  const tip = setState(legacy, RIGHT, {
    touches: touched, changed: [...touched, 'ALP-002/S1'], history: history(RIGHT, 'spec-writer', 'spec-review'),
  }, alp('ALP-002'), ...(overlap ? [ALP] : []));
  if (overlap) {
    revise(owner, ALP, (text) => text.replace(rule1, '- R1: The competing rule edit.'));
    setState(owner, LEFT, {
      touches: ['ALP-001'], changed: ['ALP-001/R1'], history: history(LEFT, 'spec-writer', 'spec-review'),
    }, ALP);
  }
  const baseFile = alp('ALP-002', 'base');
  write(fx.repo, baseFile, alphaFeature('ALP-002', [scene(1, 'The base widget')]).replace('title: Fixture ALP-002', 'title: The base widget'));
  commit(fx.repo, 'Land a different legacy addition');
  return { fx, legacy, owner, tip };
}

it('PIP-052/S7 A pre-reservation pin can keep working', async () => {
  const { fx, legacy, owner } = fallbackFixture();
  installOldPin(legacy);
  const baseline = () => ({
    branch: g(legacy, 'branch', '--show-current'),
    tip: head(legacy),
    base: head(fx.repo),
    pin: readFileSync(join(legacy, '.spec/bin/spec.cjs'), 'base64'),
  });
  const before = baseline();
  const oldReserve = oldCli(legacy, '--root', join(legacy, 'spec'), 'reserve', 'alpha');
  expect(oldReserve).toMatchObject({ code: 2, stdout: '' });
  expect(oldReserve.stderr.split('\n')[0]).toBe('unknown command reserve');
  await reserve(owner, 'alpha', 'ALP-003');
  const oldLint = oldCli(legacy, '--root', join(legacy, 'spec'), 'lint', '--format', 'json');
  expect(oldLint.code, oldLint.stderr || oldLint.stdout).toBe(0);
  expect(oldLint.stdout).not.toContain('L042');

  await reserve(fx.repo, 'alpha', 'ALP-004', { root: join(legacy, 'spec') });
  expect(baseline()).toEqual(before);
  expect((await lint(legacy)).reservations.map(({ id }) => id)).toEqual(['ALP-002', 'ALP-002/S1']);
  const started = await start(legacy, RIGHT, 'tester');
  expect(started.code, started.stderr).toBe(0);
  expect(renumberTrailers(legacy)).toContain('Renumbered: ALP-002 -> ALP-005');
}, TIMEOUT);

it("PIP-052/S8 Fallback replacements avoid another writer's reservation", async () => {
  const upgraded = fallbackFixture();
  await reserve(upgraded.owner, 'alpha', 'ALP-003');
  const started = await start(upgraded.legacy, RIGHT, 'tester');
  expect(started.code, started.stderr).toBe(0);
  expect(renumberTrailers(upgraded.legacy)).toContain('Renumbered: ALP-002 -> ALP-004');
  const path = g(upgraded.legacy, 'ls-files', 'spec/modules/alpha/features/ALP-004-*.md');
  expect(read(upgraded.legacy, path)).toContain('### S1: The legacy widget');
  expect((await lint(upgraded.legacy)).reservations.filter(({ id }) => id?.startsWith('ALP-004'))).toEqual([]);

  const rollback = fallbackFixture(true);
  await reserve(rollback.owner, 'alpha', 'ALP-003');
  const admit = barrier();
  const ready = barrier();
  const original = locks.waitForLock;
  const lock = join(realpathSync(rollback.fx.repo), '.git/spec/start.lock');
  let paused = false;
  const spy = vi.spyOn(locks, 'waitForLock').mockImplementation(async (file, ms) => {
    if (file === lock && !paused) {
      paused = true;
      ready.resolve();
      await admit.promise;
    }
    return original(file, ms);
  });
  const contender = start(rollback.legacy, RIGHT, 'tester');
  try {
    expect(await Promise.race([ready.promise.then(() => 'admission'), contender.then((out) => out.stderr || out.stdout)])).toBe('admission');
    expect(renumberTrailers(rollback.legacy)).toContain('Renumbered: ALP-002 -> ALP-004');
    setState(rollback.owner, LEFT, {
      status: 'done', touches: ['ALP-001'], changed: ['ALP-001/R1'], history: atHour(LEFT, 14),
    });
    admit.resolve();
    const blocked = await contender;
    expect(blocked.code, blocked.stderr).toBe(1);
    expect(blocked.stderr).toContain(LEFT + ' is done; merge ticket/' + LEFT + ' first');
    expect(head(rollback.legacy)).toBe(rollback.tip);
    expect(ticket(rollback.owner, LEFT)).toMatchObject({ status: 'done', stage: null });
  } finally {
    admit.resolve();
    await contender;
    spy.mockRestore();
  }
  addFeature(rollback.legacy, 'ALP-004', 'A withdrawn replacement');
  expect((await lint(rollback.legacy)).reservations.filter(({ id }) => id?.startsWith('ALP-004')).map(({ id }) => id))
    .toEqual(['ALP-004', 'ALP-004/S1']);
  rmSync(join(rollback.legacy, alp('ALP-004')));
  await reserve(rollback.legacy, 'alpha', 'ALP-005');
}, TIMEOUT);

it('PIP-052/S9 Split reserves the IDs it creates on a ticket branch', async () => {
  const outside = reservationProject('reservation-split-outside').fx.repo;
  const result = await invoke(outside, ['split', 'ALP-001', 'ALP-001/S4', '--into', 'Outside split']);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).toBe('ALP-001/S4 -> ALP-002/S1\n');
  expect(read(outside, alp('ALP-002', 'outside-split'))).toContain('### S1: Retired widget');

  const { fx, location, checkout } = reservationProject('reservation-split', (dir) => {
    addFeature(dir, 'ALP-002', 'Another widget to split');
  });
  const first = checkout(LEFT);
  const second = checkout(RIGHT);
  const commands = await Promise.all([
    launch(location, join(first, 'spec'), 'split', 'ALP-001', 'ALP-001/S4', '--into', 'First split'),
    launch(location, join(second, 'spec'), 'split', 'ALP-002', 'ALP-002/S1', '--into', 'Second split'),
  ]);
  for (const out of commands) expect(out.code, out.stderr).toBe(0);
  const targets = commands.map(({ stdout }) => stdout.trimEnd().split(' -> ')[1] ?? '');
  expect(targets.toSorted()).toEqual(['ALP-003/S1', 'ALP-004/S1']);
  const splits = [
    { dir: first, source: ALP, oldId: 'ALP-001/S4', slug: 'first-split', title: 'Retired widget', out: commands[0] },
    { dir: second, source: alp('ALP-002'), oldId: 'ALP-002/S1', slug: 'second-split', title: 'Another widget to split', out: commands[1] },
  ];
  for (const { dir, source, oldId, slug, title, out } of splits) {
    const id = out.stdout.match(/ -> (ALP-\d+)\/S1\n$/)?.[1] ?? '';
    expect(out.stdout).toBe(`${oldId} -> ${id}/S1\n`);
    expect(read(dir, alp(id, slug))).toContain('### S1: ' + title);
    expect(read(dir, source)).toContain(`moved: {${oldId.split('/')[1]}: ${id}/S1}`);
    expect((await lint(dir)).reservations).toEqual([]);
  }
  expect(g(fx.repo, 'status', '--porcelain')).toBe('');
}, TIMEOUT);
