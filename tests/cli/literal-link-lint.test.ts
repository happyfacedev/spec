import { expect, it } from 'vitest';
import type { Finding } from '../../src/core/findings';
import {
  ALP, ALPHA_CONTRACTS, BET, ORDER_GIVEN, ORDER_THEN, ORDER_WHEN, RULE,
  append, baseFile, betSteps, betWithEventExample, citationProject, fence, lineOf, makeWidget,
} from './citation-fixture';

const l004 = (file: string, line: number, id: string, message: string, fix: string): Finding =>
  ({ rule: 'L004', severity: 'error', file, line, id, message, fix });
const lost = (file: string, line: number, id: string, kind: string, target: string): Finding => l004(
  file, line, id, `${id} loses ${kind} ${target} under literal-data rules`, `write ${target} outside literal data if the link is intended`,
);
const colour = 'alpha.Widget.colour';
const name = 'alpha.Widget.name';
const missingColour = (line: number): Finding[] => {
  const fix = `did you mean alpha.Widget.name? Otherwise define ${colour} first`;
  return [
    l004(BET, line, 'BET-001', `BET-001 reads ${colour}, which does not exist`, fix),
    l004(BET, line, 'BET-001/S1', `BET-001/S1 cites ${colour}, which does not exist`, fix),
  ];
};
const lostName = (line: number): Finding[] => [
  lost(BET, line, 'BET-001', 'reads', name),
  lost(BET, line, 'BET-001/S1', 'cites', name),
];
const withOutput = (tag: string, ...after: string[]): string => baseFile(BET).replace(ORDER_THEN, [
  ORDER_THEN, 'And the command prints `alpha.Widget.colour`', 'And the command also prints:',
  fence('```', tag, 'alpha.Widget.colour and INV-404'), ...after,
].join('\n'));

it('LNT-008/S14 Literal output is not an unresolved cite', async () => {
  for (const tag of ['output', 'text']) {
    const { findings } = await citationProject({ [BET]: withOutput(tag) }).lint();
    expect.soft(findings, tag).toEqual([]);
  }
});

it('LNT-008/S15 A bare missing ID is still an error next to literal output', async () => {
  for (const prefix of ['', '"', '``']) {
    const step = `And ${prefix}${colour} is the name \`${colour}\``;
    const bet = withOutput('output', step);
    const { code, findings } = await citationProject({ [BET]: bet }).lint();
    expect.soft(findings.filter((f) => f.rule === 'L004' && f.message.includes(colour)), step).toEqual(missingColour(lineOf(bet, step)));
    expect.soft(code, step).toBe(1);
  }
});

const firstField = 'And the first field is `alpha.Widget.name`, near `alpha.Gadget`';
const secondField = 'And the other field is `alpha.Widget.size` beside alpha.Widget.size';
const format2Bet = (first: string): string => betSteps(ORDER_GIVEN, ORDER_WHEN, ORDER_THEN, first, secondField);

it('LNT-008/S16 Check an existing format 2 project for lost links', async () => {
  const bet = format2Bet(firstField);
  const { code, findings } = await citationProject({ [BET]: bet }).lint();
  expect.soft(findings).toEqual(lostName(lineOf(bet, firstField)));
  expect.soft(code).toBe(1);
});

it('LNT-008/S17 Lost-link errors include rule cites and links from step fences', async () => {
  for (const tag of ['text', 'output']) {
    for (const [mention, isLiteral] of [['"alpha.Widget.name"', true], ['`alpha.Widget.name`', true], [name, false]] as const) {
      const rule = `- R1: The output is ${mention}; every widget has a size (INV-001)`;
      const alp = baseFile(ALP).replace(RULE, rule);
      const bet = betSteps(ORDER_GIVEN, ORDER_WHEN, ORDER_THEN, 'And the first field is:', fence('```', tag, name));
      const { findings } = await citationProject({ [ALP]: alp, [BET]: bet }).lint();
      const label = `${tag}: ${mention}`;
      const losses = findings.filter((f) => f.rule === 'L004' && f.message.includes(' under literal-data rules'));
      expect.soft(losses, label).toEqual(expect.arrayContaining(lostName(lineOf(bet, name))));
      expect.soft(losses.filter((f) => f.id === 'ALP-001/R1'), label).toEqual(
        isLiteral ? [lost(ALP, lineOf(alp, rule), 'ALP-001/R1', 'cites', name)] : [],
      );
      expect.soft(losses.some((f) => f.message.includes('INV-001')), label).toBe(false);
    }
  }
});

