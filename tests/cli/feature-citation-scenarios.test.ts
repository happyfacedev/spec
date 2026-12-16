import { expect, it } from 'vitest';
import { baseWith } from '../helpers';
import {
  ALP, ALPHA_CONTRACTS, BET, ORDER_GIVEN, ORDER_SIZE, ORDER_THEN, ORDER_WHEN, RULE,
  append, backlinks, baseFile, betSteps, citationProject, citesOf, fence, makeWidget, stepData,
} from './citation-fixture';

it('FMT-005/S1 A scenario heading makes a scenario', async () => {
  const { scenarios } = await citationProject().graph();
  expect(scenarios.find((s) => s.id === 'ALP-001/S1')).toMatchObject({ title: 'Widget made', feature: 'ALP-001' });
});

it('FMT-005/S2 The IDs a step writes are its cites', async () => {
  const alp = baseFile(ALP).replace(' (R1)', '').replace('And alpha.WidgetMade is emitted\n', '');
  expect(citesOf(await citationProject({ [ALP]: alp }).graph(), 'ALP-001/S1')).toEqual(['alpha.Widget', 'UI-001']);
});

it('FMT-005/S3 A table under a step is its data', async () => {
  const step = 'Then the order holds:';
  const table = '| beta.Order.total |\n| 20 |';
  const files = { [BET]: betSteps('Given a widget exists', ORDER_WHEN, step, table) };
  expect(citesOf(await citationProject(files).graph())).toContain('beta.Order.total');
  expect(stepData(files, 'BET-001/S1', step)).toBe(table);
});

it('FMT-005/S4 A fenced block under a step is its data', async () => {
  const step = 'And the widget is announced with:';
  const block = fence('```', 'json', '{ "name": "w1" }');
  const files = { [ALP]: baseFile(ALP).replace('And UI-001 is shown', `And UI-001 is shown\n${step}\n${block}`) };
  const { findings } = await citationProject(files).lint();
  expect(findings.filter((f) => f.file === ALP)).toEqual([]);
  expect(stepData(files, 'ALP-001/S1', step)).toBe(block);
});

it('FMT-005/S5 A heading inside a fenced block is not a scenario', async () => {
  const alp = baseFile(ALP).replace('And UI-001 is shown', `And UI-001 is shown\n${fence('```', '', '### S2: Not a scenario')}`);
  const { scenarios } = await citationProject({ [ALP]: alp }).graph();
  expect(scenarios.map((s) => s.id)).toContain('ALP-001/S1');
  expect(scenarios.map((s) => s.id)).not.toContain('ALP-001/S2');
});

it('FMT-005/S6 A rule line makes a rule', async () => {
  const shown = await citationProject().show('ALP-001/R1');
  expect(shown.split('\n\n## Backlinks (generated)\n')[0]?.trimEnd()).toBe(`${ALP}:23\n\n${RULE}`);
  const { index } = baseWith();
  expect(index.byId.get('ALP-001/R1')).toMatchObject({ text: 'Every widget has a size (INV-001)' });
});

it('FMT-005/S7 A rule cites only the IDs outside literal data', async () => {
  for (const literal of ['"alpha.Widget.name"', '`alpha.Widget.name`']) {
    const rule = `- R1: The output is ${literal}; every widget has a size (INV-001)`;
    const project = citationProject({ [ALP]: baseFile(ALP).replace(RULE, rule) });
    const isRule = (line: string) => /^- ALP-001\/R1\b/.test(line);
    expect.soft(backlinks(await project.show('INV-001'), 'Cited by').some(isRule), literal).toBe(true);
    expect.soft(backlinks(await project.show('alpha.Widget.name'), 'Cited by').some(isRule), literal).toBe(false);
  }
});

it('FMT-005/S8 A step cites a rule short or in full', async () => {
  for (const rule of ['R1', 'ALP-001/R1']) {
    const alp = baseFile(ALP).replace('(R1)', `(${rule})`);
    expect(backlinks(await citationProject({ [ALP]: alp }).show('ALP-001/R1'), 'Cited by')).toContain('- ALP-001/S1 — Widget made');
  }
});

it('FMT-005/S10 The frontmatter keys a feature may hold', async () => {
  const alp = baseFile(ALP).replace('status: active', 'status: deprecated')
    .replace('Given no widget exists', 'Given beta.Order is ready and no widget exists')
    .replace('When the user makes a widget of size 2', 'When the user makes a widget of size 2 through alpha.MakeWidget')
    .replace('writes: [alpha.Widget]', [
      'writes: [alpha.Widget]',
      'provides: [alpha.MakeWidget]',
      'observes: [beta.Order]',
      'retired: [S2]',
      'moved: {S2: BET-001/S1}',
      'superseded_by: BET-001',
      'questions:',
      '  - id: Q1',
      '    kind: preference',
      '    text: Should the widget be larger?',
      '    default: No change',
      '    cites: [alpha.Widget]',
    ].join('\n'));
  const { findings } = await citationProject({ [ALP]: alp, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget) }).lint();
  expect(findings.filter((f) => f.file === ALP && f.message.startsWith('unknown field'))).toEqual([]);
});

