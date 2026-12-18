import { gitEnvironment } from '../src/io/git-environment';
import { citedRuleIds } from '../src/io/model-impact';
import { snapshotTree } from '../src/io/test-run-store';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import { gateSchema, type QuintFailure } from './quint';
import { knownUnspecifiedPath, knownUnspecifiedSchema } from './completeness/coverage';

const gapsPath = 'models/known-gaps.json';
const approvalsPath = 'models/approvals.json';
const invariantFile = /^models\/(?:.*\/)?[^/]+\.invariants\.ts$/;
const quintFile = /^models\/(?!\.mutation\/)(?:.*\/)?[^/]+\.qnt$/;
const gateFile = /^models\/(?!\.mutation\/)(?:.*\/)?[^/]+\.gate\.json$/;

const gapsSchema = z.array(z.strictObject({ model: z.string(), invariant: z.string(), shape: z.string(), finding: z.string() }));
const approvalsSchema = z.array(z.strictObject({
  change: z.string().regex(/^[0-9a-f]{64}$/),
  decision: z.string().regex(/^ADR-\d{3,4}$/),
}));

type Files = ReadonlyMap<string, string>;
type PropertyKind = 'invariant' | 'witness' | 'known gap' | 'variant config'
  | 'known unspecified' | 'gate main' | 'gate test' | 'gate known' | 'gate invariant' | 'gate samples' | 'gate steps'
  | 'gate witness' | 'gate witness samples' | 'gate witness steps';
interface Property {
  path: string;
  kind: PropertyKind;
  name: string;
  identity?: readonly string[];
  body: string;
  /** A witness whose edit needs approval like an invariant's (Quint witnesses). */
  strict?: boolean;
  /** A budget: lowering it needs approval, raising it does not. */
  amount?: number;
}

/** Known findings: ADDING one weakens the gate and needs approval; rewording a reason or removing one is review-visible only. */
const isFinding = (kind: PropertyKind) => kind === 'known gap' || kind === 'known unspecified' || kind === 'gate known';

/** Kinds whose change or removal is review-visible, not a weakening: findings (see above) and the variant config (constants of the gate's main module). */
const isReviewOnly = (kind: PropertyKind) => isFinding(kind) || kind === 'variant config';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

