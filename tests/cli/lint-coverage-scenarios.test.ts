import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../../src/core/findings';
import { LINT_BASE, gitFixture } from '../helpers';
import { ALP, ALPHA_CONTRACTS, BET, INV, ORDER_GIVEN, ORDER_SIZE, ORDER_THEN, ORDER_WHEN, append, baseFile, betSteps, makeWidget } from './citation-fixture';
import { decisionPath, lint as lintReservations, ownershipFixture, specFile } from './reservation-fixture';

const GLOSSARY = 'core/glossary.md';
const TICKET = 'tickets/TASK-001.md';
const BETA_CONTRACTS = 'modules/beta/contracts.md';
const specPath = (file: string) => `spec/${file}`;
const ticketText = () => readFileSync(join(LINT_BASE, TICKET), 'utf8');

async function lint(files: Record<string, string | null>, ...args: string[]) {
  const project = gitFixture('spec-lint-coverage', {
    fixture: LINT_BASE,
    setup(dir) {
      for (const [file, text] of Object.entries(files)) {
        const path = join(dir, file);
        if (text === null) {
          rmSync(path);
        } else {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, text);
        }
      }
    },
  });
  try {
    const out = await project.spec('', 'lint', ...args, '--format', 'json');
    return { exitCode: out.code, findings: (JSON.parse(out.stdout) as { findings: Finding[] }).findings };
  } finally {
    project.cleanup();
  }
}

function outOfScopeProse() {
  return baseFile(ALP).replace('## Out of scope\nNone', '## Out of scope\nBulk orders.');
}

function fileFilterFixture() {
  return {
    [specPath(ALP)]: outOfScopeProse(),
    [TICKET]: ticketText().replace('touches: [ALP-001]', 'touches: []'),
    [specPath(INV)]: baseFile(INV).replace(
      'No widget is stored without a size.',
      'Status: active · Superseded by: INV-001\nNo widget is stored without a size.',
    ),
  };
}

describe('LNT-002 Lint only the named files', () => {
  const invariantError = { rule: 'L016', severity: 'error', file: INV };
  const fullFindings = [
    { ...invariantError, line: 4 },
    { rule: 'L006', severity: 'error', file: ALP, line: 26 },
    { rule: 'L020', severity: 'warning', file: TICKET, line: 7 },
  ];

  it('LNT-002/S1 Without --files every finding is reported', async () => {
    const { findings } = await lint(fileFilterFixture());
    expect(findings).toMatchObject(fullFindings);
  });

  it('LNT-002/S2 A file with no findings', async () => {
    const { findings } = await lint(fileFilterFixture(), '--files', specPath(GLOSSARY));
    expect(findings).toMatchObject([invariantError]);

    const { other, authorAsOwner } = ownershipFixture();
    const file = decisionPath('ADR-090');
    const selected = [{ rule: 'L042', severity: 'warning', file: specFile(file), id: 'ADR-090' }];
    expect.soft((await lintReservations(other, '--files', file)).reservations).toMatchObject(selected);
    await authorAsOwner();
    expect((await lintReservations(other, '--files', file)).reservations).toMatchObject(selected);
  });

  it('LNT-002/S3 Several files, space-separated', async () => {
    const { findings } = await lint(fileFilterFixture(), '--files', specPath(ALP), TICKET);
    expect(findings).toMatchObject(fullFindings);
  });

  it('LNT-002/S4 Files given with an equals sign', async () => {
    const { findings } = await lint(fileFilterFixture(), `--files=${TICKET}`);
    expect(findings).toMatchObject([fullFindings[0], fullFindings[2]]);
  });

  it('LNT-002/S5 Paths are relative to the working directory', async () => {
    for (const path of [GLOSSARY, ALP]) {
      const { findings } = await lint(fileFilterFixture(), '--files', path);
      expect(findings).toMatchObject([invariantError]);
    }
  });

  it('LNT-002/S6 A path outside the spec and the ticket store', async () => {
    const { findings } = await lint(fileFilterFixture(), '--files', '/tmp/elsewhere.md');
    expect(findings).toMatchObject([invariantError]);
  });

  it('LNT-002/S7 The exit code counts only what is kept', async () => {
    const { findings, exitCode } = await lint({ [specPath(ALP)]: outOfScopeProse() }, '--files', specPath(GLOSSARY));
    expect(findings).toEqual([]);
    expect(exitCode).toBe(0);
  });
});