it('LNT-008/S18 Restoring the cite clears the loss without editing the example', async () => {
  const bet = format2Bet(`${firstField} beside alpha.Widget.name`);
  const { code, findings } = await citationProject({ [BET]: bet }).lint();
  expect.soft(findings).toEqual([]);
  expect.soft(code).toBe(0);
});

it('LNT-008/S19 Lint reports a lost link even when the link kind changes', async () => {
  const bet = betWithEventExample();
  const { findings } = await citationProject({ [BET]: bet }).lint();
  expect(findings).toMatchObject([{
    rule: 'L004', severity: 'error', file: BET, line: lineOf(bet, ORDER_WHEN + ' next to `alpha.WidgetMade`'),
    id: 'BET-001', message: 'BET-001 loses consumes alpha.WidgetMade under literal-data rules',
  }]);
});

it('LNT-008/S20 Literal output does not satisfy a written link', async () => {
  const given = 'Given no widget exists for `beta.Order`';
  const when = 'When the user makes a widget of size 2 through `alpha.MakeWidget`';
  const then = 'Then the output is `beta.Order.total`';
  const alp = baseFile(ALP).replace('writes: [alpha.Widget]', 'writes: [alpha.Widget]\nprovides: [alpha.MakeWidget]\nobserves: [beta.Order]')
    .replace('Given no widget exists', given).replace('When the user makes a widget of size 2', when);
  const bet = baseFile(BET).replace(ORDER_THEN, then);
  const { findings } = await citationProject({ [ALP]: alp, [BET]: bet, [ALPHA_CONTRACTS]: append(baseFile(ALPHA_CONTRACTS), makeWidget) }).lint();
  for (const [id, message] of [
    ['BET-001', 'BET-001 writes beta.Order.total, but no Then step cites it'],
    ['ALP-001', 'ALP-001 provides alpha.MakeWidget, but no When step cites it'],
    ['ALP-001', 'beta.Order is in observes but no step cites it'],
  ] as const) {
    expect.soft(findings).toContainEqual(expect.objectContaining({ rule: 'L008', severity: 'error', id, message }));
  }
  expect.soft(findings.filter((f) => f.rule === 'L004')).toEqual([
    lost(ALP, lineOf(alp, given), 'ALP-001/S1', 'cites', 'beta.Order'),
    lost(ALP, lineOf(alp, when), 'ALP-001/S1', 'cites', 'alpha.MakeWidget'),
    lost(BET, lineOf(bet, then), 'BET-001/S1', 'cites', 'beta.Order.total'),
  ]);
});

it('LNT-008/S21 A later quote can close a value with a forgotten closing quote', async () => {
  for (const first of ['first', String.raw`first \"item`]) {
    const message = `And the message is "${first} beside alpha.Widget.colour`;
    const sameLine = baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN}\n${message} and the label is "last"`);
    const splitLines = baseFile(BET).replace(ORDER_THEN, `${ORDER_THEN}\n${message}\nAnd the label is "last"`);
    const same = await citationProject({ [BET]: sameLine }).lint();
    const split = await citationProject({ [BET]: splitLines }).lint();
    expect.soft(same.findings.filter((f) => f.message.includes(colour)), message).toEqual([]);
    expect.soft(split.findings.filter((f) => f.rule === 'L004' && f.message.includes(colour)), message).toEqual(missingColour(lineOf(splitLines, message)));
  }
});

it('LNT-012/S4 A written link no step names', async () => {
  const alp = baseFile(ALP).replace('writes: [alpha.Widget]', 'writes: [alpha.Widget]\nobserves: [beta.Order]');
  const bet = baseFile(BET).replace(ORDER_THEN, 'Then the order is made');
  for (const [file, text, line, id, target, kind] of [
    [ALP, alp, 7, 'ALP-001', 'beta.Order', 'observes'],
    [BET, bet, 6, 'BET-001', 'beta.Order.total', 'writes'],
  ] as const) {
    const { findings } = await citationProject({ [file]: text }).lint();
    expect.soft(findings, kind).toEqual([{
      rule: 'L008', severity: 'error', file, line, id,
      message: `${target} is in ${kind} but no step cites it`,
      fix: `write ${target} in the step that depends on it, or remove it from ${kind}`,
    }]);
  }
});
