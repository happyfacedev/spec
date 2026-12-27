import { CST, LineCounter, Parser, isMap, isSeq, parseDocument, visit, type Alias, type Document, type Node as YamlNode, type YAMLParseError } from 'yaml';
import type { z } from 'zod';
import { type Finding, finding } from './findings';
import type { MdDoc } from './markdown';
import { ID_FORMAT } from './schemas';

/** What a well-formed ID of each kind looks like, for the fix of a malformed one. */
const ID_EXAMPLES: Readonly<Record<string, string>> = {
  feature: 'CRT-001 (the module prefix, a dash, three or four digits)',
  scenario: 'CRT-001/S1',
  contract: 'cart.Cart or cart.Cart.lines (<module>.<Name>, or .<member>)',
  invariant: 'INV-001',
  decision: 'ADR-001',
  screen: 'UI-001',
  module: 'cart (lowercase, the same as its folder under modules/)',
  prefix: 'CRT (two to four capital letters)',
  ticket: 'PROP-201, BUG-301 or TASK-101',
  question: 'Q1',
  unit: 'a feature, scenario, rule, contract, invariant, decision or screen ID',
};

export interface ParsedFrontmatter<T> {
  readonly data: T | null;
  /** The YAML as plain data, even when it does not match the schema. */
  readonly raw: unknown;
  readonly findings: Finding[];
  /** File line of a frontmatter path such as ['reads', 1]; falls back to the nearest parent. */
  readonly lineOf: (path: readonly PropertyKey[]) => number;
}

type Path = readonly PropertyKey[];

function getIn(value: unknown, path: Path): unknown {
  let cur: unknown = value;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[key];
  }
  return cur;
}

const show = (v: unknown): string => (typeof v === 'string' ? `"${v}"` : v === undefined ? 'nothing' : JSON.stringify(v));
const pathText = (p: Path): string => p.map((k, i) => (typeof k === 'number' ? `[${k}]` : i === 0 ? String(k) : `.${String(k)}`)).join('');
export const invalidIdMessage = (raw: unknown, path: Path, kind: string): string => `${pathText(path)}: ${show(getIn(raw, path))} is not a valid ${kind} ID`;
export function invalidIdFix(kind: string): string {
  const example = ID_EXAMPLES[kind];
  return example ? `write it like ${example}` : `write a valid ${kind} ID`;
}

function isUnclosedFlowError(error: YAMLParseError): boolean {
  return (error.code === 'BAD_INDENT' || error.code === 'MISSING_CHAR')
    && /^Flow (?:map|sequence) (?:in block collection must be sufficiently indented and end with|must end with) a [}\]]$/.test(error.message);
}

/** Aliases with no anchor before them, in file order: converting one throws the library's "Unresolved alias" error. */
function unresolvedAliases(doc: Document): Alias[] {
  const aliases: Alias[] = [];
  visit(doc, {
    Alias(_key, node) {
      aliases.push(node);
    },
  });
  return aliases.filter((node) => node.resolve(doc) === undefined);
}

/** A stack in reverse composition order: YAML reports missing closers after composing a collection's children. */
function unclosedFlowOpeners(raw: string): CST.SourceToken[] {
  const pending: CST.Token[] = [];
  for (const token of new Parser().parse(raw)) {
    if (token.type !== 'document') continue;
    if (token.value) pending.push(token.value);
    break; // parseDocument only reports YAML syntax errors in the first document.
  }

  const openers: CST.SourceToken[] = [];
  for (let token = pending.pop(); token; token = pending.pop()) {
    if (!CST.isCollection(token)) continue;
    if (token.type === 'flow-collection') {
      const closer = token.start.type === 'flow-map-start' ? 'flow-map-end' : 'flow-seq-end';
      if (token.end[0]?.type !== closer) openers.push(token.start);
    }
    for (const { start, key, sep, value } of token.items) {
      // The CST can retain incomplete items that the composer skips during recovery.
      const hasKeyProps = start.some((t) => t.type === 'explicit-key-ind' || t.type === 'anchor' || t.type === 'tag');
      if (!hasKeyProps && !sep && (token.type === 'block-map' || (token.type === 'flow-collection' && !value))) continue;
      if (key) pending.push(key);
      if (value && (token.type !== 'block-map' || sep?.some((t) => t.type === 'map-value-ind'))) pending.push(value);
    }
  }
  return openers;
}

