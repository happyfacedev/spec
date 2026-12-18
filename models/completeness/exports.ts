// Which exported symbols of `src/` no contract names. The contract-to-code map (`traceability/code-map.json`, checked by `code-map.ts`)
// says which code implements each contract, so an export that no mapped symbol names is either plumbing or behaviour the spec does
// not cover yet. An export that code reachable from a mapped symbol uses is plumbing of that contract: it is an internal helper and
// needs no entry, however new it is. Any other unowned export needs a reviewed class in `traceability/exports-classified.json`.
//
//   npx tsx models/completeness/exports.ts
//
// The script also writes the list of unowned exports to `models/_generated/unowned-exports.json`, a local report that git ignores.
// For an export that is neither named, reached nor classified it prints the class its call graph suggests and the JSON entry to review.
//
// Exit 1 when an unowned export is unreachable and has no class, or a class belongs to an export that is gone, now owned, or of
// another class kind.
// A class is one of:
//   internal-helper: no observable behaviour of its own; it serves the code that a contract does name;
//   re-export:       the name only re-exports a declaration of another file;
//   candidate:       it produces output, writes files or decides something that no contract covers; `owner` names the module
//                    that should own it.
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { codeMapPath, mappedNames } from './code-map';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '../../..');
export const classifiedPath = 'traceability/exports-classified.json';
export const unownedPath = 'models/_generated/unowned-exports.json';

export const CLASSES = ['internal-helper', 're-export', 'candidate'] as const;
export type ExportClass = (typeof CLASSES)[number];

export interface ExportEntry {
  /** `src/...` path of the module that exports the name. */
  readonly file: string;
  readonly name: string;
  readonly kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'const' | 're-export';
  /** The export only re-exports a declaration made in another file. */
  readonly reExport: boolean;
}

export interface Classified {
  readonly class: ExportClass;
  readonly reason: string;
  /** Candidates only: the spec module that should own it. */
  readonly owner?: string;
}

function kindOf(symbol: ts.Symbol, checker: ts.TypeChecker): ExportEntry['kind'] {
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const f = target.flags;
  if (f & ts.SymbolFlags.Function) return 'function';
  if (f & ts.SymbolFlags.Class) return 'class';
  if (f & ts.SymbolFlags.Interface) return 'interface';
  if (f & ts.SymbolFlags.Enum) return 'enum';
  if (f & ts.SymbolFlags.TypeAlias) return 'type';
  // A schema is both a value and, usually, a type of the same name: the value is what a reader imports.
  return 'const';
}

function sourceProgram(root = defaultRoot): { program: ts.Program; files: string[] } {
  const files = globSync('src/**/*.ts', { cwd: root }).sort().map((f) => resolve(root, f));
  const config = ts.readConfigFile(join(root, 'tsconfig.json'), (file) => ts.sys.readFile(file));
  const options = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options;
  return { program: ts.createProgram(files, options), files };
}

/** Every name each `src/**\/*.ts` module exports, in one stable order (file, then name). */
export function allExports(shared = sourceProgram(), root = defaultRoot): ExportEntry[] {
  const { program, files } = shared;
  const checker = program.getTypeChecker();
  const out: ExportEntry[] = [];
  for (const source of program.getSourceFiles()) {
    if (!files.includes(source.fileName)) continue;
    const moduleSymbol = checker.getSymbolAtLocation(source);
    if (!moduleSymbol) continue;
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const declared = target.declarations?.[0]?.getSourceFile().fileName ?? source.fileName;
      out.push({
        file: relative(root, source.fileName),
        name: symbol.name,
        kind: kindOf(symbol, checker),
        reExport: declared !== source.fileName,
      });
    }
  }
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** The command dispatchers: they reach every command, so a symbol only they reach is no contract's helper. */
const DISPATCHERS = new Set(['run', 'runCommand', 'runInCommand']);

export interface Suggestion {
  readonly how: 'serves-contract' | 'dispatcher-only' | 'no-caller';
  /** For `serves-contract`: the mapped symbol whose code reaches this export. */
  readonly via: string | null;
}

/**
 * Where each top-level declaration of `src/` is reached from, by references in the code. A declaration a mapped symbol reaches
 * serves that contract; one only a dispatcher reaches is a command or decision no contract names; one nothing in `src/` references is
 * exported for tests or not used.
 */
