import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { matchesAny } from '../core/glob';
import { runnerPaths } from './test-command';

const script = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const defaultTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const extensions = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
const substitutions = new Map([
  ['.js', ['.ts', '.tsx']], ['.jsx', ['.tsx']], ['.mjs', ['.mts']], ['.cjs', ['.cts']],
]);
const decoder = new TextDecoder('utf-8', { fatal: true });
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const uncertain = (): never => { throw new Error('test imports are unresolved'); };

function parse(file: string, text: string): ts.SourceFile {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  // createSourceFile is deliberately recoverable and still returns a tree for malformed input.
  const { parseDiagnostics } = source as ts.SourceFile & { readonly parseDiagnostics: readonly ts.Diagnostic[] };
  if (text.includes('\0') || parseDiagnostics.length !== 0) uncertain();
  return source;
}

function properties(node: ts.Expression | undefined): Map<string, ts.Expression> {
  if (!node || !ts.isObjectLiteralExpression(node)) return uncertain();
  const values = new Map<string, ts.Expression>();
  for (const prop of node.properties) {
    if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ||
      values.has(prop.name.text)) return uncertain();
    values.set(prop.name.text, prop.initializer);
  }
  return values;
}

function strings(node: ts.Expression): string[] {
  if (!ts.isArrayLiteralExpression(node)) return uncertain();
  return node.elements.map((item) => ts.isStringLiteral(item) ? item.text : uncertain());
}

