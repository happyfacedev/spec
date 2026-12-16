import ts from 'typescript';
import { type SourceProgram, memberOf, nameOf, sourceProgram, unwrap, walk } from './ast';
import { addCuratedPaths, pathExtractor } from './paths';

export const categories = ['command', 'option', 'config', 'environment', 'exit', 'path', 'git-hook', 'problem'] as const;
export type Category = typeof categories[number];

export interface SurfaceKey {
  readonly category: Category;
  /** Command for an option, filename for a config key, and family for a problem kind. */
  readonly scope: string;
  readonly name: string;
}

export interface Origin {
  readonly file: string;
  readonly line: number;
  readonly method: 'structural' | 'curated';
}

export interface SurfaceElement extends SurfaceKey {
  readonly code: readonly Origin[];
}

export const identity = ({ category, scope, name }: SurfaceKey) => JSON.stringify([category, scope, name]);
export const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
type Add = (category: Category, name: string, node: ts.Node, scope?: string, method?: Origin['method']) => void;

function declarationName(node: ts.Node): string | undefined {
  return ts.isVariableDeclaration(node) || ts.isTypeAliasDeclaration(node) ? nameOf(node.name) : undefined;
}

function registryArray(ast: SourceProgram, expr: ts.Expression | undefined) {
  if (!expr) return undefined;
  const node = unwrap(expr);
  return ast.array(ts.isNewExpression(node) ? node.arguments?.[0] : node);
}

