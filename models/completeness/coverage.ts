import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { listItems, parseMarkdown, splitSections } from '../../src/core/markdown';
import { parseSpec } from '../../src/core/parse/spec';
import { sourceFromText } from '../../src/core/source';
import { type SurfaceElement, type SurfaceKey, categories, compare, extractSurface, identity } from './surface';

export const knownUnspecifiedPath = 'models/completeness/known-unspecified.json';
/** A local report of which units name each item: ignored by git, written only by `--write-surface`. */
export const surfacePath = 'models/_generated/surface.json';
export const knownUnspecifiedSchema = z.array(z.strictObject({
  category: z.enum(categories),
  scope: z.string(),
  name: z.string().trim().min(1),
  reason: z.string().trim().min(1),
}));

interface UnitRef {
  readonly kind: 'rule' | 'scenario' | 'field' | 'owns';
  readonly id: string;
  readonly file: string;
  readonly line: number;
}

interface Unit extends UnitRef {
  readonly text: string;
  readonly context: string;
  readonly module: string;
}

export interface CoveredElement extends SurfaceElement {
  readonly units: readonly UnitRef[];
}

function specUnits(files: ReadonlyMap<string, string>): Unit[] {
  const spec = parseSpec([...files].map(([path, text]) => sourceFromText(path.replace(/^spec\//, ''), text)));
  const units: Unit[] = [];
  for (const feature of spec.features) {
    if (feature.status === 'removed') continue;
    const context = feature.title + '\n' + feature.rulesText + '\n' + feature.behaviourText;
    for (const { type, id, file, line, text, supersededBy } of [...feature.rules, ...feature.scenarios]) {
      if (!supersededBy) units.push({ kind: type, id, file: 'spec/' + file, line, text, context, module: feature.folderModule });
    }
  }
  for (const contract of spec.contracts) {
    if (contract.status === 'removed') continue;
    for (const { id, file, line, text, status } of contract.fields) {
      if (status !== 'removed') units.push({ kind: 'field', id, file: 'spec/' + file, line, text: id + '\n' + text, context: '', module: contract.homeModule });
    }
  }
  for (const module of spec.modules) {
    if (module.status === 'removed') continue;
    const doc = parseMarkdown(module.text);
    const owns = splitSections(doc.blocks, 2).sections.find(({ title }) => title === 'Owns');
    if (!owns) continue;
    for (const block of owns.blocks) {
      if (block.type !== 'list') continue;
      for (const item of listItems(block)) units.push({
        kind: 'owns', id: module.id + '/Owns', file: 'spec/' + module.file, line: item.line, text: item.text,
        context: '', module: module.id,
      });
    }
  }
  return units.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.id, b.id));
}

const escape = (literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = '[\\p{L}\\p{N}_-]';

/** Dotted names and paths are whole tokens. A sentence's trailing punctuation is a delimiter. */
export function exactToken(literal: string): RegExp {
  const left = literal.includes('/') ? `(?<!${word}|[./])` : `(?<!${word}|\\.)`;
  const right = literal.includes('/') ? `(?!${word}|[./]${word})` : `(?!${word}|\\.${word})`;
  return new RegExp(left + literal.split(' ').map(escape).join('[ \\t]+') + right, 'u');
}

const commandName = (scope: string) => 'spec ' + scope;

// Config paths whose field is declared in a named sub-contract. This only changes how the
// existing spec's names are read; it adds no keys to the source inventory.
const configContracts: Readonly<Record<string, string>> = {
  '': 'Config',
  enforce: 'EnforceConfig',
  models: 'ModelsConfig',
  generated: 'GeneratedConfig',
  testLoad: 'TestLoadConfig',
  tickets: 'TicketsConfig',
  'checkCommands[]': 'StageCheckCommand',
};

function namesOfConfig({ scope, name }: SurfaceKey): string[] {
  const local = scope.endsWith('.local.json');
  const at = name.lastIndexOf('.');
  const prefix = at >= 0 ? name.slice(0, at) : '';
  const key = name.slice(at + 1);
  const contract = prefix.includes('[]') && prefix.startsWith('delegation.') ? 'ModelChoice'
    : local && !prefix ? 'LocalConfig' : configContracts[prefix];
  return [
    `format.${local ? 'LocalConfig' : 'Config'}.${name}`,
    ...(contract ? [`format.${contract}.${key}`] : []),
    ...(prefix === 'checkCommands[]' ? [`format.ProtocolCheckCommand.${key}`] : []),
    ...(at >= 0 ? [name] : []),
  ];
}

const problemModules: Readonly<Record<string, readonly string[]>> = {
  'gate blocker': ['tickets', 'pipeline', 'cli'],
  'next reason': ['cli', 'pipeline', 'workspace', 'install'],
  'test failure': ['pipeline', 'workspace'],
  'failed test container': ['pipeline', 'workspace'],
  'report kind': ['pipeline'],
  'report class': ['pipeline'],
  'review finding class': ['pipeline'],
};

function pathNames(path: string): string[] {
  const names = [path];
  if (path.startsWith('spec/')) names.push(path.slice(5));
  if (path.startsWith('.git/spec') || path.startsWith('.git/rebase-') || /^\.git\/[A-Z_]+$/.test(path)) names.push(path.slice(5));
  if (path.startsWith('<worktrees>/')) names.push(path.slice('<worktrees>/'.length));
  const equivalent = names.flatMap((name) => name.includes('<ticket>') ? [name.replace('<ticket>', '<ID>'), name.replace('<ticket>', '<TICKET>')] : []);
  return [...names, ...equivalent];
}

function matcher(element: SurfaceKey, sharedFlags: ReadonlySet<string>): (unit: Unit) => boolean {
  const { category, scope, name } = element;
  const exact = exactToken(name);
  if (category === 'command') {
    const command = exactToken(commandName(name));
    const hook = name.startsWith('hook claude-code ') ? exactToken(name.slice('hook claude-code '.length)) : undefined;
    return ({ text, module }) => command.test(text) || (module === 'install' && !!hook?.test(text) && /\bhook\b/.test(text));
  }
  if (category === 'option' && scope !== '*' && (sharedFlags.has(name) || scope.includes(' --'))) {
    const command = exactToken(commandName(scope));
    return ({ text, context }) => exact.test(text) && (command.test(text + '\n' + context));
  }
  if (category === 'config') {
    const tokens = namesOfConfig(element).map(exactToken);
    const configKey = new RegExp('[`"]' + escape(name) + '[`"]', 'u');
    const configFile = exactToken(scope);
    const keyed = name.includes('<key>') ? new RegExp(
      exactToken(name).source.replace('<key>', '[a-zA-Z0-9_-]+'), 'u',
    ) : undefined;
    return ({ text, context, module }) => tokens.some((token) => token.test(text)) || keyed?.test(text) === true
      || (!name.includes('.') && configKey.test(text) && (module === 'format' || configFile.test(text + '\n' + context)));
  }
  if (category === 'environment') {
    const qualified = new RegExp(`\\b[a-z][a-z-]*\\.[A-Z][\\w]*\\.${escape(name)}(?!${word}|\\.${word})`, 'u');
    return ({ text }) => exact.test(text) || qualified.test(text);
  }
  if (category === 'exit') {
    const exit = new RegExp(`\\b(?:exits?(?: (?:with|code|status|is))*|exitCode(?: is)?) [\`"]?${escape(name)}(?![\\w-]|\\.\\d)`, 'i');
    return ({ text }) => exit.test(text);
  }
  if (category === 'path') {
    const tokens = pathNames(name).map(exactToken);
    if (name === 'spec' || name === 'tickets') {
      const directory = new RegExp('[`"]' + name + '/[`"]|\\b(?:folder|directory) [`"]' + name + '[`"]');
      return ({ text }) => directory.test(text);
    }
    const hook = name.startsWith('.git/hooks/') ? exactToken(name.slice('.git/hooks/'.length)) : undefined;
    return ({ text, module }) => tokens.some((token) => token.test(text))
      || (module === 'install' && !!hook?.test(text) && exactToken('.git/hooks').test(text));
  }
  if (category === 'problem' && problemModules[scope]) {
    const literal = new RegExp(`[\`"]${escape(name)}[\`"]`, 'u');
    return ({ module, text }) => (problemModules[scope]?.includes(module) ?? false)
      && (literal.test(text) || (scope === 'report class' || /^[A-Z]\d+$/.test(name) || /[-_]/.test(name)) && exact.test(text));
  }
  return ({ text }) => exact.test(text);
}

export function linkSurface(surface: readonly SurfaceElement[], specFiles: ReadonlyMap<string, string>): CoveredElement[] {
  const units = specUnits(specFiles);
  const flagCounts = new Map<string, number>();
  for (const element of surface) if (element.category === 'option') flagCounts.set(element.name, (flagCounts.get(element.name) ?? 0) + 1);
  const sharedFlags = new Set([...flagCounts].filter(([, count]) => count > 1).map(([name]) => name));
  return surface.map((element) => {
    const matches = matcher(element, sharedFlags);
    return {
      ...element,
      units: units.filter(matches).map(({ kind, id, file, line }) => ({ kind, id, file, line })),
    };
  });
}

export function unexpectedSurface(surface: readonly CoveredElement[], baseline: readonly SurfaceKey[]): CoveredElement[] {
  const allowed = new Set(baseline.map(identity));
  return surface.filter((element) => element.units.length === 0 && !allowed.has(identity(element)));
}

function readFiles(root: string, glob: string): Map<string, string> {
  return new Map(globSync(glob, { cwd: root }).sort(compare).map((path) => [path, readFileSync(join(root, path), 'utf8')]));
}

/** Baseline entries a unit now names: the spec-writer who specified one removes it from the baseline (the file is spec-owned). */
export function namedBaseline(surface: readonly CoveredElement[], baseline: readonly SurfaceKey[]): SurfaceKey[] {
  const named = new Set(surface.filter(({ units }) => units.length > 0).map(identity));
  return baseline.filter((entry) => named.has(identity(entry)));
}

/**
 * Checks the surface against the spec. Only an item that no unit names and the baseline does not list (`unknown`) fails. The
 * index of which units name which item is a local report, written with `write` and never tracked, so no spec edit makes it stale.
 */
export function checkSurface(root: string, write = false) {
  const start = performance.now();
  const surface = linkSurface(extractSurface(readFiles(root, 'src/**/*.ts')), readFiles(root, 'spec/modules/**/*.md'));
  const baseline = knownUnspecifiedSchema.parse(JSON.parse(readFileSync(join(root, knownUnspecifiedPath), 'utf8')));
  const unknown = unexpectedSurface(surface, baseline);
  const uncovered = surface.filter(({ units }) => units.length === 0);
  const nowNamed = namedBaseline(surface, baseline);
  if (write) {
    const compact = (items: readonly object[]) => items.map((item) => JSON.stringify(item)).join(', ');
    const entries = surface.map(({ category, scope, name, code, units }) =>
      '  { ' + JSON.stringify({ category, scope, name }).slice(1, -1) +
      ',\n    "code": [' + compact(code) + '],\n    "units": [' + compact(units) + ']\n  }');
    const json = entries.length ? '[\n' + entries.join(',\n') + '\n]\n' : '[]\n';
    const target = join(root, surfacePath);
    mkdirSync(dirname(target), { recursive: true });
    if (!existsSync(target) || readFileSync(target, 'utf8') !== json) writeFileSync(target, json);
  }
  return { surface, uncovered, unknown, nowNamed, elapsedMs: Math.round(performance.now() - start) };
}
