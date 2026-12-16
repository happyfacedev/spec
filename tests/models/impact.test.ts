// The model impact index (models/impact.ts): which spec units the executable models cite.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildImpact, impactPath, render } from '../../models/impact';
import { tempDir } from '../tmp';

function project(files: Record<string, string>): string {
  const root = tempDir('model-impact-');
  for (const [path, text] of Object.entries({
    'spec/modules/pipeline/features/PIP-002-start-a-stage.md': '',
    'spec/modules/cli/features/CLI-009-report-waits.md': '',
    ...files,
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('buildImpact', () => {
  it('reads rule and scenario IDs from the comments of a Quint model, ranges and lists spelled out', () => {
    const root = project({
      'models/a/lock.qnt': [
        'module lock {',
        '  // PIP-002/R2, R7: one start per ticket',
        '  val x = 1 // CLI-009/S6 and S22',
        '  // PIP-002/S1–S3 and the order of CLI-009/R1',
        '}',
      ].join('\n'),
    });
    const { units, models } = buildImpact(root);
    expect(units['PIP-002']).toEqual(['models/a/lock.qnt']);
    expect(Object.keys(units).filter((id) => id.startsWith('PIP-002/'))).toEqual(['PIP-002/R2', 'PIP-002/R7', 'PIP-002/S1', 'PIP-002/S2', 'PIP-002/S3']);
    expect(Object.keys(units).filter((id) => id.startsWith('CLI-009/'))).toEqual(['CLI-009/R1', 'CLI-009/S6', 'CLI-009/S22']);
    expect(models).toEqual({ 'models/a/lock.qnt': {} });
  });

  it('reads the rule of an invariant and a witness, and the comments, of an intent file', () => {
    const root = project({
      'models/b/order.invariants.ts': [
        "const check = (name, rule, holds) => ({ name, rule, holds });",
        "// CLI-009/R1 holds here",
        "export const invariants = [check('a', 'PIP-002/R2, R3', () => true), { name: 'b', rule: 'CLI-009/S6', violations: () => [] }];",
        "export const witnesses = [{ name: 'w', reached: () => false, label: 'PIP-002/R9 only in a label' }];",
      ].join('\n'),
    });
    const { units } = buildImpact(root);
    expect(Object.keys(units)).toEqual(['CLI-009', 'CLI-009/R1', 'CLI-009/S6', 'PIP-002', 'PIP-002/R2', 'PIP-002/R3']);
  });

  it('keeps only features the spec has: a ticket, an invariant or an unknown prefix is no citation', () => {
    const root = project({ 'models/c/m.qnt': '// INV-003, BUG-005 and PROP-136 and ZZZ-001/R1 and PIP-002/R4' });
    expect(Object.keys(buildImpact(root).units)).toEqual(['PIP-002', 'PIP-002/R4']);
  });

  it('names the gate manifest that goes with a Quint model and skips a model that cites nothing', () => {
    const root = project({ 'models/d/m.qnt': '// PIP-002/R2', 'models/d/m.gate.json': '{}', 'models/d/quiet.qnt': '// nothing here' });
    expect(buildImpact(root).models).toEqual({ 'models/d/m.qnt': { gate: 'models/d/m.gate.json' } });
  });

  it('lists the models of a unit in order and gives the same text for the same models', () => {
    const root = project({ 'models/z.qnt': '// PIP-002/R2', 'models/a.qnt': '// PIP-002/R2' });
    const impact = buildImpact(root);
    expect(impact.units['PIP-002/R2']).toEqual(['models/a.qnt', 'models/z.qnt']);
    expect(render(impact)).toBe(render(buildImpact(root)));
    expect(JSON.parse(render(impact))).toEqual(impact);
  });
});

describe('the committed index', () => {
  it('is what the models cite now; run `npm run models` to regenerate it', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(impactPath, 'utf8')).toBe(render(buildImpact(process.cwd())));
  });
});
