import { posix } from 'node:path';
import ts from 'typescript';
import { type SourceProgram, memberOf, unwrap, walk } from './ast';

type RecordPath = (name: string, node: ts.Node, method?: 'structural' | 'curated') => void;

// Roots obtained indirectly from Git output, the ticket store or the caller's spec root.
const rootNames: Readonly<Record<string, string>> = {
  common: '.git', gitDir: '.git', repository: '.git', hooksDir: '.git/hooks',
  specRoot: 'spec', specDir: 'spec', ticketsDir: 'tickets', ticketsRel: 'tickets',
};

// These layouts come from content generators, regular expressions or paths passed through Git.
// Each entry requires a node containing its exact anchor so the source reference cannot silently rot.
export const curatedPaths: readonly (readonly [file: string, anchor: string, path: string])[] = [
  ['src/core/index-md.ts', 'index.md', 'spec/index.md'],
  ['src/core/index-md.ts', '_generated/graph.json', 'spec/_generated/graph.json'],
  ['src/core/parse/spec.ts', 'core/overview.md', 'spec/core/overview.md'],
  ['src/core/parse/spec.ts', 'core/conventions.md', 'spec/core/conventions.md'],
  ['src/core/parse/spec.ts', 'core/glossary.md', 'spec/core/glossary.md'],
  ['src/core/parse/spec.ts', 'core/invariants.md', 'spec/core/invariants.md'],
  ['src/core/parse/spec.ts', 'core/glossary.md', 'spec/core/glossary/<name>.md'],
  ['src/core/parse/spec.ts', 'core/invariants.md', 'spec/core/invariants/<name>.md'],
  ['src/core/parse/spec.ts', '_module\\.md', 'spec/modules/<module>/_module.md'],
  ['src/core/parse/spec.ts', 'contracts\\.md', 'spec/modules/<module>/contracts.md'],
  ['src/core/parse/spec.ts', 'contracts\\/', 'spec/modules/<module>/contracts/<name>.md'],
  ['src/core/parse/spec.ts', 'features\\/', 'spec/modules/<module>/features/<name>.md'],
  ['src/core/parse/spec.ts', 'decisions\\/', 'spec/decisions/<name>.md'],
  ['src/core/parse/spec.ts', 'ui\\/', 'spec/ui/<name>.md'],
  ['src/core/parse/spec.ts', 'roles\\/', 'spec/roles/<name>.md'],
  ['src/core/ticket-events.ts', '.events.jsonl', 'tickets/<ticket>.events.jsonl'],
  ['src/io/ticket-archive.ts', 'archive', 'tickets/archive/<year>/<ticket>.md'],
  ['src/io/ticket-archive.ts', 'eventPath', 'tickets/archive/<year>/<ticket>.events.jsonl'],
  ['src/io/test-run-turn.ts', 'String(pid)', '.git/spec-test-runs/<pid>'],
  ['src/io/git-operation.ts', 'applying', '.git/rebase-apply/applying'],
  ['src/io/git-operation.ts', 'head-name', '.git/rebase-apply/head-name'],
  ['src/io/git-operation.ts', 'head-name', '.git/rebase-merge/head-name'],
  ['src/io/git.ts', "join(current, 'HEAD')", '.git/HEAD'],
  ['src/io/git.ts', "join(current, 'config')", '.git/config'],
  ['src/io/git.ts', "join(current, 'objects')", '.git/objects'],
  ['src/io/git.ts', "join(current, 'refs')", '.git/refs'],
  ['src/cli/claude-code.ts', 'subagent-stop', '.git/spec/subagent-stop/<agent>.asked'],
  ['src/cli/merge-candidate.ts', 'refs/spec/merge/', 'refs/spec/merge/<ticket>/<pid>'],
  ['src/cli/merge-candidate.ts', '.spec-merge-', '<worktrees>/.spec-merge-<ticket>-<pid>'],
  ['src/cli/worktree.ts', '.worktrees', '<repo>.worktrees'],
  ['src/cli/worktree.ts', 'worktreeDir', '<worktrees>/<ticket>'],
  ['src/cli/init.ts', '${specDir}/.gitignore', 'spec/.gitignore'],
  ['src/io/ticket-archive.ts', 'archive', 'tickets/archive'],
];

