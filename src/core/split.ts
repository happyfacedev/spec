import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { maskProseCites, shortRuleCites } from './citations';
import { compareIds, idOccurrences, isFeatureId } from './ids';
import { nextFreeIds } from './lint/base';
import { listItems, parseMarkdown, splitSections, type Section } from './markdown';
import type { Feature, FeatureRule, Scenario, Spec } from './model';
import { placeOf } from './parse/spec';
import { textOf } from './source';
import { isLive, type UnitIndex } from './units';

interface SplitRequest {
  readonly feature: string;
  readonly units: readonly string[];
  readonly title: string;
}

interface FileEdit {
  readonly file: string;
  readonly before: string;
  readonly after: string;
}

type SplitPlan = { readonly refusal: string } | {
  readonly create: { readonly file: string; readonly text: string };
  readonly update: readonly FileEdit[];
  readonly moved: ReadonlyMap<string, string>;
};

type Bounds = { readonly start: number; readonly end: number };
type Edit = Bounds & { readonly text: string };
type Selection = { readonly source: Feature; readonly units: readonly (Scenario | FeatureRule)[]; readonly slug: string };

function select(spec: Spec, index: UnitIndex, request: SplitRequest): Selection | { refusal: string } {
  if (/\r|\n|\u0085|\u2028|\u2029/.test(request.title)) return { refusal: 'new feature title must be one line' };
  if (!request.title.trim()) return { refusal: 'new feature title must not be empty' };
  const slug = request.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  if (!slug) return { refusal: 'new feature title must contain a letter or digit' };

  const source = index.byId.get(request.feature);
  if (source?.type !== 'feature') return { refusal: `unknown feature ${request.feature}` };
  const unavailable = new Set([...source.retired.map((r) => r.id), ...source.moved.keys()]);
  const selected = new Set<string>();
  const units: (Scenario | FeatureRule)[] = [];
  for (const id of request.units) {
    if (selected.has(id)) return { refusal: `duplicate unit ${id}` };
    selected.add(id);
    if (id.startsWith(source.id + '/') && unavailable.has(id.slice(source.id.length + 1))) {
      return { refusal: `${id} is already retired or moved` };
    }
    const unit = index.byId.get(id);
    if (!unit) return { refusal: `unknown unit ${id}` };
    if ((unit.type !== 'scenario' && unit.type !== 'rule') || unit.feature !== source.id || !isLive(source.status)) {
      return { refusal: `${id} is not a scenario or rule of ${source.id}` };
    }
    if (spec.parseFindings.some((f) => f.file === source.file && f.id === id && /^scenario number .* used twice|^rule .* defined twice/.test(f.message))) {
      return { refusal: `${id} has more than one definition` };
    }
    units.push(unit);
  }
  return { source, units: units.sort((a, b) => a.line - b.line), slug };
}

function lineStarts(text: string): number[] {
  return [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
}

function applyEdits(text: string, edits: readonly Edit[], range: Bounds = { start: 0, end: text.length }): string {
  let start = range.start;
  const out: string[] = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start)) {
    if (edit.start < range.start || edit.end > range.end) continue;
    if (edit.start < start) throw new Error('overlapping split edits');
    out.push(text.slice(start, edit.start), edit.text);
    start = edit.end;
  }
  return out.join('') + text.slice(start, range.end);
}

function lineStart(starts: readonly number[], line: number): number {
  return starts[line - 1] ?? 0;
}

/** YAML quotes around a structured question cite are not Markdown literals. */
function questionCites(text: string, moved: ReadonlyMap<string, string>): Edit[] {
  const fm = parseMarkdown(text).frontmatter;
  if (!fm) return [];
  const questions = parseDocument(fm.raw).get('questions', true);
  if (!isSeq(questions)) return [];
  const edits: Edit[] = [];
  for (const question of questions.items) {
    if (!isMap(question)) continue;
    const cites = question.get('cites', true);
    if (!isSeq(cites)) continue;
    for (const cite of cites.items) {
      if (!isScalar(cite) || !cite.range || typeof cite.value !== 'string') continue;
      const replacement = moved.get(cite.value);
      if (!replacement) continue;
      const [from, to] = cite.range;
      const start = from + 4; // Opening --- and newline.
      const end = to + 4;
      const token = text.slice(start, end);
      const quote = token[0] === '"' || token[0] === "'" ? token[0] : '';
      edits.push({ start, end, text: quote + replacement + quote });
    }
  }
  return edits;
}