it('FMT-005/S11 Literal spans in steps and tables do not interrupt the surrounding cites', async () => {
  const bet = betSteps(
    'Given a widget exists', ORDER_WHEN, 'Then the order is placed',
    'And alpha.Widget.name is shown next to ``literal alpha.WidgetMade.name, `alpha.WidgetMade` and "alpha.Widget"``',
    '| "alpha.Widget.size" | `alpha.Widget` | beta.Order.total |',
  );
  expect(citesOf(await citationProject({ [BET]: bet }).graph())).toEqual(['alpha.Widget.name', 'beta.Order.total']);
});

it('FMT-005/S12 Both spellings of an inner double quote keep IDs literal', async () => {
  for (const value of [String.raw`"listed \"alpha.Widget.name\""`, `"listed ''alpha.Widget.name''"`]) {
    const bet = betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, ORDER_THEN, `And the step prints ${value}`);
    expect.soft(citesOf(await citationProject({ [BET]: bet }).graph()), value).not.toContain('alpha.Widget.name');
  }
});

it('FMT-005/S13 An untagged block still cites a member', async () => {
  const feature = [
    '---', 'id: FMT-999', 'title: Probe format 2 citations', 'module: format', 'status: active', '---',
    '## Intent', 'Probe the citation rules.', '',
    '## Behaviour', '### S1: An untagged block cites a member', 'Given a step exists', 'When the record is read', 'Then the record is:',
    fence('```', '', 'format.Step.data'), '',
    '## Rules', 'None', '', '## Out of scope', 'None', '',
  ].join('\n');
  const project = citationProject({
    'modules/format/_module.md': baseFile('modules/alpha/_module.md').replace('id: alpha', 'id: format').replace('prefix: ALP', 'prefix: FMT'),
    'modules/format/contracts.md': '# format contracts\n\n### format.Step\nKind: entity · Status: active\nA step.\n\n#### format.Step.data\nText of the attachment. Type: string\n',
    'modules/format/features/FMT-999-probe-format-2-citations.md': feature,
  });
  const shown = await project.show('format.Step.data');
  expect(backlinks(shown, 'Used by')).toContain('- FMT-999 reads — Probe format 2 citations');
  expect(backlinks(shown, 'Cited by')).toContain('- FMT-999/S1 — An untagged block cites a member');
});

it('FMT-005/S14 CommonMark code spans take precedence over quote pairing', async () => {
  const bet = betSteps(ORDER_GIVEN, ORDER_WHEN, ORDER_THEN, 'And the example is "`x" and alpha.Widget.name `alpha.Widget.size`');
  const cites = citesOf(await citationProject({ [BET]: bet }).graph());
  expect(cites).toContain('alpha.Widget.size');
  expect(cites).not.toContain('alpha.Widget.name');
});

it('FMT-005/S15 A longer literal fence contains copied fence lines', async () => {
  for (const [outer, other] of [['`', '~'], ['~', '`']] as const) {
    for (const tag of ['text', 'output']) {
      const bet = betSteps(
        ORDER_GIVEN, ORDER_WHEN, ORDER_THEN, 'And the copied output is:',
        outer.repeat(4) + tag, outer.repeat(3), other.repeat(5), 'And alpha.Widget.name is printed', outer.repeat(5),
        'And alpha.Widget.size is checked',
      );
      const cites = citesOf(await citationProject({ [BET]: bet }).graph());
      expect.soft(cites, outer + tag).toContain('alpha.Widget.size');
      expect.soft(cites, outer + tag).not.toContain('alpha.Widget.name');
    }
  }
});

it("FMT-005/S16 A stray backtick in one table row cannot hide the next row's cite", async () => {
  const bet = betSteps(
    ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, 'Then the order has:',
    '| ``alpha.Gadget`` | stray ` |', '| beta.Order.total ` |',
  );
  const project = citationProject({ [BET]: bet });
  const cites = citesOf(await project.graph());
  const { findings } = await project.lint();

  expect.soft(cites).toContain('beta.Order.total');
  expect.soft(cites).not.toContain('alpha.Gadget');
  expect.soft(findings.filter((f) => f.message.includes('alpha.Gadget'))).toEqual([]);
  expect.soft(findings.filter((f) =>
    (f.rule === 'L004' || f.rule === 'L008') && f.message.includes('beta.Order.total'),
  )).toEqual([]);
});

it("FMT-006/S4 A qualified name in a member's type is a link", async () => {
  const size = '### alpha.Size\nKind: type · Status: active\nA size. Type: number';
  const base = append(baseFile(ALPHA_CONTRACTS), size);
  const original = "The widget's size. Type: number";
  for (const field of [
    "The widget's size. Type: alpha.Size",
    "The widget's size can follow a ` marker.\nType: alpha.Size\nA ` also appears in the description.",
  ]) {
    const project = citationProject({ [ALPHA_CONTRACTS]: base.replace(original, field) });
    const { findings } = await project.lint();
    expect.soft(findings.filter((f) => f.rule === 'L022'), field).toEqual([]);
    const { edges } = await project.graph();
    expect.soft(edges, field).toContainEqual({ from: 'alpha.Widget.size', to: 'alpha.Size', kind: 'uses' });
  }
});