function propertiesIn(path: string, text: string): Property[] {
  const options = { noResolve: true, noLib: true, target: ts.ScriptTarget.ESNext };
  const host = ts.createCompilerHost(options);
  const source = ts.createSourceFile(path, text, options.target, true);
  host.getSourceFile = (name) => name === path ? source : undefined;
  const program = ts.createProgram([path], options, host);
  const syntax = program.getSyntacticDiagnostics(source)[0];
  if (syntax) throw new Error(`${path}: ${ts.flattenDiagnosticMessageText(syntax.messageText, '\n')}`);
  const checker = program.getTypeChecker();
  const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
  const print = (node: ts.Node) => printer.printNode(ts.EmitHint.Unspecified, node, source);

  const topLevel = new Map<ts.Declaration, string>();
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) topLevel.set(statement, statement.name.text);
    if (ts.isVariableStatement(statement)) for (const decl of statement.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) topLevel.set(decl, decl.name.text);
    }
    if (ts.isImportDeclaration(statement)) {
      const module = print(statement.moduleSpecifier);
      const clause = statement.importClause;
      if (clause?.name) topLevel.set(clause, module);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) topLevel.set(bindings, module);
      if (bindings && ts.isNamedImports(bindings)) for (const specifier of bindings.elements) topLevel.set(specifier, module);
    }
  }

  function fingerprint(roots: readonly ts.Node[]): string {
    const referenced = new Map<string, string>();
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        const symbol = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
        for (const decl of symbol?.declarations ?? []) {
          const key = topLevel.get(decl);
          if (key === undefined) continue;
          const signature = print(decl);
          const id = key + ' ' + signature;
          if (referenced.has(id)) continue;
          referenced.set(id, signature);
          ts.forEachChild(decl, visit);
        }
      }
      ts.forEachChild(node, visit);
    };
    for (const root of roots) visit(root);
    return digest(JSON.stringify([roots.map(print), [...referenced.keys()].sort()]));
  }

  const result: Property[] = [];

  function literalName(node: ts.Node | undefined, variable: string, value: string): string | undefined {
    if (!node) return undefined;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && node.text === variable) return value;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'String'
      && node.arguments.length === 1 && !checker.getSymbolAtLocation(node.expression)) {
      return literalName(node.arguments[0], variable, value);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = literalName(node.left, variable, value);
      const right = literalName(node.right, variable, value);
      if (left !== undefined && right !== undefined) return left + right;
    }
    return undefined;
  }

  function addProperty(kind: 'invariant' | 'witness', element: ts.Expression, variable = '', value = '') {
    let name: ts.Node | undefined;
    let predicate: ts.Node | undefined;
    let roots: readonly ts.Node[] = [];
    if (ts.isCallExpression(element) && ts.isIdentifier(element.expression)
      && element.expression.text === (kind === 'invariant' ? 'check' : 'seen')) {
      [name, , predicate] = element.arguments;
      roots = [element.expression, ...element.arguments.slice(2)];
    } else if (ts.isObjectLiteralExpression(element)) {
      const field = (key: string) => element.properties.find((member): member is ts.PropertyAssignment =>
        ts.isPropertyAssignment(member) && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) && member.name.text === key);
      name = field('name')?.initializer;
      predicate = field(kind === 'invariant' ? 'violations' : 'reached')?.initializer;
      // Disallow overrides and computed names that can hide the actual predicate or property name.
      if (element.properties.every((member) => ts.isPropertyAssignment(member) && !ts.isComputedPropertyName(member.name))
        && new Set(element.properties.map((member) => member.name?.getText(source).replace(/^['"]|['"]$/g, ''))).size === element.properties.length
        && predicate) roots = [predicate];
    }
    const label = literalName(name, variable, value);
    if (!label?.trim() || !predicate || roots.length === 0) {
      throw new Error(`${path}:${source.getLineAndCharacterOfPosition(element.getStart(source)).line + 1}: ${kind} needs a literal name and a predicate`);
    }
    result.push({ path, kind, name: label, body: fingerprint(roots) });
  }

  /** Expand the existing finite witness lists without executing model code. */
  function addWitnessSpread(element: ts.SpreadElement) {
    const call = element.expression;
    const method = ts.isCallExpression(call) ? call.expression : undefined;
    const mapper = ts.isCallExpression(call) && call.arguments.length === 1 ? call.arguments[0] : undefined;
    if (method && ts.isPropertyAccessExpression(method) && method.name.text === 'map' && mapper && ts.isArrowFunction(mapper)
      && mapper.parameters.length === 1 && mapper.parameters[0] && ts.isIdentifier(mapper.parameters[0].name) && !ts.isBlock(mapper.body)) {
      let list: ts.Expression = method.expression;
      while (ts.isParenthesizedExpression(list) || ts.isAsExpression(list)) list = list.expression;
      if (ts.isArrayLiteralExpression(list)
        && list.elements.every((item) => ts.isStringLiteralLike(item) || item.kind === ts.SyntaxKind.TrueKeyword || item.kind === ts.SyntaxKind.FalseKeyword)) {
        for (const item of list.elements) {
          const value = ts.isStringLiteralLike(item) ? item.text : item.getText(source);
          addProperty('witness', mapper.body, mapper.parameters[0].name.text, value);
        }
        return;
      }
    }
    throw new Error(`${path}: witness spreads must map a literal string or boolean array to named witnesses`);
  }

  const registries = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) continue;
      const registry = decl.name.text;
      if (registry !== 'invariants' && registry !== 'witnesses') continue;
      const kind = registry === 'invariants' ? 'invariant' : 'witness';
      if (registries.has(registry) || !decl.initializer || !ts.isArrayLiteralExpression(decl.initializer)) {
        throw new Error(`${path} must export ${registry} as one literal array`);
      }
      registries.add(registry);
      for (const element of decl.initializer.elements) {
        if (kind === 'witness' && ts.isSpreadElement(element)) addWitnessSpread(element);
        else addProperty(kind, element);
      }
    }
  }
  if (registries.size === 0) throw new Error(`${path} must export an invariants or witnesses array`);
  return result;
}

// ---- Quint models: `val inv_*` and `val w_*` definitions, and the constants that configure a gate's variant ----

interface QuintItem {
  keyword: string;
  name: string;
  start: number;
  nameAt: number;
  end: number;
  /** Whitespace and comments gone: one token per space, so a reformat is not a change. */
  tokens: string;
  children: QuintItem[];
}

/** Blank out comments (keeping newlines) and leave string literals alone. */
function stripQuintComments(text: string): string {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i] as string;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (text.startsWith('//', i)) {
      const start = i;
      while (i < text.length && text[i] !== '\n') i++;
      out += ' '.repeat(i - start);
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const quintToken = /"(?:[^"\\]|\\.)*"|[A-Za-z_]\w*|\d[\w.]*|\S/g;
const quintItemStart = /(?:pure\s+)?(val|def|action|temporal|run|var|const|type|import|export|assume|module)\b/y;

