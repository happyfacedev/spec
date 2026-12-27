import { LineCounter, Parser, isAlias, isScalar, parseDocument, visit } from 'yaml';
import { type Finding, finding } from '../findings';
import { type ParsedFrontmatter, invalidIdFix, invalidIdMessage, parseFrontmatter } from '../frontmatter';
import { compareIds } from '../ids';
import { isMachinery } from '../glob';
import { parseMarkdown } from '../markdown';
import type { Ticket, TicketSet } from '../model';
import { ConfigSchema, LocalConfigSchema, type Config, type Delegation, type TestLoadConfig, TicketFrontmatter, TicketQuestionSchema, unknownTicketKeys } from '../schemas';
import { type SourceFile, textOf } from '../source';
import { EVENTS_SUFFIX, eventPath, hasInlineHistory, readStageLines, splitInlineHistory } from '../ticket-events';
import { basename, ownedQuestions } from './common';

/** Ticket findings all carry L020: the ticket store has one schema rule. */
const asTicketRule = (f: Finding): Finding => ({ ...f, rule: 'L020' });

const ANCHOR_FIX = 'write the value out: ticket files may not use YAML anchors or aliases';

/** Anchors, aliases and keys that are not strings, in file order (TKT-001/R11, LNT-014/R5). */
function yamlFeatureFindings(file: string, fm: { raw: string; line: number }): Finding[] {
  const counter = new LineCounter();
  const ydoc = parseDocument(fm.raw, { lineCounter: counter, prettyErrors: false });
  if (ydoc.errors.length > 0) return [];
  const rawId = ydoc.get('id');
  const id = typeof rawId === 'string' ? rawId : null;
  const found: { offset: number; message: string; fix: string }[] = [];
  const add = (offset: number, message: string, fix: string): void => {
    found.push({ offset, message, fix });
  };
  visit(ydoc, {
    Pair(_k, pair) {
      const key = pair.key;
      if (isAlias(key)) return;
      if (isScalar(key) ? typeof key.value !== 'string' : true) {
        const written = isScalar(key) ? (key.source ?? String(key.value)) : '?';
        const range = (key as { range?: [number, number, number] | null } | null)?.range;
        add(range?.[0] ?? 0, `ticket has a key that is not a string: ${written}`, `quote the key: "${written}"`);
      }
    },
    Alias(_k, node) {
      add(node.range?.[0] ?? 0, `ticket uses the YAML alias *${node.source}`, ANCHOR_FIX);
    },
  });
  // An anchor's own position is its `&name` token in the source, not the value it marks.
  for (const token of anchorTokens(new Parser().parse(fm.raw))) add(token.offset, `ticket uses the YAML anchor ${token.source}`, ANCHOR_FIX);
  found.sort((a, b) => a.offset - b.offset);
  return found.map((f) => finding('L020', file, counter.linePos(f.offset).line + fm.line - 1, id, f.message, f.fix, 'error'));
}

/** Every `&name` token in a CST, wherever it sits. */
function anchorTokens(tokens: Iterable<unknown>): { offset: number; source: string }[] {
  const out: { offset: number; source: string }[] = [];
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v !== null && typeof v === 'object') {
      const t = v as { type?: unknown; offset?: unknown; source?: unknown };
      if (t.type === 'anchor' && typeof t.offset === 'number' && typeof t.source === 'string') out.push({ offset: t.offset, source: t.source });
      for (const x of Object.values(v)) walk(x);
    }
  };
  for (const t of tokens) walk(t);
  return out;
}

/** Recover only enough to see the conflict; the original schema errors still refuse this ticket's own commands. */
function withoutUnreadableTiming(raw: unknown) {
  if (raw === null || typeof raw !== 'object' || !('history' in raw) || !Array.isArray(raw.history)) return null;
  const [first, ...later] = raw.history as unknown[];
  if (first === null || typeof first !== 'object') return null;
  const result = TicketFrontmatter.safeParse({ ...raw, history: [{ ...first, at: '', duration_s: undefined }, ...later] });
  return result.success ? result.data : null;
}

