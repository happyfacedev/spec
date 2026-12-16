import { expect, it } from 'vitest';
import {
  ALP, ALPHA_CONTRACTS, BET, ORDER_GIVEN, ORDER_SIZE, ORDER_THEN, ORDER_WHEN,
  append, backlinks, baseFile, betSteps, betWithEventExample, citationProject, citesOf, fence, makeWidget, stepData, tooSmall,
} from './citation-fixture';

const betBacklinks = (shown: string): string[] => backlinks(shown, 'Used by').filter((line) => line.startsWith('- BET-001 '));
const orderLink = (kind: string): string => `- BET-001 ${kind} — Order a widget`;
const withOrderLink = (bet: string, link: string): string => bet.replace('writes: [beta.Order.total]', `writes: [beta.Order.total]\n${link}`);

it('FMT-008/S1 An entity or type named in a step is read', async () => {
  expect(betBacklinks(await citationProject().show('alpha.Widget.size'))).toContain(orderLink('reads'));
});

it('FMT-008/S2 An event named in a Given is consumed', async () => {
  expect(betBacklinks(await citationProject().show('alpha.WidgetMade'))).toContain(orderLink('consumes'));
});

it('FMT-008/S3 An operation named in a step is called', async () => {
  const bet = baseFile(BET).replace(ORDER_WHEN, ORDER_WHEN + ' through alpha.MakeWidget');
  const project = citationProject({ [BET]: bet, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget) });
  expect(betBacklinks(await project.show('alpha.MakeWidget'))).toContain(orderLink('calls'));
});

it('FMT-008/S4 An error named only in a Then is emitted', async () => {
  const bet = betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, 'Then ordering fails with alpha.TooSmall');
  const project = citationProject({ [BET]: bet, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), tooSmall) });
  expect(betBacklinks(await project.show('alpha.TooSmall'))).toContain(orderLink('emits'));
});

it('FMT-008/S5 An event named in a When and a Then is consumed', async () => {
  const bet = betSteps('Given a widget exists', ORDER_WHEN + ' after alpha.WidgetMade', 'Then alpha.WidgetMade is recorded');
  const links = betBacklinks(await citationProject({ [BET]: bet }).show('alpha.WidgetMade'));
  expect(links).toContain(orderLink('consumes'));
  expect(links).not.toContain(orderLink('emits'));
});

it('FMT-008/S6 An error named in a Given and a Then is emitted', async () => {
  const bet = betSteps('Given alpha.TooSmall has occurred', ORDER_WHEN, 'Then ordering fails with alpha.TooSmall');
  const project = citationProject({ [BET]: bet, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), tooSmall) });
  expect(betBacklinks(await project.show('alpha.TooSmall'))).toContain(orderLink('emits'));
});

it('FMT-008/S7 And and But take the keyword before them', async () => {
  const bet = betSteps('Given a widget exists', ORDER_SIZE, ORDER_WHEN, ORDER_THEN, 'And alpha.WidgetMade was emitted before');
  expect(betBacklinks(await citationProject({ [BET]: bet }).show('alpha.WidgetMade'))).toContain(orderLink('emits'));
});

it('FMT-008/S8 An internal double quote does not end a quoted value', async () => {
  const values = [
    String.raw`"listed \"alpha.Widget.name\" and beta.Order"`,
    `"listed ''alpha.Widget.name'' and beta.Order"`,
    String.raw`"listed \"alpha.Widget.name\" and beta.Order\\"`,
  ];
  for (const value of values) {
    const bet = betSteps(ORDER_GIVEN, ORDER_WHEN, ORDER_THEN, `And the export is ${value} beside alpha.Widget.size`);
    const graph = await citationProject({ [BET]: bet }).graph();
    const cites = citesOf(graph);
    const reads = graph.edges.filter((e) => e.from === 'BET-001' && e.kind === 'reads').map((e) => e.to);
    for (const targets of [cites, reads]) {
      expect.soft(targets, value).toContain('alpha.Widget.size');
      expect.soft(targets, value).not.toContain('alpha.Widget.name');
      expect.soft(targets, value).not.toContain('beta.Order');
    }
  }
});

it('FMT-008/S9 A member named in a step is covered by a link to its contract', async () => {
  const alp = baseFile(ALP).replace('a widget of size 2 (R1)', 'a widget and alpha.Widget.size is 2 (R1)');
  const links = backlinks(await citationProject({ [ALP]: alp }).show('alpha.Widget.size'), 'Used by');
  expect(links).toContain('- ALP-001 writes alpha.Widget — Make a widget');
  expect(links.some((line) => line.startsWith('- ALP-001 reads '))).toBe(false);
});