/** Split a comment-free module body into top-level items: a line that starts a definition keyword at bracket depth 0. */
function quintItems(text: string, path: string, offset = 0): QuintItem[] {
  const starts: number[] = [];
  let depth = 0;
  let lineStart = true;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    } else if (c === '\n') lineStart = true;
    else if (!/\s/.test(c)) {
      if (lineStart && depth === 0) {
        quintItemStart.lastIndex = i;
        if (quintItemStart.test(text)) starts.push(i);
      }
      lineStart = false;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
  }
  if (depth !== 0) throw new Error(`${path}: unbalanced brackets`);
  return starts.map((start, n) => {
    const end = starts[n + 1] ?? text.length;
    const body = text.slice(start, end);
    const keyword = (/^(?:pure\s+)?(\w+)/.exec(body) as RegExpExecArray)[1] as string;
    const prefix = /^(?:pure\s+)?\w+\s+/.exec(body)?.[0] ?? '';
    const name = /^[A-Za-z_]\w*/.exec(body.slice(prefix.length))?.[0] ?? '';
    const open = body.indexOf('{');
    const close = body.lastIndexOf('}');
    const children = keyword === 'module' && open >= 0 && close > open ? quintItems(body.slice(open + 1, close), path, offset + start + open + 1) : [];
    return { keyword, name, start: offset + start, nameAt: offset + start + prefix.length, end: offset + end,
      tokens: (body.match(quintToken) ?? []).join(' '), children };
  });
}

/** The definitions of every module in the file, by qualified module name ('' for items outside a module). */
function quintModules(path: string, text: string): Map<string, QuintItem[]> {
  const modules = new Map<string, QuintItem[]>([['', []]]);
  const collect = (items: readonly QuintItem[], owner: string) => {
    for (const item of items) {
      if (item.keyword !== 'module') {
        modules.get(owner)?.push(item);
        continue;
      }
      const name = owner ? `${owner}.${item.name}` : item.name;
      if (modules.has(name)) throw new Error(`${path}: duplicate module ${JSON.stringify(name)}`);
      modules.set(name, []);
      collect(item.children, name);
    }
  };
  collect(quintItems(stripQuintComments(text), path), '');
  return modules;
}

function quintProperties(path: string, text: string): Property[] {
  const result: Property[] = [];
  for (const [module, items] of quintModules(path, text)) {
    for (const item of items) {
      const prefix = item.keyword === 'val' ? /^(inv|w)_/.exec(item.name)?.[1] : undefined;
      if (!prefix) continue;
      result.push({ path, kind: prefix === 'inv' ? 'invariant' : 'witness', name: item.name, identity: [module, item.name], body: digest(item.tokens), strict: true });
    }
  }
  return result;
}

/** What configures a variant: its `const` parameters and `import ...(X = ...)` lines, and those of every module it imports. */
function variantConfig(files: Files, path: string, main: string): string | undefined {
  const parsed = new Map<string, Map<string, QuintItem[]>>();
  const parts: string[][] = [];
  const seen = new Set<string>();
  const visit = (file: string, module: string) => {
    const key = JSON.stringify([file, module]);
    if (seen.has(key)) return;
    seen.add(key);
    const text = files.get(file);
    if (text === undefined) return void parts.push([file, module, 'missing']);
    if (!parsed.has(file)) parsed.set(file, quintModules(file, text));
    const items = parsed.get(file)?.get(module);
    if (!items) return void parts.push([file, module, 'missing']);
    for (const item of items) {
      if (item.keyword !== 'const' && item.keyword !== 'import' && item.keyword !== 'export') continue;
      parts.push([file, module, item.tokens]);
      if (item.keyword === 'const') continue;
      const from = /\bfrom\s+"([^"]+)"/.exec(item.tokens)?.[1];
      visit(from ? posix.normalize(posix.join(posix.dirname(file), from.endsWith('.qnt') ? from : `${from}.qnt`)) : file, item.name);
    }
  };
  visit(path, main);
  return parts.length ? digest(JSON.stringify(parts)) : undefined;
}