function globs(node: ts.Expression): string[] {
  const patterns = strings(node).map((pattern) => pattern.replace(/^\.\//, ''));
  // The runner also allows advanced glob syntax. Do not interpret that syntax as literal text.
  if (patterns.some((p) => /[!()[\]{}\\]/.test(p) || p.split('/').some((part) => !part || part === '.' || part === '..'))) uncertain();
  return patterns;
}

const inertTestOptions = new Set([
  'pool', 'isolate', 'globals', 'fileParallelism', 'testTimeout', 'hookTimeout', 'maxWorkers',
]);

interface Discovery {
  readonly test: (file: string) => boolean;
  readonly directory: (dir: string) => boolean;
  readonly setup: readonly string[];
}

/** Read the literal subset of Vitest config that can establish the inventory without loading it. */
function discovery(read: (file: string) => string | undefined, command: string): Discovery {
  if (/(?:^|[\s'"])(?:-c|-r|--(?:config|root|dir|project|workspace|exclude|include|typecheck))(?:[\s='"]|$)/.test(command)) uncertain();
  let include: string[] | undefined;
  let exclude = ['**/node_modules/**', '**/.git/**'];
  const setup: string[] = [];
  const configs = ['vitest.config', 'vite.config'].flatMap((stem) =>
    ['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'].map((ext) => stem + ext));
  let configured = false;
  for (const file of configs) {
    const text = read(file);
    if (text === undefined) continue;
    const source = parse(file, text);
    const declarations = source.statements.filter(ts.isExportAssignment);
    const imports = source.statements.filter(ts.isImportDeclaration);
    const declaration = declarations[0];
    if (!declaration || declaration.isExportEquals || declarations.length !== 1 ||
      source.statements.length !== declarations.length + imports.length || imports.length > 1) return uncertain();
    let config = declaration.expression;
    if (ts.isCallExpression(config)) {
      const wrapper = imports[0];
      const named = wrapper?.importClause?.namedBindings;
      const [argument] = config.arguments;
      if (!wrapper || !ts.isStringLiteral(wrapper.moduleSpecifier) || !['vitest/config', 'vite'].includes(wrapper.moduleSpecifier.text) ||
        !named || !ts.isNamedImports(named) || !ts.isIdentifier(config.expression) ||
        config.expression.text !== 'defineConfig' || named.elements.length !== 1 ||
        named.elements[0]?.getText() !== 'defineConfig' || !argument || config.arguments.length !== 1) return uncertain();
      config = argument;
    } else if (imports.length !== 0) return uncertain();
    const options = properties(config);
    const test = options.get('test');
    if (options.size !== Number(test !== undefined)) return uncertain();
    for (const [key, value] of test ? properties(test) : []) {
      if (key === 'include') include = globs(value);
      else if (key === 'exclude') exclude = globs(value);
      else if (key === 'setupFiles' || key === 'globalSetup') setup.push(...(ts.isStringLiteral(value) ? [value.text] : strings(value)));
      else if (!inertTestOptions.has(key) || !(ts.isLiteralExpression(value) ||
        value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword)) return uncertain();
    }
    configured = true;
    break;
  }
  if (!configured && !/(?:^|[\s/])vitest(?:\s|$)/.test(command)) return uncertain();
  const roots = include?.map((pattern) => {
    const segments = pattern.split('/').slice(0, -1);
    const wildcard = segments.findIndex((part) => /[*?]/.test(part));
    return segments.slice(0, wildcard === -1 ? segments.length : wildcard).join('/');
  });
  const excludeDirs = exclude.filter((pattern) => pattern.endsWith('/**')).map((pattern) => pattern.slice(0, -3));
  return {
    test: (file) => !matchesAny(file, exclude) && (include ? matchesAny(file, include) : defaultTest.test(file)),
    directory: (dir) => !matchesAny(dir, excludeDirs) && (roots?.some((prefix) =>
      prefix === '' || dir === prefix || dir.startsWith(prefix + '/') || prefix.startsWith(dir + '/')) ?? true),
    setup,
  };
}

const loaders = new Set([
  'require', 'createRequire', 'importScripts', 'importOriginal', 'eval', 'Function', 'Worker', 'dlopen',
  'getBuiltinModule', 'registerHooks',
]);
const mockLoaders = new Set(['mock', 'doMock', 'unmock', 'doUnmock', 'importActual', 'importMock', 'requireActual', 'requireMock']);
const pathReaders = new Set([
  'readFile', 'readFileSync', 'createReadStream', 'open', 'openSync', 'openAsBlob', 'readlink', 'readlinkSync',
]);

function member(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text;
}

function isProcess(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return node.text === 'process';
  // vi.mocked returns its input unchanged.
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  const { expression, name } = node.expression;
  const [argument] = node.arguments;
  return ts.isIdentifier(expression) && expression.text === 'vi' && name.text === 'mocked' &&
    argument !== undefined && ts.isIdentifier(argument) && argument.text === 'process';
}

function isIdentityComparison(node: ts.Node, expectNames: ReadonlySet<string>): boolean {
  const matcher = node.parent;
  if (!ts.isCallExpression(matcher) || matcher.arguments[0] !== node || !ts.isPropertyAccessExpression(matcher.expression) ||
    matcher.expression.name.text !== 'toBe') return false;
  const assertion = matcher.expression.expression;
  if (!ts.isCallExpression(assertion)) return false;
  const callee = assertion.expression;
  return ts.isIdentifier(callee) && expectNames.has(callee.text) || ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) && expectNames.has(callee.expression.text) && callee.name.text === 'soft';
}

const isImportMeta = (node: ts.Node) => ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword;

function importMetaMember(node: ts.Expression): string | undefined {
  if (ts.isParenthesizedExpression(node)) return importMetaMember(node.expression);
  if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && isImportMeta(node.expression)) {
    return member(node);
  }
}

function moduleUrlArgument(node: ts.Node): ts.Expression | undefined {
  if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
    const [value, base] = node.arguments ?? [];
    if (base && importMetaMember(base) === 'url') return value;
  }
}

function staticPath(
  node: ts.Expression | undefined, sourcePath: string, pathCalls: ReadonlyMap<string, (parts: string[]) => string | undefined>,
): string | undefined {
  if (!node) return;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return staticPath(node.expression, sourcePath, pathCalls);
  const meta = importMetaMember(node);
  if (meta === 'url') return pathToFileURL(sourcePath).href;
  if (meta === 'filename') return sourcePath;
  if (meta === 'dirname') return posix.dirname(sourcePath);
  const argument = moduleUrlArgument(node);
  if (argument) {
    if (!ts.isStringLiteralLike(argument)) return;
    try { return new URL(argument.text, pathToFileURL(sourcePath)).href; } catch { return; }
  }
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    const resolve = pathCalls.get(node.expression.text);
    if (resolve) {
      const parts = node.arguments.map((part) => staticPath(part, sourcePath, pathCalls));
      if (parts.every((part) => part !== undefined)) return resolve(parts);
    }
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticPath(node.left, sourcePath, pathCalls);
    const right = staticPath(node.right, sourcePath, pathCalls);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

interface ModuleReference {
  readonly specifier: string;
  readonly typeOnly: boolean;
}

function references(
  source: ts.SourceFile, sourcePath: string, byPath: ((value: string, pathInput?: boolean) => boolean) | undefined, checkTime: () => void,
): { imports: ModuleReference[]; uncertain: boolean } {
  const imports: ModuleReference[] = [];
  const readers = new Set(pathReaders);
  const mockObjects = new Set(['vi', 'vitest', 'jest']);
  const expectNames = new Set<string>();
  const namedLoaders = new Set(loaders);
  const pathCalls = new Map<string, (parts: string[]) => string | undefined>();
  let unknown = source.referencedFiles.length > 0;
  for (const statement of source.statements) {
    // A locally defined function with a runner's name is just a function. Its body is scanned below.
    if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)) {
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (ts.isIdentifier(name) && initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
          mockObjects.delete(name.text);
        }
      }
    }
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const clause = statement.importClause;
    const binding = clause?.namedBindings;
    if (!binding || !ts.isNamedImports(binding) || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    for (const specifier of binding.elements) {
      if (specifier.isTypeOnly) continue;
      const imported = (specifier.propertyName ?? specifier.name).text;
      const module = statement.moduleSpecifier.text;
      const local = specifier.name.text;
      if (/^(?:node:)?fs(?:\/promises)?$/.test(module) && pathReaders.has(imported)) readers.add(local);
      if (module === 'vitest' && (imported === 'vi' || imported === 'vitest')) mockObjects.add(local);
      if (module === 'vitest' && imported === 'expect') expectNames.add(local);
      if ((module === 'node:child_process' || module === 'child_process') && imported === 'fork') namedLoaders.add(local);
      if (module === 'node:path' || module === 'path') {
        if (imported === 'join') pathCalls.set(local, (parts) => posix.join(...parts));
        if (imported === 'resolve') pathCalls.set(local, (parts) => parts.some((part) => posix.isAbsolute(part)) ? posix.resolve(...parts) : undefined);
      }
      if ((module === 'node:url' || module === 'url') && imported === 'fileURLToPath') {
        pathCalls.set(local, ([url]) => {
          if (!url) return;
          try { return fileURLToPath(url); } catch { return; }
        });
      }
    }
  }
  const add = (specifier: ts.Node | undefined, typeOnly = false) => {
    if (specifier && ts.isStringLiteralLike(specifier)) imports.push({ specifier: specifier.text, typeOnly });
    else unknown = true;
  };
  const readByPath = (value: ts.Expression | undefined) => {
    if (!byPath) return;
    const literal = staticPath(value, sourcePath, pathCalls);
    if (literal === undefined || byPath(literal, true)) unknown = true;
  };
  const visit = (node: ts.Node): void => {
    checkTime();
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword : node.isTypeOnly;
      if (node.moduleSpecifier) add(node.moduleSpecifier, typeOnly);
      return;
    }
    // Type syntax is erased. A class's extends expression still runs at runtime.
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isTypeParameterDeclaration(node) ||
      ts.isTypeNode(node) && (!ts.isExpressionWithTypeArguments(node) || ts.isPartOfTypeNode(node))) return;
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) unknown = true;
    if (isImportMeta(node) && (!member(node.parent) || member(node.parent) === 'glob')) unknown = true;
    if (byPath && ts.isNewExpression(node) && moduleUrlArgument(node)) {
      readByPath(node);
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && callee.text === 'require' ||
        ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'vi' &&
        (callee.name.text === 'mock' || callee.name.text === 'importActual')) {
        if (node.questionDotToken || ts.isPropertyAccessExpression(callee) && callee.questionDotToken) unknown = true;
        else add(node.arguments[0]);
        const [specifier, ...otherArguments] = node.arguments;
        if (specifier && !ts.isStringLiteralLike(specifier)) visit(specifier);
        for (const argument of otherArguments) visit(argument);
        return;
      }
      const called = ts.isIdentifier(callee) ? callee.text : member(callee);
      if (byPath && called && readers.has(called)) {
        const [argument, ...rest] = node.arguments;
        const literal = staticPath(argument, sourcePath, pathCalls);
        if (literal === undefined) {
          unknown = true;
          if (argument) visit(argument);
        } else if (byPath(literal, true)) unknown = true;
        for (const other of rest) visit(other);
        return;
      }
    }
    if (ts.isIdentifier(node) && ts.isPropertyAssignment(node.parent) && node.parent.name === node) return;
    if (ts.isIdentifier(node) && namedLoaders.has(node.text)) unknown = true;
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name;
      if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && key.text === 'fork') unknown = true;
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = member(node);
      // Node's process API cannot load a local file, even when the method is copied.
      if (key === 'getBuiltinModule' && isProcess(node.expression)) {
        visit(node.expression);
        return;
      }
      const receiver = ts.isIdentifier(node.expression) ? node.expression.text : member(node.expression);
      if (isImportMeta(node.expression) && (key === 'url' || key === 'filename')) readByPath(node);
      // Vitest's identity assertion compares the value without calling it.
      if (key && (loaders.has(key) || key === 'fork' && !isIdentityComparison(node, expectNames))) unknown = true;
      if (receiver && mockObjects.has(receiver) && (!key || mockLoaders.has(key))) unknown = true;
    }
    if (ts.isIdentifier(node) && mockObjects.has(node.text) &&
      !(ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent))) {
      // The runner API can supply a module loader when copied, destructured or passed elsewhere.
      unknown = true;
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && byPath?.(node.text)) unknown = true;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { imports, uncertain: unknown };
}

