import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Impact, ImpactItem } from '../../src/core/impact';
import { fixtureFile, gitFixture } from '../helpers';

type Fixture = ReturnType<typeof gitFixture>;

async function impactOutput(fx: Fixture, target: string, ...args: string[]) {
  const out = await fx.spec('', 'impact', target, ...args);
  expect(out.code, out.stderr).toBe(0);
  return out.stdout;
}

async function impactOf(fx: Fixture, target: string, ...args: string[]) {
  return JSON.parse(await impactOutput(fx, target, '--format', 'json', ...args)) as Impact;
}

function fixtureWithTicket(id: string, type: 'proposal' | 'task', scope: string) {
  return gitFixture('spec-impact-reach', {
    setup(dir) {
      writeFileSync(join(dir, 'tickets', `${id}.md`), [
        '---', `id: ${id}`, `type: ${type}`, 'title: Adjust the provider behavior',
        'status: open', scope, '---', 'Provider behavior under review.', '',
      ].join('\n'));
    },
  });
}

const ids = (items: ImpactItem[]) => items.map(({ id }) => id);
const scenarioItems = (items: ImpactItem[]) => items.map(({ id, scenarios }) => [id, scenarios]);

describe('GRF-009 Reach of a change to a feature, scenario or rule', () => {
  it('GRF-009/S1 The feature is changed', async () => {
    const fx = gitFixture('spec-impact-reach');

    expect((await impactOf(fx, 'PRV-001')).changed).toEqual(['PRV-001']);
    const [heading, blank, changed] = (await impactOutput(fx, 'PRV-001')).split('\n');
    expect(heading).toMatch(/^# Impact · PRV-001 · spec@[a-f0-9]{8}$/);
    expect(blank).toBe('');
    expect(changed).toBe('Changed: PRV-001');
  });

  it('GRF-009/S2 What it produces must change, with the scenarios that cite each', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'PRV-001');

    expect(impact.mustChange).toEqual([
      { id: 'conversation.Message.content', via: ['PRV-001 writes conversation.Message.content'], scenarios: ['PRV-001/S1', 'PRV-001/S2'] },
      { id: 'providers.RateLimited', via: ['PRV-001 emits providers.RateLimited'], scenarios: ['PRV-001/S2'] },
      { id: 'providers.StreamReply', via: ['PRV-001 provides providers.StreamReply'], scenarios: ['PRV-001/S1'] },
      { id: 'providers.TokenStreamed', via: ['PRV-001 emits providers.TokenStreamed'], scenarios: ['PRV-001/S1'] },
    ]);
  });

  it('GRF-009/S3 Features that use what it produces re-verify', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'PRV-001');

    expect(scenarioItems(impact.reverify)).toEqual([
      ['CNV-001', ['CNV-001/S1']],
      ['CNV-002', ['CNV-002/S1']],
      ['CNV-003', ['CNV-003/S1', 'CNV-003/S2']],
      ['PRV-002', ['PRV-002/S1', 'PRV-002/S2', 'PRV-002/S3', 'PRV-002/S4']],
    ]);
    expect(impact.reverify.find(({ id }) => id === 'CNV-001')?.via).toContain('calls providers.StreamReply');
  });

  it('GRF-009/S4 A screen that shows what it produces re-verifies', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'PRV-002');

    const screen = impact.reverify.find(({ id }) => id === 'UI-001');
    expect(screen?.via).toContain('UI-001 shows providers.FallbackTriggered');
    expect(screen?.scenarios).toEqual([]);
  });

  it('GRF-009/S5 Readers of a contract typed by what it writes re-verify', async () => {
    const feature = 'modules/providers/features/PRV-002-fall-back-on-rate-limit.md';
    const fx = gitFixture('spec-impact-reach', {
      setup(dir) {
        const updated = fixtureFile(feature)
          .replace('writes: [conversation.Message.meta]', 'writes: [conversation.DeliveryMeta.fallbackFrom, conversation.DeliveryMeta.stopReason, conversation.DeliveryMeta.retryAfterMs]')
          .replaceAll('conversation.Message.meta', 'conversation.DeliveryMeta');
        writeFileSync(join(dir, 'spec', feature), updated);
      },
    });

    const impact = await impactOf(fx, 'PRV-002');

    expect(impact.reverify.find(({ id }) => id === 'CNV-003')?.via)
      .toContain('reads conversation.Message (whole) (uses conversation.DeliveryMeta.fallbackFrom)');
  });

  it('GRF-009/S6 A scenario reaches what its feature reaches', async () => {
    const fx = gitFixture('spec-impact-reach');
    const feature = await impactOf(fx, 'PRV-002');

    expect(await impactOf(fx, 'PRV-002/S3')).toEqual({ ...feature, target: 'PRV-002/S3' });
  });

  it('GRF-009/S7 A rule reaches what its feature reaches', async () => {
    const fx = gitFixture('spec-impact-reach');
    const feature = await impactOf(fx, 'PRV-002');
    const rule = await impactOf(fx, 'PRV-002/R1');

    expect(rule.changed).toEqual(['PRV-002']);
    expect(rule).toEqual({ ...feature, target: 'PRV-002/R1' });
  });
});

