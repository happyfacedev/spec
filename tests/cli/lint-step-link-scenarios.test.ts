import { expect, it } from 'vitest';
import {
  ALP, ALPHA_CONTRACTS, BET, ORDER_GIVEN, ORDER_THEN, append, baseFile, citationProject, makeWidget,
} from './citation-fixture';

const l008 = { rule: 'L008', severity: 'error' };

it('LNT-012/S1 A listed screen no step shows', async () => {
  const alpha = baseFile(ALP).replace('And UI-001 is shown', 'And beta.Order is not touched');
  const { findings } = await citationProject({ [ALP]: alpha }).lint();
  expect(findings).toEqual([{
    ...l008, file: ALP, line: 9, id: 'ALP-001',
    message: 'UI-001 is in ui but no step cites it',
    fix: 'write UI-001 in the step that shows it, or remove it from ui',
  }]);
});

it('LNT-012/S2 A step shows a screen the feature does not list', async () => {
  const beta = baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN}\nAnd UI-001 is shown`);
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toEqual([{
    ...l008, file: BET, line: 17, id: 'BET-001/S1',
    message: 'BET-001/S1 cites UI-001, which is not in ui',
    fix: 'add UI-001 to ui, or remove it from the step',
  }]);
});

it('LNT-012/S3 A step cites an invariant the feature does not list', async () => {
  const beta = baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN} (INV-001)`);
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toEqual([{
    ...l008, file: BET, line: 16, id: 'BET-001/S1',
    message: 'BET-001/S1 cites INV-001, which is not in invariants',
    fix: 'add INV-001 to invariants, or remove it from the step',
  }]);
});

it('LNT-012/S5 A write named only before the outcome', async () => {
  const beta = baseFile(BET)
    .replace(ORDER_GIVEN, `${ORDER_GIVEN} and beta.Order.total is 0`)
    .replace(ORDER_THEN, 'Then the order is made');
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toEqual([{
    ...l008, file: BET, line: 6, id: 'BET-001',
    message: 'BET-001 writes beta.Order.total, but no Then step cites it',
    fix: 'a write is an outcome: cite it in the Then that checks it, or list it under reads or observes if the feature does not write it',
  }]);
});

it('LNT-012/S6 A provided operation not invoked in a When', async () => {
  const alpha = baseFile(ALP)
    .replace('writes: [alpha.Widget]', 'writes: [alpha.Widget]\nprovides: [alpha.MakeWidget]')
    .replace('Given no widget exists', 'Given no widget exists before alpha.MakeWidget');
  const { findings } = await citationProject({
    [ALP]: alpha,
    [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget),
  }).lint();
  expect(findings).toEqual([{
    ...l008, file: ALP, line: 7, id: 'ALP-001',
    message: 'ALP-001 provides alpha.MakeWidget, but no When step cites it',
    fix: 'a provided operation is what the When invokes: cite it there, or list it under calls or observes if the feature does not implement it',
  }]);
});

it('LNT-012/S7 A called operation named only in a Given', async () => {
  const beta = baseFile(BET).replace(ORDER_GIVEN, `${ORDER_GIVEN} by alpha.MakeWidget`);
  const { findings } = await citationProject({
    [BET]: beta,
    [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget),
  }).lint();
  expect(findings).toContainEqual({
    ...l008, file: BET, line: 13, id: 'BET-001',
    message: 'BET-001 calls alpha.MakeWidget, but no When or Then step cites it',
    fix: 'a call is part of what happens: cite it in the When that makes it or the Then that checks it, or list it under observes if the scenario only sets it up',
  });
});

it('LNT-012/S8 An emitted event named only in a Given', async () => {
  const beta = baseFile(BET).replace('writes: [beta.Order.total]', 'writes: [beta.Order.total]\nemits: [alpha.WidgetMade]');
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toContainEqual({
    ...l008, file: BET, line: 7, id: 'BET-001',
    message: 'BET-001 emits alpha.WidgetMade, but no Then step cites it',
    fix: 'an emitted event or error is an outcome: cite it in the Then that checks it, or list it under consumes or observes if the feature does not emit it',
  });
});

it('LNT-012/S9 A consumed event named only in a Then', async () => {
  const beta = baseFile(BET)
    .replace('writes: [beta.Order.total]', 'writes: [beta.Order.total]\nconsumes: [alpha.WidgetMade]')
    .replace(ORDER_GIVEN, 'Given a widget exists')
    .replace(ORDER_THEN, `${ORDER_THEN}\nAnd alpha.WidgetMade is not emitted`);
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toContainEqual({
    ...l008, file: BET, line: 7, id: 'BET-001',
    message: 'BET-001 consumes alpha.WidgetMade, but no Given or When step cites it',
    fix: 'a consumed event or error arrives before the outcome: cite it in the Given or When, or list it under observes if the scenario only checks it',
  });
});

it('LNT-012/S10 An observed contract may be named anywhere', async () => {
  const beta = baseFile(BET).replace('writes: [beta.Order.total]', 'writes: [beta.Order.total]\nobserves: [alpha.WidgetMade]');
  const { findings } = await citationProject({ [BET]: beta }).lint();
  expect(findings).toEqual([]);
});