function packageNames(read: (file: string) => string | undefined): Set<string> {
  const names = new Set<string>();
  const text = read('package.json');
  if (text === undefined) return names;
  const manifest = JSON.parse(text) as Record<string, unknown>;
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const dependencies = manifest[section];
    if (typeof dependencies !== 'object' || dependencies === null) continue;
    for (const [name, version] of Object.entries(dependencies)) {
      if (typeof version === 'string' && !/^(?:file|link|workspace|portal):|^[./~]\/|^\//.test(version)) names.add(name);
    }
  }
  return names;
}

/** PIP-041/R3: classify changed test paths, then find importers only when helpers changed. */
export function changedTestSelection(
  root: string, changed: readonly string[], present: ReadonlySet<string>, reported: ReadonlySet<string>, command: string,
  testGlobs: readonly string[],
): { changedTests: Set<string>; importers: string[]; uncertainTests: string[]; inventorySize: number } | null {
  const changedTests = new Set<string>();
  const deadline = performance.now() + 2000;
  const checkTime = () => { if (performance.now() > deadline) uncertain(); };
  const extant = runnerPaths(root, true);
  const path = (name: string) => `${root}/${name}`;
  const probe = (name: string) => {
    checkTime();
    try { lstatSync(path(name)); } catch (error) { if (missing(error)) return; throw error; }
    return statSync(path(name));
  };
  const read = (name: string) => {
    const stat = probe(name);
    if (!stat) return;
    if (!extant(name).path || !stat.isFile() || stat.size > 4 * 1024 * 1024) return uncertain();
    return decoder.decode(readFileSync(path(name)));
  };
  const parsed = new Map<string, ts.SourceFile>();
  const source = (name: string) => {
    const cached = parsed.get(name);
    if (cached) return cached;
    if (!script.test(name)) return uncertain();
    const text = read(name);
    if (text === undefined) return uncertain();
    const file = parse(name, text);
    checkTime();
    parsed.set(name, file);
    return file;
  };
  try {
    let runner: Discovery | undefined;
    const discover = () => runner ??= discovery(read, command);
    const helpers = new Set<string>();
    const dataNames = new Map<string, string>();
    const dataFiles = new Set<string>();
    for (const name of changed) {
      const file = present.has(name) ? extant(name).path : null;
      if (present.has(name) && !file) return null;
      const test = reported.has(name) || (file !== null && file !== undefined && reported.has(file)) || discover().test(name);
      if (!file) {
        if (!test) return null;
        continue;
      }
      if (test) changedTests.add(file);
      else {
        if (script.test(file)) source(file);
        else {
          dataFiles.add(file);
          dataNames.set(name, file);
          dataNames.set(file, file);
        }
        helpers.add(file);
      }
    }
    if (!helpers.size) return { changedTests, importers: [], uncertainTests: [], inventorySize: 0 };
    const { test, directory, setup } = discover();
    const consumedData = new Set<string>();
    let uncertainSetup = false;
    // The runner loads configured setup modules without an import edge.
    for (const name of setup) {
      const file = extant(name).path;
      if (!file || !helpers.has(file)) continue;
      if (dataFiles.has(file)) return null;
      uncertainSetup = true;
    }
    const inventory = new Set<string>();
    for (const name of reported) {
      if (!probe(name)) continue;
      const file = extant(name).path;
      if (!file) return null;
      inventory.add(file);
    }
    const findTests = (dir: string) => {
      checkTime();
      for (const entry of readdirSync(path(dir), { withFileTypes: true, encoding: 'buffer' })) {
        checkTime();
        const base = decoder.decode(entry.name);
        const name = dir ? `${dir}/${base}` : base;
        if (base === 'node_modules' || base === '.git') {
          if (test(name) || (entry.isDirectory() || entry.isSymbolicLink()) && directory(name)) uncertain();
          continue;
        }
        if (entry.isDirectory()) {
          if (directory(name)) findTests(name);
        } else if (entry.isSymbolicLink() && (directory(name) || test(name)) && probe(name)?.isDirectory()) uncertain();
        else if (test(name)) inventory.add(extant(name).path ?? uncertain());
      }
    };
    findTests('');
    const external = packageNames(read);
    const resolveImport = (file: string, { specifier, typeOnly }: ModuleReference): string | undefined => {
      if (isBuiltin(specifier)) return;
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
        const name = /^(?:@[\w.-]+\/)?[\w.-]+(?=\/|$)/.exec(specifier)?.[0];
        if (name && !/[?#\\]/.test(specifier) && !specifier.split('/').includes('..') &&
          (external.has(name) || typeOnly && external.has(`@types/${name.replace(/^@/, '').replace('/', '__')}`))) return;
        return uncertain();
      }
      const target = posix.normalize(`${posix.dirname(file)}/${specifier}`);
      if (/[?#\\\0]/.test(target) || target === '..' || target.startsWith('../')) return uncertain();
      const ext = posix.extname(target);
      const substitutes = (substitutions.get(ext) ?? []).map((suffix) => target.slice(0, -ext.length) + suffix);
      // The runner also tries appending its extensions to dotted stems such as *.invariants.
      const candidates = [target, ...substitutes, ...extensions.map((suffix) => target + suffix)];
      if (probe(target)?.isDirectory()) {
        if (probe(target + '/package.json')) return uncertain();
        candidates.push(...extensions.map((suffix) => `${target}/index${suffix}`));
      }
      const matches = candidates.filter((name) => {
        const stat = probe(name);
        if (stat && !stat.isDirectory() && !stat.isFile()) uncertain();
        return stat?.isFile();
      });
      return matches.length === 1 && matches[0] !== undefined ? extant(matches[0]).path ?? uncertain() : uncertain();
    };

    const namesByBasename = new Map<string, Set<string>>();
    const namesByStem = new Map<string, Set<string>>();
    for (const [name, file] of dataNames) {
      const base = posix.basename(name).toLowerCase();
      const stem = posix.basename(base, posix.extname(base));
      for (const [names, key] of [[namesByBasename, base], [namesByStem, stem]] as const) {
        const files = names.get(key) ?? new Set<string>();
        files.add(file);
        names.set(key, files);
      }
    }
    const matchPath = (file: string) => {
      if (!dataFiles.has(file)) return false;
      consumedData.add(file);
      return true;
    };
    const byPath = (value: string, pathInput = false) => {
      // A reference by path can bypass imports (for example via readFile or a subprocess).
      if (pathInput && value.startsWith('file:')) {
        try { return matchPath(extant(fileURLToPath(value)).path ?? ''); } catch { return true; }
      }
      if (pathInput && posix.isAbsolute(value)) return matchPath(extant(value).path ?? '');
      if (pathInput && /^[\w+.-]+:\/\//.test(value)) return false;
      const pathLike = pathInput || /[/\\]/.test(value);
      let found = false;
      for (const part of value.toLowerCase().split(/[/\\\s'"`]/)) {
        for (const file of namesByBasename.get(part) ?? []) if (matchPath(file)) found = true;
        if (pathLike) for (const file of namesByStem.get(part) ?? []) if (matchPath(file)) found = true;
      }
      return found;
    };
    const scanned = new Set<string>();
    const active = new Set<string>();
    const uncertainFiles = new Set<string>();
    const dependents = new Map<string, Set<string>>();
    const isTestSide = (file: string) => matchesAny(file, testGlobs);
    const scan = (file: string): void => {
      checkTime();
      if (active.has(file)) uncertainFiles.add(file);
      if (scanned.has(file)) return;
      scanned.add(file);
      active.add(file);
      let imports: ModuleReference[] = [];
      try {
        if (file.endsWith('.json')) JSON.parse(read(file) ?? uncertain());
        else {
          // Path reads can affect selection only when a changed helper is data.
          const refs = references(source(file), path(file), dataFiles.size > 0 ? byPath : undefined, checkTime);
          imports = refs.imports;
          if (refs.uncertain) uncertainFiles.add(file);
        }
      } catch {
        checkTime();
        uncertainFiles.add(file);
      }
      for (const specifier of imports) {
        let target: string | undefined;
        try { target = resolveImport(file, specifier); } catch {
          checkTime();
          uncertainFiles.add(file);
          continue;
        }
        if (target === undefined) continue;
        const parents = dependents.get(target) ?? new Set<string>();
        parents.add(file);
        dependents.set(target, parents);
        // Resolve and confine every local edge, then stop at files outside the test globs.
        if (isTestSide(target)) scan(target);
      }
      active.delete(file);
    };
    for (const file of inventory) scan(file);
    if (consumedData.size > 0) return null;
    const testsDependingOn = (seeds: ReadonlySet<string>) => {
      const reached = new Set(seeds);
      // The reverse walk also visits every member of a cycle from its marked back edge.
      for (const file of reached) {
        checkTime();
        for (const dependent of dependents.get(file) ?? []) reached.add(dependent);
      }
      return [...inventory].filter((file) => reached.has(file));
    };
    const importers = testsDependingOn(helpers);
    const uncertainTests = uncertainSetup ? [...inventory] : testsDependingOn(uncertainFiles);
    checkTime();
    return { changedTests, importers, uncertainTests, inventorySize: inventory.size };
  } catch {
    return null;
  }
}