export function parseFrontmatter<S extends z.ZodType>(
  file: string,
  doc: MdDoc,
  schema: S,
  what: string,
): ParsedFrontmatter<z.infer<S>> {
  const findings: Finding[] = [];
  const fm = doc.frontmatter;
  if (!fm) {
    findings.push(finding('L001', file, 1, null, `${what} has no YAML frontmatter`, 'start the file with a --- frontmatter block'));
    return { data: null, raw: null, findings, lineOf: () => 1 };
  }
  const counter = new LineCounter();
  const ydoc = parseDocument(fm.raw, { lineCounter: counter, prettyErrors: false, uniqueKeys: true });
  const toLine = (offset: number): number => counter.linePos(offset).line + fm.line - 1;

  const lineOf = (path: Path): number => {
    let node: unknown = ydoc.contents;
    let line = fm.line - 1;
    for (const key of path) {
      if (isMap(node)) {
        const pair = node.items.find((p) => {
          const k: unknown = p.key;
          return k !== null && typeof k === 'object' && 'value' in k && k.value === key;
        });
        if (!pair) break;
        const k = pair.key as YamlNode | null;
        if (k?.range) line = toLine(k.range[0]);
        node = pair.value;
      } else if (isSeq(node) && typeof key === 'number') {
        const item = node.items[key] as YamlNode | undefined;
        if (!item) break;
        if (item.range) line = toLine(item.range[0]);
        node = item;
      } else break;
    }
    return line;
  };

  if (ydoc.errors.length > 0) {
    let openers: CST.SourceToken[] | undefined;
    for (const e of ydoc.errors) {
      let [offset] = e.pos;
      if (isUnclosedFlowError(e)) {
        const opener = (openers ??= unclosedFlowOpeners(fm.raw)).pop();
        const expected = e.message.endsWith(']') ? 'flow-seq-start' : 'flow-map-start';
        if (opener?.type === expected && opener.offset < offset) offset = opener.offset;
      }
      findings.push(finding('L001', file, toLine(offset), null, `invalid YAML: ${e.message.split('\n')[0] ?? ''}`, 'fix the YAML syntax'));
    }
    return { data: null, raw: null, findings, lineOf };
  }

  let raw: unknown;
  try {
    raw = ydoc.toJS();
  } catch (error) {
    // The library throws at the first alias with no anchor before it, or when one anchor is used too often.
    const offset = unresolvedAliases(ydoc)[0]?.range?.[0];
    const message = error instanceof Error ? error.message : String(error);
    findings.push(finding('L001', file, offset === undefined ? lineOf([]) : toLine(offset), null, `invalid YAML: ${message.split('\n')[0] ?? ''}`, 'fix the YAML syntax'));
    return { data: null, raw: null, findings, lineOf };
  }
  const parsed = schema.safeParse(raw ?? {});
  if (parsed.success) return { data: parsed.data, raw, findings, lineOf };

  const id = getIn(raw, ['id']);
  const unitId = typeof id === 'string' ? id : null;
  for (const issue of parsed.error.issues) {
    const path = issue.path;
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        findings.push(finding('L001', file, lineOf([...path, key]), unitId, `unknown field ${pathText([...path, key])} in ${what}`, `remove ${key} or fix its spelling`));
      }
      continue;
    }
    const value = getIn(raw, path);
    if (issue.message.startsWith(ID_FORMAT)) {
      const kind = issue.message.slice(ID_FORMAT.length);
      findings.push(finding('L002', file, lineOf(path), unitId, invalidIdMessage(raw, path, kind), invalidIdFix(kind)));
      continue;
    }
    if (value === undefined) {
      findings.push(finding('L001', file, lineOf(path), unitId, `${what} is missing required field ${pathText(path)}`, `add ${pathText(path)} to the frontmatter`));
      continue;
    }
    const fix = issue.code === 'invalid_value' ? `use one of: ${issue.values.map(String).join(', ')}` : `fix ${pathText(path)} to match the ${what} schema`;
    findings.push(finding('L001', file, lineOf(path), unitId, `${pathText(path)}: ${issue.message}`, fix));
  }
  return { data: null, raw, findings, lineOf };
}
