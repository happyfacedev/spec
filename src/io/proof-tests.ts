// PIP-033: read test definitions from the two Git trees, not from the mutable worktree or runner output.
import { matchesAny } from '../core/glob';
import type { TestCase } from '../core/test-report';
import { toPosix } from './fs';
import { catFiles, git } from './git';

function testBlobs(root: string, tree: string, globs: readonly string[]): Map<string, string> | null {
  const result = git(root, ['ls-tree', '-r', '-z', tree, '--', '.']);
  if (result.code !== 0) return null;
  const blobs = new Map<string, string>();
  for (const entry of result.stdout.split('\0')) {
    const row = /^100[0-7]{3} blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
    if (row?.[1] && row[2] && matchesAny(row[2], globs)) blobs.set(row[2], row[1]);
  }
  return blobs;
}

/** Find individually named test calls. Ignore trivia, and end at the matching delimiter, not the next test. */
function definitions(source: string, title: string): string[] {
  const tokens = source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[\w$]+|[^\s]/g) ?? [];
  const code = tokens.filter((token) => !/^(?:\/\/|\/\*|#)/.test(token));
  const result: string[] = [];
  for (let i = 1; i < code.length; i++) {
    const token = code[i];
    if (code[i - 1] !== '(' || !token || !/^['"\x60]/.test(token) || token.slice(1, -1) !== title || code[i + 1] !== ',') continue;
    const stack = [')'];
    for (let j = i + 1; j < code.length; j++) {
      const part = code[j];
      if (part === '(') stack.push(')');
      else if (part === '[') stack.push(']');
      else if (part === '{') stack.push('}');
      else if (part === ')' || part === ']' || part === '}') {
        if (stack.pop() !== part) break;
        if (stack.length === 0) {
          result.push(JSON.stringify(code.slice(i, j)));
          break;
        }
      }
    }
  }
  return result;
}

/** A same-name case in the same file is its base copy; an ambiguous definition proves nothing. */
export function changedProofTests(root: string, base: string, tree: string, globs: readonly string[]): (test: TestCase) => boolean {
  let stage: Map<string, string> | null | undefined;
  let before: Map<string, string> | null | undefined;
  const sources = new Map<string, string | null>();
  const source = (hash: string) => {
    if (!sources.has(hash)) {
      const blob = catFiles(root, [hash])[0];
      sources.set(hash, blob ? Buffer.from(blob).toString('utf8') : null);
    }
    return sources.get(hash) ?? null;
  };
  return (test) => {
    stage ??= testBlobs(root, tree, globs);
    before ??= testBlobs(root, base, globs);
    if (!stage || !before) return false;
    const path = test.identity?.kind === 'file' ? test.identity.path : undefined;
    if (path === null) return false;
    const files = path === undefined ? stage : new Map([[toPosix(path), stage.get(toPosix(path))]]);
    const matches: { file: string; definition: string }[] = [];
    for (const [file, hash] of files) {
      if (!hash) continue;
      const text = source(hash);
      if (text === null) return false;
      for (const definition of definitions(text, test.name)) matches.push({ file, definition });
      if (matches.length > 1) return false;
    }
    const match = matches[0];
    if (!match) return false;
    const old = before.get(match.file);
    if (old === undefined) return true;
    const text = source(old);
    if (text === null) return false;
    const previous = definitions(text, test.name);
    return previous.length === 0 || (previous.length === 1 && previous[0] !== match.definition);
  };
}
