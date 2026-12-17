// PIP-033: read definitions from the two Git trees, not from mutable runner output.
import { extname } from 'node:path';
import { TextDecoder } from 'node:util';
import { matchesAny } from '../core/glob';
import type { ProofTests } from '../core/report';
import { coversScenario, type TestIdentity } from '../core/test-report';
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

const closes = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const closing = new Set(closes.values());
const testCalls = new Set(['test', 'it', 'specify', 'testWidgets', 'testGoldens']);
const groups = new Set(['describe', 'group', 'suite', 'context']);
const modifiers = new Set(['only', 'skip', 'todo', 'concurrent', 'sequential', 'serial', 'parallel', 'fixme']);
const expectedFailureModifiers = new Set(['fails', 'failing']);
const escapes: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '0': '\0' };

function stringValue(token: string, dart: boolean): string | undefined {
  const raw = dart && /^r['"]/.test(token);
  const quote = token[raw ? 1 : 0];
  if ((quote !== "'" && quote !== '"' && quote !== '\x60') || token.length < (raw ? 3 : 2) || !token.endsWith(quote)) return;
  const inner = token.slice(raw ? 2 : 1, -1);
  if (raw) return inner;
  const interpolation = dart ? /\$(?:\{|[\p{L}_]\w*)/u : /\$\{/;
  if ((dart || quote === '\x60') && interpolation.test(inner.replace(/\\[\s\S]/g, '\0'))) return;
  return inner.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2})|(\r\n|[\s\S]))/gi,
    (match, braced: string | undefined, unicode: string | undefined, hex: string | undefined, other: string | undefined) => {
      const codePoint = braced ?? unicode ?? hex;
      if (codePoint !== undefined) {
        const point = Number.parseInt(codePoint, 16);
        return point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
      if (!other || other === '\n' || other === '\r' || other === '\r\n') return '';
      return escapes[other] ?? other;
    });
}

type Definition = { title: string | undefined; fingerprint: string | null; expectedFailure: boolean };
interface SourceTests {
  readonly definitions: Definition[];
  readonly identifiers: Set<string>;
  readonly groupedTitles: string[];
  readonly unverifiable: boolean;
}

const expressionKeywords = new Set(['await', 'break', 'case', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'in', 'instanceof', 'new', 'of', 'return', 'throw', 'typeof', 'void', 'yield']);

/** This scanner can see these constructs but cannot safely compare a file containing them. */
function sourceTokens(source: string, ext: string): { code: string[]; unverifiable: boolean } {
  const js = /^\.(?:[cm]?[jt]s|[jt]sx)$/.test(ext);
  const jsx = /^\.(?:[cm]?js|[jt]sx)$/.test(ext);
  const tokenAt = /\s+|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|^#![^\r\n]*|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[\p{L}\p{N}_$]+|===|!==|=>|\+\+|--|&&|\|\||\?\?|[\s\S]/uy;
  const regexAt = /\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^[/\\\r\n])+\/[a-z]*/iy;
  const jsxAt = /<(?:>|\/|[A-Za-z_$][\w$.:-]*(?=[\s/>]))/y;
  const code: string[] = [];
  let unverifiable = false;
  let previousEnd = 0;
  while (tokenAt.lastIndex < source.length) {
    const at = tokenAt.lastIndex;
    const token = tokenAt.exec(source)?.[0];
    if (token === undefined) break;
    if (/^\s/.test(token) || token.startsWith('//') || token.startsWith('/*') || token.startsWith('#!')) continue;
    if (token === '#' && (ext === '.py' || ext === '.rb')) {
      const end = source.indexOf('\n', tokenAt.lastIndex);
      tokenAt.lastIndex = end === -1 ? source.length : end;
      continue;
    }
    if ((js && token === '/') || (jsx && token === '<')) {
      const previous = code.at(-1) ?? '';
      const afterValue = (/^[\p{L}\p{N}_$]+$/u.test(previous) || /^['"\x60]/.test(previous) || [']', '++', '--'].includes(previous)) &&
        !expressionKeywords.has(previous) && !/[\r\n]/.test(source.slice(previousEnd, at));
      if (token === '/' && !afterValue) {
        regexAt.lastIndex = at;
        const literal = regexAt.exec(source)?.[0];
        if (literal !== undefined) {
          unverifiable = true;
          code.push(literal);
          tokenAt.lastIndex = regexAt.lastIndex;
          previousEnd = tokenAt.lastIndex;
          continue;
        }
      } else if (token === '<' && (!afterValue || source[at + 1] === '/')) {
        jsxAt.lastIndex = at;
        if (jsxAt.test(source)) unverifiable = true;
      }
    }
    code.push(token);
    previousEnd = tokenAt.lastIndex;
  }
  return { code, unverifiable };
}