/** TKT-001/R15: the schema does not know the spec root, so a config or role path of another folder is refused here. */
function outsideSpecRoot(file: string, fm: ParsedFrontmatter<TicketFrontmatter>, specFolder: string): Finding[] {
  return (fm.data?.touches ?? []).flatMap((entry, i) => !isMachinery(entry) || isMachinery(entry, specFolder) ? []
    : [finding('L020', file, fm.lineOf(['touches', i]), fm.data?.id ?? null, invalidIdMessage(fm.raw, ['touches', i], 'unit'), invalidIdFix('unit'))]);
}

/** `specFolder`, the spec root relative to the project root, makes the check of machinery paths exact. */
export function parseTicket(file: string, text: string, events?: string, specFolder?: string): { ticket: Ticket | null; findings: Finding[]; unreadableTiming?: Ticket } {
  const doc = parseMarkdown(text);
  if (doc.frontmatter) {
    const yamlFindings = yamlFeatureFindings(file, doc.frontmatter);
    if (yamlFindings.length > 0) return { ticket: null, findings: yamlFindings };
  }
  const fm = parseFrontmatter(file, doc, TicketFrontmatter, 'ticket');
  const outside = specFolder === undefined ? [] : outsideSpecRoot(file, fm, specFolder);
  const findings = [...fm.findings.map(asTicketRule), ...outside];
  const unknown = unknownTicketKeys(fm.raw === null ? null : parseDocument(doc.frontmatter?.raw ?? '').contents);
  let d = fm.data ?? withoutUnreadableTiming(fm.raw);
  const eventUnknown: string[] = [];
  let firstUnknownEvent: number | undefined;
  let valid = fm.data !== null && outside.length === 0;
  let recoveredTiming = fm.data === null;
  if (d && events !== undefined) {
    const { values, issues, unknown: unknownKeys } = readStageLines(events);
    // A migration interrupted after publishing the log can be retried without doubling history.
    let inline = d.history;
    if (hasInlineHistory(text) && issues.length === 0 && values.length === inline.length) {
      try {
        if (splitInlineHistory(text)?.events === events) inline = [];
      } catch {
        // The inline records are still readable in their original representation.
      }
    }
    if (inline === d.history || unknown.length === 0) {
      firstUnknownEvent = unknownKeys[0]?.line;
      eventUnknown.push(...unknownKeys.map(({ record, key }) => `history[${inline.length + record}].${key}`));
    }
    const history = TicketFrontmatter.shape.history.safeParse([...inline, ...values]);
    if (history.success) d = { ...d, history: history.data };
    else {
      valid = false;
      recoveredTiming = true;
      d = withoutUnreadableTiming({ ...d, history: [...inline, ...values] });
    }
    for (const issue of issues) {
      findings.push(finding('L020', eventPath(file), issue.line, d?.id ?? null, issue.message, 'restore the valid stage event', 'error'));
    }
    if (issues.length > 0) valid = false;
  }
  if (unknown.length > 0 || firstUnknownEvent !== undefined) {
    const keys = [...unknown.map((u) => u.text), ...eventUnknown].join(', ');
    const id = typeof (fm.raw as { id?: unknown }).id === 'string' ? (fm.raw as { id: string }).id : null;
    const first = unknown[0];
    findings.push(finding('L020', first === undefined ? eventPath(file) : file, first === undefined ? firstUnknownEvent ?? 1 : fm.lineOf(first.path), id,
      `ticket has fields this spec does not know: ${keys}`,
      'if a newer spec wrote them, they are kept: merge the base branch to read them; otherwise remove them or fix their spelling', 'warning'));
  }
  if (!d) return { ticket: null, findings };
  if (basename(file) !== `${d.id}.md`) {
    findings.push(finding('L020', file, fm.lineOf(['id']), d.id, `ticket file ${basename(file)} is not named ${d.id}.md`, `rename the file to ${d.id}.md`));
  }
  const bodyStart = doc.blocks[0]?.start ?? text.length;
  const ticket = {
    id: d.id,
    data: d,
    questions: ownedQuestions(fm, file, d.id, d.questions, TicketQuestionSchema),
    body: text.slice(bodyStart),
    text,
    ...(events === undefined ? {} : { events }),
    lineOf: fm.lineOf,
    file,
    line: 1,
  };
  return valid ? { ticket, findings } : recoveredTiming ? { ticket: null, findings, unreadableTiming: ticket } : { ticket: null, findings };
}