/** Full cites always stay full. The short form depends on where the step will live. */
function citationEdits(
  spec: Spec, file: string, text: string, starts: readonly number[], moved: ReadonlyMap<string, string>,
): Edit[] {
  const feature = spec.features.find((f) => f.file === file);
  const owners = [...spec.modules, ...spec.decisions, ...spec.screens];
  if (feature?.status === 'removed' || owners.some((u) => u.file === file && u.status === 'removed')) return [];
  const removed = [
    ...spec.contracts.filter((c) => c.file === file).flatMap((c) => [
      ...(c.status === 'removed' ? [{ line: c.line, text: c.headText }] : []),
      ...c.fields.filter((f) => f.status === 'removed'),
    ]),
    ...spec.invariants.filter((i) => i.file === file && i.status === 'removed'),
  ].map((u) => {
    const start = lineStart(starts, u.line);
    const indent = /^ {0,3}/.exec(text.slice(start))?.[0].length ?? 0;
    return { start, end: start + indent + u.text.length };
  });
  const visible = maskProseCites(text);
  const edits = questionCites(text, moved);
  for (const match of idOccurrences(visible)) {
    const replacement = moved.get(match[0]);
    if (replacement && !removed.some((r) => r.start <= match.index && match.index < r.end)) {
      edits.push({ start: match.index, end: match.index + match[0].length, text: replacement });
    }
  }
  for (const scenario of feature?.scenarios ?? []) {
    const start = lineStart(starts, scenario.line);
    const indent = /^ {0,3}/.exec(text.slice(start))?.[0].length ?? 0;
    const moving = moved.has(scenario.id);
    for (const cite of shortRuleCites(visible.slice(start, start + indent + scenario.text.length), scenario.feature)) {
      const replacement = moved.get(cite.id);
      if (!moving && !replacement) continue;
      edits.push({
        start: start + cite.offset, end: start + cite.offset + cite.short.length,
        text: moving && replacement ? localNumber(replacement) : replacement ?? cite.id,
      });
    }
  }
  return edits;
}

const localNumber = (id: string): string => id.slice(id.indexOf('/') + 1);
const localOrder = (a: string, b: string): number => Number(a.startsWith('R')) - Number(b.startsWith('R')) || compareIds(a, b);

function withTombstones(text: string, moved: ReadonlyMap<string, string>): string {
  const fm = parseMarkdown(text).frontmatter;
  if (!fm) throw new Error('source feature has no frontmatter');
  const doc = parseDocument(fm.raw);
  if (!isMap(doc.contents) || doc.errors.length > 0) throw new Error('source feature has invalid frontmatter');
  const numbers = [...moved.keys()].map(localNumber).sort(localOrder);
  if (doc.get('retired') == null) doc.set('retired', doc.createNode([], { flow: true }));
  if (doc.get('moved') == null) doc.set('moved', doc.createNode({}, { flow: true }));
  for (const no of numbers) {
    doc.addIn(['retired'], no);
  }
  for (const [old, replacement] of [...moved].sort(([a], [b]) => localOrder(localNumber(a), localNumber(b)))) {
    doc.setIn(['moved', localNumber(old)], replacement);
  }
  return '---\n' + doc.toString({ lineWidth: 0, flowCollectionPadding: false }) + text.slice(4 + fm.raw.length + 1);
}

function ruleSpans(section: Section | undefined, starts: readonly number[]): Map<number, Bounds> {
  const spans = new Map<number, Bounds>();
  for (const block of section?.blocks ?? []) {
    if (block.type !== 'list') continue;
    const items = listItems(block);
    for (const [i, item] of items.entries()) {
      const next = items[i + 1];
      spans.set(item.line, {
        start: lineStart(starts, item.line),
        end: next ? lineStart(starts, next.line) : block.end,
      });
    }
  }
  return spans;
}