export function suggestions(shared = sourceProgram(), names = mappedNames(), root = defaultRoot): Map<string, Suggestion> {
  const { program, files } = shared;
  const checker = program.getTypeChecker();
  const nodeOf = new Map<ts.Node, string>();
  const byName = new Map<string, string[]>();
  const bodies = new Map<string, ts.Node>();
  const declare = (file: string, name: string, decl: ts.Node, body: ts.Node) => {
    const id = `${file}#${name}`;
    nodeOf.set(decl, id);
    bodies.set(id, body);
    byName.set(name, [...(byName.get(name) ?? []), id]);
  };
  for (const source of program.getSourceFiles()) {
    if (!files.includes(source.fileName)) continue;
    const file = relative(root, source.fileName);
    for (const st of source.statements) {
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name) declare(file, st.name.text, st, st);
      else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isEnumDeclaration(st)) declare(file, st.name.text, st, st);
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) declare(file, d.name.text, d, st);
    }
  }
  const edges = new Map<string, Set<string>>();
  const referenced = new Set<string>();
  for (const [id, body] of bodies) {
    const out = new Set<string>();
    const visit = (n: ts.Node): void => {
      if (ts.isIdentifier(n)) {
        let symbol = checker.getSymbolAtLocation(n);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        for (const d of symbol?.declarations ?? []) {
          const target = nodeOf.get(d);
          if (target !== undefined && target !== id) {
            out.add(target);
            referenced.add(target);
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
    edges.set(id, out);
  }
  const reach = (starts: readonly string[]): Map<string, string> => {
    const seen = new Map<string, string>(starts.map((s) => [s, s]));
    const queue = starts.map((s): [string, string] => [s, s]);
    for (let next = queue.shift(); next; next = queue.shift()) {
      for (const target of edges.get(next[0]) ?? []) {
        if (seen.has(target)) continue;
        seen.set(target, next[1]);
        queue.push([target, next[1]]);
      }
    }
    return seen;
  };
  const roots = [...names].filter((n) => !DISPATCHERS.has(n)).sort().flatMap((n) => byName.get(n) ?? []);
  const fromRoots = reach(roots);
  const out = new Map<string, Suggestion>();
  for (const id of bodies.keys()) {
    const root = fromRoots.get(id);
    out.set(id, root !== undefined ? { how: 'serves-contract', via: root.slice(root.indexOf('#') + 1) }
      : referenced.has(id) ? { how: 'dispatcher-only', via: null } : { how: 'no-caller', via: null });
  }
  return out;
}

export const keyOf = (e: Pick<ExportEntry, 'file' | 'name'>): string => `${e.file}#${e.name}`;

export function loadClassified(root = defaultRoot): Record<string, Classified> {
  const path = join(root, classifiedPath);
  if (!existsSync(path)) return {};
  return (JSON.parse(readFileSync(path, 'utf8')) as { exports: Record<string, Classified> }).exports;
}

export interface Report {
  readonly total: number;
  readonly named: number;
  readonly unowned: (ExportEntry & { class: ExportClass | null; reason: string | null; owner: string | null; derived: boolean })[];
  readonly problems: string[];
}

function suggestion(e: ExportEntry, hint: Suggestion | undefined): string {
  if (e.reExport) return 'suggested: re-export';
  if (hint?.how === 'dispatcher-only') return 'suggested: review as candidate; only the command dispatcher reaches it';
  return 'suggested: internal-helper, no caller in src/';
}

export function build(root = defaultRoot): Report {
  const shared = sourceProgram(root);
  const all = allExports(shared, root);
  const owned = mappedNames(root);
  const classified = loadClassified(root);
  const unowned = all.filter((e) => !owned.has(e.name));
  const problems: string[] = [];
  const seen = new Set(unowned.map(keyOf));
  let hints: Map<string, Suggestion> | undefined;
  for (const key of Object.keys(classified)) {
    if (!seen.has(key)) problems.push(`${key}: classified, but it is not an unowned export now (gone, renamed or named by a symbol of the code map); remove it from ${classifiedPath}`);
  }
  const rows = unowned.map((e) => {
    const c = classified[keyOf(e)];
    if (!c) {
      const s = (hints ??= suggestions(shared, owned, root)).get(keyOf(e));
      if (!e.reExport && s?.how === 'serves-contract') return { ...e, class: 'internal-helper' as const, reason: `reached from ${s.via ?? ''}`, owner: null, derived: true };
      problems.push(`${keyOf(e)}: unowned export that no mapped symbol names or reaches, with no class (${suggestion(e, s)}); add it to ${classifiedPath}, or map the contract it implements in ${codeMapPath}`);
      return { ...e, class: null, reason: null, owner: null, derived: false };
    }
    if (!CLASSES.includes(c.class)) problems.push(`${keyOf(e)}: unknown class "${c.class}"`);
    if ((c.class === 're-export') !== e.reExport) problems.push(`${keyOf(e)}: classed ${c.class}, but it ${e.reExport ? 'is' : 'is not'} a re-export`);
    if (c.class === 'candidate' && !c.owner) problems.push(`${keyOf(e)}: a candidate needs the module that should own it`);
    if (c.reason.trim() === '') problems.push(`${keyOf(e)}: a class needs a reason`);
    return { ...e, class: c.class, reason: c.reason, owner: c.owner ?? null, derived: false };
  });
  return { total: all.length, named: all.length - unowned.length, unowned: rows, problems };
}

export function counts(report: Report): Record<string, number> {
  const out: Record<string, number> = { 'internal-helper': 0, 're-export': 0, candidate: 0, unclassified: 0 };
  for (const e of report.unowned) out[e.class ?? 'unclassified'] = (out[e.class ?? 'unclassified'] ?? 0) + 1;
  return out;
}

/** The text of `models/_generated/unowned-exports.json` for this report: a local report, ignored by git. */
export function generatedText(report: Report): string {
  return `${JSON.stringify({ formatVersion: 1, total: report.total, named: report.named, unowned: report.unowned.length, byClass: counts(report), exports: report.unowned }, null, 2)}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = build();
  mkdirSync(dirname(join(defaultRoot, unownedPath)), { recursive: true });
  writeFileSync(join(defaultRoot, unownedPath), generatedText(report));
  console.log(`${String(report.total)} exports in src/, ${String(report.named)} named by a mapped symbol, ${String(report.unowned.length)} unowned`);
  console.log(JSON.stringify(counts(report)));
  for (const p of report.problems) console.error(p);
  process.exit(report.problems.length === 0 ? 0 : 1);
}
