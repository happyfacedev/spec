import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { safeJson } from './build-lane-fixture';
import {
  append, approved, check, checkJson, entry, gitOk, names, passed, put, setTicket, start, testsDone, withHistory,
  PROP, TASK, TIMEOUT,
} from './stage-selection-fixture';
import { callsSince, file, FIRST, OTHER, scenarioFixture, seed } from './scenario-selection-fixture';

const SET_FEATURE = 'spec/modules/settings/features/SET-001-enable-providers.md';
const SET_FILE = 'tests/SET-001.test.ts';
const ALPHA_CONTRACTS = 'spec/modules/alpha/contracts.md';
const ALP_FILE = 'tests/ALP-001.test.ts';
const BET_FILE = 'tests/BET-001.test.ts';
const editCode = (dir: string) => { append(dir, 'src/app.ts', '\n// Stage changes the application.\n'); };

it('PIP-069/S4 A touched screen that no scenario shows does not force a full run', async () => {
  const f = scenarioFixture({
    setup(dir) {
      setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', 'touches: [PRV-002, UI-001]'));
      const set = readFileSync(join(dir, SET_FEATURE), 'utf8');
      put(dir, SET_FEATURE, set.replace(
        '- R1: A provider needs an API key before it can be enabled',
        '- R1: A provider needs an API key before it can be enabled\n- R2: Enabling or disabling a provider never shows UI-001',
      ));
    },
  });
  const repo = f.fx.repo;
  f.results('full', [], { files: [
    file(FIRST, f.rows, 1000),
    file(SET_FILE, names(repo, ['SET-001']).map(passed), 1000),
    file(OTHER, [passed('unrelated smoke')], 98000),
  ] });
  await seed(f);
  await start(f, 'implementer');
  editCode(repo);
  const impact = await f.fx.spec('', 'impact', TASK, '--format', 'json');
  const reach = safeJson<{ mustChange: { id: string; scenarios: string[] }[] }>(impact.stdout)?.mustChange;
  expect(reach?.find(({ id }) => id === 'SET-001')?.scenarios, impact.stdout + impact.stderr).toEqual([]);
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
}, TIMEOUT);

it('PIP-069/S5 A touched decision that a contract names does not force a full run', async () => {
  const f = scenarioFixture({
    setup(dir) {
      setTicket(dir, TASK, (t) => t.replace('touches: [PRV-002]', 'touches: [PRV-002, ADR-002]'));
    },
  });
  const repo = f.fx.repo;
  f.results('full', [], { files: [
    file(FIRST, f.rows, 1000),
    file(SET_FILE, names(repo, ['SET-001']).map(passed), 1000),
    file(OTHER, [passed('unrelated smoke')], 98000),
  ] });
  await seed(f);
  await start(f, 'implementer');
  editCode(repo);
  const impact = await f.fx.spec('', 'impact', TASK, '--format', 'json');
  const reach = safeJson<{ mustChange: { id: string; scenarios: string[] }[] }>(impact.stdout)?.mustChange;
  expect(reach?.find(({ id }) => id === 'providers.ProviderConfig')?.scenarios, impact.stdout + impact.stderr).toEqual([]);
  const before = f.calls().length;
  const out = await check(f);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [FIRST]);
}, TIMEOUT);

