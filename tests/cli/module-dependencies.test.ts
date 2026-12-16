import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture, LINT_BASE } from '../helpers';

const BETA_FEATURES = 'spec/modules/beta/features';
const BET_001 = join(BETA_FEATURES, 'BET-001-order-a-widget.md');
const WIDGET_MADE_GIVEN = 'Given alpha.WidgetMade was emitted for a widget\nAnd ';

interface Edge {
  from: string;
  to: string;
  kind: string;
}

const dependency = (from: string, to: string): Edge => ({ from, to, kind: 'depends_on' });

function widgetFixture(edit: (feature: string) => string, setup?: (dir: string) => void) {
  return gitFixture('spec-module-dependencies', {
    fixture: LINT_BASE,
    setup(dir) {
      const feature = join(dir, BET_001);
      writeFileSync(feature, edit(readFileSync(feature, 'utf8')));
      setup?.(dir);
    },
  });
}

async function dependenciesOf(fx: ReturnType<typeof gitFixture>) {
  const out = await fx.spec('', 'build');
  expect(out.code, out.stderr).toBe(0);
  const graph = JSON.parse(readFileSync(join(fx.repo, 'spec/_generated/graph.json'), 'utf8')) as { edges: Edge[] };
  return graph.edges.filter((edge) => edge.kind === 'depends_on');
}

it("GRF-004/S1 The fixture's dependencies", async () => {
  const fx = gitFixture('spec-module-dependencies');

  expect(await dependenciesOf(fx)).toEqual([
    dependency('conversation', 'providers'),
    dependency('providers', 'conversation'),
    dependency('providers', 'settings'),
    dependency('settings', 'providers'),
  ]);
});

it("GRF-004/S2 Reading another module's contract is a dependency", async () => {
  const fx = widgetFixture((feature) => feature.replace(WIDGET_MADE_GIVEN, 'Given '));

  expect(await dependenciesOf(fx)).toContainEqual(dependency('beta', 'alpha'));
});

it('GRF-004/S3 Each dependency is listed once', async () => {
  const fx = widgetFixture((feature) => feature, (dir) => {
    writeFileSync(join(dir, BETA_FEATURES, 'BET-002-inspect-a-widget.md'), `---
id: BET-002
title: Inspect a widget
module: beta
status: active
---
## Intent
Inspect the size of a widget.

## Behaviour
### S1: Inspect a widget
Given alpha.Widget.size is 2
When the user inspects the widget
Then the size is displayed as 2

## Rules
None

## Out of scope
None
`);
  });

  const edges = await dependenciesOf(fx);
  expect(edges.filter(({ from, to }) => from === 'beta' && to === 'alpha')).toEqual([dependency('beta', 'alpha')]);
});

it('GRF-004/S4 A contract only observed is no dependency', async () => {
  const fx = widgetFixture((feature) => feature.replace(
    'writes: [beta.Order.total]',
    'writes: [beta.Order.total]\nobserves: [alpha.Widget.size, alpha.WidgetMade]',
  ));

  expect(await dependenciesOf(fx)).toEqual([]);
});

it("GRF-004/S5 A module's own contracts are no dependency", async () => {
  const fx = gitFixture('spec-module-dependencies', { fixture: LINT_BASE });

  const edges = await dependenciesOf(fx);
  expect(edges.filter(({ from }) => from === 'alpha')).toEqual([]);
});

it('GRF-004/S6 A removed feature adds none', async () => {
  // Keep the old read on the tombstone after retiring the scenario that declared it.
  const fx = widgetFixture((feature) => feature
    .replace('status: active', 'status: removed\nretired: [S1]\nreads: [alpha.Widget.size]')
    .replace(/## Behaviour\n[\s\S]*?\n## Rules/, '## Behaviour\nNone\n\n## Rules'));

  expect(await dependenciesOf(fx)).not.toContainEqual(dependency('beta', 'alpha'));
});

it('GRF-004/S7 A deprecated feature still does', async () => {
  const fx = widgetFixture((feature) => feature
    .replace(WIDGET_MADE_GIVEN, 'Given ')
    .replace('status: active', 'status: deprecated'));

  expect(await dependenciesOf(fx)).toContainEqual(dependency('beta', 'alpha'));
});

it("GRF-004/S8 Calling an external system's operation is a dependency on it", async () => {
  const fx = widgetFixture(
    (feature) => feature.replace('When the user orders it', 'When the user orders it through pay.Charge'),
    (dir) => {
      const pay = join(dir, 'spec/modules/pay');
      mkdirSync(pay);
      writeFileSync(join(pay, '_module.md'), `---
id: pay
prefix: PAY
domain: payments
status: active
external: true
---
The payment provider.

## Owns
- Charges

## Non-goals
None
`);
      writeFileSync(join(pay, 'contracts.md'), `# pay contracts

### pay.Charge
Kind: operation · Status: active
Charges the shopper.
Output: null
`);
    },
  );

  expect(await dependenciesOf(fx)).toContainEqual(dependency('beta', 'pay'));
});
