// PIP-035/R8: a three-way merge of one feature, module or screen file, unit by unit. A unit is a frontmatter key with its value,
// a scenario, a rule, or the rest of a section; anything two sides changed differently clashes.
import { isMap, isScalar, parseDocument } from 'yaml';
import { compareStrings } from './ids';
import { type MdDoc, listItems, parseMarkdown, splitSections } from './markdown';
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

/** A slice of the file, without trailing whitespace, and the whitespace before it. */
interface Unit {
  readonly gap: string;
  readonly text: string;
}

interface Numbered {
  readonly units: ReadonlyMap<number, Unit>;
  /** The numbers in file order. */
  readonly order: readonly number[];
}

/** The whole file: `---`, then each unit's gap and text, then the end. */
interface Parts {
  readonly id: string;
  readonly keys: ReadonlyMap<string, Unit>;
  /** The closing `---`. */
  readonly close: Unit;
  /** What comes before the first section. */
  readonly preamble: Unit | undefined;
  /** Each section's heading and what it holds besides scenarios and rules. */
  readonly sections: ReadonlyMap<string, Unit>;
  readonly scenarios: Numbered;
  readonly rules: Numbered;
  /** Everything from the first depth-1 heading on, by its title. */
  readonly tail: ReadonlyMap<string, Unit>;
  /** The whitespace after the last unit. */
  readonly end: string;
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

/** Each top-level key and where its lines start in the frontmatter. */
function frontmatterKeys(raw: string): { name: string; at: number }[] | null {
  const contents: unknown = parseDocument(raw, { uniqueKeys: true }).contents;
  if (!isMap(contents)) return null;
  const starts = contents.items.map(({ key }) =>
    isScalar(key) && key.range ? { name: String(key.value), at: raw.lastIndexOf('\n', key.range[0]) + 1 } : null);
  // Keys that share a line cannot be taken one by one.
  if (!starts.every((s) => s !== null) || new Set(starts.map((s) => s.at)).size !== starts.length) return null;
  // A comment above the first key stays with it.
  return starts.map((s, i) => (i === 0 ? { ...s, at: 0 } : s));
}

/** Where each rule of the section starts, after its indentation. */
function ruleStarts(blocks: MdDoc['blocks']): { n: number; at: number }[] {
  return blocks.filter((b) => b.type === 'list').flatMap((b) => {
    const lines = b.raw.split('\n');
    return listItems(b).map((item) => {
      const i = item.line - b.line;
      const at = b.start + lines.slice(0, i).reduce((sum, l) => sum + l.length + 1, 0);
      return { n: Number(/^R(\d+):/.exec(item.text)?.[1]), at: at + (lines[i]?.search(/\S/) ?? 0) };
    });
  });
}

/** Null when the version does not parse. */
function partsOf(path: string, text: string): Parts | null {
  if (!parses(path, text)) return null;
  const doc = parseMarkdown(text);
  const fm = doc.frontmatter?.raw;
  const names = fm === undefined ? null : frontmatterKeys(fm);
  if (fm === undefined || names === null) return null;
  const keys = new Map<string, Unit>();
  const sections = new Map<string, Unit>();
  const scenarios = new Map<number, Unit>();
  const rules = new Map<number, Unit>();
  const tail = new Map<string, Unit>();
  let close: Unit = { gap: '', text: '' };
  let preamble: Unit | undefined;

  // Where each unit starts, in file order. A unit runs to the next start, so the units hold the whole file.
  const starts: { at: number; put: (unit: Unit) => void }[] = [];
  const add = (at: number, put: (unit: Unit) => void) => starts.push({ at, put });
  for (const key of names) add('---\n'.length + key.at, (u) => keys.set(key.name, u));
  add('---\n'.length + fm.length + 1, (u) => (close = u));
  const top = splitSections(doc.blocks, 2);
  if (top.preamble[0]) add(top.preamble[0].start, (u) => (preamble = u));
  const feature = placeOf(path).kind === 'feature';
  for (const s of top.sections) {
    add(s.heading.start, (u) => sections.set(s.title, u));
    if (feature && s.title === 'Behaviour') {
      for (const { heading, title } of splitSections(s.blocks, 3).sections) {
        add(heading.start, (u) => scenarios.set(Number(/^S(\d+):/.exec(title)?.[1]), u));
      }
    }
    if (feature && s.title === 'Rules') {
      for (const rule of ruleStarts(s.blocks)) add(rule.at, (u) => rules.set(rule.n, u));
    }
  }
  const last = top.rest[0];
  if (last) add(last.start, (u) => tail.set(last.title, u));

  let done = '---'.length;
  for (const [i, { at, put }] of starts.entries()) {
    const slice = text.slice(at, starts[i + 1]?.at).trimEnd();
    put({ gap: text.slice(done, at), text: slice });
    done = at + slice.length;
  }
  const id = /^id:\s*["']?([^\s"']+)/m.exec(keys.get('id')?.text ?? '')?.[1] ?? '';
  const numbered = (units: Map<number, Unit>) => ({ units, order: [...units.keys()] });
  return {
    id, keys, close, preamble, sections, scenarios: numbered(scenarios), rules: numbered(rules), tail, end: text.slice(done),
  };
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

function mergeParts(base: Parts, ours: Parts, theirs: Parts): UnitMerge {
  const changed: string[] = [];
  const clashes: string[] = [];
  const pick = (name: string, b: Unit | undefined, o: Unit | undefined, t: Unit | undefined) => {
    const merged = three(b?.text, o?.text, t?.text);
    if (merged.changed && !changed.includes(name)) changed.push(name);
    if (merged.clash && !clashes.includes(name)) clashes.push(name);
    if (merged.value === undefined) return [];
    // Blank lines are no clash: where both sides changed them differently, ours stay.
    const gap = three(b?.gap, o?.gap, t?.gap).value ?? o?.gap ?? '';
    return [gap + merged.value];
  };
  const names = (of: (p: Parts) => ReadonlyMap<string, Unit>) =>
    weave([...of(base).keys()], [...of(ours).keys()], [...of(theirs).keys()], compareStrings);
  const named = (of: (p: Parts) => ReadonlyMap<string, Unit>, name: string) =>
    pick(name, of(base).get(name), of(ours).get(name), of(theirs).get(name));

  const keys = names((p) => p.keys).flatMap((key) => named((p) => p.keys, key));
  const close = pick('frontmatter', base.close, ours.close, theirs.close);
  const preamble = pick('responsibility', base.preamble, ours.preamble, theirs.preamble);
  const order = orderOf(base, ours, theirs);
  const units = (kind: 'scenarios' | 'rules', letter: 'S' | 'R') => order.of(kind).flatMap((n) =>
    pick(`${base.id}/${letter}${String(n)}`, base[kind].units.get(n), ours[kind].units.get(n), theirs[kind].units.get(n)));
  const sections = names((p) => p.sections).flatMap((title) => [
    ...named((p) => p.sections, title),
    ...(title === 'Behaviour' ? units('scenarios', 'S') : title === 'Rules' ? units('rules', 'R') : []),
  ]);
  const tail = names((p) => p.tail).flatMap((title) => named((p) => p.tail, title));
  if (order.moved) changed.push('order');
  if (order.clash) clashes.push('order');

  const end = three(base.end, ours.end, theirs.end).value ?? ours.end;
  const text = clashes.length > 0 ? null : ['---', ...keys, ...close, ...preamble, ...sections, ...tail, end].join('');
  return { text, changed, clashes };
}

/** PIP-035/R8 for one file; null when a version does not parse or would not come back as it was. */
export function mergeUnits(path: string, baseText: string, oursText: string, theirsText: string): UnitMerge | null {
  const [base, ours, theirs] = [baseText, oursText, theirsText].map((text) => {
    const parts = partsOf(path, text);
    // A version that the units cannot rebuild byte for byte would lose or rewrite text.
    return parts && mergeParts(parts, parts, parts).text === text ? parts : null;
  });
  return base && ours && theirs ? mergeParts(base, ours, theirs) : null;
}
