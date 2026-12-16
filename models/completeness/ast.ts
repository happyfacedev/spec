import { resolve } from 'node:path';
import ts from 'typescript';

export const walk = (node: ts.Node, visit: (node: ts.Node) => void): void => {
  visit(node);
  ts.forEachChild(node, (child) => { walk(child, visit); });
};

export function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)
    || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)) node = node.expression;
  return node;
}

export function nameOf(node: ts.Node | undefined): string | undefined {
  return node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
}

export function memberOf(node: ts.Expression): string | undefined {
  return ts.isPropertyAccessExpression(node) ? node.name.text : nameOf(node);
}

/** Parse the supplied source and resolve local and imported symbols without loading or running the CLI. */
export function sourceProgram(files: ReadonlyMap<string, string>) {
  const options = {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noLib: true, types: [], strict: true, noEmit: true,
  };
  const host = ts.createCompilerHost(options);
  const absolute = new Map([...files].map(([path, text]) => [resolve(path), { path, text }]));
  const directories = new Set([...absolute.keys()].flatMap((file) => {
    const parts = file.split('/');
    return parts.slice(1, -1).map((_, i) => parts.slice(0, i + 2).join('/'));
  }));
  host.directoryExists = (path) => directories.has(path);
  host.fileExists = (path) => absolute.has(path);
  host.getSourceFile = (file, target) => {
    const entry = absolute.get(file);
    return entry ? ts.createSourceFile(file, entry.text, target, true) : undefined;
  };
  const program = ts.createProgram([...absolute.keys()], options, host);
  const checker = program.getTypeChecker();
  const sources = [...absolute].map(([file, { path }]) => {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`Could not parse ${path}`);
    const error = program.getSyntacticDiagnostics(source)[0];
    if (error) throw new Error(`${path}: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`);
    return { path, source };
  });

  function declaration(node: ts.Node): ts.Declaration | undefined {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
  }

  function initializer(node: ts.Expression): ts.Expression | undefined {
    const decl = declaration(node);
    return decl && (ts.isVariableDeclaration(decl) || ts.isParameter(decl) || ts.isPropertyAssignment(decl))
      ? decl.initializer : undefined;
  }

  function strings(expression: ts.Expression | undefined, depth = 0): string[] {
    if (!expression || depth > 12) return [];
    const node = unwrap(expression);
    if (ts.isStringLiteralLike(node)) return [node.text];
    const next = (expr: ts.Expression | undefined) => strings(expr, depth + 1);
    if (ts.isIdentifier(node)) {
      const decl = declaration(node);
      const statement = decl?.parent.parent;
      if (decl && statement && ts.isForOfStatement(statement) && statement.initializer === decl.parent) {
        const list = array(statement.expression);
        return list?.elements.flatMap(next) ?? [];
      }
      return next(initializer(node));
    }
    if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) return next(node.left).flatMap((a) => next(node.right).map((b) => a + b));
      if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
        return [...next(node.left), ...next(node.right)];
      }
    }
    return [];
  }

  function array(expression: ts.Expression | undefined): ts.ArrayLiteralExpression | undefined {
    for (let depth = 0; expression && depth < 12; depth++) {
      const node = unwrap(expression);
      if (ts.isArrayLiteralExpression(node)) return node;
      if (!ts.isIdentifier(node)) return undefined;
      expression = initializer(node);
    }
    return undefined;
  }

  return { sources, checker, declaration, initializer, strings, array };
}
export type SourceProgram = ReturnType<typeof sourceProgram>;
