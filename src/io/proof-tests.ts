// PIP-033: read definitions from the two Git trees, not from mutable runner output.
import { posix, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import { matchesAny } from '../core/glob';
import type { ProofMatch, ProofTests } from '../core/report';
import { coversScenario, type TestCase, type TestIdentity, type TestRun } from '../core/test-report';
import { toPosix } from './fs';
import { catFiles, git } from './git';
import { identifier, punctuator, quotedSpans, sourceTokens, testSourceExtension } from './proof-source-tokens';
import { eachTitle, joinTitles, titleMatches, type ProofTitle } from './proof-titles';
import { runnerPaths } from './test-command';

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
  title: ProofTitle | undefined;
  fingerprint: string | null;
  spellings: readonly string[];
  expectedFailure: boolean;
  each: boolean;
  groupTitles: readonly GroupTitle[];
};
type GroupTitle = { title: ProofTitle | undefined; each: boolean };
interface SourceTests {
  readonly definitions: Definition[];
  readonly identifiers: Set<string>;
  readonly suiteImports: readonly string[];
  readonly uncertain?: { text: string; titles: readonly string[] };
}

const suiteSpecifier = /^\.\.?\/[^\\]*-suite(?:\.ts|\.js)?$/;
const partitionShim = (path: string) => path.toLowerCase().endsWith('.test.ts');

/** PIP-033/R3: accept only side-effect imports and directly awaited import calls. */
function suiteImport(code: readonly string[], i: number, ends: ReadonlyMap<number, number>, topLevel: boolean): string | undefined {
  const token = code[i + 1] ?? '';
  const dynamic = token === '(';
  if (dynamic) {
    let start = i;
    let end = ends.get(i + 1);
    if (end === undefined || (end !== i + 3 && !(end === i + 4 && code[i + 3] === ','))) return;
    while (code[start - 1] === '(' && ends.get(start - 1) === end + 1) {
      start--;
      end++;
    }
    if (code[start - 1] !== 'await' || code[start - 2] === '.' || code[start - 2] === '?.') return;
    if (['.', '?.', '[', '('].includes(code[end + 1] ?? '')) return;
  } else if (!topLevel || code[i - 1] === '.' || code[i - 1] === '?.') return;
  const literal = dynamic ? code[i + 2] ?? '' : token;
  if (literal[0] !== '"' && literal[0] !== "'") return;
  const path = stringValue(literal, false);
  return path && suiteSpecifier.test(path) ? path : undefined;
}

function definitions(source: string, ext: string, testFunctions: readonly string[]): SourceTests {
  const dart = ext === '.dart';
  const { code, unverifiable } = sourceTokens(source, ext);
  const ends = new Map<number, number>();
  const open: { index: number; close: string }[] = [];
  const imports = new Map<number, boolean>();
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
    if (ext === '.ts' && token === 'import') imports.set(i, open.length === 0);
  }
  const suiteImports = [...imports].flatMap(([i, topLevel]) => suiteImport(code, i, ends, topLevel) ?? []);
  const value = (token: string) => stringValue(token, dart);
  const groupCalls = new Map<number, GroupTitle>();
  const testOpenings = new Set<number>();
  const scopes: { group: GroupTitle; end: number }[] = [];
  for (const [i, token] of code.entries()) {
    while ((scopes.at(-1)?.end ?? Infinity) < i) scopes.pop();
    if (token === '(') {
      const end = ends.get(i);
      const group = groupCalls.get(i);
      // An unknown callee can register the tests in its callback under a runtime prefix.
      if (end !== undefined && (group || (!dart && !testOpenings.has(i) && possibleCall(code, i)))) {
        scopes.push({ group: group ?? { title: undefined, each: false }, end });
      }
      continue;
    }
    // In JS/TS, `group` can be a project wrapper that rewrites the supplied title.
    const group = groups.has(token) && (dart || token !== 'group');
    if (!group && !testCalls.has(token) && !testFunctions.includes(token)) continue;
    let call = i + 1;
    let expectedFailure = false;
    while (code[call] === '.') {
      const modifier = code[call + 1] ?? '';
      if ((token === 'test' || token === 'it') && expectedFailureModifiers.has(modifier)) expectedFailure = true;
      else if (!modifiers.has(modifier)) break;
      call += 2;
    }
    const each = !dart && (token === 'it' || token === 'test' || token === 'describe') &&
      code[call] === '.' && code[call + 1] === 'each';
    if (each) call += 2;
    const calleeEnd = call;
    if (code[call] !== '(') continue;
    if (each) {
      const tableEnd = ends.get(call);
      if (tableEnd === undefined || code[tableEnd + 1] !== '(') continue;
      testOpenings.add(call);
      call = tableEnd + 1;
    }
    let start = i;
    while (code[start - 1] === '.' && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(code[start - 2] ?? '')) start -= 2;
    const titleAt = call + (dart && code[call + 1] === 'r' ? 2 : 1);
    const next = code[titleAt + 1];
    const literal = next === ',' || next === ')' || next === undefined
      ? value((titleAt === call + 2 ? 'r' : '') + (code[titleAt] ?? '')) : undefined;
    const title = each && literal !== undefined ? eachTitle(literal) : literal;
    const end = ends.get(call);
    if (group) {
      groupCalls.set(call, { title, each });
      continue;
    }
    testOpenings.add(call);
    const groupTitles = scopes.map((scope) => scope.group);
    if (end === undefined) {
      if (title !== undefined) found.push({ title, fingerprint: null, spellings: [], expectedFailure, each, groupTitles });
      continue;
    }
    // A computed title cannot match a proof result, but removing it still lets its base body
    // disqualify an otherwise unchanged literal-title version.
    let separator = call + 1;
    while (separator < end && code[separator] !== ',') separator = (ends.get(separator) ?? separator) + 1;
    const body = code.slice(separator + 1, end);
    const callee = [...code.slice(start, calleeEnd), '('];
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
    found.push({ title, fingerprint: JSON.stringify([...callee, ...normal, ')']), spellings: [...spellings], expectedFailure, each, groupTitles });
  }
  const uncertain = unverifiable ? {
    text: source,
    titles: quotedSpans(source).flatMap((span) => {
      const title = value(span);
      return title === undefined ? [] : [title];
    }),
  } : undefined;
  return { definitions: found, identifiers, suiteImports, ...(uncertain ? { uncertain } : {}) };
}

