import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { run } from '../../src/cli/run';
import type { Finding } from '../../src/core/findings';
import type { Graph } from '../../src/core/graph';
import type { ShownUnit } from '../../src/core/show';
import { LINT_BASE, baseWith, tempDir } from '../helpers';

export const ALP = 'modules/alpha/features/ALP-001-make-a-widget.md';
export const BET = 'modules/beta/features/BET-001-order-a-widget.md';
export const ALPHA_CONTRACTS = 'modules/alpha/contracts.md';
export const UI = 'ui/UI-001-widget-card.md';
export const INV = 'core/invariants.md';
export const RULE = '- R1: Every widget has a size (INV-001)';
export const ORDER_GIVEN = 'Given alpha.WidgetMade was emitted for a widget';
export const ORDER_SIZE = 'And alpha.Widget.size is 2';
export const ORDER_WHEN = 'When the user orders it';
export const ORDER_THEN = 'Then beta.Order.total is 20';

export const baseFile = (file: string): string => readFileSync(join(LINT_BASE, 'spec', file), 'utf8');
export const append = (text: string, extra: string): string => `${text.trimEnd()}\n\n${extra}\n`;
export const betSteps = (...steps: string[]): string => baseFile(BET).replace(
  [ORDER_GIVEN, ORDER_SIZE, ORDER_WHEN, ORDER_THEN].join('\n'), steps.join('\n'),
);
export const betWithEventExample = (): string => betSteps(
  'Given a widget exists', ORDER_SIZE, ORDER_WHEN + ' next to `alpha.WidgetMade`', ORDER_THEN, 'And alpha.WidgetMade is emitted',
);
export const fence = (delimiter: string, tag: string, contents: string): string => `${delimiter}${tag}\n${contents}\n${delimiter}`;
export const makeWidget = '### alpha.MakeWidget\nKind: operation · Status: active\nMakes a widget.\nOutput: alpha.Widget';
export const tooSmall = '### alpha.TooSmall\nKind: error · Status: active\nThe requested size is too small.';

export function lineOf(text: string, sourceLine: string): number {
  const at = text.split('\n').indexOf(sourceLine);
  expect(at, `fixture contains ${sourceLine}`).toBeGreaterThanOrEqual(0);
  return at + 1;
}

// A fresh on-disk format 2 base spec, without Git or generated output.
export function citationProject(files: Record<string, string> = {}) {
  const dir = tempDir('spec-citations-');
  cpSync(LINT_BASE, dir, { recursive: true });
  const root = join(dir, 'spec');
  const write = (file: string, data: string | Uint8Array): void => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  };
  for (const [file, text] of Object.entries(files)) write(file, text);
  const cli = (...argv: string[]) => run({ argv: [...argv, '--root', root], env: {}, cwd: dir, scriptPath: undefined });
  return {
    write,
    async graph(): Promise<Graph> {
      const out = await cli('build');
      expect(out.code, out.stderr).toBe(0);
      expect(out.stdout).toContain('wrote _generated/graph.json');
      return JSON.parse(readFileSync(join(root, '_generated/graph.json'), 'utf8')) as Graph;
    },
    async show(id: string, ...args: string[]): Promise<string> {
      const out = await cli('show', id, ...args);
      expect(out.code, out.stderr).toBe(0);
      return out.stdout;
    },
    async showJson(id: string): Promise<ShownUnit & { spec: string }> {
      const out = await cli('show', id, '--format', 'json');
      expect(out.code, out.stderr).toBe(0);
      return JSON.parse(out.stdout) as ShownUnit & { spec: string };
    },
    async lint(...args: string[]) {
      const out = await cli('lint', '--format', 'json', ...args);
      expect(out.code, out.stderr).toBeLessThan(2);
      return { code: out.code, findings: (JSON.parse(out.stdout) as { findings: Finding[] }).findings };
    },
  };
}

export function citesOf(graph: Graph, id = 'BET-001/S1'): string[] {
  const scenario = graph.scenarios.find((s) => s.id === id);
  expect(scenario, id).toBeDefined();
  return scenario?.cites ?? [];
}

// The generated graph does not serialize step attachments.
export function stepData(files: Record<string, string>, scenario: string, step: string): string | undefined {
  const { spec } = baseWith(files);
  return spec.features.flatMap((f) => f.scenarios).find((s) => s.id === scenario)?.steps.find((s) => s.text === step)?.attachment;
}

export function backlinks(stdout: string, kind: 'Used by' | 'Cited by'): string[] {
  const lines = (stdout.split('\n## Backlinks (generated)\n')[1] ?? '').split('\n');
  const at = lines.indexOf(`${kind}:`);
  if (at < 0) return [];
  const entries: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith('- ')) break;
    entries.push(line);
  }
  return entries;
}
