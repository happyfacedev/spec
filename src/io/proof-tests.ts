// PIP-033: read definitions from the two Git trees, not from mutable runner output.
import { TextDecoder } from 'node:util';
import { matchesAny } from '../core/glob';
import type { ProofMatch, ProofTests } from '../core/report';
import { coversScenario, type TestIdentity } from '../core/test-report';
import { toPosix } from './fs';
import { catFiles, git } from './git';
import { identifier, punctuator, quotedSpans, sourceTokens, testSourceExtension } from './proof-source-tokens';

type TestBlob = { hash: string; ext: string };

function testBlobs(root: string, tree: string, globs: readonly string[]): Map<string, TestBlob> | null {
  const result = git(root, ['ls-tree', '-r', '-z', tree, '--', '.']);
  if (result.code !== 0) return null;
  const blobs = new Map<string, TestBlob>();
  for (const entry of result.stdout.split('\0')) {
    const row = /^100[0-7]{3} blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
    if (!row?.[1] || !row[2]) continue;
    const [, hash, path] = row;
    const ext = testSourceExtension(path);
    if (ext && matchesAny(path, globs)) blobs.set(path, { hash, ext });
  }
  return blobs;
}

const closes = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
const closing = new Set(closes.values());
const testCalls = new Set(['test', 'it', 'specify', 'testWidgets', 'testGoldens']);
const groups = new Set(['describe', 'group', 'suite', 'context']);
const modifiers = new Set(['only', 'skip', 'todo', 'concurrent', 'sequential', 'serial', 'parallel', 'fixme']);
const expectedFailureModifiers = new Set(['fails', 'failing']);
const nonCallHeads = new Set([
  'if', 'while', 'for', 'with', 'switch', 'catch', 'function', 'return', 'throw', 'await', 'yield',
  'case', 'delete', 'in', 'instanceof', 'typeof', 'void', 'else', 'do', 'default',
]);
const escapes: Readonly<Record<string, string>> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '0': '\0' };

function possibleCall(code: readonly string[], open: number): boolean {
  const head = code[open - 1] === '?.' ? open - 2 : open - 1;
  const token = code[head] ?? '';
  return token === ')' || token === ']' || token === '>' || token.startsWith('`') ||
    (identifier.test(token) && (!nonCallHeads.has(token) || code[head - 1] === '.' || code[head - 1] === '?.'));
}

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

type Definition = {
  title: string | undefined;
  fingerprint: string | null;
  spellings: readonly string[];
  expectedFailure: boolean;
  groupTitles: readonly (string | undefined)[];
};
interface SourceTests {
  readonly definitions: Definition[];
  readonly identifiers: Set<string>;
  readonly uncertain?: { text: string; titles: readonly string[] };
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
  const groupCalls = new Map<number, string | undefined>();
  const testOpenings = new Set<number>();
  const scopes: { title: string | undefined; end: number }[] = [];
  for (const [i, token] of code.entries()) {
    while ((scopes.at(-1)?.end ?? Infinity) < i) scopes.pop();
    if (token === '(') {
      const end = ends.get(i);
      // An unknown callee can register the tests in its callback under a runtime prefix.
      if (end !== undefined && (groupCalls.has(i) || (!dart && !testOpenings.has(i) && possibleCall(code, i)))) {
        scopes.push({ title: groupCalls.get(i), end });
      }
      continue;
    }
    // In JS/TS, `group` can be a project wrapper that rewrites the supplied title.
    const group = groups.has(token) && (dart || token !== 'group');
    if (!group && !testCalls.has(token)) continue;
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
      groupCalls.set(call, title);
      continue;
    }
    testOpenings.add(call);
    const groupTitles = scopes.map((scope) => scope.title);
    if (end === undefined) {
      if (title !== undefined) found.push({ title, fingerprint: null, spellings: [], expectedFailure, groupTitles });
      continue;
    }
    // A computed title cannot match a proof result, but removing it still lets its base body
    // disqualify an otherwise unchanged literal-title version.
    let separator = call + 1;
    while (separator < end && code[separator] !== ',') separator = (ends.get(separator) ?? separator) + 1;
    const body = code.slice(separator + 1, end);
    const callee = code.slice(start, call + 1);
    const spellings = new Set([...callee, ')']);
    const normal = body.flatMap((part, j) => {
      const after = body[j + 1] ?? ')';
      const before = body[j - 1] ?? '(';
      if (part === ',' && closing.has(after) && !closes.has(before) && before !== ',') return [];
      if (dart && part === 'r' && value(part + after) !== undefined) return [];
      const literal = value(dart && before === 'r' ? before + part : part);
      if (literal !== undefined) return [JSON.stringify(literal)];
      if (identifier.test(part) || punctuator.test(part)) spellings.add(part);
      return [part];
    });
    found.push({ title, fingerprint: JSON.stringify([...callee, ...normal, ')']), spellings: [...spellings], expectedFailure, groupTitles });
  }
  const uncertain = unverifiable ? {
    text: source,
    titles: quotedSpans(source).flatMap((span) => {
      const title = value(span);
      return title === undefined ? [] : [title];
    }),
  } : undefined;
  return { definitions: found, identifiers, ...(uncertain ? { uncertain } : {}) };
}