function dispatch(ast: SourceProgram, add: Add) {
  const subcommands: Readonly<Record<string, string>> = {
    cmdWorktree: 'worktree', cmdMigrateTickets: 'migrate', configSetArguments: 'config', cmdHook: 'hook',
  };
  return (node: ts.Node) => {
    if (ts.isVariableDeclaration(node)) {
      const name = declarationName(node);
      const scope = name === 'TICKET_COMMANDS' ? 'ticket ' : name === 'COMMANDS' ? '' : undefined;
      const values = registryArray(ast, node.initializer)?.elements ?? [];
      if (scope !== undefined) for (const value of values) {
        for (const command of ast.strings(value)) add('command', scope + command, value);
      }
      if (name === 'OPTIONS') for (const value of values) {
        const [flag, tuple] = ast.array(value)?.elements ?? [];
        const scopes = ast.array(tuple)?.elements.slice(1).flatMap((element) => ast.strings(element)) ?? [];
        for (const option of ast.strings(flag)) for (const scope of scopes.length ? scopes : ['*']) add('option', option, value, scope);
      }
    }
    if (ts.isCaseClause(node) && /^(?:\w+\.)?command$/.test(node.parent.parent.expression.getText())) {
      for (const value of ast.strings(node.expression)) add('command', value, node.expression);
    }
    if (!ts.isBinaryExpression(node) || ![ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) return;
    if (ts.isPropertyAccessExpression(node.left) && node.left.name.text === 'command') {
      for (const value of ast.strings(node.right)) add('command', value, node.right);
      return;
    }
    let enclosing = node.parent;
    while (!ts.isSourceFile(enclosing) && !ts.isFunctionDeclaration(enclosing)) enclosing = enclosing.parent;
    const prefix = ts.isFunctionDeclaration(enclosing) ? subcommands[enclosing.name?.text ?? ''] : undefined;
    if (!prefix) return;
    // The positional test in these handlers is either an indexed read or a destructured first word.
    const left = node.left.getText();
    if (prefix === 'hook' && left === 'event') {
      for (const value of ast.strings(node.right)) add('command', 'hook claude-code ' + value, node.right);
    }
    if (!['args.positionals[0]', 'sub', 'action', 'harness'].includes(left)) return;
    for (const value of ast.strings(node.right)) add('command', prefix + ' ' + value, node.right);
  };
}

function usageCommands(ast: SourceProgram, add: Add) {
  const scopesWithSubcommands = new Set(['ticket', 'worktree', 'config', 'migrate', 'hook']);
  const commandWord = /^[a-z][a-z-]*(?:\|[a-z][a-z-]*)*$/;
  return (node: ts.Node) => {
    if (!ts.isVariableDeclaration(node) || !/^(?:HELP_)?USAGE$/.test(declarationName(node) ?? '') || !node.initializer) return;
    const names = (line: string, at: ts.Node) => {
      const [command, sub] = line.trim().split(/\s+/);
      if (!command || !commandWord.test(command)) return;
      add('command', command, at);
      if (sub && scopesWithSubcommands.has(command) && commandWord.test(sub)) {
        for (const entry of sub.split('|')) add('command', command + ' ' + entry, at);
        for (const segment of line.split('; ').slice(1)) {
          const [again, alternate] = segment.trim().split(/\s+/);
          if (again === command && alternate && commandWord.test(alternate)) add('command', command + ' ' + alternate, at);
        }
      }
    };
    const seen = new Set<ts.Node>();
    const visit = (part: ts.Node) => {
      if (seen.has(part)) return;
      seen.add(part);
      if (ts.isTemplateExpression(part)) {
        const literals = [part.head, ...part.templateSpans.map((span) => span.literal)];
        for (const literal of literals) {
          const content = literal.text.split(/^options:/m)[0] ?? '';
          // The head starts with the synopsis; other spans start mid-line after an interpolation.
          for (const [index, line] of content.split('\n').entries()) if (index && /^ {2}\S/.test(line)) names(line, literal);
        }
        for (const span of part.templateSpans) {
          const expr = span.expression;
          const source = ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === 'slice'
            ? expr.expression.expression : expr;
          for (const text of ast.strings(source)) if (text.startsWith('spec ')) names(text.slice(5), expr);
        }
        return;
      }
      if (ts.isStringLiteralLike(part)) {
        for (const line of part.text.split(/^options:/m)[0]?.split('\n') ?? []) if (/^ {2}\S/.test(line)) names(line, part);
      }
      if (ts.isCallExpression(part) && ts.isPropertyAccessExpression(part.expression) && part.expression.name.text === 'replace') {
        visit(part.expression.expression);
        const replacement = part.arguments[1];
        if (replacement) visit(replacement);
      }
    };
    visit(node.initializer);
  };
}

function schemaKeys(ast: SourceProgram, add: Add) {
  function extract(expr: ts.Expression | undefined, key: string, file: string, seen = new Set<ts.Node>()): void {
    if (!expr) return;
    const node = unwrap(expr);
    if (seen.has(node)) return;
    const next = new Set([...seen, node]);
    const recurse = (child: ts.Expression | undefined, prefix = key) => { extract(child, prefix, file, next); };
    if (ts.isIdentifier(node)) {
      recurse(ast.initializer(node));
    } else if (ts.isObjectLiteralExpression(node)) {
      for (const member of node.properties) {
        if (ts.isSpreadAssignment(member)) recurse(member.expression);
        if (!ts.isPropertyAssignment(member)) continue;
        const field = nameOf(member.name) ?? (ts.isComputedPropertyName(member.name) ? ast.strings(member.name.expression)[0] : undefined);
        if (!field) throw new Error(`Unsupported config key at ${member.getText()}`);
        const path = key ? key + '.' + field : field;
        add('config', path, member.name, file);
        recurse(member.initializer, path);
      }
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression } = node.expression;
      const [arg, value] = node.arguments;
      if (!ts.isIdentifier(expression) || expression.text !== 'z') {
        recurse(expression);
      } else if (['strictObject', 'looseObject', 'object'].includes(name.text)) {
        recurse(arg);
      } else if (name.text === 'array') {
        recurse(arg, key + '[]');
      } else if (name.text === 'union' || name.text === 'discriminatedUnion') {
        for (const arm of ast.array(name.text === 'union' ? arg : value)?.elements ?? []) recurse(arm);
      } else if (name.text === 'partialRecord' || name.text === 'record') {
        const choices = arg && ts.isCallExpression(arg) && memberOf(arg.expression) === 'enum'
          ? ast.array(arg.arguments[0])?.elements ?? [] : [];
        if (choices.length === 0) recurse(value, key + '.<key>');
        for (const choice of choices) for (const literal of ast.strings(choice)) {
          const path = key + '.' + literal;
          add('config', path, choice, file);
          recurse(value, path);
        }
      }
    }
  }

  return (node: ts.Node) => {
    if (!ts.isVariableDeclaration(node)) return;
    const name = declarationName(node);
    if (name === 'ConfigSchema') extract(node.initializer, '', 'spec/config.json');
    if (name === 'LocalConfigSchema') extract(node.initializer, '', 'spec/config.local.json');
  };
}