it('FMT-008/S10 A written contract named only in a Then is the write it checks', async () => {
  const bet = betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, ORDER_THEN, 'And no other beta.Order is added');
  expect(backlinks(await citationProject({ [BET]: bet }).show('beta.Order'), 'Used by')).toEqual([orderLink('writes beta.Order.total')]);
});

it('FMT-008/S11 A written contract named in a Given is read as well', async () => {
  const bet = betSteps(ORDER_GIVEN, ORDER_SIZE, 'And beta.Order is empty', ORDER_WHEN, ORDER_THEN);
  expect(betBacklinks(await citationProject({ [BET]: bet }).show('beta.Order'))).toEqual(expect.arrayContaining([
    orderLink('reads'), orderLink('writes beta.Order.total'),
  ]));
});

it('FMT-008/S12 Observes covers what the steps name', async () => {
  const bet = withOrderLink(baseFile(BET), 'observes: [alpha.WidgetMade]');
  const links = betBacklinks(await citationProject({ [BET]: bet }).show('alpha.WidgetMade'));
  expect(links).toContain(orderLink('observes'));
  expect(links).not.toContain(orderLink('consumes'));
});

it('FMT-008/S13 An observed event checked in a Then is not emitted', async () => {
  const bet = withOrderLink(betSteps('Given a widget exists', ORDER_SIZE, ORDER_WHEN, ORDER_THEN, 'And alpha.WidgetMade was emitted before'), 'observes: [alpha.WidgetMade]');
  const { edges } = await citationProject({ [BET]: bet }).graph();
  expect(edges.some((e) => e.from === 'BET-001' && e.kind === 'emits')).toBe(false);
});

it('FMT-008/S14 Provides covers the operation its When invokes', async () => {
  const alp = baseFile(ALP).replace('writes: [alpha.Widget]', 'writes: [alpha.Widget]\nprovides: [alpha.MakeWidget]')
    .replace('When the user makes a widget of size 2', 'When the user makes a widget of size 2 through alpha.MakeWidget');
  const project = citationProject({ [ALP]: alp, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget) });
  const links = backlinks(await project.show('alpha.MakeWidget'), 'Used by');
  expect(links).toContain('- ALP-001 provides — Make a widget');
  expect(links).not.toContain('- ALP-001 calls — Make a widget');
});

it('FMT-008/S15 A hand-written derived link is kept', async () => {
  const bet = withOrderLink(betSteps('Given a widget exists', ORDER_WHEN, ORDER_THEN), 'reads: [alpha.Widget.size]\nconsumes: [alpha.WidgetMade]');
  const project = citationProject({ [BET]: bet });
  expect(betBacklinks(await project.show('alpha.Widget.size'))).toContain(orderLink('reads'));
  expect(betBacklinks(await project.show('alpha.WidgetMade'))).toContain(orderLink('consumes'));
});

it('FMT-008/S16 Text and output fences preserve the block without adding links', async () => {
  const targets = ['alpha.Widget.size', 'alpha.WidgetMade'];
  const step = 'And the exported record is:';
  for (const delimiter of ['```', '~~~']) {
    for (const tag of ['output', 'text']) {
      const label = delimiter + tag;
      const block = fence(delimiter, tag, targets.join(' and '));
      const files = { [BET]: betSteps('Given a widget exists', ORDER_WHEN, ORDER_THEN, step, block) };
      const project = citationProject(files);
      const graph = await project.graph();
      expect.soft(stepData(files, 'BET-001/S1', step), label).toBe(block);
      const cites = citesOf(graph);
      for (const target of targets) {
        expect.soft(cites, label).not.toContain(target);
        expect.soft(graph.edges.some((e) => ['BET-001', 'BET-001/S1'].includes(e.from) && e.to === target), label).toBe(false);
      }
      const shown = await project.show('alpha.Widget.size');
      expect.soft(betBacklinks(shown), label).toEqual([]);
      expect.soft(backlinks(shown, 'Cited by').some((line) => line.startsWith('- BET-001/S1 ')), label).toBe(false);
    }
  }
});

it('FMT-008/S17 A literal occurrence does not change what a real cite means', async () => {
  const project = citationProject({ [BET]: betWithEventExample() });
  const links = betBacklinks(await project.show('alpha.WidgetMade'));
  expect(links).toContain(orderLink('emits'));
  expect(links).not.toContain(orderLink('consumes'));
});