const titleMatches = (name: string, title: string | undefined) => title !== undefined && (name === title || name.endsWith(' ' + title));

function literalNames({ title, groupTitles }: Definition): string[] {
  if (title === undefined) return [];
  return groupTitles.length > 0 && groupTitles.every((part) => part !== undefined)
    ? [title, [...groupTitles, title].join(' ')] : [title];
}

function runtimeGroupCanCover({ groupTitles }: Definition, scenario: string): boolean {
  const firstRuntime = groupTitles.indexOf(undefined);
  if (firstRuntime < 0) return false;
  const prefix = groupTitles.slice(0, firstRuntime).join(' ');
  return prefix === '' || prefix === scenario.split('/')[0] || coversScenario(prefix, scenario);
}

interface ProofSource extends ProofTests {
  match(...args: Parameters<ProofTests['match']>): ProofMatch;
  readableTrees(): boolean;
  candidates(scenario: string, changed: boolean): ProofMatch[] | null;
}

export function proofTests(root: string, base: string, tree: string, globs: readonly string[], omitted: readonly string[] = []): ProofSource {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parsed = new Map<string, SourceTests | null>();
  let proof: Map<string, TestBlob> | null | undefined;
  let previous: Map<string, TestBlob> | null | undefined;
  const stage = () => {
    if (proof === undefined) {
      proof = testBlobs(root, tree, globs);
      for (const path of omitted) proof?.delete(path);
    }
    return proof;
  };
  const baseBlobs = () => {
    if (previous === undefined) previous = testBlobs(root, base, globs);
    return previous;
  };
  const read = (files: Map<string, TestBlob>, paths: readonly string[]): (SourceTests | null)[] => {
    const rows = paths.flatMap((path) => {
      const blob = files.get(path);
      return blob === undefined ? [] : [{ ...blob, key: blob.ext + ':' + blob.hash }];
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
    if (identity?.kind === 'file' && !testSourceExtension(identity.name)) return [];
    const files = stage();
    if (!files) return [{ path: '', source: null }];
    const path = identity?.path ? toPosix(identity.path) : '';
    const paths = identity?.kind !== 'file' ? [...files.keys()] : files.has(path) ? [path] : [];
    return read(files, paths).map((source, i) => ({ path: paths[i] ?? '', source }));
  };

  let baseTests: { path: string; source: SourceTests | null }[] | undefined;
  const compareBase = (name: string, match: Definition, proofPath: string): ProofMatch => {
    const files = baseBlobs();
    if (!files) return { kind: 'unverifiable-base', paths: [], unreadable: true };
    if (baseTests === undefined) {
      const paths = [...files.keys()];
      baseTests = read(files, paths).map((source, i) => ({ path: paths[i] ?? '', source }));
    }
    let sameTitle = 0;
    let unreadable = false;
    const blocking = new Set<string>();
    for (const { path, source: file } of baseTests) {
      if (!file) {
        unreadable = true;
        blocking.add(path);
        continue;
      }
      if (file.uncertain) {
        const { text, titles } = file.uncertain;
        if (path === proofPath || titles.some((title) => titleMatches(name, title)) ||
          match.spellings.every((spelling) => text.includes(spelling))) blocking.add(path);
        continue;
      }
      for (const { title, fingerprint } of file.definitions) {
        if (fingerprint === match.fingerprint) return { kind: 'unchanged' };
        if (titleMatches(name, title)) {
          if (fingerprint === null) blocking.add(path);
          sameTitle++;
        }
      }
    }
    if (blocking.size) return { kind: 'unverifiable-base', paths: [...blocking], unreadable };
    return { kind: sameTitle > 1 ? 'ambiguous-base' : 'qualified' };
  };
  const matchSource = (name: string, files: ReturnType<typeof sources>, changed: boolean, unloaded: ReadonlySet<string>): ProofMatch => {
    const matches = files.flatMap(({ path, source }) => (source?.definitions ?? [])
      .filter(({ title }) => titleMatches(name, title)).map((definition) => ({ definition, path })));
    const match = matches.length === 1 ? matches[0] : undefined;
    if (match?.definition.expectedFailure) return { kind: 'expected-failure', name };
    if (files.some(({ source }) => !source || source.uncertain)) return { kind: 'unverifiable-proof' };
    if (matches.length > 1) return { kind: 'ambiguous-proof' };
    if (!match && files.some(({ source }) => source?.identifiers.has(name))) return { kind: 'identifier', name };
    if (!match?.definition.fingerprint || unloaded.has(match.path)) return { kind: 'unmatched' };
    return changed ? compareBase(name, match.definition, match.path) : { kind: 'qualified' };
  };
  let allSources: ReturnType<typeof sources> | undefined;
  const loaded = new Set<string>();
  return {
    readableTrees: () => stage() !== null && baseBlobs() !== null,
    candidates(scenario, changed) {
      allSources ??= sources(undefined);
      const results: ProofMatch[] = [];
      let uncertain = false;
      for (const file of allSources) {
        const { path, source } = file;
        // Let the proof runner settle Dart names and any calls the source pass cannot enumerate.
        if (testSourceExtension(path) === '.dart' && (!source || source.uncertain ||
          source.definitions.some((definition) => definition.title === undefined ||
            literalNames(definition).some((name) => coversScenario(name, scenario)) || runtimeGroupCanCover(definition, scenario)) ||
          [...source.identifiers].some((name) => coversScenario(name, scenario)))) return null;
        uncertain ||= !source || source.uncertain !== undefined;
        if (!source) continue;
        for (const definition of source.definitions) {
          for (const name of literalNames(definition)) {
            if (!coversScenario(name, scenario)) continue;
            // A runner can report this file's identity even if the same name exists elsewhere.
            const result = matchSource(name, [file], changed, loaded);
            if (result.kind === 'qualified') return [result];
            results.push(result);
          }
          const { title } = definition;
          if (title !== undefined && definition.fingerprint && !definition.expectedFailure && !source.uncertain &&
            runtimeGroupCanCover(definition, scenario)) {
            // The title alone tests conditions that a runtime prefix cannot fix, such as a copied definition.
            const result = matchSource(title, [file], changed, loaded);
            if (result.kind === 'qualified') return [result];
            results.push(result);
          }
        }
        for (const name of source.identifiers) {
          if (coversScenario(name, scenario)) results.push({ kind: 'identifier', name });
        }
      }
      return results.length === 0 && uncertain ? [{ kind: 'unverifiable-proof' }] : results;
    },
    match(test, changed, unloaded) {
      return matchSource(test.name, sources(test.identity), changed, unloaded);
    },
    isExpectedFailure(test) {
      return sources(test.identity).some(({ source }) => source?.definitions.some((definition) =>
        definition.expectedFailure && titleMatches(test.name, definition.title)));
    },
    fileCovers(identity, scenario) {
      return identity.kind === 'file' && sources(identity).some(({ source: file }) => file &&
        (file.definitions.some((definition) => literalNames(definition).some((name) => coversScenario(name, scenario))) ||
          [...file.identifiers].some((name) => coversScenario(name, scenario))));
    },
  };
}