function moveUnits(
  source: Feature, units: Selection['units'], text: string, starts: readonly number[], edits: readonly Edit[], moved: ReadonlyMap<string, string>,
): { sourceText: string; scenarios: string[]; rules: string[] } {
  const doc = parseMarkdown(text);
  const sections = splitSections(doc.blocks, 2).sections;
  const rulesS = sections.find((s) => s.title === 'Rules');
  const rulesByLine = ruleSpans(rulesS, starts);
  const removals: Edit[] = [];
  const scenarios: string[] = [];
  const rules: string[] = [];
  for (const unit of units) {
    const start = lineStart(starts, unit.line);
    const indent = /^ {0,3}/.exec(text.slice(start))?.[0].length ?? 0;
    const span = unit.type === 'scenario' ? { start, end: start + indent + unit.text.length } : rulesByLine.get(unit.line);
    const replacement = moved.get(unit.id);
    if (!span || !replacement) throw new Error(`could not locate ${unit.id}`);
    const body = applyEdits(text, edits, span)
      .replace(/^( {0,3}(?:###|[-*+]|\d+[.)])[ \t]+)[SR]\d+(?=:)/, `$1${localNumber(replacement)}`)
      .replace(/\n(?:[ \t]*\n)*$/, '');
    (unit.type === 'scenario' ? scenarios : rules).push(body);
    // Keep the surrounding separators, but consume one blank line following a removed scenario.
    const emptyAfter = /^\n[ \t]*\n/.exec(text.slice(span.end));
    const end = emptyAfter ? span.end + emptyAfter[0].length : text[span.end] === '\n' ? span.end + 1 : span.end;
    removals.push({ start: span.start, end, text: '' });
  }
  const emptySection = (section: Section | undefined, count: number, removed: number) => {
    if (!section || count === 0 || count !== removed) return;
    const first = section.blocks[0];
    const i = first ? removals.findIndex((r) => r.start === lineStart(starts, first.line)) : -1;
    const removal = removals[i];
    if (removal) removals[i] = { ...removal, text: 'None\n\n' };
  };
  emptySection(sections.find((s) => s.title === 'Behaviour'), source.scenarios.length, scenarios.length);
  emptySection(rulesS, source.rules.length, rules.length);
  const kept = edits.filter((e) => !removals.some((r) => r.start <= e.start && e.end <= r.end));
  return { sourceText: withTombstones(applyEdits(text, [...kept, ...removals]), moved), scenarios, rules };
}

export function planSplit(
  spec: Spec, index: UnitIndex, request: SplitRequest, otherIndexes: () => readonly UnitIndex[],
  reserve?: (seed: string, scenarios: number) => string | { refusal: string },
): SplitPlan {
  const selection = select(spec, index, request);
  if ('refusal' in selection) return selection;
  const { source, units, slug } = selection;
  const prefix = spec.modules.find((m) => m.id === source.module)?.prefix;
  const seed = !prefix || source.id.startsWith(prefix + '-') ? source.id : `${prefix}-000`;
  const id = reserve ? reserve(seed, units.filter((unit) => unit.type === 'scenario').length)
    : nextFreeIds([seed], [index, ...otherIndexes()]).get(seed);
  if (typeof id === 'object') return id;
  if (!id || !isFeatureId(id)) throw new Error(`no next feature ID for ${seed}`);

  const numbers = { scenario: 0, rule: 0 };
  const moved = new Map(units.map((u) => [u.id, `${id}/${u.type === 'scenario' ? 'S' : 'R'}${++numbers[u.type]}`]));
  const update: FileEdit[] = [];
  let newBody: ReturnType<typeof moveUnits> | undefined;
  for (const file of spec.files) {
    const place = placeOf(file.path).kind;
    if (place === 'ignored' || place === 'role' || !file.path.endsWith('.md')) continue;
    const before = textOf(file);
    if (file.path !== source.file && !before.includes('cites:') && !units.some((u) => before.includes(u.id))) continue;
    const starts = lineStarts(before);
    const edits = citationEdits(spec, file.path, before, starts, moved);
    if (file.path === source.file) {
      newBody = moveUnits(source, units, before, starts, edits, moved);
      update.push({ file: file.path, before, after: newBody.sourceText });
    } else if (edits.length > 0) {
      update.push({ file: file.path, before, after: applyEdits(before, edits) });
    }
  }
  if (!newBody) throw new Error(`could not find source file ${source.file}`);
  const { scenarios, rules } = newBody;
  const create = {
    file: `modules/${source.module}/features/${id}-${slug}.md`,
    text: [
      '---', `id: ${id}`, `title: ${JSON.stringify(request.title)}`, `module: ${source.module}`, `status: ${source.status}`, '---',
      '## Intent', `Split from ${source.id}.`, '', '## Behaviour', scenarios.join('\n\n') || 'None', '',
      '## Rules', rules.join('\n') || 'None', '', '## Out of scope', 'None', '',
    ].join('\n'),
  };
  return { create, update: [...update.filter((edit) => edit.file !== source.file), ...update.filter((edit) => edit.file === source.file)], moved };
}
