import { isDeepStrictEqual } from 'node:util';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { classifyId } from './ids';
import { rewriteCitations } from './renumber';
import { HistoryEntry, unknownEventKeys } from './schemas';

export const EVENTS_SUFFIX = '.events.jsonl';
export const eventPath = (file: string): string => file.slice(0, -3) + EVENTS_SUFFIX;
export const TICKET_EVENT_ATTRIBUTE = '*.events.jsonl merge=union';

export function stageLines(entries: readonly unknown[]): string {
  return entries.map((entry) => JSON.stringify({ ...(entry as object), kind: 'stage' }) + '\n').join('');
}

const renumberId = z.string().refine((id) => classifyId(id) !== null);
const RenumberEvent = z.strictObject({ kind: z.literal('renumber'), ids: z.record(renumberId, renumberId) });

/** Applies the same citation rewrite as the old inline writer, leaving keys and other values intact. */
export function renumberHistory(value: unknown, ids: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return rewriteCitations(value, ids).text;
  if (Array.isArray(value)) return value.map((item) => renumberHistory(item, ids));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, renumberHistory(item, ids)]));
  }
  return value;
}

export function readStageLines(text: string) {
  const values: unknown[] = [];
  const issues: { line: number; message: string }[] = [];
  const unknown: { line: number; record: number; key: string }[] = [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  else issues.push({ line: lines.length, message: 'the last event must end with a newline' });
  for (const [index, line] of lines.entries()) {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      issues.push({ line: index + 1, message: 'expected one JSON object per event line' });
      continue;
    }
    if (value !== null && typeof value === 'object' && 'kind' in value && value.kind === 'renumber') {
      const event = RenumberEvent.safeParse(value);
      if (!event.success) issues.push({ line: index + 1, message: 'expected an ID mapping for a renumber event' });
      else {
        const ids = new Map(Object.entries(event.data.ids));
        values.forEach((previous, at) => { values[at] = renumberHistory(previous, ids); });
      }
      continue;
    }
    if (value === null || typeof value !== 'object' || !('kind' in value) || value.kind !== 'stage') {
      issues.push({ line: index + 1, message: 'expected a stage event (kind: "stage")' });
      continue;
    }
    const entry: Record<string, unknown> = { ...value };
    delete entry.kind;
    for (const key of unknownEventKeys(entry)) unknown.push({ line: index + 1, record: values.length, key });
    values.push(entry);
    const parsed = HistoryEntry.safeParse(entry);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        issues.push({ line: index + 1, message: `${issue.path.join('.') || 'event'}: ${issue.message}` });
      }
    }
  }
  return { values, issues, unknown };
}

const FENCE = /^(---[ \t]*\r?\n)([\s\S]*?)(^---[ \t]*(?:\r?\n|$))/m;

/** Extract raw YAML values without applying schema defaults or normalizing the document body. */
export function hasInlineHistory(text: string): boolean {
  const match = FENCE.exec(text);
  return match?.index === 0 && /^history[ \t]*:/m.test(match[2] ?? '');
}

export function splitInlineHistory(text: string): { definition: string; events: string } | null {
  const match = FENCE.exec(text);
  if (!match || match.index !== 0) return null;
  const [whole, opening = '', yaml = '', closing = ''] = match;
  const doc = parseDocument(yaml);
  if (!doc.has('history')) return null;
  const history: unknown = doc.get('history');
  const raw: unknown = doc.toJS();
  const values = (raw as { history?: unknown } | null)?.history ?? [];
  if (!Array.isArray(values)) throw new Error('history must be a list');
  const events = stageLines(values);
  const decoded = readStageLines(events);
  if (decoded.issues.length > 0 || !isDeepStrictEqual(decoded.values, values)) {
    throw new Error('history cannot be represented faithfully as stage events');
  }
  const node = history as { range?: [number, number, number] } | null;
  const key = /^history[ \t]*:/m.exec(yaml);
  let definition: string;
  // Keep the rest of normal block frontmatter byte-for-byte, including comments and line endings.
  if (key && node?.range) {
    const end = node.range[2];
    const after = end === 0 || yaml[end - 1] === '\n' ? end : yaml.indexOf('\n', end) + 1;
    definition = opening + yaml.slice(0, key.index) + yaml.slice(after || yaml.length) + closing;
  } else {
    doc.delete('history');
    definition = opening + doc.toString({ lineWidth: 0 }) + closing;
  }
  return { definition: definition + text.slice(whole.length), events };
}
