import { classifyId, idOccurrences } from './ids';
import { type Block, fenceTag, parseMarkdown } from './markdown';
import type { Ref } from './model';

export type CiteMode = 'inline' | 'code' | 'literal';

export function codeCiteMode(raw: string): CiteMode {
  const tag = fenceTag(raw);
  return tag === 'text' || tag === 'output' ? 'literal' : 'code';
}

// Keep source offsets and line breaks. The filler must not look like ID text, quote markup,
// whitespace, or part of a short rule cite such as (INV-001, R2).
const blankLiteral = (text: string): string => text.replace(/[^\n]/g, '~');

function escaped(text: string, at: number): boolean {
  let n = 0;
  while (text[at - n - 1] === '\\') n++;
  return n % 2 !== 0;
}

function maskCodeSpans(line: string): string {
  const runs = [...line.matchAll(/`+/g)];
  if (runs.length < 2) return line;
  const next = new Map<number, number>();
  const last = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (!run) continue;
    // Outside code, an escaped first backtick is text. Inside code, backslashes are data,
    // so the closing run is always measured in full.
    const size = run[0].length;
    const closes = last.get(size - Number(escaped(line, run.index)));
    if (closes !== undefined) next.set(i, closes);
    last.set(size, i);
  }

  let out = '';
  let from = 0;
  for (let i = 0; i < runs.length; i++) {
    const end = next.get(i);
    if (end === undefined) continue;
    const run = runs[i];
    const close = runs[end];
    if (!run || !close) continue;
    const start = run.index + Number(escaped(line, run.index));
    const after = close.index + close[0].length;
    out += line.slice(from, start) + blankLiteral(line.slice(start, after));
    from = after;
    i = end;
  }
  return out + line.slice(from);
}

export function maskLiteralCites(raw: string, mode: CiteMode = 'inline'): string {
  if (mode === 'literal') return blankLiteral(raw);
  return raw.replace(/[^\n]+/g, (sourceLine) => {
    const line = mode === 'inline' ? maskCodeSpans(sourceLine) : sourceLine;
    let open = -1;
    let from = 0;
    let out = '';
    for (let i = line.indexOf('"'); i !== -1; i = line.indexOf('"', i + 1)) {
      if (escaped(line, i)) continue;
      if (open === -1) open = i;
      else {
        out += line.slice(from, open) + blankLiteral(line.slice(open, i + 1));
        from = i + 1;
        open = -1;
      }
    }
    return out + line.slice(from);
  });
}

function maskContainer(lines: readonly string[], prefixes: readonly number[]): string {
  const inner = lines.map((line, i) => line.slice(prefixes[i] ?? 0)).join('\n');
  return maskProseCites(inner).split('\n').map((line, i) =>
    (lines[i] ?? '').slice(0, prefixes[i] ?? 0) + line,
  ).join('\n');
}

const LIST_MARKER = /^( {0,3})(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;

function maskList(raw: string): string {
  const lines = raw.split('\n');
  const first = LIST_MARKER.exec(lines[0] ?? '');
  if (!first) return maskLiteralCites(raw);
  const margin = first[1]?.length ?? 0;
  const items: string[] = [];
  let from = 0;
  let indent = first[0].length;
  let prefixes = [indent];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const marker = LIST_MARKER.exec(line);
    if (marker && (marker[1]?.length ?? 0) <= margin) {
      items.push(maskContainer(lines.slice(from, i), prefixes));
      from = i;
      indent = marker[0].length;
      prefixes = [indent];
    } else {
      const leading = /^ */.exec(line)?.[0].length ?? 0;
      prefixes.push(leading >= indent ? indent : 0);
    }
  }
  items.push(maskContainer(lines.slice(from), prefixes));
  return items.join('\n');
}

/** Mask prose but retain its line numbers, including frontmatter and headings. */
export function maskProseCites(raw: string): string {
  const { blocks } = parseMarkdown(raw);
  const masked: string[] = [];
  let from = 0;
  for (const b of blocks) {
    if (b.type === 'list') {
      const start = raw.lastIndexOf('\n', b.start - 1) + 1;
      masked.push(blankLiteral(raw.slice(from, start)), maskList(raw.slice(start, b.end)));
    } else {
      masked.push(blankLiteral(raw.slice(from, b.start)));
      if (b.type === 'blockquote') {
        const lines = b.raw.split('\n');
        masked.push(maskContainer(lines, lines.map((line) => /^ {0,3}>[ \t]?/.exec(line)?.[0].length ?? 0)));
      } else {
        masked.push(maskLiteralCites(b.raw, b.type === 'heading' ? 'literal' : b.type === 'code' ? codeCiteMode(b.raw) : 'inline'));
      }
    }
    from = b.end;
  }
  masked.push(blankLiteral(raw.slice(from)));
  return masked.join('');
}

/** Match a structured directive on visible text, but keep its raw value for its own grammar. */
export function directiveLines(blocks: readonly Block[], legacy: boolean): { text: string; visible: string; line: number }[] {
  return blocks.flatMap((b) => {
    const visible = legacy ? [] : maskProseCites(b.raw).split('\n');
    return b.raw.split('\n').flatMap((raw, i) => {
      const text = raw.trim();
      if (!text) return [];
      const start = raw.indexOf(text);
      const scan = visible[i]?.slice(start, start + text.length) ?? text;
      return [{ text, visible: scan, line: b.line + i }];
    });
  });
}

interface CitePosition {
  readonly id: string;
  readonly offset: number;
  readonly short?: string;
}

function positions(text: string, fromStep: boolean, feature: string | null): CitePosition[] {
  const out: CitePosition[] = [];
  for (const m of idOccurrences(text)) {
    const id = m[0];
    const kind = classifyId(id);
    if (!fromStep || kind === 'contract' || kind === 'field' || kind === 'screen' || kind === 'invariant' || kind === 'rule') {
      out.push({ id, offset: m.index });
    }
  }
  if (feature !== null) {
    for (const group of text.matchAll(/\(([^()]*)\)/g)) {
      for (const tok of (group[1] ?? '').matchAll(/[^,]+/g)) {
        const short = tok[0].trim();
        if (/^R\d+$/.test(short)) out.push({ id: `${feature}/${short}`, offset: group.index + 1 + tok.index + tok[0].indexOf(short), short });
      }
    }
    out.sort((a, b) => a.offset - b.offset);
  }
  return out;
}

/** Offsets in text already masked by the caller; short rule cites are scoped to a scenario. */
export function shortRuleCites(visible: string, feature: string): { id: string; offset: number; short: string }[] {
  return positions(visible, true, feature).flatMap((cite) => cite.short ? [{ ...cite, short: cite.short }] : []);
}

function locate<T>(text: string, line: number, cites: readonly CitePosition[], ref: (cite: CitePosition, line: number) => T): T[] {
  let next = text.indexOf('\n');
  return cites.map((cite) => {
    while (next !== -1 && next < cite.offset) {
      line++;
      next = text.indexOf('\n', next + 1);
    }
    return ref(cite, line);
  });
}

export interface LegacyCite extends Ref {
  /** The old scanner found this occurrence where the new scanner sees literal data. */
  readonly hidden: boolean;
}

export function readCitations(
  raw: string,
  line: number,
  mode: CiteMode | 'prose',
  place: { readonly step: boolean; readonly feature: string | null },
  audit = false,
): { current: string[]; legacy: LegacyCite[] } {
  // A rule starts inline after its bullet and number, even if its text starts with Markdown markup.
  const mask = mode === 'prose' ? maskProseCites(`rule: ${raw}`).slice(6) : maskLiteralCites(raw, mode);
  const current = positions(mask, place.step, place.feature).map((c) => c.id);
  // The format-2 reader skipped simple, line-local quotes in steps and step data, but
  // scanned rules raw. This reading is only available to lint's migration check.
  const legacy = !audit ? [] : locate(
    raw,
    line,
    positions(place.step ? raw.replace(/"[^"\n]*"/g, blankLiteral) : raw, place.step, place.feature),
    (c, l) => ({ id: c.id, line: l, hidden: raw[c.offset] !== mask[c.offset] }),
  );
  return { current, legacy };
}

export function uniqueCites(cites: readonly Ref[]): Ref[] {
  const seen = new Set<string>();
  return cites.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
