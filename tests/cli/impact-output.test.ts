// GRF-007: impact's output and diagnostics at the CLI boundary.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { USAGE } from '../../src/cli/args';
import { run } from '../../src/cli/run';
import { FIXTURE, FIXTURE_SPEC, REPO, loadFixture } from '../helpers';

const impact = (...argv: string[]) => run({
  argv: ['impact', ...argv, '--root', FIXTURE_SPEC], cwd: FIXTURE, env: {}, scriptPath: undefined,
});
const version = 'spec@3f8f2372';

it('GRF-007/S1 The text layout', async () => {
  const out = await impact('providers.RateLimited');
  expect(out.code, out.stderr).toBe(0);
  expect(out.stdout).toBe([
    `# Impact · providers.RateLimited · ${version}`,
    '',
    '## Must change (1)',
    '- PRV-001 Stream a reply from the active provider',
    '  via: emits providers.RateLimited',
    '  scenarios: PRV-001/S2',
    '',
    '## Re-verify (1)',
    '- PRV-002 Fall back when a provider rate-limits',
    '  via: consumes providers.RateLimited',
    '  scenarios: PRV-002/S1, PRV-002/S2, PRV-002/S3, PRV-002/S4',
    '',
    '## Scope gaps (0)',
    'None',
    '',
  ].join('\n'));
  const json = await impact('providers.RateLimited', '--format', 'json');
  expect(json.code, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout) as unknown).toMatchObject({
    mustChange: [{ id: 'PRV-001', via: ['emits providers.RateLimited'], scenarios: ['PRV-001/S2'] }],
    reverify: [{ id: 'PRV-002', via: ['consumes providers.RateLimited'], scenarios: ['PRV-002/S1', 'PRV-002/S2', 'PRV-002/S3', 'PRV-002/S4'] }],
  });
});

it('GRF-007/S2 An empty ring says None', async () => {
  const out = await impact('UI-001');
  expect(out.stdout).toContain('## Re-verify (0)\nNone\n');
  const json = await impact('UI-001', '--format', 'json');
  expect(json.code, json.stderr).toBe(0);
  expect(JSON.parse(json.stdout) as unknown).toHaveProperty('reverify', []);
});

it('GRF-007/S3 An item with no scenarios has no scenarios line', async () => {
  const out = await impact('ADR-002');
  expect(out.stdout).toContain([
    '- providers.ProviderConfig The provider settings of one workspace: which provider is active, which are enabled, and the optional fallback.',
    '  via: decisions ADR-002',
    '',
    '',
  ].join('\n'));
});

it('GRF-007/S4 A member is titled by its description line', async () => {
  const out = await impact('TASK-102');
  expect(out.stdout.split('\n')).toContain('- conversation.Message.content The text of the message. Type: string');
});

it('GRF-007/S5 Several paths are joined', async () => {
  const out = await impact('providers.ProviderConfig');
  expect(out.stdout.split('\n')).toContain('  via: reads providers.ProviderConfig; writes providers.ProviderConfig');
});

it('GRF-007/S6 The reach as JSON', async () => {
  const out = await impact('UI-001', '--format', 'json');
  expect(out.code, out.stderr).toBe(0);
  const value = JSON.parse(out.stdout) as Record<string, unknown>;
  expect(Object.keys(value)).toEqual(['target', 'spec', 'holds', 'changed', 'mustChange', 'reverify', 'scopeGaps', 'unresolved']);
  expect(value).toEqual({
    target: 'UI-001', spec: version, holds: false, changed: [],
    mustChange: [{ id: 'PRV-002', via: ['PRV-002/S1 cites UI-001', 'ui UI-001'], scenarios: ['PRV-002/S1'] }],
    reverify: [], scopeGaps: [], unresolved: [],
  });
});

it('GRF-007/S7 The same reach every time', async () => {
  const { spec, tickets } = loadFixture();
  const ids = [
    ...spec.contracts.flatMap((contract) => [contract.id, ...contract.fields.map((field) => field.id)]),
    ...[spec.features, spec.invariants, spec.decisions, spec.screens, tickets.tickets].flatMap((units) => units.map((unit) => unit.id)),
  ];
  const reviewed = JSON.parse(readFileSync(join(REPO, 'tests/core/__snapshots__/chat-mini.impact.json'), 'utf8')) as Record<string, unknown>;
  expect(Object.keys(reviewed).sort()).toEqual([...ids].sort());
  for (const id of ids) {
    const expected = JSON.stringify(reviewed[id], null, 2) + '\n';
    for (let invocation = 0; invocation < 2; invocation++) {
      const out = await impact(id, '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      expect(out.stdout, id).toBe(expected);
    }
  }
}, 60_000);

it('GRF-007/S8 A module is not a target', async () => {
  const out = await impact('providers');
  expect(out.code).toBe(2);
  expect(out.stderr.split('\n')[0]).toBe('impact takes a feature, scenario, rule, contract, field, invariant, decision, screen or ticket, not module providers');
});

it('GRF-007/S9 An unknown unit, with the closest known one', async () => {
  const out = await impact('PRV-009');
  expect(out.code).toBe(2);
  expect(out.stderr).toBe(`Unknown PRV-009. Did you mean PRV-001?\n\n${USAGE}`);
});

it('GRF-007/S10 An unknown ticket', async () => {
  const out = await impact('TASK-999');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^Unknown TASK-999\./);
});

it('GRF-007/S11 A question ID is not a target', async () => {
  const out = await impact('Q1');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^Unknown Q1\./);
});

it('GRF-007/S12 No target, or two', async () => {
  for (const args of [[], ['PRV-001', 'PRV-002']]) {
    const out = await impact(...args);
    expect(out.code).toBe(2);
    expect(out.stderr.split('\n')[0]).toBe('usage: spec impact <ID|TICKET> [--depth n]');
  }
});

it('GRF-007/S13 A depth below 1 is refused', async () => {
  const out = await impact('PRV-001', '--depth', '0');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^--depth is a whole number of 1 or more/);
});

it('GRF-007/S14 A depth that is not a number is refused', async () => {
  const out = await impact('PRV-001', '--depth', 'x');
  expect(out.code).toBe(2);
  expect(out.stderr).toMatch(/^--depth is a whole number of 1 or more/);
});