describe('LNT-011 Report scenarios that are not Given, When, Then (L007)', () => {
  const scenarioError = { rule: 'L007', severity: 'error', file: BET, id: 'BET-001/S1' };
  const lintBeta = (text: string) => lint({ [specPath(BET)]: text });

  it('LNT-011/S1 A scenario with no When', async () => {
    const { findings } = await lintBeta(betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_THEN));
    expect(findings).toContainEqual(expect.objectContaining({
      ...scenarioError, line: 12,
      message: 'scenario BET-001/S1 has no When step',
      fix: 'add a When step for the action',
    }));
  });

  it('LNT-011/S2 A scenario with no Then', async () => {
    const { findings } = await lintBeta(betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, 'And beta.Order.total is 20'));
    expect(findings).toContainEqual(expect.objectContaining({
      ...scenarioError, line: 12,
      message: 'scenario BET-001/S1 has no Then step',
      fix: 'add a Then step for the outcome',
    }));
  });

  it('LNT-011/S3 A step with another keyword', async () => {
    const { findings } = await lintBeta(betSteps(ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, 'Afterwards nothing else happens', ORDER_THEN));
    expect(findings).toContainEqual(expect.objectContaining({
      ...scenarioError, line: 16,
      message: 'step "Afterwards nothing else happens" does not start with Given, When, Then, And or But',
      fix: 'start the step with Given, When, Then, And or But',
    }));
  });

  it('LNT-011/S4 A scenario number used twice', async () => {
    const secondScenario = [
      '### S1: Order again',
      'Given beta.Order.total is 20',
      'When the user orders again',
      'Then a second order is made',
    ].join('\n');
    const { findings } = await lintBeta(baseFile(BET).replace('## Rules', `${secondScenario}\n\n## Rules`));
    expect(findings).toContainEqual(expect.objectContaining({
      ...scenarioError, line: 18,
      message: 'scenario number S1 is used twice in BET-001',
      fix: 'give each scenario a new number; never reuse one',
    }));
  });

  it('LNT-011/S5 A scenario heading without its number', async () => {
    const { findings } = await lintBeta(baseFile(BET).replace('### S1: Order priced by size', '### Order priced by size'));
    expect(findings).toContainEqual(expect.objectContaining({
      ...scenarioError, line: 12, id: 'BET-001',
      message: 'scenario heading "Order priced by size" is not "S<n>: <title>"',
      fix: 'write the heading as "### S<n>: <title>"',
    }));
  });

  it('LNT-011/S6 A scenario that starts with a table', async () => {
    const { findings } = await lintBeta(baseFile(BET).replace(ORDER_GIVEN, `| size | total |\n${ORDER_GIVEN}`));
    expect(findings).toEqual([{
      ...scenarioError, line: 13,
      message: 'scenario BET-001/S1 starts with a table or block, not a step',
      fix: 'put it under the step it belongs to',
    }]);
  });

  it('LNT-011/S7 A scenario that holds a list', async () => {
    const { findings } = await lintBeta(baseFile(BET).replace('## Rules', '- a bullet\n\n## Rules'));
    expect(findings).toEqual([{
      ...scenarioError, line: 18,
      message: 'scenario BET-001/S1 holds a list; scenarios are step lines, each with an optional table or fenced block',
      fix: 'rewrite it as Given / When / Then / And / But lines',
    }]);
  });
});

function widgetViewers(last: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let number = 2; number <= last; number++) {
    const id = `ALP-00${number}`;
    files[specPath(`modules/alpha/features/${id}-view-${number}.md`)] = `---
id: ${id}
title: View widget ${number}
module: alpha
status: active
---
## Intent
Show a widget.

## Behaviour
### S1: Shown
Given alpha.Widget holds a widget
When the user opens it
Then it is shown

## Rules
None

## Out of scope
None
`;
  }
  return files;
}

