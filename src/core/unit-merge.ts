// PIP-035/R8: a three-way merge of one feature, module or screen file, unit by unit. A unit is a frontmatter key with its value,
// a scenario, a rule, or the rest of a section; anything two sides changed differently clashes.
import { isMap, isScalar, parseDocument } from 'yaml';
import { compareStrings } from './ids';
import { type MdDoc, blocksText, listItems, parseMarkdown, splitSections } from './markdown';
import { parseFeature } from './parse/feature';
import { placeOf } from './parse/spec';
import { parseModule, parseScreen } from './parse/units';

export interface UnitMerge {
  /** The merged file, or null when a unit or the order clashes. */
  readonly text: string | null;
  /** What either side changed, in file order, then "order" if a side moved any. */
  readonly changed: readonly string[];
  /** What clashes, named the same way. */
  readonly clashes: readonly string[];
}

interface Numbered {
  readonly units: ReadonlyMap<number, string>;
  /** The numbers in file order. */
  readonly order: readonly number[];
}

interface Parts {
  readonly id: string;
  readonly keys: ReadonlyMap<string, string>;
  /** The blank lines between the frontmatter and the body. */
  readonly gap: string;
  readonly preamble: string;
  /** Each section's heading with the line breaks after it, and what it holds besides scenarios and rules. */
  readonly sections: ReadonlyMap<string, { readonly heading: string; readonly rest: string }>;
  readonly scenarios: Numbered;
  readonly rules: Numbered;
}

/** The files that merge by unit. */
export const isUnitFile = (path: string): boolean => ['feature', 'module', 'screen'].includes(placeOf(path).kind);

function parses(path: string, text: string): boolean {
  const place = placeOf(path);
  const findings = place.kind === 'feature' ? parseFeature(path, text, place.module).findings
    : place.kind === 'module' ? parseModule(path, text, place.module).findings
      : parseScreen(path, text).findings;
  return findings.every((f) => f.severity !== 'error');
}

/** Each top-level key with its lines, as written. */
function frontmatterKeys(raw: string): Map<string, string> | null {
  const contents: unknown = parseDocument(raw, { uniqueKeys: true }).contents;
  if (!isMap(contents)) return null;
  const starts = contents.items.map(({ key }) =>
    isScalar(key) && key.range ? { name: String(key.value), at: raw.lastIndexOf('\n', key.range[0]) + 1 } : null);
  const keys = new Map<string, string>();
  for (const [i, start] of starts.entries()) {
    const next = starts[i + 1];
    // Keys that share a line cannot be taken one by one.
    if (start === null || next?.at === start.at) return null;
    // A comment above the first key stays with it.
    keys.set(start.name, raw.slice(i === 0 ? 0 : start.at, next ? next.at : raw.length).trimEnd());
  }
  return keys.size === starts.length ? keys : null;
}

function numbered(entries: readonly (readonly [number, string])[]): Numbered {
  return { units: new Map(entries), order: entries.map(([n]) => n) };
}

function scenarioUnits(doc: MdDoc, blocks: MdDoc['blocks']) {
  const inner = splitSections(blocks, 3);
  return {
    rest: blocksText(doc, inner.preamble),
    units: inner.sections.map((s) => {
      const end = s.blocks.at(-1)?.end ?? s.heading.end;
      return [Number(/^S(\d+):/.exec(s.title)?.[1]), doc.text.slice(s.heading.start, end).trimEnd()] as const;
    }),
  };
}

function ruleUnits(doc: MdDoc, blocks: MdDoc['blocks']) {
  const units = blocks.filter((b) => b.type === 'list').flatMap((b) => {
    const items = listItems(b);
    const lines = b.raw.split('\n');
    return items.map((item, i) => {
      const next = items[i + 1];
      const text = lines.slice(item.line - b.line, next ? next.line - b.line : lines.length).join('\n').trim();
      return [Number(/^R(\d+):/.exec(item.text)?.[1]), text] as const;
    });
  });
  return { rest: blocks.filter((b) => b.type !== 'list').map((b) => b.raw).join('\n\n'), units };
}

