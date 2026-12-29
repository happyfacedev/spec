// The own text of a unit where it stands in its spec file: what a fix may edit (PIP-061/R1) and what a given text replaces (PIP-072).
import { classifyId } from './ids';
import { listItems, parseMarkdown } from './markdown';
import type { Unit } from './model';
import { parseSpec } from './parse/spec';
import { type SourceFile, sourceFromText, textOf } from './source';
import { type UnitIndex, buildIndex } from './units';

export interface ParsedFiles {
  readonly index: UnitIndex;
  readonly files: readonly SourceFile[];
}

interface OwnText {
  readonly path: string;
  /** Where it starts in the file. */
  readonly at: number;
  /** Without trailing whitespace. */
  readonly text: string;
}

function ownSource(unit: Unit, file: string): string {
  if (unit.type === 'contract') return unit.headText;
  if (unit.type === 'rule') {
    const list = parseMarkdown(file).blocks.find((b) => b.type === 'list' && b.line <= unit.line && unit.line <= b.endLine);
    const item = list && listItems(list).find(({ line }) => line === unit.line);
    return file.split('\n').slice(unit.line - 1, unit.line - 1 + (item?.raw.split('\n').length ?? 1)).join('\n').trimStart();
  }
  if (unit.type !== 'invariant') return unit.text;
  // An invariant's parsed text runs on over a heading that groups the ones after it.
  return unit.text.slice(0, parseMarkdown(unit.text).blocks.find((b) => b.type === 'heading' && b.depth < 3)?.start);
}

/** The unit's own text, without the units it holds; null when the spec does not define it in a file. */
export function ownText({ index, files }: ParsedFiles, id: string): OwnText | null {
  const unit = index.byId.get(id);
  const file = unit && files.find(({ path }) => path === unit.file);
  if (!unit || !file) return null;
  const source = textOf(file);
  const text = ownSource(unit, source).trimEnd();
  const at = source.indexOf(text, source.split('\n').slice(0, unit.line - 1).join('\n').length);
  return at === -1 ? null : { path: file.path, at, text };
}

/** The spec files with each text in the place of its unit's own; a text whose unit is not there changes nothing. */
export function withTexts(spec: ParsedFiles, texts: ReadonlyMap<string, string>): SourceFile[] {
  const own = [...texts].flatMap(([id, text]) => {
    const old = ownText(spec, id);
    return old ? [{ ...old, given: text.trim() }] : [];
  }).sort((a, b) => b.at - a.at);
  return spec.files.map((file) => {
    const here = own.filter(({ path }) => path === file.path);
    return here.length === 0 ? file
      : sourceFromText(file.path, here.reduce((text, { at, text: old, given }) => text.slice(0, at) + given + text.slice(at + old.length), textOf(file)));
  });
}

const GIVEN_KINDS: readonly unknown[] = ['scenario', 'rule', 'invariant', 'contract', 'field'];

/** PIP-072/R1: whether the text can stand as the whole own text of that one unit: its file then holds the same units and nothing new is wrong. */
export function isWholeText(spec: ParsedFiles, id: string, text: string): boolean {
  const path = ownText(spec, id)?.path;
  if (path === undefined || !GIVEN_KINDS.includes(classifyId(id))) return false;
  const read = (files: readonly SourceFile[]) => {
    const own = files.filter((file) => file.path === path);
    const parsed = parseSpec(own);
    const index = buildIndex(parsed);
    return { files: own, index, units: index.definitions.map((unit) => unit.id).join(' '), errors: parsed.parseFindings.filter((f) => f.severity === 'error').length };
  };
  const was = read(spec.files);
  const now = read(withTexts(spec, new Map([[id, text]])));
  return now.units === was.units && now.errors <= was.errors && ownText(now, id)?.text === text.trim();
}