const projectRoots = new Set(['cwd', 'root', 'repo', 'project', 'projectRoot', 'top']);
const repositoryPaths = /^(?:\.spec|spec|tickets|\.git|\.claude|\.claude-plugin|models)(?:\/|$)/;
const relativeMember = /^(?:\.[\w-]+|[\w][\w.-]*\.[\w]+)$/;
const slot = (node: ts.Expression) => {
  const name = ts.isCallExpression(node) ? memberOf(node.expression) : memberOf(node);
  return name === 'id' || name === 'ticket' ? '<ticket>'
    : name === 'agentId' ? '<agent>' : name === 'processId' ? '<pid>' : '<' + (name ?? 'value') + '>';
};

export function pathExtractor(ast: SourceProgram, add: RecordPath) {
  function fragments(expression: ts.Expression | undefined, depth = 0): string[] {
    if (!expression || depth > 12) return [];
    const node = unwrap(expression);
    const literal = ast.strings(node);
    if (literal.length) return literal;
    const next = (part: ts.Expression | undefined) => fragments(part, depth + 1);
    if (ts.isConditionalExpression(node)) return [...next(node.whenTrue), ...next(node.whenFalse)];
    if (ts.isIdentifier(node)) return next(ast.initializer(node));
    if (ts.isTemplateExpression(node)) {
      if (node.templateSpans.some(({ expression }) => /randomUUID|randomBytes|process\.pid/.test(expression.getText()))) return [];
      return node.templateSpans.reduce<string[]>((prefixes, { expression, literal }) => {
        const choices = ast.strings(expression);
        return prefixes.flatMap((prefix) => (choices.length ? choices : [slot(expression)])
          .map((choice) => prefix + choice + literal.text));
      }, [node.head.text]);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const right = ast.strings(node.right);
      return right.map((tail) => slot(node.left) + tail);
    }
    if (ts.isCallExpression(node) && ['join', 'resolve'].includes(memberOf(node.expression) ?? '')) {
      return product(node.arguments.map(next));
    }
    return [];
  }

  function product(segments: readonly string[][]): string[] {
    return segments.reduce<string[]>((paths, alternatives) =>
      paths.flatMap((path) => alternatives.map((segment) => posix.join(path, segment))), ['']);
  }

  function roots(expression: ts.Expression, depth = 0): string[] {
    if (depth > 12) return [];
    const node = unwrap(expression);
    const name = memberOf(node);
    const next = (part: ts.Expression) => roots(part, depth + 1);
    if (name && rootNames[name]) return [rootNames[name]];
    if (ts.isIdentifier(node)) {
      const init = ast.initializer(node);
      if (init) {
        const base = next(init);
        if (base.length) return base;
      }
    }
    if (ts.isCallExpression(node)) {
      const method = memberOf(node.expression);
      if (method === 'commonDir') return ['.git'];
      if (method === 'stateDir') return fragments(node.arguments[1]).map((kind) => '.git/spec/' + kind);
      if (method === 'storeDir' && node.getSourceFile().fileName.endsWith('/report-store.ts')) return ['.git/spec/reports'];
      if (method === 'trim' || method === 'replace') {
        if (ts.isPropertyAccessExpression(node.expression) && ts.isPropertyAccessExpression(node.expression.expression)
          && node.expression.expression.name.text === 'stdout') {
          const git = ast.initializer(node.expression.expression.expression);
          if (git && ts.isCallExpression(git) && memberOf(git.expression) === 'git'
            && ast.array(git.arguments[1])?.elements.some((arg) => ast.strings(arg).some((value) =>
              ['--git-dir', '--absolute-git-dir', '--git-common-dir'].includes(value)))) return ['.git'];
        }
      }
      if (method === 'join' || method === 'resolve') {
        const [base, ...tail] = node.arguments;
        if (method === 'resolve' && tail.length === 1 && tail[0] && next(tail[0]).includes('.git')) return ['.git'];
        if (base) return product([next(base), ...tail.map((part) => fragments(part))]);
      }
    }
    return name && projectRoots.has(name) ? [''] : [];
  }

  function record(paths: readonly string[], node: ts.Node) {
    for (const path of paths) {
      const clean = path.replace(/\/$/, '');
      if (clean && !clean.startsWith('../') && !clean.includes('*') && !/[\n\s:]/.test(clean)) add(clean, node);
    }
  }

  return (node: ts.Node, path: string) => {
    if (path === 'src/core/parse/spec.ts' || path === 'src/core/index-md.ts') return;
    if (!ts.isCallExpression(node)) return;
    const method = memberOf(node.expression);
    const [base, ...tail] = node.arguments;
    if (!base) return;
    if (method === 'resolve' && tail.length === 1 && tail[0] && roots(tail[0]).includes('.git')) return;
    if (method === 'lockPath' || method === 'stateDir') {
      record(fragments(tail[0]).map((value) => '.git/spec/' + value), node);
    }
    if (method === 'put') record(fragments(tail[0]).filter((value) => repositoryPaths.test(value)), node);
    if (method === 'join' || method === 'resolve') {
      // Only path calls, not Array.join or Promise.resolve.
      if (ts.isPropertyAccessExpression(node.expression) && !['path', 'posix'].includes(node.expression.expression.getText())) return;
      if (base.getText() === 'home') return;
      const bases = roots(base);
      const parts = tail.map((part) => fragments(part));
      const paths = product([bases, ...parts]);
      record(paths.filter((value) => repositoryPaths.test(value) || (tail.length === 1 && relativeMember.test(value) && value !== 'config.json')), node);
      if (!paths.length && (bases.length === 0 || bases.includes(''))) {
        record(product(parts).filter((value) => repositoryPaths.test(value)), node);
      }
    }
    if (method === 'git') {
      const args = ast.array(tail[0])?.elements ?? [];
      const index = args.findIndex((arg) => ast.strings(arg).includes('--git-path'));
      if (index >= 0) record(ast.strings(args[index + 1]).map((value) => '.git/' + value), node);
    }
    if (['readFileSync', 'writeFileSync', 'existsSync', 'mkdirSync', 'readdirSync', 'rmSync', 'statSync', 'lstatSync'].includes(method ?? '')) {
      record(fragments(base).filter((value) => repositoryPaths.test(value)), node);
      if (method === 'mkdirSync' || method === 'readdirSync') {
        record(roots(base).filter((value) => /^[a-z][a-z\d-]+$/.test(value) && value !== 'config'), node);
      }
    }
    // A concrete file placed below the managed hook directory.
    if (method === 'join' && ts.isIdentifier(base) && base.text === 'hooksDir') {
      record(fragments(tail[0]).map((value) => '.git/hooks/' + value), node);
    }
  };
}

export function addCuratedPaths(ast: SourceProgram, add: RecordPath): void {
  for (const [file, anchor, path] of curatedPaths) {
    const source = ast.sources.find((entry) => entry.path === file)?.source;
    if (!source) continue;
    // The literal and regex syntax here is itself source data; anchors also cover a few generated templates.
    const index = source.text.indexOf(anchor);
    if (index < 0) throw new Error(`${file}: update the surface path anchor for ${path} (${anchor})`);
    let token: ts.Node = source;
    walk(source, (node) => {
      if (node.getStart(source) <= index && index < node.end) token = node;
    });
    add(path, token, 'curated');
  }
}
