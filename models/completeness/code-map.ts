// The contract-to-code map: which declaration of `src/` implements each live contract of the spec. The map lives in
// `traceability/code-map.json` (the implementer keeps it current with the code, see traceability/README.md), not in the spec: the spec stays free of code names, and tests keep driving behaviour
// through the CLI entry point. This check keeps the map honest.
//
//   npx tsx models/completeness/code-map.ts
//
// For every contract (a `###` heading of `spec/modules/*/contracts.md` and `contracts/*.md`) whose status is not `removed`:
//   - the map must list it, with a symbol and the `src/` file that declares it, or with `null` and the reason it has no symbol;
//   - the symbol must be a real declaration in that file, found in the syntax tree (comments and strings never count): a function,
//     class, interface, type alias, enum or variable at the top level, or `Owner.member` for a method, property, schema property or
//     enum member inside the owner's declaration.
// A map entry for a contract that is removed or absent from the spec is an error too.
//
// Exit 1 on any error; each names its contract ID.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { parseSpec } from '../../src/core/parse/spec';
import { buildIndex, statusOf } from '../../src/core/units';
import { loadDir } from '../../src/io/fs';

const defaultRoot = resolve(fileURLToPath(import.meta.url), '../../..');
export const codeMapPath = 'traceability/code-map.json';

export interface MapEntry {
  /** `Name` for a top-level declaration, `Owner.member` for a member of one; `null` when no symbol implements the contract. */
  readonly symbol: string | null;
  /** `src/...` path of the file that declares the symbol (left out with a `null` symbol). */
  readonly file?: string;
  /** With a `null` symbol: why the contract has none. */
  readonly reason?: string;
}

export interface CodeMap {
  readonly formatVersion: 1;
  readonly contracts: Record<string, MapEntry>;
}

export interface Contract {
  readonly id: string;
  readonly status: string;
  /** Spec-relative path of the file that declares it. */
  readonly file: string;
}