describe('LNT-013 Report unused, overused and unowned contracts (L009, L012)', () => {
  const orphanWarning = { rule: 'L012', severity: 'warning' };
  const operationWarning = { ...orphanWarning, file: ALPHA_CONTRACTS, line: 13, id: 'alpha.MakeWidget' };
  const withMakeWidget = () => baseFile(ALPHA_CONTRACTS).replace('### alpha.WidgetMade', `${makeWidget}\n\n### alpha.WidgetMade`);

  it('LNT-013/S1 An entity eight features reference as a whole', async () => {
    const { findings } = await lint(widgetViewers(8));
    expect(findings).toEqual([{
      rule: 'L009', severity: 'warning', file: ALPHA_CONTRACTS, line: 3, id: 'alpha.Widget',
      message: '8 features reference alpha.Widget as a whole',
      fix: 'reference the fields each feature uses, such as alpha.Widget.<field>',
    }]);
  });

  it('LNT-013/S2 Seven features are not too many', async () => {
    const { findings } = await lint(widgetViewers(7));
    expect(findings).toEqual([]);
  });

  it('LNT-013/S3 A contract nothing references', async () => {
    const refunded = [
      '### beta.Refunded',
      'Kind: event · Status: active',
      'An order was refunded.',
      '',
      '#### beta.Refunded.orderId',
      'The refunded order. Type: string',
    ].join('\n');
    const { findings } = await lint({ [specPath(BETA_CONTRACTS)]: append(baseFile(BETA_CONTRACTS), refunded) });
    expect(findings).toEqual([{
      ...orphanWarning, file: BETA_CONTRACTS, line: 10, id: 'beta.Refunded',
      message: 'nothing references beta.Refunded',
      fix: 'reference it from the features that read or write it, or deprecate it',
    }]);
  });

  it('LNT-013/S4 An operation called but never provided', async () => {
    const { findings } = await lint({
      [specPath(ALPHA_CONTRACTS)]: withMakeWidget(),
      [specPath(BET)]: baseFile(BET).replace(ORDER_WHEN, 'When the user orders it through alpha.MakeWidget'),
    });
    expect(findings).toEqual([{
      ...operationWarning,
      message: 'BET-001 calls alpha.MakeWidget, which no feature provides',
      fix: 'add alpha.MakeWidget to provides of the feature that implements it',
    }]);
  });

  it('LNT-013/S5 An operation two features provide', async () => {
    const provides = 'provides: [alpha.MakeWidget]';
    const { findings, exitCode } = await lint({
      [specPath(ALPHA_CONTRACTS)]: withMakeWidget(),
      [specPath(ALP)]: baseFile(ALP)
        .replace('writes: [alpha.Widget]', `writes: [alpha.Widget]\n${provides}`)
        .replace('When the user makes a widget of size 2', 'When alpha.MakeWidget makes a widget of size 2'),
      [specPath(BET)]: baseFile(BET)
        .replace('writes: [beta.Order.total]', `writes: [beta.Order.total]\n${provides}`)
        .replace(ORDER_WHEN, 'When the user orders it through alpha.MakeWidget'),
    });
    expect(findings).toEqual([{
      ...operationWarning,
      message: 'alpha.MakeWidget is provided by ALP-001 and BET-001; one feature implements an operation',
      fix: 'keep provides on the feature that implements it, and calls on the others; two implementations are two operations',
    }]);
    expect(exitCode).toBe(0);
  });

  it('LNT-013/S6 An external operation needs no provider', async () => {
    const betaModule = 'modules/beta/_module.md';
    const pay = '### beta.Pay\nKind: operation · Status: active\nPays for an order.\nOutput: bool';
    const { findings } = await lint({
      [specPath(betaModule)]: baseFile(betaModule).replace('status: active', 'status: active\nexternal: true'),
      [specPath(BETA_CONTRACTS)]: append(baseFile(BETA_CONTRACTS), pay),
      [specPath(BET)]: null,
      [specPath(ALP)]: baseFile(ALP).replace(
        'When the user makes a widget of size 2',
        'When the user makes a widget of size 2 and calls beta.Pay',
      ),
    });
    expect(findings).not.toContainEqual(expect.objectContaining({ ...orphanWarning, id: 'beta.Pay' }));
  });
});

