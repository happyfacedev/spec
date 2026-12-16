import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Finding } from '../../src/core/findings';
import { LINT_BASE, gitFixture } from '../helpers';
import { ALP, BET, RULE, baseFile, citationProject } from './citation-fixture';

const alphaCopy = 'modules/alpha/features/ALP-001-copy.md';
const betaModule = 'modules/beta/_module.md';
const unregisteredBeta: Finding = {
  rule: 'L014', severity: 'error', file: BET, line: 1, id: 'BET-001',
  message: 'BET-001 has prefix BET, which no module registers',
  fix: "number it with its module's prefix, or register BET on a module",
};

it('LNT-007/S1 A contract defined twice in one module', async () => {
  const file = 'modules/alpha/contracts/extra.md';
  const { findings } = await citationProject({
    [file]: '# alpha contracts, extra\n\n### alpha.WidgetMade\nKind: event · Status: active\nA widget was made.\n',
  }).lint();
  expect(findings).toEqual([{
    rule: 'L003', severity: 'error', file, line: 3, id: 'alpha.WidgetMade',
    message: 'alpha.WidgetMade is already defined in modules/alpha/contracts.md:13',
    fix: 'IDs are never reused; give this unit a new ID',
  }]);
});

it('LNT-007/S2 The later file of a duplicate is the one reported', async () => {
  const { findings } = await citationProject({ [alphaCopy]: baseFile(ALP) }).lint();
  const duplicate = { rule: 'L003', severity: 'error', file: ALP };
  expect(findings).toHaveLength(3);
  expect(findings[0]).toMatchObject({
    ...duplicate, line: 1, id: 'ALP-001',
    message: 'ALP-001 is already defined in modules/alpha/features/ALP-001-copy.md:1',
  });
  expect(findings).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...duplicate, line: 15, id: 'ALP-001/S1' }),
    expect.objectContaining({ ...duplicate, line: 23, id: 'ALP-001/R1' }),
  ]));
});

it('LNT-007/S3 A retired scenario number used again', async () => {
  const alpha = baseFile(ALP).replace('ui: [UI-001]\n', 'ui: [UI-001]\nretired: [S1]\n');
  const { findings } = await citationProject({ [ALP]: alpha }).lint();
  expect(findings).toEqual([{
    rule: 'L003', severity: 'error', file: ALP, line: 16, id: 'ALP-001/S1',
    message: 'ALP-001/S1 is retired; its number is never used again',
    fix: 'give it the next unused number, or remove S1 from retired if it was never released',
  }]);
});

it('LNT-007/S4 A rule number used twice', async () => {
  const alpha = baseFile(ALP).replace(RULE, `${RULE}\n- R1: Again`);
  const { findings } = await citationProject({ [ALP]: alpha }).lint();
  expect(findings).toEqual([{
    rule: 'L003', severity: 'error', file: ALP, line: 24, id: 'ALP-001/R1',
    message: 'rule ALP-001/R1 is defined twice',
    fix: 'give the rule a new number; never reuse one',
  }]);
});

it('LNT-007/S5 Two tickets with one ID', async () => {
  const copy = 'tickets/TASK-009.md';
  const fx = gitFixture('spec-duplicate-ticket', {
    fixture: LINT_BASE,
    setup: (dir) => { copyFileSync(join(dir, 'tickets/TASK-001.md'), join(dir, copy)); },
  });
  const out = await fx.spec('', 'lint', '--format', 'json');
  const { findings } = JSON.parse(out.stdout) as { findings: Finding[] };
  expect(findings).toContainEqual({
    rule: 'L003', severity: 'error', file: copy, line: 1, id: 'TASK-001',
    message: 'ticket TASK-001 is also defined in tickets/TASK-001.md',
    fix: 'IDs are never reused; give this ticket a new ID',
  });
});

it('LNT-007/S6 Two modules with one prefix', async () => {
  const beta = baseFile(betaModule).replace('prefix: BET', 'prefix: ALP');
  const { findings } = await citationProject({ [betaModule]: beta }).lint();
  expect(findings).toEqual([{
    rule: 'L014', severity: 'error', file: betaModule, line: 1, id: 'beta',
    message: 'prefix ALP is already registered by alpha',
    fix: 'give each module its own prefix',
  }, unregisteredBeta]);
});

it('LNT-007/S7 A reserved prefix', async () => {
  const beta = baseFile(betaModule).replace('prefix: BET', 'prefix: INV');
  const { findings } = await citationProject({ [betaModule]: beta }).lint();
  expect(findings).toContainEqual({
    rule: 'L014', severity: 'error', file: betaModule, line: 1, id: 'beta',
    message: 'prefix INV is reserved',
    fix: 'pick a prefix other than INV, ADR, UI, PROP, BUG, TASK',
  });
  expect(findings).toContainEqual(expect.objectContaining({
    rule: 'L014', severity: 'error', id: 'BET-001',
    message: 'BET-001 has prefix BET, which no module registers',
  }));
});

it('LNT-007/S8 A retired rule number used again', async () => {
  const alpha = baseFile(ALP).replace('ui: [UI-001]\n', 'ui: [UI-001]\nretired: [R1]\n');
  const { findings } = await citationProject({ [ALP]: alpha }).lint();
  expect(findings).toEqual([{
    rule: 'L003', severity: 'error', file: ALP, line: 24, id: 'ALP-001/R1',
    message: 'ALP-001/R1 is retired; its number is never used again',
    fix: 'give it the next unused number, or remove R1 from retired if it was never released',
  }]);
});