/** Every `###` contract of the spec, with its status. */
export function specContracts(specRoot: string): Contract[] {
  const out: Contract[] = [];
  const files = globSync('modules/*/contracts.md', { cwd: specRoot }).concat(globSync('modules/*/contracts/*.md', { cwd: specRoot })).sort();
  for (const file of files) {
    let id: string | null = null;
    let fenced = false;
    for (const line of readFileSync(join(specRoot, file), 'utf8').split('\n')) {
      if (/^(```|~~~)/.test(line)) fenced = !fenced;
      if (fenced) continue;
      const heading = /^### (\S+)\s*$/.exec(line);
      if (heading?.[1]) { id = heading[1]; continue; }
      if (/^#{1,6} /.test(line)) { id = null; continue; }
      const kind = id === null ? null : /^Kind:.*\bStatus:\s*(\w+)/.exec(line);
      if (id !== null && kind?.[1]) { out.push({ id, status: kind[1], file }); id = null; }
    }
  }
  return out;
}

const MEMBER_NAME = (name: ts.Node | undefined): string | null =>
  name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) ? name.text : null;

function isMember(node: ts.Node): node is ts.NamedDeclaration {
  return ts.isPropertySignature(node) || ts.isMethodSignature(node) || ts.isPropertyDeclaration(node) || ts.isMethodDeclaration(node)
    || ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)
    || ts.isEnumMember(node);
}

/** The top-level declarations of a source file that carry `name`. */
function topLevel(source: ts.SourceFile, name: string): ts.Node[] {
  const found: ts.Node[] = [];
  for (const st of source.statements) {
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)
      || ts.isEnumDeclaration(st)) && st.name?.text === name) found.push(st);
    else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (MEMBER_NAME(d.name) === name) found.push(d);
  }
  return found;
}

/** Whether `symbol` (`Name` or `Owner.member`) is a real declaration in the parsed file. */
export function declares(source: ts.SourceFile, symbol: string): boolean {
  const [owner, member, ...rest] = symbol.split('.');
  if (!owner || rest.length > 0 || member === '') return false;
  const owners = topLevel(source, owner);
  if (member === undefined) return owners.length > 0;
  let hit = false;
  const visit = (n: ts.Node): void => {
    if (hit) return;
    if (isMember(n) && MEMBER_NAME(n.name) === member) { hit = true; return; }
    ts.forEachChild(n, visit);
  };
  for (const o of owners) visit(o);
  return hit;
}

const parsed = new Map<string, ts.SourceFile | null>();
function parse(root: string, file: string): ts.SourceFile | null {
  const key = `${root}\0${file}`;
  if (!parsed.has(key)) {
    const path = join(root, file);
    parsed.set(key, existsSync(path) ? ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true) : null);
  }
  return parsed.get(key) ?? null;
}

export function loadCodeMap(root = defaultRoot): CodeMap {
  const path = join(root, codeMapPath);
  if (!existsSync(path)) return { formatVersion: 1, contracts: {} };
  return JSON.parse(readFileSync(path, 'utf8')) as CodeMap;
}

/** Every symbol name the map uses, split at the dots: the names an export check counts as named by a contract. */
export function mappedNames(root = defaultRoot): Set<string> {
  const names = new Set<string>();
  for (const entry of Object.values(loadCodeMap(root).contracts)) {
    for (const part of (entry.symbol ?? '').split('.')) if (part !== '') names.add(part);
  }
  return names;
}

export interface CodeMapReport {
  readonly live: number;
  readonly mapped: number;
  readonly decidedNull: number;
  readonly problems: string[];
}

export function checkCodeMap(root = defaultRoot): CodeMapReport {
  parsed.clear();
  const map = loadCodeMap(root);
  const problems: string[] = [];
  const specRoot = join(root, 'spec');
  const live = specContracts(specRoot).filter((c) => c.status !== 'removed');
  // Whole contracts need mappings. Individual members can also map to their specific declarations.
  const members = Object.keys(map.contracts).filter((id) => id.split('.').length === 3);
  if (members.length > 0) {
    const index = buildIndex(parseSpec(loadDir(specRoot)));
    for (const id of members) {
      const field = index.byId.get(id);
      if (field?.type === 'field' && statusOf(field, index.byId) !== 'removed') {
        live.push({ id, file: field.file, status: field.status });
      }
    }
  }
  const liveIds = new Set(live.map((c) => c.id));
  let mapped = 0;
  let decidedNull = 0;
  for (const { id, file } of live) {
    const entry = map.contracts[id];
    if (entry === undefined) { problems.push(`${id}: live contract (spec/${file}) is not in ${codeMapPath}; map it to the symbol that implements it, or to null with a reason`); continue; }
    if (entry.symbol === null) {
      if ((entry.reason ?? '').trim() === '') problems.push(`${id}: mapped to null without a reason`);
      else decidedNull++;
      continue;
    }
    mapped++;
    if (entry.file === undefined || !/^src\/.+\.ts$/.test(entry.file)) { problems.push(`${id}: ${entry.symbol} needs the src/ file that declares it, not ${entry.file ?? 'none'}`); continue; }
    const source = parse(root, entry.file);
    if (source === null) { problems.push(`${id}: ${entry.file} does not exist (symbol ${entry.symbol})`); continue; }
    if (!declares(source, entry.symbol)) {
      const elsewhere = globSync('src/**/*.ts', { cwd: root }).sort().filter((f) => f !== entry.file && ((s) => s !== null && declares(s, entry.symbol ?? ''))(parse(root, f)));
      problems.push(`${id}: ${entry.symbol} is not declared in ${entry.file} (renamed, removed, or only mentioned in a comment)${elsewhere.length ? `; a declaration exists in ${elsewhere.join(', ')}` : ''}`);
    }
  }
  for (const id of Object.keys(map.contracts)) {
    if (!liveIds.has(id)) problems.push(`${id}: in ${codeMapPath}, but the spec has no live contract of that ID (removed or absent); remove the entry`);
  }
  return { live: live.length, mapped, decidedNull, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = performance.now();
  const report = checkCodeMap();
  console.log(`${String(report.live)} live contracts: ${String(report.mapped)} mapped to a declared symbol, ${String(report.decidedNull)} decided null (${String(Math.round(performance.now() - started))} ms)`);
  for (const p of report.problems) console.error(p);
  process.exit(report.problems.length === 0 ? 0 : 1);
}