function environment(ast: SourceProgram, add: Add) {
  const dynamic: { node: ts.ElementAccessExpression; parameter: ts.ParameterDeclaration }[] = [];
  const calls = new Map<ts.SignatureDeclaration | ts.JSDocSignature, ts.CallExpression[]>();

  function isEnvironment(expr: ts.Expression, depth = 0): boolean {
    if (depth > 12) return false;
    const node = unwrap(expr);
    if (ts.isPropertyAccessExpression(node) && node.expression.getText() === 'process' && node.name.text === 'env') return true;
    if (ts.isElementAccessExpression(node) && node.expression.getText() === 'process' && ast.strings(node.argumentExpression).includes('env')) return true;
    if (ts.isObjectLiteralExpression(node)) return node.properties.some((property) => ts.isSpreadAssignment(property) && isEnvironment(property.expression, depth + 1));
    const symbolNode = ts.isPropertyAccessExpression(node) ? node.name : node;
    const decl = ast.declaration(symbolNode);
    const type = ast.checker.getTypeAtLocation(node);
    if (type.getSymbol()?.name === 'ProcessEnv' || type.aliasSymbol?.name === 'ProcessEnv') return true;
    if (decl && (ts.isParameter(decl) || ts.isPropertySignature(decl) || ts.isVariableDeclaration(decl))) {
      const typeText = decl.type?.getText() ?? '';
      if (/\bProcessEnv\b/.test(typeText) || (/^(env|environment|inherited)$/.test(decl.name.getText()) && /\bRecord<string, string \| undefined>/.test(typeText))) return true;
    }
    const init = ast.initializer(node);
    return init !== undefined && isEnvironment(init, depth + 1);
  }

  const record = (keys: readonly string[], node: ts.Node) => {
    for (const key of keys) add('environment', key, node);
  };

  function visit(node: ts.Node) {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const parent = node.parent;
      const write = ts.isDeleteExpression(parent)
        || (ts.isBinaryExpression(parent) && parent.left === node && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken);
      if (write || !isEnvironment(node.expression)) return;
      if (ts.isPropertyAccessExpression(node)) record([node.name.text], node.name);
      else {
        const keys = ast.strings(node.argumentExpression);
        record(keys, node.argumentExpression);
        const parameter = keys.length ? undefined : ast.declaration(node.argumentExpression);
        if (parameter && ts.isParameter(parameter)) dynamic.push({ node, parameter });
      }
    } else if (ts.isCallExpression(node)) {
      const [target, key] = node.arguments;
      if (target && node.expression.getText() === 'Object.hasOwn' && isEnvironment(target)) record(ast.strings(key), node);
      const decl = ast.checker.getResolvedSignature(node)?.declaration;
      if (!decl || decl.getSourceFile().isDeclarationFile) return;
      const list = calls.get(decl) ?? [];
      list.push(node);
      calls.set(decl, list);
    } else if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name) && isEnvironment(node.initializer)) {
      for (const binding of node.name.elements) {
        const key = nameOf(binding.propertyName ?? binding.name);
        if (key && !binding.dotDotDotToken) record([key], binding);
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword && isEnvironment(node.right)) {
      record(ast.strings(node.left), node.left);
    }
  }

  function finish() {
    for (const { node, parameter } of dynamic) {
      if (!ts.isFunctionLike(parameter.parent)) continue;
      const index = parameter.parent.parameters.indexOf(parameter);
      for (const call of calls.get(parameter.parent) ?? []) record(ast.strings(call.arguments[index]), call.arguments[index] ?? node);
    }
  }
  return { visit, finish };
}

function exits(ast: SourceProgram, add: Add) {
  const helpers: Readonly<Record<string, number>> = { ok: 1, json: 1, usageError: 2, nextFailure: 3, asOut: 3, refuse: 1 };
  function record(expr: ts.Expression | undefined, depth = 0): void {
    if (!expr || depth > 12) return;
    const node = unwrap(expr);
    if (ts.isNumericLiteral(node)) add('exit', node.text.replaceAll('_', ''), node);
    else if (ts.isConditionalExpression(node)) {
      record(node.whenTrue, depth + 1);
      record(node.whenFalse, depth + 1);
    } else if (ts.isIdentifier(node)) record(ast.initializer(node), depth + 1);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) record(node.right, depth + 1);
  }

  return (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const index = helpers[memberOf(node.expression) ?? ''];
      if (index !== undefined) record(node.arguments[index]);
      if (node.expression.getText() === 'process.exit') record(node.arguments[0]);
    }
    if (ts.isPropertyAssignment(node)) {
      const field = nameOf(node.name);
      const out = node.parent.properties.some((prop) => nameOf(prop.name) === 'stdout');
      if (out && (field === 'code' || field === 'exitCode')) record(node.initializer);
    }
    if (ts.isParameter(node) && node.name.getText() === 'code') record(node.initializer);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ['process.exitCode', 'code'].includes(node.left.getText())) record(node.right);
  };
}

