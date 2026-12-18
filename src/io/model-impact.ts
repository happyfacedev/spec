// The project's model impact index (PIP-012/R17, PIP-036): which spec units the executable models cite. It is computed from the models
// and the spec when a brief or the model guard needs it, so no spec or model edit can leave it stale. `models/_generated/impact.json`
// is only a local report of it, written by `npm run models -- --write-impact` and never tracked.
//
// A model cites rule IDs in `//` comments (Quint models and intent files) and as the rule an invariant or witness names in a
// `*.invariants.ts` file (`rule: '...'`, or the second argument of `check`/`seen`). Nothing is written by hand. The intent files are read
// with a small scanner, not the TypeScript compiler, so this runs inside the bundled CLI.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ModelImpact } from '../core/brief';
import { isFeatureId } from '../core/ids';

/** Every cited unit (a feature, or a rule or scenario of one) to the model files that cite it, both sorted, and the gate manifest of each Quint model. */
export interface ModelImpactIndex extends ModelImpact {
  readonly formatVersion: 1;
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

/** Rules and scenarios named in a property annotation, including compact lists and ranges. */
export function citedRuleIds(text: string): string[] {
  return [...text.matchAll(citation)].flatMap(([, feature, list]) => feature && isFeatureId(feature) ? units(feature, list) : []);
}

export function featureIdAtPath(path: string): string | undefined {
  const id = /^spec\/modules\/[^/]+\/features\/([A-Z]{2,4}-\d{3,4})(?:-[^/]+)?\.md$/.exec(path)?.[1];
  return id !== undefined && isFeatureId(id) ? id : undefined;
}

function entries(dir: string): { name: string; directory: boolean }[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, directory: e.isDirectory() }));
  } catch {
    return [];
  }
}

/** The feature IDs of the spec in the project, from the file names of its feature files. */
function featureIds(root: string): Set<string> {
  const ids = new Set<string>();
  for (const module of entries(join(root, 'spec/modules'))) {
    if (!module.directory) continue;
    for (const file of entries(join(root, 'spec/modules', module.name, 'features'))) {
      const id = featureIdAtPath(`spec/modules/${module.name}/features/${file.name}`);
      if (id !== undefined) ids.add(id);
    }
  }
  return ids;
}

/** The model files under `models/`: Quint models and intent files, not the mutation or bench folders or a hidden or dependency folder. */
function modelFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (path: string) => {
    for (const { name, directory } of entries(join(root, path))) {
      const next = `${path}/${name}`;
      if (directory) {
        if (!name.startsWith('.') && name !== 'node_modules' && next !== 'models/bench') walk(next);
      } else if (name.endsWith('.qnt') || name.endsWith('.invariants.ts')) out.push(next);
    }
  };
  walk('models');
  return out.sort();
}

// ---------------------------------------------------------------- reading an intent file

interface Token { readonly kind: 'comment' | 'string' | 'word' | 'punct' | 'other'; readonly text: string }

const WORD = /[\p{L}\p{N}_$]/u;
const REGEX_AFTER = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await']);