function definitions(source: string, ext: string): SourceTests {
  const dart = ext === '.dart';
  const { code, unverifiable } = sourceTokens(source, ext);
  const ends = new Map<number, number>();
  const open: { index: number; close: string }[] = [];
  const identifiers = new Set<string>();
  const found: Definition[] = [];
  for (const [i, token] of code.entries()) {
    const close = closes.get(token);
    if (close) open.push({ index: i, close });
    else if (closing.has(token)) {
      const start = open.pop();
      if (start?.close === token) ends.set(start.index, i);
      else open.length = 0;
    }
    const name = code[i + 1];
    if ((token === 'def' || token === 'func' || token === 'function') && name && code[i + 2] === '(') identifiers.add(name);
  }
  const value = (token: string) => stringValue(token, dart);
  const scopes: { title: string; end: number }[] = [];
  const groupedTitles: string[] = [];
  for (const [i, token] of code.entries()) {
    const group = groups.has(token);
    if (!group && !testCalls.has(token)) continue;
    while ((scopes.at(-1)?.end ?? Infinity) < i) scopes.pop();
    let call = i + 1;
    let expectedFailure = false;
    while (code[call] === '.') {
      const modifier = code[call + 1] ?? '';
      if ((token === 'test' || token === 'it') && expectedFailureModifiers.has(modifier)) expectedFailure = true;
      else if (!modifiers.has(modifier)) break;
      call += 2;
    }
    if (code[call] !== '(') continue;
    let start = i;
    while (code[start - 1] === '.' && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(code[start - 2] ?? '')) start -= 2;
    const titleAt = call + (dart && code[call + 1] === 'r' ? 2 : 1);
    const next = code[titleAt + 1];
    const title = next === ',' || next === ')' || next === undefined
      ? value((titleAt === call + 2 ? 'r' : '') + (code[titleAt] ?? '')) : undefined;
    const end = ends.get(call);
    if (group) {
      if (title !== undefined && end !== undefined && next === ',') scopes.push({ title, end });
      continue;
    }
    if (title !== undefined && scopes.length) groupedTitles.push([...scopes.map((scope) => scope.title), title].join(' '));
    if (end === undefined) {
      if (title !== undefined) found.push({ title, fingerprint: null, expectedFailure });
      continue;
    }
    // A computed title cannot match a proof result, but removing it still lets its base body
    // disqualify an otherwise unchanged literal-title version.
    let separator = call + 1;
    while (separator < end && code[separator] !== ',') separator = (ends.get(separator) ?? separator) + 1;
    const body = code.slice(separator + 1, end);
    const normal = body.flatMap((part, j) => {
      const after = body[j + 1] ?? ')';
      const before = body[j - 1] ?? '(';
      if (part === ',' && closing.has(after) && !closes.has(before) && before !== ',') return [];
      if (dart && part === 'r' && value(part + after) !== undefined) return [];
      const literal = value(dart && before === 'r' ? before + part : part);
      return [literal === undefined ? part : JSON.stringify(literal)];
    });
    found.push({ title, fingerprint: JSON.stringify([...code.slice(start, call + 1), ...normal, ')']), expectedFailure });
  }
  return { definitions: found, identifiers, groupedTitles, unverifiable };
}

const titleMatches = (name: string, title: string | undefined) => title !== undefined && (name === title || name.endsWith(' ' + title));