function problems(ast: SourceProgram, add: Add) {
  const unionScopes: Readonly<Record<string, string>> = {
    BlockerKind: 'gate blocker', NextReason: 'next reason', TestFailureKind: 'test failure',
  };
  function union(type: ts.TypeNode, scope: string): void {
    if (ts.isUnionTypeNode(type)) for (const choice of type.types) union(choice, scope);
    if (ts.isLiteralTypeNode(type) && ts.isStringLiteralLike(type.literal)) add('problem', type.literal.text, type.literal, scope);
    if (ts.isTypeLiteralNode(type)) for (const member of type.members) {
      if (ts.isPropertySignature(member) && nameOf(member.name) === 'kind' && member.type) union(member.type, scope);
    }
  }
  return (node: ts.Node) => {
    const name = declarationName(node);
    if (ts.isTypeAliasDeclaration(node)) {
      const scope = unionScopes[name ?? ''];
      if (scope) union(node.type, scope);
    }
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'TestIdentity') {
      for (const member of node.members) {
        if (ts.isPropertySignature(member) && nameOf(member.name) === 'kind' && member.type) union(member.type, 'failed test container');
      }
    }
    if (!ts.isVariableDeclaration(node) || !node.initializer) return;
    if (name === 'FINDING_CLASSES') for (const item of ast.array(node.initializer)?.elements ?? []) {
      for (const value of ast.strings(item)) add('problem', value, item, 'review finding class');
    }
    const initializer = unwrap(node.initializer);
    if ((name !== 'RULES' && name !== 'PROBLEM_CLASSES') || !ts.isObjectLiteralExpression(initializer)) return;
    for (const field of initializer.properties) {
      if (!ts.isPropertyAssignment(field)) continue;
      const key = nameOf(field.name);
      if (!key || (name === 'RULES' && !/^L\d{3}$/.test(key))) continue;
      add('problem', key, field.name, name === 'RULES' ? 'lint code' : 'report kind');
      if (name === 'PROBLEM_CLASSES') for (const value of ast.strings(field.initializer)) {
        add('problem', value, field.initializer, 'report class');
      }
    }
  };
}

export function extractSurface(files: ReadonlyMap<string, string>): SurfaceElement[] {
  const ast = sourceProgram(files);
  const elements = new Map<string, { key: SurfaceKey; code: Map<string, Origin> }>();
  const fileNames = new Map(ast.sources.map(({ source, path }) => [source, path]));
  const add: Add = (category, name, node, scope = '', method = 'structural') => {
    const source = node.getSourceFile();
    const file = fileNames.get(source);
    if (!file) throw new Error(`Unknown surface source ${source.fileName}`);
    const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    const key = { category, scope, name };
    const id = identity(key);
    const entry = elements.get(id) ?? { key, code: new Map<string, Origin>() };
    entry.code.set(JSON.stringify([file, line, method]), { file, line, method });
    elements.set(id, entry);
  };

  const commands = dispatch(ast, add);
  const usage = usageCommands(ast, add);
  const schema = schemaKeys(ast, add);
  const env = environment(ast, add);
  const codes = exits(ast, add);
  const refusals = problems(ast, add);
  const recordPath: Parameters<typeof pathExtractor>[1] = (name, node, method) => { add('path', name, node, '', method); };
  const paths = pathExtractor(ast, recordPath);
  for (const { path, source } of ast.sources) walk(source, (node) => {
    if (path.startsWith('src/cli/')) {
      commands(node);
      usage(node);
    }
    if (path.startsWith('src/cli/') || path.startsWith('src/adapters/')) codes(node);
    schema(node);
    env.visit(node);
    refusals(node);
    paths(node, path);
    if (path === 'src/io/git-environment.ts' && ts.isRegularExpressionLiteral(node)
      && node.text === '/^GIT_CONFIG_(KEY|VALUE)_\\d+$/') {
      for (const part of ['KEY', 'VALUE']) add('environment', 'GIT_CONFIG_' + part + '_<n>', node, '', 'curated');
    }
    if (!ts.isVariableDeclaration(node)) return;
    const name = declarationName(node);
    const items = registryArray(ast, node.initializer)?.elements ?? [];
    for (const item of items) for (const value of ast.strings(item)) {
      if (name === 'GIT_HOOK_NAMES') {
        add('git-hook', value, item);
        add('command', 'hook git ' + value, item);
        recordPath('.git/hooks/' + value, item);
      } else if (name === 'HOOK_EVENTS') add('command', 'hook claude-code ' + value, item);
      else if (name === 'repositoryVariables' && path === 'src/io/git-environment.ts') add('environment', value, item);
    }
  });
  env.finish();
  addCuratedPaths(ast, recordPath);
  return [...elements].sort(([a], [b]) => compare(a, b)).map(([, { key, code }]) => ({
    ...key,
    code: [...code.values()].sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.method, b.method)),
  }));
}