/** The comments, string literals, words and punctuation of TypeScript source. Template literals and regular expressions are skipped over whole. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const previous = () => tokens[tokens.length - 1];
  const regexAllowed = () => {
    const last = previous();
    if (!last) return true;
    if (last.kind === 'punct') return last.text !== ')' && last.text !== ']' && last.text !== '}';
    if (last.kind === 'word') return REGEX_AFTER.has(last.text);
    return false;
  };
  const quoted = (quote: string): string => {
    let value = '';
    for (i++; i < text.length && text[i] !== quote && text[i] !== '\n'; i++) {
      if (text[i] === '\\') i++;
      value += text[i] ?? '';
    }
    i++;
    return value;
  };
  // Scans code up to the `}` that closes a template substitution (`nested`) or to the end of the text.
  const code = (nested: boolean) => {
    let depth = 0;
    while (i < text.length) {
      const c = text[i] as string;
      const next = text[i + 1];
      if (/\s/.test(c)) i++;
      else if (c === '/' && next === '/') {
        const end = text.indexOf('\n', i);
        const stop = end < 0 ? text.length : end;
        tokens.push({ kind: 'comment', text: text.slice(i, stop) });
        i = stop;
      } else if (c === '/' && next === '*') {
        const end = text.indexOf('*/', i + 2);
        const stop = end < 0 ? text.length : end + 2;
        tokens.push({ kind: 'comment', text: text.slice(i, stop) });
        i = stop;
      } else if (c === '"' || c === "'") tokens.push({ kind: 'string', text: quoted(c) });
      else if (c === '`') template();
      else if (c === '/' && regexAllowed()) {
        let inClass = false;
        for (i++; i < text.length && text[i] !== '\n' && (inClass || text[i] !== '/'); i++) {
          if (text[i] === '\\') i++;
          else if (text[i] === '[') inClass = true;
          else if (text[i] === ']') inClass = false;
        }
        i++;
        while (WORD.test(text[i] ?? '')) i++;
        tokens.push({ kind: 'other', text: '/regex/' });
      } else if (WORD.test(c)) {
        const start = i;
        while (WORD.test(text[i] ?? '')) i++;
        tokens.push({ kind: 'word', text: text.slice(start, i) });
      } else {
        if (nested && c === '}' && depth === 0) {
          i++;
          return;
        }
        if (c === '{') depth++;
        if (c === '}') depth--;
        tokens.push({ kind: 'punct', text: c });
        i++;
      }
    }
  };
  // A template with no substitution is a string literal; one with substitutions is code between its parts, and an opaque value.
  const template = () => {
    let value = '';
    let substituted = false;
    for (i++; i < text.length && text[i] !== '`'; ) {
      if (text[i] === '\\') {
        value += text[i + 1] ?? '';
        i += 2;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        substituted = true;
        i += 2;
        code(true);
      } else value += text[i++] ?? '';
    }
    i++;
    tokens.push(substituted ? { kind: 'other', text: '`template`' } : { kind: 'string', text: value });
  };
  code(false);
  return tokens;
}

/** The text an intent file cites rules in: every comment, the `rule` of a property, and the rule argument of `check` and `seen`. */
function intentCitations(text: string): string[] {
  const tokens = tokenize(text);
  const out: string[] = [];
  tokens.forEach((token, at) => {
    if (token.kind === 'comment') out.push(token.text);
    if (token.kind !== 'word') return;
    const before = tokens[at - 1];
    if (token.text === 'rule' && tokens[at + 1]?.text === ':' && tokens[at + 1]?.kind === 'punct' && tokens[at + 2]?.kind === 'string'
      && before?.kind === 'punct' && (before.text === '{' || before.text === ',')) out.push((tokens[at + 2] as Token).text);
    if ((token.text === 'check' || token.text === 'seen') && tokens[at + 1]?.text === '(' && tokens[at + 1]?.kind === 'punct'
      && !(before?.kind === 'punct' && before.text === '.') && !(before?.kind === 'word' && before.text === 'function')) {
      // Skip the first argument to its comma; the second is the rule when it is a string.
      let depth = 0;
      let k = at + 2;
      for (; k < tokens.length; k++) {
        const t = tokens[k] as Token;
        if (t.kind !== 'punct') continue;
        if ('([{'.includes(t.text)) depth++;
        else if (')]}'.includes(t.text)) {
          if (depth === 0) break;
          depth--;
        } else if (t.text === ',' && depth === 0) break;
      }
      const rule = tokens[k]?.text === ',' && tokens[k]?.kind === 'punct' ? tokens[k + 1] : undefined;
      if (rule?.kind === 'string') out.push(rule.text);
    }
  });
  return out;
}

/** The text a model cites rules in: every comment of a Quint model; every comment and rule string of an intent file. */
export function citedText(file: string, text: string): string[] {
  if (file.endsWith('.qnt')) return text.split('\n').flatMap((line) => (line.includes('//') ? [line.slice(line.indexOf('//'))] : []));
  return intentCitations(text);
}

/** The index for the models under `root`. The same models and spec always give the same index. */
export function buildModelImpact(root: string): ModelImpactIndex {
  const features = featureIds(root);
  const found = new Map<string, Set<string>>();
  const models: Record<string, { gate?: string }> = {};
  for (const file of modelFiles(root)) {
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

/** The index of the project's models, computed now from the models and the spec; null when no model cites a feature (a brief then has no "## Executable models"). */
export function readModelImpact(projectRoot: string): ModelImpact | null {
  try {
    const impact = buildModelImpact(projectRoot);
    return Object.keys(impact.models).length > 0 ? impact : null;
  } catch {
    return null;
  }
}