/** A gate manifest, as properties: what runs, how hard, which findings are tolerated, and the variant it runs on. */
function gateProperties(files: Files, path: string, text: string): Property[] {
  const gate = gateSchema.parse(JSON.parse(text));
  const result: Property[] = [{ path, kind: 'gate main', name: 'main', body: gate.main }];
  if (gate.test === true) result.push({ path, kind: 'gate test', name: 'test', body: 'true' });
  for (const [name, why] of Object.entries(gate.known)) result.push({ path, kind: 'gate known', name, body: digest(why) });
  const counts = new Map<string, number>();
  for (const run of gate.runs) {
    const n = (counts.get(run.step) ?? 0) + 1;
    counts.set(run.step, n);
    const key = n === 1 ? run.step : `${run.step}#${n}`;
    result.push({ path, kind: 'gate samples', name: key, body: String(run.samples), amount: run.samples });
    result.push({ path, kind: 'gate steps', name: key, body: String(run.steps), amount: run.steps });
    for (const invariant of new Set(run.invariants)) {
      result.push({ path, kind: 'gate invariant', name: `${key} / ${invariant}`, identity: [key, invariant], body: '' });
    }
  }
  for (const { name, step, seed = '0x5902', samples, steps } of gate.witnesses ?? []) {
    result.push({ path, kind: 'gate witness', name, body: JSON.stringify([step, seed]) });
    result.push({ path, kind: 'gate witness samples', name, body: String(samples), amount: samples });
    result.push({ path, kind: 'gate witness steps', name, body: String(steps), amount: steps });
  }
  const model = path.replace(/\.gate\.json$/, '.qnt');
  const body = gate.main ? variantConfig(files, model, gate.main) : undefined;
  if (body !== undefined) result.push({ path: model, kind: 'variant config', name: gate.main, body });
  return result;
}

function readProperties(files: Files): Map<string, Property> {
  const result = new Map<string, Property>();
  const add = (property: Property) => {
    const { path, kind, name, identity } = property;
    const id = JSON.stringify([path, kind, identity ?? name]);
    if (result.has(id)) throw new Error(`${path}: duplicate ${kind} ${JSON.stringify(name)}`);
    result.set(id, property);
  };
  for (const [path, text] of files) {
    if (invariantFile.test(path)) for (const property of propertiesIn(path, text)) add(property);
    if (quintFile.test(path)) for (const property of quintProperties(path, text)) add(property);
    if (gateFile.test(path)) for (const property of gateProperties(files, path, text)) add(property);
  }
  for (const { model, invariant, shape, finding } of gapsSchema.parse(JSON.parse(files.get(gapsPath) ?? '[]'))) {
    add({ path: gapsPath, kind: 'known gap', name: `${model} / ${invariant} / ${shape}`, identity: [model, invariant, shape], body: digest(finding) });
  }
  for (const { category, scope, name, reason } of knownUnspecifiedSchema.parse(JSON.parse(files.get(knownUnspecifiedPath) ?? '[]'))) {
    const label = [category, scope, name].filter(Boolean).join(' / ');
    add({ path: knownUnspecifiedPath, kind: 'known unspecified', name: label, identity: [category, scope, name], body: digest(reason) });
  }
  return result;
}

/** The digests an accepted ADR approves: one `approves: <64 hex>` line each in its body, optionally followed by the reason. Undefined when the ADR is missing or not accepted. */
function approvedDigests(files: Files, decision: string): ReadonlySet<string> | undefined {
  const matching = [...files].filter(([path]) => path.startsWith(`spec/decisions/${decision}-`) && path.endsWith('.md'));
  const document = matching.length === 1 ? /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(matching[0]?.[1] ?? '') : null;
  if (!document) return undefined;
  const result = z.object({ id: z.literal(decision), status: z.literal('accepted') }).safeParse(parseYaml(document[1] ?? ''));
  if (!result.success) return undefined;
  return new Set((document[2] ?? '').split(/\r?\n/).flatMap((line) => /^\s*(?:[-*]\s+)?approves:\s*([0-9a-f]{64})(?:\s.*)?$/.exec(line)?.[1] ?? []));
}

export interface IntentChange {
  /** True when a weakening is not approved by an accepted ADR that lists its digest: the gate fails. */
  failed: boolean;
  /** Real weakenings, each with its digest and whether it is approved. Only these can fail the gate. */
  lines: string[];
  /** Review-visible changes: listed for the reviewer, never failing. */
  review: string[];
}

