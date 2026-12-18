import { isScalar, parseDocument, visit } from 'yaml';
import { classifyId } from './ids';
import { listItems, parseMarkdown } from './markdown';
import type { Unit } from './model';
import { allocationScope, nextAdditionId, occupiedIds } from './spec-additions';
import type { UnitIndex } from './units';

export function collidingAdditions(branch: UnitIndex, base: UnitIndex, forks: readonly UnitIndex[], issued: ReadonlySet<string> = new Set()): Map<string, string> {
  const prior = forks.map(occupiedIds);
  const taken = occupiedIds(base);
  const colliding = new Set(branch.definitions.filter((u) => allocationScope(u.id) && taken.has(u.id) && prior.every((ids) => !ids.has(u.id))).map((u) => u.id));
  for (const id of occupiedIds(branch)) if (!colliding.has(id)) taken.add(id);
  for (const id of issued) taken.add(id);

  const mapping = new Map<string, string>();
  for (const id of colliding) {
    const parent = id.split('/')[0] ?? '';
    if (parent !== id && colliding.has(parent)) continue;
    const slot = allocationScope(id);
    if (!slot) continue;
    const next = nextAdditionId(slot, taken);
    mapping.set(id, next);
    taken.add(next);
  }
  return mapping;
}

export function replacement(id: string, mapping: ReadonlyMap<string, string>): string {
  const direct = mapping.get(id);
  if (direct !== undefined) return direct;
  const slash = id.indexOf('/');
  const owner = slash === -1 ? undefined : mapping.get(id.slice(0, slash));
  return owner === undefined ? id : owner + id.slice(slash);
}

export interface AdditionBlock {
  readonly id: string;
  readonly start: number;
  readonly end: number;
}

export function additionBlocks(text: string, units: readonly Unit[], fork: ReadonlySet<string>): AdditionBlock[] {
  const lines = splitLines(text);
  const items = units.some((u) => u.type === 'rule')
    ? new Map(parseMarkdown(text.replace(/\r\n/g, '\n')).blocks.filter((b) => b.type === 'list').flatMap(listItems).map((item) => [item.line, item.raw]))
    : new Map<number, string>();
  return units.flatMap((unit) => {
    if (fork.has(unit.id) || !unit.text || !['scenario', 'rule', 'field', 'invariant'].includes(unit.type)) return [];
    const start = unit.line - 1;
    const raw = unit.type === 'rule' ? items.get(unit.line) : unit.text;
    if (raw === undefined) return [];
    let end = start + raw.split('\n').length;
    // Keep the original separator with the definition, including a final empty line.
    while (end < lines.length && lines[end]?.trim() === '') end++;
    return [{ id: unit.id, start, end }];
  }).sort((a, b) => a.start - b.start);
}

export const splitLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

interface Rewrite {
  readonly text: string;
  readonly ids: ReadonlySet<string>;
}

const qualified = /(?<![A-Za-z0-9_])(?:[A-Z]{2,4}-\d{3,4}(?:\/[SR]\d+)?|[a-z][A-Za-z0-9-]*\.[A-Z][A-Za-z0-9]*\.[A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_/])/g;
const local = /(?<![\w/-])[SR]\d+(?!\w)/g;
const groupedTest = /(?<![A-Za-z0-9_])([A-Z]{2,4}-\d{3,4})([ \t]+)([SR]\d+)(?![A-Za-z0-9_])/g;
const testIdentifier = /(?<!\w)((?:[Tt]est_?)?)([A-Z]{2,4})_(\d{3,4})_([SR]\d+)/g;

interface Edit {
  start: number;
  end: number;
  id: string;
  text: string;
}

/** Exact spelling changes only: no reserialization, including of a ticket's YAML. */
export function rewriteCitations(text: string, mapping: ReadonlyMap<string, string>, options: { feature?: string; test?: boolean; ticket?: boolean } = {}): Rewrite {
  const edits: Edit[] = [];
  const add = (s: string, offset: number, found: string, id: string, format: (next: string) => string) => {
    const next = replacement(id, mapping);
    if (next !== id && s.slice(offset, offset + found.length) === found) edits.push({ start: offset, end: offset + found.length, id, text: format(next) });
  };
  const scan = (part: string, at: number) => {
    const grouped = new Set<number>();
    if (options.test) {
      for (const m of part.matchAll(groupedTest)) {
        const feature = m[1] ?? '';
        const no = m[3] ?? '';
        if (classifyId(`${feature}/${no}`) === null) continue;
        grouped.add(m.index);
        add(text, at + m.index, m[0], `${feature}/${no}`, (next) => next.replace('/', m[2] ?? ' '));
      }
    }
    for (const m of part.matchAll(qualified)) {
      if (!grouped.has(m.index) && classifyId(m[0])) add(text, at + m.index, m[0], m[0], (next) => next);
    }
    const feature = options.feature;
    if (feature !== undefined) {
      for (const m of part.matchAll(local)) add(text, at + m.index, m[0], feature + '/' + m[0], (next) => next.slice(next.indexOf('/') + 1));
    }
    if (options.test) {
      for (const m of part.matchAll(testIdentifier)) {
        add(text, at + m.index, m[0], `${m[2] ?? ''}-${m[3] ?? ''}/${m[4] ?? ''}`, (next) => (m[1] ?? '') + next.replace(/[-/]/g, '_'));
      }
    }
  };

  const frontmatter = options.ticket ? /^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m.exec(text) : null;
  if (frontmatter?.index === 0 && frontmatter[1] !== undefined) {
    const offset = text.indexOf('\n') + 1;
    visit(parseDocument(frontmatter[1]), (_key, node, ancestors) => {
      if (!isScalar(node) || typeof node.value !== 'string' || !node.range) return;
      const pair = ancestors.at(-1);
      if (pair && 'key' in pair && pair.key === node) return;
      const [start, end] = node.range;
      scan(text.slice(offset + start, offset + end), offset + start);
    });
    scan(text.slice(frontmatter[0].length), frontmatter[0].length);
  } else {
    scan(text, 0);
  }
  let out = text;
  const ids = new Set<string>();
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    if (text.slice(edit.start, edit.end) === edit.text) continue;
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
    ids.add(edit.id);
  }
  return { text: out, ids };
}
