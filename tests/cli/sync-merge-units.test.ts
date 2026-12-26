// PIP-035/R8 and PIP-060/R3: sync and merge combine spec files unit by unit before calling it a conflict.
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  ONE, PROP, SET_TWO, briefOf, clash, expectMergeStage, propTicket, records, revision, startStage, start as startNext,
} from './merge-stage-fixture';
import { g, invoke, mergeHead, read, ticket } from './next-waits-fixture';
import { start } from './overlap-fixture';
import {
  ALPHA_MODULE, R3, R3_TICKET, S16_LINE, S16_MERGED, UNITS, expectAsGitLeft, expectGitConflict, headings, lintOf, namedFor,
  owns, s16, scenes, unitClash, widgets,
} from './sync-merge-units-fixture';
import { scene } from './sync-renumber-fixture';

const TIMEOUT = 300_000;
const CONTRACTS = 'spec/modules/alpha/contracts.md';
const INVARIANTS = 'spec/core/invariants.md';
const UI = 'spec/ui/UI-001-fallback-notice.md';
const chatMini = (path: string) => read(join(import.meta.dirname, '../../fixtures/chat-mini'), path);

/** The next stage started on a synced branch: the sync commit, not a merge stage. */
function expectSynced(s: ReturnType<typeof unitClash>): void {
  expect(mergeHead(s.wt)).toBeNull();
  expect(ticket(s.wt, PROP)).toMatchObject({ status: 'in_progress', stage: 'tester' });
  expect(records(s.wt, PROP).at(-1)).not.toMatchObject({ result: 'reopened' });
  expect(g(s.wt, 'log', '-1', '--format=%s')).toBe('PROP-201: sync with main');
  expect(g(s.wt, 'log', '-1', '--format=%P').split(' ')).toEqual([s.head, s.tip]);
}

const messageLines = (dir: string, rev = 'HEAD') => g(dir, 'log', '-1', '--format=%B', rev).split('\n');

function expectS16Message(dir: string, rev = 'HEAD'): void {
  const lines = messageLines(dir, rev);
  expect(lines).toContain(S16_LINE);
  expect(lines.at(-1)).toBe('Spec-Ticket: PROP-201');
  expect(lines.filter((line) => line.startsWith('Spec-Ticket:'))).toHaveLength(1);
}