describe('GRF-011 Reach of a ticket', () => {
  it("GRF-011/S1 A task's features are reworked, and what they produce must hold", async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'TASK-102');

    expect(impact.changed).toEqual(['CNV-002', 'PRV-002']);
    expect(impact.holds).toBe(true);
    const [heading, ...lines] = (await impactOutput(fx, 'TASK-102')).split('\n');
    expect(heading).toMatch(/^# Impact · TASK-102 · spec@[a-f0-9]{8}$/);
    expect(lines.slice(0, 6)).toEqual([
      '',
      'Reworked: CNV-002, PRV-002', '',
      'A task changes no behaviour: everything below must hold exactly as it is.', '',
      '## Must hold (3)',
    ]);
  });

  it('GRF-011/S2 The rings of a task', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'TASK-102');

    expect(scenarioItems(impact.mustChange)).toEqual([
      ['conversation.Message.content', ['CNV-002/S1']],
      ['conversation.Message.meta', ['CNV-002/S2', 'PRV-002/S1', 'PRV-002/S2', 'PRV-002/S3', 'PRV-002/S4']],
      ['providers.FallbackTriggered', ['PRV-002/S1']],
    ]);
    expect(scenarioItems(impact.reverify)).toEqual([
      ['CNV-003', ['CNV-003/S1', 'CNV-003/S2']],
      ['UI-001', []],
    ]);
    // Both writers are excluded by the exact lists above.
  });

  it('GRF-011/S3 A bug changes the feature of the scenario it violates', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'BUG-301');

    expect(impact.changed).toEqual(['PRV-002']);
    expect(impact.holds).toBe(false);
    const lines = (await impactOutput(fx, 'BUG-301')).split('\n');
    expect(lines).toContain('Changed: PRV-002');
    expect(lines).toContain('## Must change (2)');
  });

  it("GRF-011/S4 A proposal's scope gap", async () => {
    const fx = fixtureWithTicket('PROP-900', 'proposal', 'touches: [providers.ProviderConfig.enabled, PRV-001]');
    const impact = await impactOf(fx, 'PROP-900');
    const gap = 'SET-001 writes providers.ProviderConfig: add it to touches';

    expect(impact.scopeGaps).toEqual([{ id: 'SET-001', text: gap }]);
    expect(await impactOutput(fx, 'PROP-900')).toContain(`\n## Scope gaps (1)\n- ${gap}\n`);
  });

  it('GRF-011/S5 A scenario in scope puts its feature in scope', async () => {
    const fx = fixtureWithTicket('PROP-901', 'proposal', 'touches: [providers.ProviderConfig, SET-001/S3]');
    const impact = await impactOf(fx, 'PROP-901');

    expect(impact.scopeGaps).toEqual([]);
    expect(impact.changed).toEqual(['SET-001']);
  });

  it('GRF-011/S6 IDs that name nothing are reported', async () => {
    const fx = fixtureWithTicket('TASK-900', 'task', 'touches: [PRV-099, providers.Ghost]');

    expect((await impactOf(fx, 'TASK-900')).unresolved).toEqual(['PRV-099', 'providers.Ghost']);
    const stdout = await impactOutput(fx, 'TASK-900');
    expect(stdout.endsWith('\n\nUnresolved: PRV-099, providers.Ghost\n')).toBe(true);
  });

  it('GRF-011/S7 A ticket with an empty scope', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'BUG-302');

    expect(impact).toMatchObject({ changed: [], mustChange: [], reverify: [], scopeGaps: [], unresolved: [] });
    const stdout = await impactOutput(fx, 'BUG-302');
    expect(stdout).not.toMatch(/^Changed:/m);
    expect(stdout).toContain('\n## Must change (0)\nNone\n');
    expect(stdout).toContain('\n## Re-verify (0)\nNone\n');
    expect(stdout).toContain('\n## Scope gaps (0)\nNone\n');
  });

  it('GRF-011/S8 What the ticket lists as changed counts as scope', async () => {
    const fx = fixtureWithTicket('PROP-902', 'proposal', 'touches: []\nchanged: [PRV-001]');

    expect((await impactOf(fx, 'PROP-902')).changed).toEqual(['PRV-001']);
  });
});

