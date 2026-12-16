// PIP-036: the models a ticket touches, named in every role's brief with that role's instruction.
// Run on chat-mini: PROP-201 touches providers.ProviderId, PRV-001 and SET-001 (and not CNV-003, a neighbour).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type BriefInput, type ModelImpact, buildBrief, estimateTokens } from '../../src/core/brief';
import { readModelImpact } from '../../src/io/model-impact';
import { loadFixture } from '../helpers';
import { tempDir } from '../tmp';

const fx = loadFixture();
const index: ModelImpact = {
  units: {
    'PRV-001': ['models/workspace/lock.qnt'],
    'PRV-001/S1': ['models/workspace/lock.qnt'],
    'PRV-001/S2': ['models/workspace/lock.qnt'],
    'SET-001': ['models/workspace/lock.qnt'],
    'CNV-003': ['models/order.invariants.ts'],
    'CNV-003/R2': ['models/order.invariants.ts'],
  },
  models: { 'models/workspace/lock.qnt': { gate: 'models/workspace/lock.gate.json' }, 'models/order.invariants.ts': {} },
};
const brief = (role: string, id: string, extra: Partial<BriefInput> = {}) => buildBrief({ ...fx, role, id, ...extra });
const groupsOf = (text: string) => text.split('\n').filter((l) => l.startsWith('## ')).map((l) => l.slice(3));
const group = (text: string, name: string) => new RegExp(`(?:^|\\n)## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(text)?.[1] ?? '';
const LINE = '- models/workspace/lock.qnt (gate models/workspace/lock.gate.json): PRV-001/S1, S2; SET-001';

describe('PIP-036 executable models in a brief', () => {
  const ROLE_LINES: Readonly<Record<string, RegExp>> = {
    'spec-writer': /^These models cite features this ticket touches\. Update the invariants and witnesses in their \*\.invariants\.ts files with the spec change, and state in your report the behaviour the models must follow/,
    tester: /^These models cite features this ticket touches\. Update the model so it matches the intended behaviour: the variant .*known findings and runs.*witnesses.*Run `npm run models`\.$/,
    implementer: /^These models cite features this ticket touches\. Keep `npm run models` green with your change\. A model that no longer matches the code or the spec is a blocker: name it in your report\.$/,
    'spec-review': /^These models cite features this ticket touches\. Check that the model change matches the spec change .*the guard's Review list: `npm run models -- --guard <base>`\.$/,
    reviewer: /^These models cite features this ticket touches\. Check that the model change matches the spec change .*the guard's Review list: `npm run models -- --guard <base>`\.$/,
  };

  it('PIP-036/S1 A ticket that touches a modelled feature is told which models to update, in the words of each role', () => {
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      const text = brief(role, 'PROP-201', { models: index });
      const groups = groupsOf(text);
      expect(groups.slice(-3), role).toEqual(['Executable models', 'Neighbours', 'Expand']);
      const models = group(text, 'Executable models');
      expect(models.split('\n')[0], role).toMatch(ROLE_LINES[role] as RegExp);
      expect(models.split('\n').slice(1).filter((l) => l !== ''), role).toEqual([LINE]);
      expect(models).not.toContain('order.invariants.ts\n');
      expect(models).not.toContain('- models/order.invariants.ts');
    }
    // A brief over its budget keeps the group whole: no step of PIP-013 touches it.
    for (const role of ['implementer', 'tester']) {
      const full = brief(role, 'PROP-201', { models: index });
      const cut = brief(role, 'PROP-201', { models: index, budgets: { [`brief.${role}`]: estimateTokens(full) - 400 } });
      expect(cut.length, role).toBeLessThan(full.length);
      expect(group(cut, 'Executable models'), role).toBe(group(full, 'Executable models'));
    }
  });

  it('PIP-036/S1 gives each role its own line', () => {
    const lines = ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']
      .map((role) => group(brief(role, 'PROP-201', { models: index }), 'Executable models').split('\n')[0]);
    // Each of the five roles reads a different line.
    expect(new Set(lines).size).toBe(5);
    expect(lines[2]).toContain('npm run models');
    expect(lines[0]).toContain('*.invariants.ts');
    expect(lines[3]).toContain('blocker');
    expect(lines[1]).toContain("guard's Review list");
    expect(lines[4]).toContain("guard's Review list");
  });

  it('PIP-036/S1 lists the models in file order, eight at most, with a gate part only when a model has one', () => {
    const many: ModelImpact = {
      units: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`PRV-001/S${i + 1}`, [`models/m${String.fromCharCode(106 - i)}.qnt`]])),
      models: {},
    };
    const lines = group(brief('spec-writer', 'PROP-201', { models: many }), 'Executable models').split('\n').slice(1).filter((l) => l !== '');
    expect(lines).toHaveLength(9);
    expect(lines[0]).toBe('- models/ma.qnt: PRV-001/S10');
    expect(lines[7]).toBe('- models/mh.qnt: PRV-001/S3');
    expect(lines[8]).toBe('- and 2 more: see models/_generated/impact.json');
  });

  it('PIP-036/S2 No index, no group', () => {
    const none = brief('spec-writer', 'PROP-201');
    expect(groupsOf(none)).not.toContain('Executable models');
    // A model that cites only a feature outside the ticket's scope adds nothing.
    const elsewhere: ModelImpact = { units: { 'CNV-003': ['models/order.invariants.ts'] }, models: {} };
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      expect(brief(role, 'PROP-201', { models: elsewhere })).toBe(brief(role, 'PROP-201'));
      expect(groupsOf(brief(role, 'PROP-201', { models: { units: {}, models: {} } }))).not.toContain('Executable models');
    }
    // A brief for a unit has no ticket, so it holds no such group, whatever the index lists.
    for (const role of ['spec-writer', 'spec-review', 'tester', 'implementer', 'reviewer']) {
      expect(groupsOf(brief(role, 'PRV-001', { models: index }))).not.toContain('Executable models');
    }
  });

  it('PIP-036/S2 reads the index from the project root and ignores one that does not read', () => {
    const root = tempDir('model-index-');
    expect(readModelImpact(root)).toBeNull();
    const put = (text: string) => {
      const file = join(root, 'models/_generated/impact.json');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
    put('not json');
    expect(readModelImpact(root)).toBeNull();
    put('{"units": [], "models": {}}');
    expect(readModelImpact(root)).toBeNull();
    put(JSON.stringify({ formatVersion: 1, ...index }));
    expect(readModelImpact(root)).toEqual(index);
  });
});