/** Every `.md` file in the store. `path` is relative to the project root. */
export function parseTickets(files: readonly SourceFile[], specFolder?: string): TicketSet {
  const tickets: Ticket[] = [];
  const unreadableTiming: Ticket[] = [];
  const findings: Finding[] = [];
  const byPath = new Map(files.map((file) => [file.path, file]));
  for (const f of files) {
    if (!f.path.endsWith('.md')) continue;
    const events = byPath.get(eventPath(f.path));
    const r = parseTicket(f.path, textOf(f), events && textOf(events), specFolder);
    findings.push(...r.findings);
    if (r.ticket) tickets.push(r.ticket);
    if (r.unreadableTiming) unreadableTiming.push(r.unreadableTiming);
  }
  for (const f of files) {
    if (f.path.endsWith(EVENTS_SUFFIX) && !byPath.has(f.path.slice(0, -EVENTS_SUFFIX.length) + '.md')) {
      findings.push(finding('L020', f.path, 1, null, 'event log has no ticket definition', 'restore the matching Markdown ticket', 'error'));
    }
  }
  const seen = new Map<string, Ticket>();
  for (const t of tickets) {
    const prev = seen.get(t.id);
    if (prev) findings.push(finding('L003', t.file, t.line, t.id, `ticket ${t.id} is also defined in ${prev.file}`, 'IDs are never reused; give this ticket a new ID'));
    else seen.set(t.id, t);
  }
  tickets.sort((a, b) => compareIds(a.id, b.id));
  return { tickets, findings, ...(unreadableTiming.length === 0 ? {} : { unreadableTiming }) };
}

export function parseConfig(file: string, text: string): { config: Config | null; findings: Finding[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { config: null, findings: [finding('L001', file, 1, null, `${file} is not valid JSON: ${msg}`, 'fix the JSON syntax')] };
  }
  const r = ConfigSchema.safeParse(raw);
  if (r.success) return { config: r.data, findings: [] };
  return {
    config: null,
    findings: r.error.issues.map((i) =>
      finding(
        'L001',
        file,
        1,
        null,
        `${file} ${i.path.map(String).join('.') || '(root)'}: ${i.message}`,
        i.path[0] === 'generatedGlobs' || (i.path[0] === 'generated' && i.path[1] === 'globs' && i.path.length > 2) ? 'use a non-empty project-relative POSIX glob without "." or ".." path segments' : 'match the config schema in docs/FORMAT.md',
      ),
    ),
  };
}

/** Parse and validate the machine's whole local config (format.LocalConfig). */
export function parseLocalConfig(file: string, text: string): {
  delegation: Delegation; unavailableModels: string[]; findings: Finding[];
  maxTestRuns?: number | undefined; maxWorkers?: number | undefined; testLoad?: TestLoadConfig | undefined;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { delegation: {}, unavailableModels: [], findings: [finding('L001', file, 1, null, `${file} is not valid JSON: ${msg}`, 'fix the JSON syntax')] };
  }
  const local = LocalConfigSchema.safeParse(raw);
  if (!local.success) {
    return {
      delegation: {},
      unavailableModels: [],
      findings: local.error.issues.map((i) =>
        finding('L001', file, 1, null, `${file} ${i.path.map(String).join('.') || '(root)'}: ${i.message}`, 'match the local config schema'),
      ),
    };
  }
  const { delegation = {}, unavailableModels = {}, ...settings } = local.data;
  const marks = Object.entries(unavailableModels);
  return { delegation, unavailableModels: marks.filter(([, marked]) => marked).map(([model]) => model), findings: [], ...settings };
}