/** Null when the version does not parse. */
function partsOf(path: string, text: string): Parts | null {
  if (!parses(path, text)) return null;
  const doc = parseMarkdown(text);
  const keys = doc.frontmatter ? frontmatterKeys(doc.frontmatter.raw) : null;
  if (keys === null) return null;
  const feature = placeOf(path).kind === 'feature';
  const top = splitSections(doc.blocks, 2);
  const sections = new Map<string, { heading: string; rest: string }>();
  let scenarios = numbered([]);
  let rules = numbered([]);
  for (const s of top.sections) {
    if (sections.has(s.title)) return null;
    let rest = blocksText(doc, s.blocks);
    if (feature && (s.title === 'Behaviour' || s.title === 'Rules')) {
      const split = s.title === 'Behaviour' ? scenarioUnits(doc, s.blocks) : ruleUnits(doc, s.blocks);
      if (s.title === 'Behaviour') scenarios = numbered(split.units);
      else rules = numbered(split.units);
      rest = split.rest;
    }
    const first = s.blocks[0];
    const heading = first ? text.slice(s.heading.start, first.start) : `${s.heading.raw.trimEnd()}\n`;
    sections.set(s.title, { heading, rest: rest.trimEnd() });
  }
  const id = /^id:\s*["']?([^\s"']+)/m.exec(keys.get('id') ?? '')?.[1] ?? '';
  const gap = /\n---\n(\n*)$/.exec(text.slice(0, doc.blocks[0]?.start))?.[1] ?? '';
  return { id, keys, gap, preamble: blocksText(doc, top.preamble).trimEnd(), sections, scenarios, rules };
}

/** What only one side added, changed or removed takes that side; both sides the same takes that. */
function three(base: string | undefined, ours: string | undefined, theirs: string | undefined) {
  const changed = ours !== base || theirs !== base;
  if (ours === theirs || theirs === base) return { value: ours, changed, clash: false };
  if (ours === base) return { value: theirs, changed, clash: false };
  return { value: undefined, changed, clash: true };
}

/** The names of one side that the base has, in that side's order, differ from the base's order. */
function moved<K>(base: readonly K[], side: readonly K[]): boolean {
  const had = new Set(base);
  const has = new Set(side);
  const kept = side.filter((k) => had.has(k));
  return base.filter((k) => has.has(k)).some((k, i) => kept[i] !== k);
}

/** The additions of one side, by the base entry each follows there; null stands for the start. */
function additions<K>(base: ReadonlySet<K>, side: readonly K[]): Map<K | null, K[]> {
  const out = new Map<K | null, K[]>();
  let anchor: K | null = null;
  for (const k of side) {
    if (base.has(k)) anchor = k;
    else out.set(anchor, [...(out.get(anchor) ?? []), k]);
  }
  return out;
}

/** Base order, each addition after the base entry it follows on its own side; both sides' at one place are sorted. */
function weave<K>(base: readonly K[], ours: readonly K[], theirs: readonly K[], compare: (a: K, b: K) => number): K[] {
  const had = new Set(base);
  const left = additions(had, ours);
  const right = additions(had, theirs);
  const placed = new Set<K>([...left.values()].flat());
  for (const [anchor, list] of right) right.set(anchor, list.filter((k) => !placed.has(k)));
  return [null, ...base].flatMap((anchor) => {
    const a = left.get(anchor) ?? [];
    const b = right.get(anchor) ?? [];
    const added = a.length > 0 && b.length > 0 ? [...a, ...b].sort(compare) : [...a, ...b];
    return anchor === null ? added : [anchor, ...added];
  });
}

/** The order of scenarios or rules: the base's, or the moving side's when the other added, removed and moved none. */
function orderOf(base: Parts, ours: Parts, theirs: Parts) {
  const kinds = ['scenarios', 'rules'] as const;
  const movedBy = (side: Parts) => kinds.some((k) => moved(base[k].order, side[k].order));
  const still = (side: Parts) => !movedBy(side)
    && kinds.every((k) => side[k].order.length === base[k].order.length && base[k].order.every((n) => side[k].units.has(n)));
  const oursMoved = movedBy(ours);
  const theirsMoved = movedBy(theirs);
  const mover = oursMoved && still(theirs) ? ours : theirsMoved && still(ours) ? theirs : null;
  const of = (kind: typeof kinds[number]): number[] => {
    const was = base[kind].order;
    if (mover === null) return weave(was, ours[kind].order, theirs[kind].order, (a, b) => a - b);
    // What the mover removed keeps a place after its base predecessor, so it is named in file order.
    const out = [...mover[kind].order];
    for (const [i, n] of was.entries()) {
      if (!out.includes(n)) out.splice(i === 0 ? 0 : out.indexOf(was[i - 1] ?? n) + 1, 0, n);
    }
    return out;
  };
  return { of, moved: oursMoved || theirsMoved, clash: (oursMoved || theirsMoved) && mover === null };
}

/** PIP-035/R8 for one file; null when a version does not parse. */
export function mergeUnits(path: string, baseText: string, oursText: string, theirsText: string): UnitMerge | null {
  const base = partsOf(path, baseText);
  const ours = partsOf(path, oursText);
  const theirs = partsOf(path, theirsText);
  if (base === null || ours === null || theirs === null) return null;
  const changed: string[] = [];
  const clashes: string[] = [];
  const pick = (name: string, b: string | undefined, o: string | undefined, t: string | undefined) => {
    const merged = three(b, o, t);
    if (merged.changed && !changed.includes(name)) changed.push(name);
    if (merged.clash && !clashes.includes(name)) clashes.push(name);
    return merged.value;
  };
  const names = <V>(of: (p: Parts) => ReadonlyMap<string, V>) =>
    weave([...of(base).keys()], [...of(ours).keys()], [...of(theirs).keys()], compareStrings);

  const keys = names((p) => p.keys).flatMap((key) => pick(key, base.keys.get(key), ours.keys.get(key), theirs.keys.get(key)) ?? []);
  const preamble = pick('responsibility', base.preamble, ours.preamble, theirs.preamble) ?? '';
  const order = orderOf(base, ours, theirs);
  const units = (kind: 'scenarios' | 'rules', letter: 'S' | 'R') => order.of(kind).flatMap((n) =>
    pick(`${base.id}/${letter}${String(n)}`, base[kind].units.get(n), ours[kind].units.get(n), theirs[kind].units.get(n)) ?? []);
  const sections = names((p) => p.sections).flatMap((title) => {
    const at = [base, ours, theirs].map((p) => p.sections.get(title));
    const [b, o, t] = at;
    const rest = pick(title, b?.rest, o?.rest, t?.rest);
    const numberedUnits = title === 'Behaviour' ? units('scenarios', 'S').join('\n\n')
      : title === 'Rules' ? units('rules', 'R').join('\n') : '';
    const heading = o?.heading ?? t?.heading ?? b?.heading ?? '';
    return rest === undefined ? [] : [(heading + [rest, numberedUnits].filter(Boolean).join('\n')).trimEnd()];
  });
  if (order.moved) changed.push('order');
  if (order.clash) clashes.push('order');

  const text = clashes.length > 0 ? null
    : `---\n${keys.join('\n')}\n---\n${ours.gap}${[preamble, ...sections].filter(Boolean).join('\n\n')}\n`;
  return { text, changed, clashes };
}
