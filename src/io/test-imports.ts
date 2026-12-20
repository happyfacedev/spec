import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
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
  'require', 'createRequire', 'importScripts', 'importOriginal', 'eval', 'Function', 'Worker', 'fork', 'dlopen',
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

function staticPath(node: ts.Expression | undefined): string | undefined {
  if (!node) return;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return staticPath(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticPath(node.left);
    const right = staticPath(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
}

function references(source: ts.SourceFile, byPath: (value: string, pathInput?: boolean) => void, checkTime: () => void): string[] {
  const imports: string[] = [];
  const readers = new Set(pathReaders);
  const mockObjects = new Set(['vi', 'vitest', 'jest']);
  if (source.referencedFiles.length) uncertain();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const binding = statement.importClause?.namedBindings;
    if (!binding || !ts.isNamedImports(binding)) continue;
    for (const specifier of binding.elements) {
      const imported = (specifier.propertyName ?? specifier.name).text;
      if (/^(?:node:)?fs(?:\/promises)?$/.test(statement.moduleSpecifier.text) && pathReaders.has(imported)) readers.add(specifier.name.text);
      if (statement.moduleSpecifier.text === 'vitest' && (imported === 'vi' || imported === 'vitest')) mockObjects.add(specifier.name.text);
    }
  }
  const add = (specifier: ts.Node | undefined) => {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return uncertain();
    imports.push(specifier.text);
  };
  const visit = (node: ts.Node): void => {
    checkTime();
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) add(node.moduleSpecifier);
      return;
    }
    if ((ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) || ts.isImportTypeNode(node)) uncertain();
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword && member(node.parent) !== 'env') uncertain();
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(callee) && callee.text === 'require' ||
        ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'vi' &&
        (callee.name.text === 'mock' || callee.name.text === 'importActual')) {
        if (node.questionDotToken || ts.isPropertyAccessExpression(callee) && callee.questionDotToken) uncertain();
        add(node.arguments[0]);
        for (const argument of node.arguments.slice(1)) visit(argument);
        return;
      }
      const called = ts.isIdentifier(callee) ? callee.text : member(callee);
      if (called && readers.has(called)) byPath(staticPath(node.arguments[0]) ?? uncertain(), true);
    }
    if (ts.isIdentifier(node) && loaders.has(node.text)) uncertain();
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const key = member(node);
      const receiver = ts.isIdentifier(node.expression) ? node.expression.text : member(node.expression);
      if (key && loaders.has(key)) uncertain();
      if (receiver && mockObjects.has(receiver) && (!key || mockLoaders.has(key))) uncertain();
    }
    if (ts.isIdentifier(node) && mockObjects.has(node.text) &&
      !(ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent))) {
      // The runner API can supply a module loader when copied, destructured or passed elsewhere.
      uncertain();
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) byPath(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return imports;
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
): { changedTests: Set<string>; importers: string[] } | null {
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
    const helperNames = new Set<string>();
    for (const name of changed) {
      const file = present.has(name) ? extant(name).path : null;
      if (present.has(name) && !file) return null;
      const test = reported.has(name) || (file !== null && file !== undefined && reported.has(file)) || discover().test(name);
      if (!file) {
        if (!test) return null;
        continue;
      }
      source(file);
      if (test) changedTests.add(file);
      else {
        helpers.add(file);
        helperNames.add(posix.basename(name).toLowerCase());
        helperNames.add(posix.basename(file).toLowerCase());
      }
    }
    if (!helpers.size) return { changedTests, importers: [] };
    const { test, directory, setup } = discover();
    // A configured setup path can consume a changed helper directly, without an import edge.
    for (const name of setup) {
      const file = extant(name).path;
      if (file && helpers.has(file)) return null;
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
    const resolveImport = (file: string, specifier: string): string | undefined => {
      if (isBuiltin(specifier)) return;
      if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
        const name = /^(?:@[\w.-]+\/)?[\w.-]+(?=\/|$)/.exec(specifier)?.[0];
        if (name && external.has(name) && !/[?#\\]/.test(specifier) && !specifier.split('/').includes('..')) return;
        return uncertain();
      }
      const target = posix.normalize(`${posix.dirname(file)}/${specifier}`);
      if (/[?#\\\0]/.test(target) || target === '..' || target.startsWith('../')) return uncertain();
      const ext = posix.extname(target);
      const candidates = [target, ...(ext ? (substitutions.get(ext) ?? []).map((suffix) => target.slice(0, -ext.length) + suffix)
        : extensions.map((suffix) => target + suffix))];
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

    const stems = new Set([...helperNames].map((name) => posix.basename(name, posix.extname(name))));
    const byPath = (value: string, pathInput = false) => {
      // A reference by path can bypass imports (for example via readFile or a subprocess).
      const pathLike = pathInput || /[/\\]/.test(value);
      if (value.toLowerCase().split(/[/\\\s'"`]/).some((part) => helperNames.has(part) || pathLike && stems.has(part))) uncertain();
    };
    const seen = new Map<string, boolean | null>();
    const isTestSide = (file: string) => matchesAny(file, testGlobs);
    const reaches = (file: string): boolean => {
      checkTime();
      const earlier = seen.get(file);
      if (earlier === null) return uncertain();
      if (earlier !== undefined) return earlier;
      seen.set(file, null);
      let found = helpers.has(file);
      if (file.endsWith('.json')) JSON.parse(read(file) ?? uncertain());
      else {
        for (const specifier of references(source(file), byPath, checkTime)) {
          const target = resolveImport(file, specifier);
          // Resolve and confine every local edge, then stop at files outside the test globs.
          if (target !== undefined && (isTestSide(target) ? reaches(target) : helpers.has(target))) found = true;
        }
      }
      seen.set(file, found);
      return found;
    };
    const importers = [...inventory].filter(reaches);
    checkTime();
    return { changedTests, importers };
  } catch {
    return null;
  }
}