describe('LNT-015 Report bad questions, oversized units and doubled terms (L010, L011, L018)', () => {
  const questionError = { rule: 'L010', severity: 'error', line: 11 };
  const sizeError = { rule: 'L011', severity: 'error', fix: 'split it into smaller units' };
  const sizeWarning = { rule: 'L011', severity: 'warning', fix: 'consider splitting it before it grows further' };
  const configWithBudget = (key: string, value: number) => baseFile('config.json')
    .replace('"budgets": {}', `"budgets": {"${key}": ${value}}`);

  it('LNT-015/S1 A preference without a default', async () => {
    const { findings } = await lint({ [TICKET]: ticketText().replace('default: widget-utils', 'default: null') });
    expect(findings).toEqual([{
      ...questionError, file: TICKET, id: 'TASK-001#Q1',
      message: 'preference TASK-001#Q1 has no default',
      fix: 'add the default work proceeds on, or make it a blocker',
    }]);
  });

  it('LNT-015/S2 A preference that cites an invariant', async () => {
    const question = [
      'questions:',
      '  - id: Q1',
      '    kind: preference',
      '    text: May a widget be made without a size?',
      '    default: "no"',
      '    cites: [INV-001]',
      '    answer: null',
      '    raised_by: null',
    ].join('\n');
    const { findings } = await lint({
      [specPath(ALP)]: baseFile(ALP).replace('ui: [UI-001]\n', `ui: [UI-001]\n${question}\n`),
    });
    expect(findings).toEqual([{
      ...questionError, file: ALP, id: 'ALP-001#Q1',
      message: 'ALP-001#Q1 cites INV-001, so it is a blocker',
      fix: 'set kind: blocker',
    }]);
  });

  it('LNT-015/S3 A glossary entry over its budget', async () => {
    const glossary = baseFile(GLOSSARY).replace(
      'Aliases: widgets',
      'It has a name and a size.\nIt is announced when made.\nIt can be ordered.\nAliases: widgets',
    );
    const { findings } = await lint({ [specPath(GLOSSARY)]: glossary });
    expect(findings).toContainEqual(expect.objectContaining({
      ...sizeError, file: GLOSSARY, line: 3, id: 'Widget',
      message: 'glossary entry "Widget" is 6 lines, over its 4-line budget',
    }));
  });

  it('LNT-015/S4 A glossary entry at its budget', async () => {
    const glossary = baseFile(GLOSSARY)
      .replace('### Order', '\n\n\n### Order')
      .replace('A request for one widget.', 'A request for one widget.\nIt has a total.\nIt is priced by size.');
    const { findings } = await lint({ [specPath(GLOSSARY)]: glossary });
    expect(findings).toContainEqual(expect.objectContaining({
      ...sizeWarning, file: GLOSSARY, line: 10, id: 'Order',
      message: 'glossary entry "Order" is 4 lines, 100% of its 4-line budget',
    }));
  });

  it('LNT-015/S5 A budget set in config.json', async () => {
    const { findings } = await lint({ [specPath('config.json')]: configWithBudget('size.feature', 20) });
    expect(findings).toEqual([
      {
        ...sizeError, file: ALP, line: 1, id: 'ALP-001',
        message: 'feature ALP-001 is 26 lines, over its 20-line budget',
      },
      {
        ...sizeError, file: BET, line: 1, id: 'BET-001',
        message: 'feature BET-001 is 22 lines, over its 20-line budget',
      },
    ]);
  });

  it('LNT-015/S6 The skill file at its budget', async () => {
    const { findings } = await lint({ [specPath('config.json')]: configWithBudget('size.skill', 7) });
    expect(findings).toEqual([{
      ...sizeWarning, file: 'SKILL.md', line: 1, id: null,
      message: 'SKILL.md is 7 lines, 100% of its 7-line budget',
    }]);
  });

  it('LNT-015/S7 An alias another term already claims', async () => {
    const glossary = baseFile(GLOSSARY).replace('A request for one widget.\n', 'A request for one widget.\nAliases: Widgets\n');
    const { findings } = await lint({ [specPath(GLOSSARY)]: glossary });
    expect(findings).toEqual([{
      rule: 'L018', severity: 'error', file: GLOSSARY, line: 9, id: 'Order',
      message: '"Widgets" is already defined by "Widget"',
      fix: 'define each term and alias once; merge the entries or drop the alias',
    }]);
  });
});
