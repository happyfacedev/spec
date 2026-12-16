// The completeness checks (models/completeness/): the contract-to-code map and the classified exports.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCodeMap, codeMapPath, declares, type MapEntry } from '../../models/completeness/code-map';
import { build, classifiedPath } from '../../models/completeness/exports';
import { tempDir } from '../tmp';

const CONTRACTS = [
  '# contracts',
  '',
  '### demo.Greet',
  'Kind: operation · Status: active',
  'Says hello.',
  '',
  '#### demo.Greet.name',
  'Who to greet. Type: string',
  '',
  '### demo.Settings',
  'Kind: type · Status: active',
  'The settings.',
  '',
  '### demo.Old',
  'Kind: type · Status: removed · Superseded by: demo.Settings',
  'Gone.',
].join('\n');

const SOURCE = [
  'export function greet(name: string): string { return `hello ${name}`; }',
  'export const SettingsSchema = { retries: 3, nested: { depth: 1 } };',
  'export interface Shape { readonly area: number }',
  'export class Box { size = 1; grow(): void {} }',
].join('\n');

const TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, types: [], skipLibCheck: true }, include: ['src'] });

function project(files: Record<string, string> = {}, map?: Record<string, MapEntry>): string {
  const root = tempDir('code-map-');
  const all: Record<string, string> = {
    'tsconfig.json': TSCONFIG,
    'spec/modules/demo/contracts.md': CONTRACTS,
    'src/demo.ts': SOURCE,
    [codeMapPath]: JSON.stringify({ formatVersion: 1, contracts: map ?? {
      'demo.Greet': { symbol: 'greet', file: 'src/demo.ts' },
      'demo.Settings': { symbol: 'SettingsSchema.retries', file: 'src/demo.ts' },
    } }),
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

describe('checkCodeMap', () => {
  it('accepts a map whose every live contract names a declared symbol, and ignores a removed contract', () => {
    const report = checkCodeMap(project());
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({ live: 2, mapped: 2, decidedNull: 0 });
  });

  it('reports a renamed symbol with the contract ID, and says where a declaration of that name is now', () => {
    const root = project({ 'src/demo.ts': SOURCE.replace('function greet', 'function salute'), 'src/other.ts': 'export function greet(): void {}' });
    expect(checkCodeMap(root).problems).toEqual([
      'demo.Greet: greet is not declared in src/demo.ts (renamed, removed, or only mentioned in a comment); a declaration exists in src/other.ts',
    ]);
  });

  it('reports a symbol that only a comment, a string or a call mentions', () => {
    const root = project({ 'src/demo.ts': [
      '// export function greet(name: string): string',
      "const note = 'function greet()';",
      'export function other(): void { /* greet */ greet(); }',
      'export const x = greet;',
      'export const SettingsSchema = { // retries: 3',
      '  depth: 1 };',
    ].join('\n') });
    expect(checkCodeMap(root).problems.map((p) => p.split(' ')[0])).toEqual(['demo.Greet:', 'demo.Settings:']);
  });

  it('reports a member that the owner no longer has', () => {
    const root = project({ 'src/demo.ts': SOURCE.replace('retries: 3, ', '') });
    expect(checkCodeMap(root).problems).toEqual(['demo.Settings: SettingsSchema.retries is not declared in src/demo.ts (renamed, removed, or only mentioned in a comment)']);
  });

  it('reports a missing file', () => {
    const root = project({}, { 'demo.Greet': { symbol: 'greet', file: 'src/gone.ts' }, 'demo.Settings': { symbol: 'Box.grow', file: 'src/demo.ts' } });
    expect(checkCodeMap(root).problems).toEqual(['demo.Greet: src/gone.ts does not exist (symbol greet)']);
  });

  it('reports a live contract that is missing from the map', () => {
    const root = project({}, { 'demo.Greet': { symbol: 'greet', file: 'src/demo.ts' } });
    const [problem, ...rest] = checkCodeMap(root).problems;
    expect(rest).toEqual([]);
    expect(problem).toMatch(/^demo\.Settings: live contract \(spec\/modules\/demo\/contracts\.md\) is not in models\/completeness\/code-map\.json/);
  });

  it('reports a map entry for a removed contract, and for one the spec does not have', () => {
    const root = project({}, {
      'demo.Greet': { symbol: 'greet', file: 'src/demo.ts' },
      'demo.Settings': { symbol: 'Shape', file: 'src/demo.ts' },
      'demo.Old': { symbol: 'Box', file: 'src/demo.ts' },
      'demo.Ghost': { symbol: 'Box', file: 'src/demo.ts' },
    });
    expect(checkCodeMap(root).problems.map((p) => p.split(':')[0])).toEqual(['demo.Old', 'demo.Ghost']);
  });

  it('counts a null entry with a reason as decided, and refuses one without', () => {
    const decided = checkCodeMap(project({}, { 'demo.Greet': { symbol: 'greet', file: 'src/demo.ts' }, 'demo.Settings': { symbol: null, reason: 'a data file' } }));
    expect(decided).toMatchObject({ problems: [], mapped: 1, decidedNull: 1 });
    const bare = checkCodeMap(project({}, { 'demo.Greet': { symbol: 'greet', file: 'src/demo.ts' }, 'demo.Settings': { symbol: null } }));
    expect(bare.problems).toEqual(['demo.Settings: mapped to null without a reason']);
  });
});

describe('declares', () => {
  const ts = async () => (await import('typescript')).default;
  it('finds top-level declarations of every kind and members at any depth, and nothing else', async () => {
    const { createSourceFile, ScriptTarget } = await ts();
    const source = createSourceFile('a.ts', [
      'function f() {}', 'class C { m() {} p = 1 }', 'interface I { a: string }', 'type T = { b: number }', 'enum E { X }',
      'const S = z.object({ k: z.string(), deep: { j: 1 } });', 'function g() { const hidden = 1; }',
    ].join('\n'), ScriptTarget.Latest, true);
    for (const symbol of ['f', 'C', 'C.m', 'C.p', 'I', 'I.a', 'T', 'T.b', 'E', 'E.X', 'S', 'S.k', 'S.deep', 'S.j']) expect(declares(source, symbol), symbol).toBe(true);
    for (const symbol of ['hidden', 'C.q', 'I.b', 'f.x', 'S.z', 'Nope', 'C.m.x', '']) expect(declares(source, symbol), symbol).toBe(false);
  });
});

describe('exports', () => {
  const classified = (root: string, exports: Record<string, unknown>): void => {
    writeFileSync(join(root, classifiedPath), JSON.stringify({ formatVersion: 1, exports }));
  };

  it('accepts exports that a mapped symbol names or that carry a class', () => {
    const root = project({ 'src/demo.ts': `${SOURCE}\nexport function helper(): void {}` });
    classified(root, {
      'src/demo.ts#Shape': { class: 'internal-helper', reason: 'type only' },
      'src/demo.ts#Box': { class: 'internal-helper', reason: 'plumbing' },
      'src/demo.ts#helper': { class: 'internal-helper', reason: 'plumbing' },
    });
    expect(build(root).problems).toEqual([]);
  });

  it('reports a new export no mapped symbol names and no class covers, with the class its call graph suggests', () => {
    const root = project({ 'src/demo.ts': `${SOURCE}\nexport function helper(): void {}\nexport function fresh(): string { return greet('x'); }` });
    classified(root, {
      'src/demo.ts#Shape': { class: 'internal-helper', reason: 'type only' },
      'src/demo.ts#Box': { class: 'internal-helper', reason: 'plumbing' },
      'src/demo.ts#helper': { class: 'internal-helper', reason: 'plumbing' },
    });
    expect(build(root).problems).toEqual([`src/demo.ts#fresh: unowned export with no class (suggested: internal-helper, no caller in src/); add it to ${classifiedPath}`]);
  });

  it('reports a class whose export is gone or has become mapped', () => {
    const root = project();
    classified(root, {
      'src/demo.ts#Shape': { class: 'internal-helper', reason: 'type only' },
      'src/demo.ts#Box': { class: 'internal-helper', reason: 'plumbing' },
      'src/demo.ts#greet': { class: 'internal-helper', reason: 'now named by demo.Greet' },
      'src/demo.ts#vanished': { class: 'internal-helper', reason: 'gone' },
    });
    expect(build(root).problems.map((p) => p.split(':')[0])).toEqual(['src/demo.ts#greet', 'src/demo.ts#vanished']);
  });
});