export function compareIntent(before: Files, after: Files): IntentChange {
  const previous = readProperties(before);
  const current = readProperties(after);
  // A weakening is approved by an accepted ADR in the changed tree that lists its digest (`approves: <digest>`), cited by an entry of
  // models/approvals.json. The ADR is spec-owned: the spec review reads it, and a person accepting it is the approval.
  const approvals = approvalsSchema.parse(JSON.parse(after.get(approvalsPath) ?? '[]'));
  const changes: string[] = [];
  const review: string[] = [];
  let failed = false;

  function record(label: string, id: string, { path, kind, name }: Property, oldBody: string | null, newBody: string | null, note = '') {
    const change = digest(JSON.stringify([id, oldBody, newBody]));
    const approval = approvals.find((entry) => entry.change === change && approvedDigests(after, entry.decision)?.has(change));
    failed ||= approval === undefined;
    changes.push(`${label} ${path}: ${kind} ${JSON.stringify(name)}${note} [${approval ? 'approved ' + approval.decision : 'approval required'}; ${change}]`);
  }

  for (const [id, property] of [...previous].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const { path, kind, name, body, amount } = property;
    const next = current.get(id);
    // A gate known entry may leave only into a gated run of the same gate: removed without it, the invariant is
    // simply no longer checked, which is a weakening (trial BUG-011, probe 4).
    const leavesUnchecked = !next && kind === 'gate known'
      && ![...current.values()].some((p) => p.path === path && p.kind === 'gate invariant' && p.name.endsWith(` / ${name}`));
    if (!next && (!isReviewOnly(kind) || leavesUnchecked)) record('- removed', id, property, body, null, leavesUnchecked ? ' (not moved into a gated run)' : '');
    else if (!next) review.push(`- removed ${path}: ${kind} ${JSON.stringify(name)}`);
    else if (next.body === body) continue;
    else if (amount !== undefined && next.amount !== undefined) {
      const note = ` (${amount} → ${next.amount})`;
      if (next.amount < amount) record('~ lowered', id, property, body, next.body, note);
      else review.push(`~ raised ${path}: ${kind} ${JSON.stringify(name)}${note}`);
    }
    // A changed witness body can make a witness trivially reached and its check hollow: a weakening, as in Quint.
    else if (isReviewOnly(kind)) review.push(`~ changed ${path}: ${kind} ${JSON.stringify(name)}`);
    else record('~ changed', id, property, body, next.body);
  }
  for (const [id, property] of [...current].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    if (previous.has(id)) continue;
    const { path, kind, name, body } = property;
    if (isFinding(kind)) record('+ added', id, property, null, body);
    else review.push(`+ added ${path}: ${kind} ${JSON.stringify(name)}`);
  }
  return { failed, lines: changes, review };
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnvironment('target'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
}

export function revision(ref: string, cwd = process.cwd()): string {
  if (!ref) throw new Error('a base revision is required');
  return git(cwd, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim();
}

function isGuarded(path: string, decisions: boolean): boolean {
  return invariantFile.test(path) || quintFile.test(path) || gateFile.test(path) || path === gapsPath || path === knownUnspecifiedPath || path === approvalsPath
    || decisions && /^spec\/decisions\/ADR-\d{3,4}-[^/]+\.md$/.test(path);
}

export function readIntent(cwd: string, ref?: string, decisions = true, models?: readonly string[]): Files {
  const modelPaths = models === undefined ? ['models'] : [...models, approvalsPath];
  const scope = decisions ? [...modelPaths, 'spec/decisions'] : modelPaths;
  const paths = ref === undefined
    ? git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...scope])
    : git(cwd, ['ls-tree', '-r', '-z', '--name-only', ref, '--', ...scope]);
  const files = new Map<string, string>();
  for (const path of new Set(paths.split('\0').filter((name) => isGuarded(name, decisions)))) {
    if (ref !== undefined) {
      files.set(path, git(cwd, ['show', `${ref}:${path}`]));
      continue;
    }
    try {
      const file = join(cwd, path);
      if (!lstatSync(file).isFile()) throw new Error(`${path}: expected a regular file`);
      files.set(path, readFileSync(file, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // A tracked path can be gone in the worktree without being staged yet.
    }
  }
  return files;
}

/** Git's added-line ranges in the checked tree, including non-ignored untracked files. */
function addedLineCheck(cwd: string, base: string, tree: string, path: string): (line: number) => boolean {
  const diff = git(cwd, ['--literal-pathspecs', 'diff', '--unified=0', '--inter-hunk-context=0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--text', base, tree, '--', path]);
  const ranges = [...diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)]
    .map(([, start, count]) => ({ start: Number(start), count: Number(count ?? 1) }));
  return (line) => ranges.some(({ start, count }) => line >= start && line < start + count);
}

/** A JSON member and its source location, after the manifest has already passed schema validation. */
function manifestMember(node: ts.Node | undefined, key: string): ts.Expression | undefined {
  if (node === undefined || !ts.isObjectLiteralExpression(node)) return undefined;
  const property = node.properties.findLast((entry) => ts.isPropertyAssignment(entry) && ts.isStringLiteral(entry.name) && entry.name.text === key);
  return property && ts.isPropertyAssignment(property) ? property.initializer : undefined;
}

function manifestProperty(file: ts.JsonSourceFile, kind: QuintFailure['kind'], name: string): { names: ts.StringLiteral[]; cites: string[] } {
  const statement = file.statements[0];
  const root = statement && ts.isExpressionStatement(statement) ? statement.expression : undefined;
  const entries = manifestMember(root, kind === 'invariant' ? 'runs' : 'witnesses');
  const names: ts.StringLiteral[] = [];
  const cites = citedRuleIds(manifestMember(root, 'cites')?.getText(file) ?? '');
  if (entries && ts.isArrayLiteralExpression(entries)) for (const entry of entries.elements) {
    const value = manifestMember(entry, kind === 'invariant' ? 'invariants' : 'name');
    const candidates: readonly ts.Expression[] = value && ts.isArrayLiteralExpression(value) ? value.elements : value ? [value] : [];
    const matched = candidates.filter((candidate): candidate is ts.StringLiteral => ts.isStringLiteral(candidate) && candidate.text === name);
    if (matched.length === 0) continue;
    names.push(...matched);
    cites.push(...citedRuleIds(entry.getText(file)));
  }
  return { names, cites };
}

function propertyAnnotation(text: string, item: QuintItem): string {
  const lineStart = text.lastIndexOf('\n', item.start - 1) + 1;
  const heading = /(?:\n[ \t]*\/\/[^\n]*)+\n$/.exec('\n' + text.slice(0, lineStart))?.[0] ?? '';
  // A standalone comment immediately before the next definition belongs to that definition.
  const body = text.slice(item.start, item.end).replace(/(?:\n[ \t]*(?:\/\/[^\n]*)?)+\s*$/, '');
  const comments = (body.match(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*/g) ?? []).filter((token) => token.startsWith('//'));
  return [heading, ...comments].join('\n');
}

export function protocolEvidence(cwd: string, base: string, files: Files, failures: readonly QuintFailure[]) {
  const snapshot = snapshotTree(cwd);
  if (snapshot === null) throw new Error('could not compare protocol model failure lines with the base');
  const byId = new Map(failures.map((failure) => [`${failure.file}#${failure.kind}/${failure.name}`, failure]));
  const models = new Map<string, { text: string; definitions: Map<string, QuintItem[]>; manifest: ts.JsonSourceFile; main: string; modelAdded: (line: number) => boolean; manifestAdded: (line: number) => boolean }>();
  return [...byId].map(([id, { file, kind, name }]) => {
    let model = models.get(file);
    if (!model) {
      const gate = file.replace(/\.qnt$/, '.gate.json');
      const text = files.get(file);
      const json = files.get(gate);
      if (text === undefined || json === undefined) throw new Error(`${file}: model or manifest missing from the checked tree`);
      model = { text, definitions: quintModules(file, text), manifest: ts.parseJsonText(gate, json), main: gateSchema.parse(JSON.parse(json)).main,
        modelAdded: addedLineCheck(cwd, base, snapshot.checkedTree, file), manifestAdded: addedLineCheck(cwd, base, snapshot.checkedTree, gate) };
      models.set(file, model);
    }
    const { text, definitions, manifest, main, modelAdded, manifestAdded } = model;
    const isProperty = (item: QuintItem) => item.name === name && ['val', 'def', 'temporal'].includes(item.keyword);
    const local = definitions.get(main)?.find(isProperty);
    const possible = local ? [local] : [...definitions.values()].flat().filter(isProperty);
    const item = possible.length === 1 ? possible[0] : undefined;
    const listed = manifestProperty(manifest, kind, name);
    const fromModel = item !== undefined && modelAdded(text.slice(0, item.nameAt).split('\n').length);
    const added = fromModel || listed.names.some((node) => manifestAdded(manifest.getLineAndCharacterOfPosition(node.getStart(manifest)).line + 1));
    const cites = [...new Set([...(item ? citedRuleIds(propertyAnnotation(text, item)) : []), ...listed.cites])];
    return { id, kind, added, cites };
  });
}