function matchTitle({ title, groupTitles }: Definition): ProofTitle | undefined {
  if (title === undefined) return;
  const firstEach = groupTitles.findIndex((group) => group.each);
  if (firstEach === -1) return title;
  const relevant = groupTitles.slice(firstEach);
  if (relevant.some((group) => group.each && group.title === undefined)) return;
  return joinTitles([...relevant.map((group) => group.title ?? ['', '']), title]);
}

function literalNames({ title, groupTitles }: Definition): string[] {
  if (typeof title !== 'string') return [];
  const withGroups = groupTitles.length > 0 && groupTitles.every((group) => typeof group.title === 'string')
    ? [...groupTitles.map((group) => group.title), title].join(' ') : undefined;
  return [...(groupTitles.some((group) => group.each) ? [] : [title]), ...(withGroups === undefined ? [] : [withGroups])];
}

const parameterized = ({ each, groupTitles }: Definition) => each || groupTitles.some((group) => group.each);

/** PIP-068/R1: a changed table can give the same name to a different case, so a parameterized test has no comparable definition. */
const plainFingerprint = (definition: Definition) => parameterized(definition) ? null : definition.fingerprint;

/** Unlike a search of the result's own file, one of a whole tree must tell "S1 X" in group "PRV-002" from "S1 X" in "PRV-004". */
function holdsName(name: string, definition: Definition): boolean {
  const [title, full = title] = parameterized(definition) ? [] : literalNames(definition);
  return title === undefined ? titleMatches(name, matchTitle(definition)) > 0 : name === title || titleMatches(name, full) > 0;
}

const mayHoldName = (name: string, titles: readonly string[]) =>
  titles.some((title) => titleMatches(name, title) || titleMatches(name, eachTitle(title)));

function runtimeGroupCanCover(groupTitles: readonly GroupTitle[], scenario: string): boolean {
  const firstRuntime = groupTitles.findIndex((group) => group.title === undefined);
  if (firstRuntime < 0) return false;
  const prefix = groupTitles.slice(0, firstRuntime).map((group) => group.title).join(' ');
  return prefix === '' || prefix === scenario.split('/')[0] || coversScenario(prefix, scenario);
}

function deferredTitleCanCover(definition: Definition, scenario: string): boolean {
  const title = matchTitle(definition);
  if (title === undefined) return false;
  const firstEach = definition.groupTitles.findIndex((group) => group.each);
  if (typeof title === 'string' && firstEach < 0) return false;
  const prefixes = definition.groupTitles.slice(0, firstEach < 0 ? undefined : firstEach);
  const known = prefixes.map((group) => group.title);
  const fixed = typeof title === 'string' ? title : title[0] ?? '';
  const canStart = (prefix: string) => coversScenario(prefix, scenario) ||
    [scenario, scenario.replace('/', ' '), scenario.replace(/[-/]/g, '_')].some((id) => (id + ' ').startsWith(prefix));
  return canStart(fixed) || (known.every((group) => typeof group === 'string') && canStart([...known, fixed].join(' '))) ||
    runtimeGroupCanCover(prefixes, scenario);
}