function expectS16File(text: string): void {
  expect(headings(text)).toEqual(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9']);
  for (const line of S16_MERGED.split('\n').filter(Boolean)) expect(text).toContain(line);
  expect(text).not.toContain(R3);
  expect(text).not.toMatch(/^(<{7}|>{7})/m);
}

it('PIP-035/S16 Edits to different units of a file merge without a stage', async () => {
  for (const how of ['direct', 'next'] as const) {
    const s = unitClash('units-s16-' + how, s16());
    expect((await lintOf(s.fx.repo, { [UNITS]: S16_MERGED })).code).toBe(0);
    if (how === 'direct') {
      const out = await start(s.wt, PROP, 'tester');
      expect(out.code, out.stderr || out.stdout).toBe(0);
    } else {
      await startStage(s.fx, PROP, 'tester');
    }
    expectSynced(s);
    expectS16File(read(s.wt, UNITS));
    expectS16File(g(s.wt, 'show', 'HEAD:' + UNITS));
    expectS16Message(s.wt);
  }
}, TIMEOUT);

it('PIP-035/S16 Edits to different units of a file merge without a stage: a depth-1 heading tail is not lost', async () => {
  const sides = s16();
  const [base, branch, main, merged] = [sides.base[UNITS], sides.branch[UNITS], sides.main[UNITS], S16_MERGED];
  for (const [name, heading] of [['atx', '# Notes'], ['setext', 'Notes\n=====']] as const) {
    const tail = `\n${heading}\n\nFirst note.\n`;
    const added = tail + 'Second note from main.\n';
    const s = unitClash('units-s16-tail-' + name, {
      base: { [UNITS]: base + tail }, branch: { [UNITS]: branch + tail }, main: { [UNITS]: main + added },
    });
    expect((await lintOf(s.fx.repo, { [UNITS]: merged + added })).code).toBe(0);

    // Either way is right: a merge stage with the file as Git left it, or a sync that keeps everything.
    const out = await startNext(s.fx, PROP);
    expect(out.code, out.stderr || out.stdout).toBe(0);
    if (mergeHead(s.wt) === null) {
      expectSynced(s);
      expect(g(s.wt, 'show', 'HEAD:' + UNITS) + '\n', name).toContain(added);
    } else {
      expectMergeStage(s, PROP, [UNITS]);
      expectAsGitLeft(s, UNITS, read(s.wt, UNITS));
    }
    expect(read(s.wt, UNITS), name).toContain(added);
  }
}, TIMEOUT);

it('PIP-035/S16 Edits to different units of a file merge without a stage: shared blank lines stay', async () => {
  // One blank line between the rules, none between the sections or the scenarios.
  const tight = ({ step = 'widget 1', title = 'Widget 2', second = 'ready' } = {}) => [
    '---', 'id: ALP-001', 'title: Fixture ALP-001', 'module: alpha', 'status: active', '---',
    '## Intent', 'Exercise the feature.',
    '## Behaviour',
    '### S1: Widget 1', 'Given a widget', 'When the widget is requested', `Then ${step} (R1, R2)`,
    `### S2: ${title}`, 'Given a widget', 'When the widget is requested', 'Then widget 2 (R3)',
    '## Rules', '- R1: The first widget is ready.', '', `- R2: The second widget is ${second}.`, '',
    '- R3: The third widget is ready.',
    '## Out of scope', '- Painting widgets', '',
  ].join('\n');
  // The branch's step and main's heading are on adjacent lines, so Git conflicts.
  const ours = { step: 'widget 1 twice', second: 'painted' };
  const theirs = { title: 'Widget two' };
  const expected = tight({ ...ours, ...theirs });
  const s = unitClash('units-s16-blank', {
    base: { [UNITS]: tight() }, branch: { [UNITS]: tight(ours) }, main: { [UNITS]: tight(theirs) },
  });
  expect((await lintOf(s.fx.repo, { [UNITS]: expected })).code).toBe(0);
  await startStage(s.fx, PROP, 'tester');
  expectSynced(s);
  expect(read(s.wt, UNITS)).toBe(expected);
  expect(g(s.wt, 'status', '--porcelain', '--', UNITS)).toBe('');
}, TIMEOUT);

it('PIP-035/S17 A list merges only when one side changed it', async () => {
  const front = (invariants: string, retired: string) => [`invariants: [${invariants}]`, `retired: [${retired}]`];
  const screen = (shows: string, calls: string) =>
    chatMini(UI).replace(/^shows: .*$/m, `shows: [${shows}]\ncalls: [${calls}]`);
  const NOTICE = 'providers.FallbackTriggered';
  const base = {
    [UNITS]: widgets({ scenes: scenes(1, 2, 3), links: front('INV-001', 'S4') }),
    [UI]: screen(NOTICE, 'providers.StreamReply'),
    [CONTRACTS]: '# Alpha contracts\n\n### alpha.Paint\nKind: operation · Status: active\nPaints a widget.\nOutput: null\n',
    [INVARIANTS]: chatMini(INVARIANTS) + '\n### INV-901: A widget is never hidden\nApplies to: alpha.Paint\nIt stays in view.\n',
  };
  const branch = {
    [UNITS]: widgets({ scenes: scenes(1, 2, 3), links: front('INV-001, INV-901', 'S4') }),
    [UI]: screen(NOTICE + ', providers.RateLimited', 'providers.StreamReply'),
  };
  const main = {
    [UNITS]: widgets({ scenes: scenes(1, 2), links: front('INV-001', 'S3, S4') }),
    [UI]: screen(NOTICE, 'providers.StreamReply, alpha.Paint'),
  };

  const s = unitClash('units-s17', { base, branch, main });
  expect((await lintOf(s.fx.repo, {
    [UNITS]: widgets({ scenes: scenes(1, 2), links: front('INV-001, INV-901', 'S3, S4') }),
    [UI]: screen(NOTICE + ', providers.RateLimited', 'providers.StreamReply, alpha.Paint'),
  })).code).toBe(0);
  await startStage(s.fx, PROP, 'tester');
  expectSynced(s);
  const merged = read(s.wt, UNITS);
  expect(merged).toMatch(/^invariants: .*\bINV-901\b/m);
  expect(merged).toMatch(/^retired: .*\bS3\b/m);
  expect(headings(merged)).toEqual(['S1', 'S2']);
  expect(read(s.wt, UI)).toMatch(/^shows: .*providers\.RateLimited/m);
  expect(read(s.wt, UI)).toMatch(/^calls: .*alpha\.Paint/m);

  const outOfScope = (...lines: string[]) =>
    ({ ...branch, [UNITS]: widgets({ scenes: scenes(1, 2, 3), links: front('INV-001, INV-901', 'S4'), outOfScope: lines }) });
  const mainScope = (...lines: string[]) =>
    ({ ...main, [UNITS]: widgets({ scenes: scenes(1, 2), links: front('INV-001', 'S3, S4'), outOfScope: lines }) });
  const PAINT = '- Painting widgets';
  const variants = [
    { name: 'scope-reword', path: UNITS, named: 'Out of scope',
      branch: outOfScope('- Painting any widget'), main: mainScope('- Painting a widget') },
    { name: 'scope-add', path: UNITS, named: 'Out of scope',
      branch: outOfScope(PAINT, '- Resizing widgets'), main: mainScope(PAINT, '- Polishing widgets') },
    { name: 'owns-reword', path: ALPHA_MODULE, named: 'Owns',
      branch: { ...branch, [ALPHA_MODULE]: owns('- Every widget') }, main: { ...main, [ALPHA_MODULE]: owns('- All widgets') } },
    { name: 'owns-add', path: ALPHA_MODULE, named: 'Owns',
      branch: { ...branch, [ALPHA_MODULE]: owns('- Widgets', '- Gears') }, main: { ...main, [ALPHA_MODULE]: owns('- Widgets', '- Levers') } },
    { name: 'retired', path: UNITS, named: 'retired',
      branch: { ...branch, [UNITS]: widgets({ scenes: scenes(1, 3), links: front('INV-001, INV-901', 'S2, S4') }) }, main },
  ];
  for (const variant of variants) {
    const v = unitClash('units-s17-' + variant.name, { base, branch: variant.branch, main: variant.main });
    const brief = briefOf(await startStage(v.fx, PROP, 'implementer'));
    expect(mergeHead(v.wt)).toBe(v.tip);
    const paths = (records(v.wt, PROP).at(-1) as { conflicts?: string[] } | undefined)?.conflicts ?? [];
    expect(paths, variant.name).toContain(variant.path);
    expect(namedFor(brief, variant.path, paths), variant.name).toEqual([variant.named]);
  }
}, TIMEOUT);

it('PIP-035/S18 A merge by unit that does not lint goes to the merge stage', async () => {
  const sides = s16('R2');
  const retired = sides.main[UNITS]
    .replace('status: active\n', 'status: active\nretired: [R2]\n')
    .replace('- R2: The second widget is ready.\n', '')
    .replace('widget 2 (R2)', 'widget 2 (R1)');
  const s = unitClash('units-s18', { ...sides, main: { [UNITS]: retired } });
  const lint = await lintOf(s.fx.repo, { [UNITS]: S16_MERGED
    .replace('status: active\n', 'status: active\nretired: [R2]\n')
    .replace('- R2: The second widget is ready.\n', '')
    .replace('widget 2 (R2)', 'widget 2 (R1)')
    .replace('widget 9 (R3)', 'widget 9 (R2)') });
  expect(lint.code).toBe(1);
  expect(lint.stdout).toContain('ALP-001/R2');

  const direct = await start(s.wt, PROP, 'tester');
  expect(direct.code).toBe(1);
  expect(direct.stderr).toBe(`syncing ticket/PROP-201 with main conflicts in ${UNITS}; run spec next PROP-201. ticket/PROP-201 is as it was.\n`);
  expect(revision(s.wt)).toBe(s.head);
  expect(mergeHead(s.wt)).toBeNull();

  await startStage(s.fx, PROP, 'implementer');
  expectMergeStage(s, PROP, [UNITS]);
  expectAsGitLeft(s, UNITS, read(s.wt, UNITS));

  const crossed = unitClash('units-s18-bases', { ...s16(), crissCross: true });
  expect((await lintOf(crossed.fx.repo, { [UNITS]: S16_MERGED })).code).toBe(0);
  await startStage(crossed.fx, PROP, 'implementer');
  expectMergeStage(crossed, PROP, [UNITS]);
  expectAsGitLeft(crossed, UNITS, read(crossed.wt, UNITS));

  // The same clash without the retired rule needs no stage, so only the lint error sent the first one to it.
  const clean = unitClash('units-s18-clean', s16());
  await startStage(clean.fx, PROP, 'tester');
  expectSynced(clean);
}, TIMEOUT);

it("PIP-035/S19 A done ticket's clash merges by unit at merge", async () => {
  const sides = s16();
  const differs = unitClash('units-s19-clash', {
    ...sides, main: { [UNITS]: sides.main[UNITS].replace(R3, '- R3: The third widget is polished.') }, done: true,
  });
  const refused = await invoke(differs.fx.repo, ['merge', PROP]);
  expect(refused.stdout).toBe(`PROP-201: not merged, merging ticket/PROP-201 conflicts in ${UNITS}; run spec next PROP-201\n`);
  expect(refused.code).toBe(1);
  expect(revision(differs.wt)).toBe(differs.head);
  expect(revision(differs.fx.repo)).toBe(differs.tip);
  expect(mergeHead(differs.wt)).toBeNull();
  expect(read(differs.wt, UNITS)).toContain(R3_TICKET);

  const s = unitClash('units-s19', { ...s16(), done: true });
  const out = await invoke(s.fx.repo, ['merge', PROP]);
  expect(out.code, out.stderr || out.stdout).toBe(0);
  expect(out.stdout).toContain('PROP-201: merged (');
  const synced = revision(s.fx.repo, 'ticket/' + PROP);
  expect(g(s.fx.repo, 'log', '-1', '--format=%s', synced)).toBe('PROP-201: sync with main');
  expect(g(s.fx.repo, 'log', '-1', '--format=%P', synced).split(' ')).toEqual([s.head, s.tip]);
  expectS16Message(s.fx.repo, synced);
  expect(g(s.fx.repo, 'log', '-1', '--format=%P').split(' ')).toEqual([s.tip, synced]);
  expectS16File(g(s.fx.repo, 'show', 'HEAD:' + UNITS));
  expect(s.testRuns()).toBeGreaterThan(0);
  expect(ticket(s.fx.repo, PROP)?.history).not.toContainEqual(expect.objectContaining({ result: 'reopened' }));
}, TIMEOUT);

it('PIP-035/S20 Retiring a unit that the other side changed is a clash', async () => {
  const [one = '', two = ''] = scenes(1, 2);
  const changedStep = two.replace('Then widget 2', 'Then widget 2 twice');
  const retired = widgets({ scenes: [one], links: ['retired: [S2]'] });
  const changed = widgets({ scenes: [one, changedStep] });
  for (const [name, branch, main] of [['main', changed, retired], ['branch', retired, changed]] as const) {
    const s = unitClash('units-s20-' + name, {
      base: { [UNITS]: widgets({ scenes: [one, two] }) }, branch: { [UNITS]: branch }, main: { [UNITS]: main },
    });
    const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
    expectMergeStage(s, PROP, [UNITS]);
    expect(read(s.wt, UNITS)).toContain('Then widget 2 twice');
    expectAsGitLeft(s, UNITS, read(s.wt, UNITS));
    expect(namedFor(brief, UNITS), name + ' retired it').toEqual(['ALP-001/S2']);
  }
}, TIMEOUT);

it('PIP-035/S21 A merge by unit keeps the order of the scenarios', async () => {
  const base = { [UNITS]: widgets({ scenes: scenes(1, 2, 3, 4, 5) }) };
  const added = unitClash('units-s21-add', {
    base, branch: { [UNITS]: widgets({ scenes: scenes(1, 2, 3, 4, 5, 9) }) },
    main: { [UNITS]: widgets({ scenes: scenes(1, 2, 3, 4), links: ['retired: [S5]'] }) },
  });
  await startStage(added.fx, PROP, 'tester');
  expectSynced(added);
  expect(headings(read(added.wt, UNITS))).toEqual(['S1', 'S2', 'S3', 'S4', 'S9']);

  const [one = '', two = '', three = '', four = '', five = ''] = scenes(1, 2, 3, 4, 5);
  const stepped = four.replace('Then widget 4', 'Then widget 4 twice');
  const branch = { [UNITS]: widgets({ scenes: [one, four, two, three, five] }) };
  const moved = unitClash('units-s21-moved', {
    base, branch, main: { [UNITS]: widgets({ scenes: [one, two, three, stepped, five] }) },
  });
  await startStage(moved.fx, PROP, 'tester');
  expectSynced(moved);
  expect(headings(read(moved.wt, UNITS))).toEqual(['S1', 'S4', 'S2', 'S3', 'S5']);
  expect(read(moved.wt, UNITS)).toContain('Then widget 4 twice');
  const line = messageLines(moved.wt).find((l) => l.startsWith(`Merged by unit in ${UNITS}: `));
  expect(line).toMatch(/ALP-001\/S4, order$/);

  const both = unitClash('units-s21-both', {
    base, branch, main: { [UNITS]: widgets({ scenes: [one, two, three, stepped, five, scene(6, 'Widget 6')] }) },
  });
  const brief = briefOf(await startStage(both.fx, PROP, 'implementer'));
  expectMergeStage(both, PROP, [UNITS]);
  expect(namedFor(brief, UNITS)).toEqual(['order']);
}, TIMEOUT);

it('PIP-060/S23 The merge stage names the units that clash', async () => {
  const rules = ['A key is shown masked.', 'A key stays on the device.', 'A key can be deleted.'];
  const source = chatMini(SET_TWO);
  const ruled = (texts: string[]) => source
    .replace('"****1234"', '"****1234" (R1, R2)')
    .replace('holds no key for "gpt"', 'holds no key for "gpt" (R3)')
    .replace('## Rules\nNone', '## Rules\n' + texts.map((text, i) => `- R${String(i + 1)}: ${text}`).join('\n'));
  const adding = (text: string, n: number) => text.replace('## Rules', scene(n, `Key case ${String(n)}`) + '## Rules');
  const [first = '', second = '', third = ''] = rules;
  const branch = adding(ruled([first + ' Always.', second + ' Always.', third + ' Always.']), 10);
  const build = (prefix: string, main: string, extra: Record<string, Record<string, string>> = {}) => {
    const s = clash(prefix, {
      id: PROP, tickets: { [PROP]: propTicket() }, files: { [SET_TWO]: ruled(rules), ...extra['files'] },
      branch: { [SET_TWO]: branch, ...extra['branch'] }, base: { [SET_TWO]: main, ...extra['base'] },
    });
    expectGitConflict(s.wt, s.head, s.tip);
    return s;
  };

  const other = build('units-s23-source', adding(ruled(rules), 9), {
    files: { [ONE]: 'original\n' }, branch: { [ONE]: 'ticket\n' }, base: { [ONE]: 'base\n' },
  });
  const both = briefOf(await startStage(other.fx, PROP, 'implementer'));
  expectMergeStage(other, PROP, [SET_TWO, ONE]);
  for (const path of [SET_TWO, ONE]) expect(namedFor(both, path, [SET_TWO, ONE])).toEqual([]);

  const s = build('units-s23', adding(ruled([first, second, third + ' Never.']), 9));
  const brief = briefOf(await startStage(s.fx, PROP, 'implementer'));
  expectMergeStage(s, PROP, [SET_TWO]);
  expectAsGitLeft(s, SET_TWO, read(s.wt, SET_TWO));
  expect(namedFor(brief, SET_TWO)).toEqual(['SET-002/R3']);
}, TIMEOUT);