it('PIP-069/S6 A changed type selects its own writers, not writers of contracts that use it', async () => {
  const writer = entry('spec-writer', { routingBase: 'main' });
  const f = scenarioFixture({
    setup(dir) {
      put(dir, 'spec/modules/alpha/_module.md', `---
id: alpha
prefix: ALP
domain: make
status: active
---
Makes widgets.

## Owns
- Widgets

## Non-goals
None
`);
      put(dir, ALPHA_CONTRACTS, `# alpha contracts

### alpha.Size
Kind: type · Status: active
A widget size. Type: int

### alpha.Widget
Kind: entity · Status: active
One widget.

#### alpha.Widget.size
The widget's size. Type: alpha.Size
`);
      put(dir, 'spec/modules/alpha/features/ALP-001-make-a-widget.md', `---
id: ALP-001
title: Make a widget
module: alpha
status: active
writes: [alpha.Widget]
---
## Intent
Make a widget when the user asks for one.

## Behaviour
### S1: Widget made
Given no widget exists
When the user makes a widget of size 2
Then alpha.Widget holds a widget of size 2

## Rules
None

## Out of scope
None
`);
      put(dir, 'spec/modules/beta/_module.md', `---
id: beta
prefix: BET
domain: sell
status: active
---
Defines valid widget sizes.

## Owns
- Widget sizes

## Non-goals
- Making widgets
`);
      put(dir, 'spec/modules/beta/features/BET-001-size-a-widget.md', `---
id: BET-001
title: Size a widget
module: beta
status: active
writes: [alpha.Size]
---
## Intent
Define the valid sizes for a widget.

## Behaviour
### S1: Valid size chosen
Given a user picks a size
When the size is saved
Then alpha.Size accepts the chosen size

## Rules
None

## Out of scope
None
`);
      put(dir, ALP_FILE, '// Tests for ALP-001.\n');
      put(dir, BET_FILE, '// Tests for BET-001.\n');
      setTicket(dir, PROP, (text) => withHistory(
        text
          .replace(/^touches: .*$/m, 'touches: [BET-001]')
          .replace(/^changed: \[\]$/m, 'changed: [alpha.Size]'),
        [writer, approved, testsDone],
      ));
    },
  });
  const repo = f.fx.repo;
  const alpRows = names(repo, ['ALP-001']).map(passed);
  const betRows = names(repo, ['BET-001']).map(passed);
  f.results('full', [], { files: [
    file(FIRST, f.rows, 1000),
    file(ALP_FILE, alpRows, 1000),
    file(BET_FILE, betRows, 1000),
    file(OTHER, [passed('unrelated smoke')], 97000),
  ] });
  f.results('scenario', [], { files: [file(BET_FILE, betRows)] });
  await seed(f);
  gitOk(f.fx, 'switch', '-qc', 'ticket/' + PROP);
  put(repo, ALPHA_CONTRACTS, readFileSync(join(repo, ALPHA_CONTRACTS), 'utf8')
    .replace('A widget size. Type: int', 'A positive widget size. Type: int'));
  gitOk(f.fx, 'commit', '-qm', 'Edit alpha.Size', '--', ALPHA_CONTRACTS);
  await start(f, 'implementer', PROP);

  const impact = await f.fx.spec('', 'impact', PROP, '--format', 'json');
  const parsed = safeJson<{ mustChange: { id: string; scenarios: string[] }[]; scopeGaps: unknown[] }>(impact.stdout);
  expect(parsed?.mustChange.find(({ id }) => id === 'ALP-001')?.scenarios, impact.stdout + impact.stderr).toEqual(['ALP-001/S1']);
  expect(parsed?.scopeGaps, impact.stdout + impact.stderr).toEqual([]);

  const before = f.calls().length;
  const out = await check(f, 'implementer', PROP);
  expect.soft(checkJson(out).ok, out.stdout + out.stderr).toBe(true);
  callsSince(f, before, ['scenario'], [BET_FILE]);

  setTicket(repo, PROP, (t) => t.replace('touches: [BET-001]', 'touches: [BET-001, ALP-001]'));
  f.results('scenario', [], { files: [file(ALP_FILE, alpRows), file(BET_FILE, betRows)] });
  const beforeBoth = f.calls().length;
  const both = await check(f, 'implementer', PROP);
  expect.soft(checkJson(both).ok, both.stdout + both.stderr).toBe(true);
  callsSince(f, beforeBoth, ['scenario'], [ALP_FILE, BET_FILE]);
}, TIMEOUT);
