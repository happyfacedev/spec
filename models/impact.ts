// The model impact index: which spec units the executable models cite, so a brief can name the models a ticket touches.
// It reads rule IDs the models already carry: `//` comments in Quint models and in intent files, and the rule an invariant or witness
// names (`rule: '...'`, or the second argument of `check`/`seen`) in `*.invariants.ts`. Nothing is written by hand.
import { gitEnvironment } from '../src/io/git-environment';
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { isFeatureId } from '../src/core/ids';

export const impactPath = 'models/_generated/impact.json';

/** Every cited unit (a feature, or a rule or scenario of one) to the model files that cite it, both sorted, and the gate manifest of each Quint model. */
export interface ModelImpact {
  formatVersion: 1;
  units: Record<string, string[]>;
  models: Record<string, { gate?: string }>;
}

const unit = '[RS]\\d+';
const span = `${unit}(?:[–-]${unit.replace('[RS]', '[RS]?')})?`;
const citation = new RegExp(`\\b([A-Z]{2,4}-\\d{3,4})(?:/(${span}(?:(?:, | and )${span})*))?`, 'g');

/** "PIP-002/R2, R5–R7" expands to the units it names; a range is spelled out, at most 40 long. */
function units(feature: string, list: string | undefined): string[] {
  if (!list) return [];
  return [...list.matchAll(new RegExp(`([RS])(\\d+)(?:[–-][RS]?(\\d+))?`, 'g'))].flatMap(([, kind, from, to]) => {
    const start = Number(from);
    const end = Math.min(Number(to ?? from), start + 40);
    return Array.from({ length: Math.max(1, end - start + 1) }, (_, i) => `${feature}/${kind}${start + i}`);
  });
}

function featureIdAtPath(path: string): string | undefined {
  const id = /^spec\/modules\/[^/]+\/features\/([A-Z]{2,4}-\d{3,4})(?:-[^/]+)?\.md$/.exec(path)?.[1];
  return id !== undefined && isFeatureId(id) ? id : undefined;
}

/** The feature IDs of the spec in the project, from the file names of its feature files. */
function featureIds(root: string): Set<string> {
  const ids = globSync('spec/modules/*/features/*.md', { cwd: root }).map(featureIdAtPath);
  return new Set(ids.filter((id) => id !== undefined));
}

/** A guarded run scopes Quint by the working-tree diff, including additions not yet staged. */
export function touchesModelledFeature(root: string, base: string): boolean {
  const git = (args: string[]) => execFileSync('git', args, { cwd: root, env: gitEnvironment('target'), encoding: 'utf8' }).split('\0').filter(Boolean);
  const paths = [
    ...git(['diff', '--name-only', '--no-renames', '-z', base, '--', 'models', 'spec/modules']),
    ...git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'models', 'spec/modules']),
  ];
  if (paths.some((path) => path.startsWith('models/'))) return true;
  try {
    const index: unknown = JSON.parse(readFileSync(join(root, impactPath), 'utf8'));
    if (typeof index !== 'object' || index === null || !('units' in index)) return false;
    if (typeof index.units !== 'object' || index.units === null || Array.isArray(index.units)) return false;
    const cited = new Set(Object.keys(index.units).map((id) => id.split('/')[0]));
    return paths.some((path) => cited.has(featureIdAtPath(path)));
  } catch {
    // The impact check independently fails on an absent or stale index.
    return false;
  }
}

/** The text a model cites rules in: every comment of a Quint model; every comment and rule string of an intent file. */
function citedText(file: string, text: string): string[] {
  if (file.endsWith('.qnt')) return text.split('\n').flatMap((line) => (line.includes('//') ? [line.slice(line.indexOf('//'))] : []));
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
  const out: string[] = [];
  const scanner = ts.createScanner(ts.ScriptTarget.ESNext, false, ts.LanguageVariant.Standard, text);
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token === ts.SyntaxKind.SingleLineCommentTrivia || token === ts.SyntaxKind.MultiLineCommentTrivia) out.push(scanner.getTokenText());
  }
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'rule' && ts.isStringLiteralLike(node.initializer)) out.push(node.initializer.text);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === 'check' || node.expression.text === 'seen')) {
      const rule = node.arguments[1];
      if (rule && ts.isStringLiteralLike(rule)) out.push(rule.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** The index for the models under `root`. The same models and spec always give the same index. */
export function buildImpact(root: string): ModelImpact {
  const features = featureIds(root);
  const found = new Map<string, Set<string>>();
  const models: ModelImpact['models'] = {};
  const files = globSync(['models/**/*.qnt', 'models/**/*.invariants.ts'], { cwd: root, exclude: ['models/.mutation/**', 'models/bench/**'] }).sort();
  for (const file of files) {
    const cited = new Set<string>();
    for (const line of citedText(file, readFileSync(join(root, file), 'utf8'))) {
      for (const [, feature, list] of line.matchAll(citation)) {
        if (feature === undefined || !features.has(feature)) continue;
        cited.add(feature);
        for (const id of units(feature, list)) cited.add(id);
      }
    }
    if (cited.size === 0) continue;
    const gate = file.replace(/\.qnt$/, '.gate.json');
    models[file] = file.endsWith('.qnt') && existsSync(join(root, gate)) ? { gate } : {};
    for (const id of cited) found.set(id, (found.get(id) ?? new Set()).add(file));
  }
  const sorted = (items: Iterable<string>) => [...items].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return {
    formatVersion: 1,
    units: Object.fromEntries(sorted(found.keys()).map((id) => [id, sorted(found.get(id) ?? [])])),
    models,
  };
}

/** One line for each unit and each model, so a change to a model's citations is a small diff. */
export function render(impact: ModelImpact): string {
  const lines = (entries: [string, unknown][]) => entries.map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n');
  return `{\n "formatVersion": ${impact.formatVersion},\n "units": {\n${lines(Object.entries(impact.units))}\n },\n "models": {\n${lines(Object.entries(impact.models))}\n }\n}\n`;
}

/** Writes the index when it differs and says what it holds; the file is generated, never edited by hand. */
/** Compare the index with the models; write it only when `write` is set (the gate must not change the tree). */
export function writeImpact(root: string, write = true): { path: string; features: number; models: number; changed: boolean } {
  const impact = buildImpact(root);
  const text = render(impact);
  const path = join(root, impactPath);
  const changed = !existsSync(path) || readFileSync(path, 'utf8') !== text;
  if (changed && write) writeFileSync(path, text);
  return { path: impactPath, features: Object.keys(impact.units).filter((id) => isFeatureId(id)).length, models: Object.keys(impact.models).length, changed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = writeImpact(process.cwd());
  console.log(`${result.path}: ${result.features} features cited by ${result.models} models${result.changed ? ' (rewritten)' : ''}`);
}