describe('GRF-012 Follow the reach deeper with --depth', () => {
  it('GRF-012/S1 Depth 1 stops at direct consumers', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'providers.RateLimited');

    expect(ids(impact.reverify)).toEqual(['PRV-002']);
  });

  it('GRF-012/S2 Depth 2 follows their outputs', async () => {
    const fx = gitFixture('spec-impact-reach');
    const direct = await impactOf(fx, 'providers.RateLimited', '--depth', '1');
    const deep = await impactOf(fx, 'providers.RateLimited', '--depth', '2');

    expect(deep.reverify.map(({ id, depth, via }) => ({ id, depth, via }))).toEqual([
      { id: 'CNV-003', depth: 2, via: ['reads conversation.Message (whole) (from PRV-002)'] },
      { id: 'PRV-002', depth: 1, via: ['consumes providers.RateLimited'] },
      { id: 'UI-001', depth: 2, via: ['UI-001 shows providers.FallbackTriggered (from PRV-002)'] },
    ]);
    expect(deep.mustChange).toEqual(direct.mustChange);
  });

  it('GRF-012/S3 The depth in text', async () => {
    const fx = gitFixture('spec-impact-reach');
    const stdout = await impactOutput(fx, 'providers.RateLimited', '--depth', '2');

    const outer = stdout.match(/\n## Re-verify \(3\)\n([\s\S]*?)\n## /)?.[1]?.split('\n') ?? [];
    const exportLine = outer.indexOf('- CNV-003 Export a conversation to Markdown [depth 2]');
    const fallbackLine = outer.indexOf('- PRV-002 Fall back when a provider rate-limits [depth 1]');
    expect(exportLine).toBeGreaterThan(-1);
    expect(fallbackLine).toBeGreaterThan(exportLine);

    const inner = stdout.match(/\n## Must change \(1\)\n([\s\S]*?)\n## /)?.[1];
    const innerItems = inner?.split('\n').filter((line) => line.startsWith('- '));
    expect(innerItems).toHaveLength(1);
    expect(innerItems?.[0]).not.toMatch(/\[depth /);
  });

  it('GRF-012/S4 An item is never added twice, nor once it is in the inner ring', async () => {
    const fx = gitFixture('spec-impact-reach');
    const impact = await impactOf(fx, 'PRV-001', '--depth', '5');

    const reverify = ids(impact.reverify);
    const excluded = new Set([...ids(impact.mustChange), ...impact.changed]);
    expect(new Set(reverify).size).toBe(reverify.length);
    expect(reverify.filter((id) => excluded.has(id))).toEqual([]);
    expect(impact.reverify.find(({ id }) => id === 'CNV-001')?.depth).toBe(1);
  });

  it('GRF-012/S5 Depth 1 written out is the default', async () => {
    const fx = gitFixture('spec-impact-reach');
    const defaultOutput = await impactOutput(fx, 'PRV-001', '--format', 'json');
    const explicitOutput = await impactOutput(fx, 'PRV-001', '--depth', '1', '--format', 'json');

    expect(explicitOutput).toBe(defaultOutput);
    const { reverify } = JSON.parse(explicitOutput) as Impact;
    expect(reverify.filter((item) => Object.hasOwn(item, 'depth'))).toEqual([]);
  });
});
