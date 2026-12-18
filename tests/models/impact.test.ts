// The model impact index (models/impact.ts): which spec units the executable models cite.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { buildImpact, impactPath, render, writeImpact } from '../../models/impact';
import { citedText } from '../../src/io/model-impact';
import { testGitEnv } from '../git-environment';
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

describe('the scanner of an intent file', () => {
  it('reads a comment after a template literal with substitutions, a regular expression and a division', () => {
    const root = project({
      'models/e/m.invariants.ts': [
        'const a = `the ${stage} edits no files`; // PIP-002/R4',
        "const b = /['\"]\\/\\/ not a comment/.test(x) ? 1 : 2; // CLI-009/R1",
        'const c = total / 2; // PIP-002/R8',
        "const d = 'a // not a comment PIP-002/R9';",
        'const e = `nested ${`inner ${x}`} PIP-002/R10`; /* CLI-009/S6 */',
      ].join('\n'),
    });
    expect(Object.keys(buildImpact(root).units)).toEqual(['CLI-009', 'CLI-009/R1', 'CLI-009/S6', 'PIP-002', 'PIP-002/R4', 'PIP-002/R8']);
  });

  it('reads the rule of check and seen with a call or an object as its first argument, and not that of a method or a label', () => {
    const root = project({
      'models/f/m.invariants.ts': [
        "check(scan({ a: [1, 2] }, 'x'), 'PIP-002/R2', () => true);",
        "seen(`w ${name}`, 'PIP-002/R3', () => true);",
        "other.check('n', 'PIP-002/R5', () => true);",
        "const x = { name: 'n', rule: 'CLI-009/S1' };",
        "const y = { label: 'PIP-002/R7' };",
      ].join('\n'),
    });
    expect(Object.keys(buildImpact(root).units)).toEqual(['CLI-009', 'CLI-009/S1', 'PIP-002', 'PIP-002/R2', 'PIP-002/R3']);
  });

  it('reads this repository\'s intent files the way the TypeScript compiler does, plus the comments that follow a template literal', () => {
    const files = ['models/pipeline/stage_order.invariants.ts', 'models/pipeline/stage_order.admission.invariants.ts'];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
      const rules: string[] = [];
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'rule' && ts.isStringLiteralLike(node.initializer)) rules.push(node.initializer.text);
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === 'check' || node.expression.text === 'seen')) {
          const rule = node.arguments[1];
          if (rule && ts.isStringLiteralLike(rule)) rules.push(rule.text);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      const comments: string[] = [];
      const scanner = ts.createScanner(ts.ScriptTarget.ESNext, false, ts.LanguageVariant.Standard, text);
      for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
        if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) comments.push(scanner.getTokenText());
      }
      const cited = new Set(citedText(file, text));
      for (const item of [...rules, ...comments]) expect(cited, `${file}: ${item}`).toContain(item);
    }
  });
});

describe('the impact report', () => {
  it('is computed from the models, never read, and written only when asked', () => {
    const root = project({ 'models/g/m.qnt': '// PIP-002/R2' });
    const target = join(root, impactPath);
    expect(writeImpact(root)).toMatchObject({ features: 1, models: 1, written: false });
    expect(existsSync(target)).toBe(false);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, 'stale\n');
    expect(writeImpact(root).written).toBe(false);
    expect(readFileSync(target, 'utf8')).toBe('stale\n');
    expect(writeImpact(root, true).written).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe(render(buildImpact(root)));
    expect(writeImpact(root, true).written).toBe(false);
  });

  it('is not tracked by git', () => {
    const tracked = execFileSync('git', ['ls-files', impactPath], { cwd: process.cwd(), env: testGitEnv(), encoding: 'utf8' });
    expect(tracked).toBe('');
    expect(execFileSync('git', ['check-ignore', impactPath], { cwd: process.cwd(), env: testGitEnv(), encoding: 'utf8' }).trim()).toBe(impactPath);
  });
});