interface ProofSource extends ProofTests {
  match(...args: Parameters<ProofTests['match']>): ProofMatch;
  readableTrees(): boolean;
  candidates(scenario: string, changed: boolean): ProofMatch[] | null;
  captureSuitePaths(project: string, run: TestRun): TestRun;
  /** The test file a result names and the title-free definition of the one plain test it declares itself; null if none or uncertain. */
  declaredBy(test: TestCase, revision: string): { file: string; definition: string } | null;
  /**
   * The definitions a revision holds under this name, null for a parameterized one; null if a file leaves them uncertain.
   * With `computed`, a runtime-computed title on that same definition counts, because it may give the name.
   */
  definitionsNamed(name: string, revision: string, computed?: string): (string | null)[] | null;
}

/** `testFunctions` are the base config's own test function names; they apply to both trees (PIP-048/R4). */
export function proofTests(
  root: string, base: string, tree: string, globs: readonly string[],
  testFunctions: readonly string[] = [], omitted: readonly string[] = [],
): ProofSource {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parsed = new Map<string, SourceTests | null>();
  const revisions = new Map<string, Map<string, TestBlob> | null>();
  const blobsAt = (revision: string) => {
    let files = revisions.get(revision);
    if (files === undefined) {
      files = testBlobs(root, revision, globs);
      if (revision === tree) for (const path of omitted) files?.delete(path);
      revisions.set(revision, files);
    }
    return files;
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
            if (!text.includes('\0')) source = definitions(text, ext, testFunctions);
          } catch {
            // An unreadable blob cannot establish an absent definition.
          }
        }
        parsed.set(key, source);
      }
      return parsed.get(key) ?? null;
    });
  };
  const sources = (identity: TestIdentity | undefined, revision = tree) => {
    if (identity?.kind === 'file' && !testSourceExtension(identity.name)) return [];
    const files = blobsAt(revision);
    if (!files) return [{ path: '', source: null }];
    const path = identity?.path ? toPosix(identity.path) : '';
    const paths = identity?.kind !== 'file' ? [...files.keys()] : files.has(path)
      ? [path, ...(identity.suitePaths ?? []).filter((suite) => files.has(suite))] : [];
    return read(files, paths).map((source, i) => ({ path: paths[i] ?? '', source }));
  };

  const captureSuitePaths = (project: string, run: TestRun): TestRun => {
    const resolve = runnerPaths(project, true);
    const files = blobsAt(tree);
    const captured = new Map<string, readonly string[] | null>();
    const attach = (test: TestCase): TestCase => {
      const { identity } = test;
      const path = identity?.path && toPosix(identity.path);
      if (identity?.kind !== 'file' || !path || !partitionShim(identity.name) || !partitionShim(path) || !files?.has(path)) return test;
      if (!captured.has(path)) {
        const [shim] = read(files, [path]);
        const imports = shim?.uncertain ? [] : shim?.suiteImports ?? [];
        const suites = new Set<string>();
        for (const specifier of imports) {
          // Keep the original '..' components so the resolver follows any preceding symlink first.
          const target = `${posix.dirname(path)}/${specifier}`.replaceAll('/', sep);
          const candidates = target.endsWith('.ts') ? [target] : target.endsWith('.js')
            ? [target, target.slice(0, -3) + '.ts'] : [target, target + '.ts', target + '.js'];
          const resolved = candidates.map(resolve);
          if (resolved.some(({ outside }) => outside)) continue;
          const targets = new Set(resolved.flatMap(({ path }) => path ?? []));
          const [suite] = targets;
          if (targets.size === 1 && suite?.endsWith('-suite.ts') && files.has(suite)) suites.add(suite);
        }
        captured.set(path, imports.length === 0 ? null : [...suites]);
      }
      const suitePaths = captured.get(path);
      return suitePaths ? { ...test, identity: { ...identity, suitePaths } } : test;
    };
    return { ...run, tests: run.tests.map(attach) };
  };

  let baseTests: { path: string; source: SourceTests | null }[] | undefined;
  const compareBase = (name: string | undefined, match: Definition, proofPath: string): ProofMatch => {
    const files = blobsAt(base);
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
        if (path === proofPath || (name !== undefined && mayHoldName(name, titles)) ||
          match.spellings.every((spelling) => text.includes(spelling))) blocking.add(path);
        continue;
      }
      for (const definition of file.definitions) {
        if (definition.fingerprint === match.fingerprint) return { kind: 'unchanged' };
        const matches = name === undefined ? 0 : titleMatches(name, matchTitle(definition));
        if (matches) {
          if (definition.fingerprint === null) blocking.add(path);
          sameTitle += matches;
        }
      }
    }
    if (blocking.size) return { kind: 'unverifiable-base', paths: [...blocking], unreadable };
    return { kind: sameTitle > 1 ? 'ambiguous-base' : 'qualified' };
  };
  const matchSource = (name: string, files: ReturnType<typeof sources>, changed: boolean, unloaded: ReadonlySet<string>, identity?: TestIdentity): ProofMatch => {
    const matches = files.flatMap(({ path, source }) => (source?.definitions ?? []).flatMap((definition) => {
      const count = titleMatches(name, matchTitle(definition));
      return count ? [{ definition, path, count }] : [];
    }));
    const match = matches.length === 1 && matches[0]?.count === 1 ? matches[0] : undefined;
    if (match?.definition.expectedFailure) return { kind: 'expected-failure', name };
    if (files.some(({ source }) => !source || source.uncertain)) return { kind: 'unverifiable-proof' };
    if (!match && matches.length > 0) return { kind: 'ambiguous-proof' };
    if (!match && files.some(({ source }) => source?.identifiers.has(name))) return { kind: 'identifier', name };
    if (!match?.definition.fingerprint || unloaded.has(match.path) || (identity?.path && unloaded.has(identity.path))) {
      return { kind: 'unmatched', ...(!match && identity?.suitePaths ? { shim: identity.name } : {}) };
    }
    return changed ? compareBase(name, match.definition, match.path) : { kind: 'qualified' };
  };
  let allSources: ReturnType<typeof sources> | undefined;
  const loaded = new Set<string>();
  return {
    readableTrees: () => blobsAt(tree) !== null && blobsAt(base) !== null,
    captureSuitePaths,
    declaredBy({ name, identity }, revision) {
      // JUnit gives only a suite name, which some runners set to the test file.
      const file = identity?.kind === 'suite' ? identity.name : toPosix(identity?.path ?? '');
      const files = blobsAt(revision);
      const [source] = files ? read(files, [file]) : [];
      if (!source || source.uncertain) return null;
      const [match, ...others] = source.definitions.filter((definition) => titleMatches(name, matchTitle(definition)));
      const definition = match && others.length === 0 ? plainFingerprint(match) : null;
      return definition === null ? null : { file, definition };
    },
    definitionsNamed(name, revision, computed) {
      const files = sources(undefined, revision);
      if (files.some(({ source }) => !source || (source.uncertain && mayHoldName(name, source.uncertain.titles)))) return null;
      return files.flatMap(({ source }) => source?.definitions ?? [])
        .filter((definition) => holdsName(name, definition) ||
          (matchTitle(definition) === undefined && definition.fingerprint === computed)).map(plainFingerprint);
    },
    candidates(scenario, changed) {
      allSources ??= sources(undefined);
      const results: ProofMatch[] = [];
      let uncertain = false;
      for (const file of allSources) {
        const { path, source } = file;
        // Let the proof runner settle Dart names and any calls the source pass cannot enumerate.
        if (testSourceExtension(path) === '.dart' && (!source || source.uncertain ||
          source.definitions.some((definition) => definition.title === undefined ||
            literalNames(definition).some((name) => coversScenario(name, scenario)) || runtimeGroupCanCover(definition.groupTitles, scenario)) ||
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
          if (definition.fingerprint && !definition.expectedFailure && !source.uncertain && deferredTitleCanCover(definition, scenario)) {
            const result = changed ? compareBase(undefined, definition, path) : { kind: 'qualified' } as const;
            if (result.kind === 'qualified') return null;
            results.push(result);
          }
          if (typeof title === 'string' && !definition.groupTitles.some((group) => group.each) && definition.fingerprint &&
            !definition.expectedFailure && !source.uncertain && runtimeGroupCanCover(definition.groupTitles, scenario)) {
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
      return matchSource(test.name, sources(test.identity), changed, unloaded, test.identity);
    },
    isExpectedFailure(test) {
      return sources(test.identity).some(({ source }) => source?.definitions.some((definition) =>
        definition.expectedFailure && titleMatches(test.name, matchTitle(definition))));
    },
    fileCovers(identity, scenario) {
      return identity.kind === 'file' && sources(identity).some(({ source: file }) => file &&
        (file.definitions.some((definition) => literalNames(definition).some((name) => coversScenario(name, scenario))) ||
          [...file.identifiers].some((name) => coversScenario(name, scenario))));
    },
  };
}