export function proofTests(root: string, base: string, tree: string, globs: readonly string[]): ProofTests {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parsed = new Map<string, SourceTests | null>();
  let proof: Map<string, string> | null | undefined;
  let previous: Map<string, string> | null | undefined;
  const stage = () => {
    if (proof === undefined) proof = testBlobs(root, tree, globs);
    return proof;
  };
  const read = (files: Map<string, string>, paths: readonly string[]): (SourceTests | null)[] => {
    const rows = paths.flatMap((path) => {
      const hash = files.get(path);
      if (hash === undefined) return [];
      const ext = extname(path);
      return [{ hash, ext, key: ext + ':' + hash }];
    });
    const wanted = [...new Set(rows.filter(({ key }) => !parsed.has(key)).map(({ hash }) => hash))];
    const blobs = new Map(wanted.map((hash, i) => [hash, i]));
    const contents = catFiles(root, wanted);
    return rows.map(({ hash, ext, key }) => {
      if (!parsed.has(key)) {
        const blob = contents[blobs.get(hash) ?? -1];
        let source: SourceTests | null = null;
        if (blob) {
          try {
            const text = decoder.decode(blob);
            if (!text.includes('\0')) source = definitions(text, ext);
          } catch {
            // An unreadable blob cannot establish an absent definition.
          }
        }
        parsed.set(key, source);
      }
      return parsed.get(key) ?? null;
    });
  };
  const sources = (identity: TestIdentity | undefined) => {
    const files = stage();
    if (!files) return [{ path: '', source: null }];
    const path = identity?.path ? toPosix(identity.path) : '';
    const paths = identity?.kind !== 'file' ? [...files.keys()] : files.has(path) ? [path] : [];
    return read(files, paths).map((source, i) => ({ path: paths[i] ?? '', source }));
  };

  let baseTests: (SourceTests | null)[] | undefined;
  return {
    match(test, changed, unloaded) {
      const matches: (Definition & { path: string })[] = [];
      let identifier = false;
      let unverifiable = false;
      for (const { path, source } of sources(test.identity)) {
        if (!source) return 'unmatched';
        unverifiable ||= source.unverifiable;
        for (const definition of source.definitions) {
          if (titleMatches(test.name, definition.title)) matches.push({ ...definition, path });
        }
        identifier ||= source.identifiers.has(test.name);
      }
      const match = matches.length === 1 ? matches[0] : undefined;
      if (match?.expectedFailure) return 'expected-failure';
      if (unverifiable) return 'unverifiable';
      if (matches.length === 0 && identifier) return 'identifier';
      if (!match) return 'unmatched';
      if (!match.fingerprint || unloaded.has(match.path)) return 'unmatched';
      if (!changed) return 'qualified';

      if (previous === undefined) previous = testBlobs(root, base, globs);
      if (!previous) return 'unmatched';
      baseTests ??= read(previous, [...previous.keys()]);
      let sameTitle = 0;
      for (const file of baseTests) {
        if (!file) return 'unmatched';
        if (file.unverifiable) {
          unverifiable = true;
          continue;
        }
        for (const { title, fingerprint } of file.definitions) {
          if (fingerprint === match.fingerprint) return 'unchanged';
          if (titleMatches(test.name, title)) {
            if (fingerprint === null) return 'unmatched';
            sameTitle++;
          }
        }
      }
      if (unverifiable) return 'unverifiable';
      return sameTitle > 1 ? 'unmatched' : 'qualified';
    },
    isExpectedFailure(test) {
      return sources(test.identity).some(({ source }) => source?.definitions.some((definition) =>
        definition.expectedFailure && titleMatches(test.name, definition.title)));
    },
    fileCovers(identity, scenario) {
      return identity.kind === 'file' && sources(identity).some(({ source: file }) => file &&
        (file.definitions.some(({ title }) => title !== undefined && coversScenario(title, scenario)) ||
          file.groupedTitles.some((name) => coversScenario(name, scenario)) ||
          [...file.identifiers].some((name) => coversScenario(name, scenario))));
    },
  };
}
