import { type CiteMode, type LegacyCite, codeCiteMode, readCitations, uniqueCites } from '../citations';
import { type Finding, finding } from '../findings';
import { parseFrontmatter } from '../frontmatter';
import { PATTERNS, classifyId } from '../ids';
import { blockLines, isNone, listItems, parseMarkdown, sectionText, splitSections } from '../markdown';
import { type Feature, type FeatureRule, LINK_KINDS, type LinkKind, type Ref, type Scenario, type Step } from '../model';
import { FeatureFrontmatter } from '../schemas';
import { lineCount } from '../source';
import { basename, checkListOrNone, checkSections, draftOf, fileStartsWithId, ownedQuestions, rawStatus, rawString, rawStrings, refAt, refsAt } from './common';

const SECTIONS = [
  { title: 'Intent', required: true, noneAllowed: false },
  { title: 'Behaviour', required: true, noneAllowed: false },
  { title: 'Rules', required: true, noneAllowed: true },
  { title: 'Out of scope', required: true, noneAllowed: true },
] as const;

export const STEP_KEYWORDS = ['Given', 'When', 'Then', 'And', 'But'] as const;

const LINK_TARGETS: Record<LinkKind, readonly string[]> = {
  reads: ['contract', 'field'],
  writes: ['contract', 'field'],
  emits: ['contract', 'field'],
  consumes: ['contract', 'field'],
  provides: ['contract', 'field'],
  calls: ['contract', 'field'],
  observes: ['contract', 'field'],
  invariants: ['invariant'],
  decisions: ['decision'],
  ui: ['screen'],
};

/**
 * Contract, screen, invariant and rule IDs in a step, in order of first appearance. A rule of the
 * step's own feature may be written short, in parentheses: `(R2)` or `(INV-001, R2)`.
 */
export function stepCites(raw: string, feature: string | null = null): string[] {
  return [...new Set(readCitations(raw, 1, 'inline', { step: true, feature }).current)];
}

interface LegacyFeatureCites {
  readonly steps: Map<Step, readonly LegacyCite[]>;
  readonly rules: Map<FeatureRule, readonly LegacyCite[]>;
}

export function parseFeature(file: string, text: string, folderModule: string, audit = false): {
  feature: Feature; findings: Finding[]; legacy: LegacyFeatureCites | null;
} {
  const legacy: LegacyFeatureCites | null = audit ? { steps: new Map(), rules: new Map() } : null;
  const findings: Finding[] = [];
  const doc = parseMarkdown(text);
  const fm = parseFrontmatter(file, doc, FeatureFrontmatter, 'feature');
  findings.push(...fm.findings);
  const data = fm.data;
  const raw = fm.raw;
  const fileId = /^([A-Z]{2,4}-\d{3,4})/.exec(basename(file))?.[1] ?? basename(file).replace(/\.md$/, '');
  const id = data?.id ?? rawString(raw, 'id') ?? fileId;

  if (!fileStartsWithId(file, id)) {
    findings.push(finding('L002', file, fm.lineOf(['id']), id, `file name ${basename(file)} does not start with ${id}`, `rename the file to ${id}-<slug>.md`));
  }
  const module = data?.module ?? rawString(raw, 'module') ?? folderModule;
  if (module !== folderModule) {
    findings.push(finding('L002', file, fm.lineOf(['module']), id, `module is ${module} but the file is in modules/${folderModule}/`, `set module: ${folderModule}, or move the file`));
  }

  // With invalid frontmatter, keep only well-formed IDs so one typo does not cascade into L004/L008.
  const links = Object.fromEntries(
    LINK_KINDS.map((k) => [k, refsAt(fm, k, data ? data[k] : rawStrings(raw, k).filter((s) => LINK_TARGETS[k].includes(classifyId(s) ?? '')))]),
  ) as Record<LinkKind, Ref[]>;
  // The steps state what a feature reads, calls, consumes and emits (derive.ts, X134).
  for (const k of ['reads', 'emits', 'consumes', 'calls'] as const) {
    if (links[k].length > 0) findings.push(finding('L001', file, fm.lineOf([k]), id, `${k} is derived from the steps; the frontmatter lists only writes, provides and observes`, `remove ${k}: the steps that cite ${links[k].map((r) => r.id).join(', ')} link them`, 'warning'));
  }
  const retired = refsAt(fm, 'retired', data ? data.retired : rawStrings(raw, 'retired').filter((s) => PATTERNS.retired.test(s)));
  const retiredNos = new Set(retired.map((r) => r.id));
  const rawMoved = raw && typeof raw === 'object' && 'moved' in raw ? raw.moved : null;
  const moved = new Map<string, Ref>();
  if (rawMoved && typeof rawMoved === 'object' && !Array.isArray(rawMoved)) {
    for (const [no, target] of Object.entries(rawMoved)) {
      if (PATTERNS.retired.test(no) && typeof target === 'string') moved.set(no, { id: target, line: fm.lineOf(['moved', no]) });
    }
  }
  const reused = (unit: string, no: string, line: number) => {
    if (retiredNos.has(no)) findings.push(finding('L003', file, line, unit, `${unit} is retired; its number is never used again`, `give it the next unused number, or remove ${no} from retired if it was never released`));
  };

  // ---- body ----
  const top = splitSections(doc.blocks, 2);
  const bodyStart = doc.blocks[0]?.start ?? text.length;
  const lastLine = doc.blocks[doc.blocks.length - 1]?.endLine ?? 1;
  for (const b of top.preamble) {
    findings.push(finding('L006', file, b.line, id, 'content before "## Intent"', 'move it into a section'));
  }
  const status = data?.status ?? rawStatus(raw);
  const byTitle = (t: string) => top.sections.find((s) => s.title === t);
  const rulesS = byTitle('Rules');
  const numberedLines = new Map<number, number>();
  // A split can move all scenarios out of the source without removing the feature.
  const noScenarios = status === 'removed' || [...moved.keys()].some((no) => no.startsWith('S') && retiredNos.has(no));
  const sections = noScenarios ? SECTIONS.map((s) => (s.title === 'Behaviour' ? { ...s, noneAllowed: true } : s)) : SECTIONS;
  findings.push(...checkSections(file, id, top.sections, sections, lastLine));

  const intentS = byTitle('Intent');
  if (intentS && intentS.blocks.length > 0 && (intentS.blocks.length !== 1 || intentS.blocks[0]?.type !== 'paragraph')) {
    findings.push(finding('L006', file, intentS.line, id, '"## Intent" is one paragraph', 'merge it into one paragraph'));
  }

  const scenarios: Scenario[] = [];
  const behaviourS = byTitle('Behaviour');
  if (behaviourS && !(noScenarios && isNone(behaviourS.blocks))) {
    const inner = splitSections(behaviourS.blocks, 3);
    for (const b of inner.preamble) {
      findings.push(finding('L006', file, b.line, id, 'content before the first scenario', 'move it into a "### S<n>: <title>" scenario'));
    }
    if (inner.sections.length === 0 && behaviourS.blocks.length > 0) {
      findings.push(finding('L006', file, behaviourS.line, id, '"## Behaviour" has no scenarios', 'add "### S1: <title>" with Given / When / Then steps'));
    }
    const seenN = new Set<number>();
    for (const s of inner.sections) {
      const m = /^S(\d+):\s+(\S.*)$/.exec(s.title);
      if (!m) {
        findings.push(finding('L007', file, s.line, id, `scenario heading "${s.title}" is not "S<n>: <title>"`, 'write the heading as "### S<n>: <title>"'));
        continue;
      }
      const n = Number(m[1]);
      const sid = `${id}/S${n}`;
      if (seenN.has(n)) {
        findings.push(finding('L007', file, s.line, sid, `scenario number S${n} is used twice in ${id}`, 'give each scenario a new number; never reuse one'));
        continue;
      }
      seenN.add(n);
      reused(sid, `S${n}`, s.line);
      const steps: { keyword: string; text: string; attachment: string; file: string; line: number; cites: Ref[] }[] = [];
      const readStep = (st: Step, raw: string, line: number, mode: CiteMode) => {
        const found = readCitations(raw, line, mode, { step: true, feature: id }, audit);
        if (legacy) legacy.steps.set(st, [...(legacy.steps.get(st) ?? []), ...found.legacy]);
        return found.current.map((id) => ({ id, line: st.line }));
      };
      // A table (lines starting "|") or a fenced block right after a step belongs to that step:
      // the data it states, too long for one line.
      const attach = (raw: string, line: number, mode: CiteMode) => {
        const last = steps[steps.length - 1];
        if (last) {
          last.attachment = last.attachment ? `${last.attachment}\n${raw}` : raw;
          last.cites.push(...readStep(last, raw, line, mode));
        } else findings.push(finding('L007', file, line, sid, `scenario ${sid} starts with a table or block, not a step`, 'put it under the step it belongs to'));
      };
      for (const b of s.blocks) {
        if (b.type === 'code') {
          attach(b.raw, b.line, codeCiteMode(b.raw));
          continue;
        }
        if (b.type !== 'paragraph') {
          findings.push(finding('L007', file, b.line, sid, `scenario ${sid} holds a ${b.type}; scenarios are step lines, each with an optional table or fenced block`, 'rewrite it as Given / When / Then / And / But lines'));
          continue;
        }
        for (const l of blockLines(b)) {
          if (l.text.startsWith('|')) {
            attach(l.text, l.line, 'inline');
            continue;
          }
          const kw = l.text.split(/\s+/)[0] ?? '';
          if (!(STEP_KEYWORDS as readonly string[]).includes(kw)) {
            findings.push(finding('L007', file, l.line, sid, `step "${l.text}" does not start with Given, When, Then, And or But`, 'start the step with Given, When, Then, And or But'));
          }
          const step = { keyword: kw, text: l.text, attachment: '', file, line: l.line, cites: [] as Ref[] };
          step.cites = readStep(step, l.text, l.line, 'inline');
          steps.push(step);
        }
      }
      if (!steps.some((st) => st.keyword === 'When')) {
        findings.push(finding('L007', file, s.line, sid, `scenario ${sid} has no When step`, 'add a When step for the action'));
      }
      if (!steps.some((st) => st.keyword === 'Then')) {
        findings.push(finding('L007', file, s.line, sid, `scenario ${sid} has no Then step`, 'add a Then step for the outcome'));
      }
      const cites = uniqueCites(steps.flatMap((st) => st.cites));
      scenarios.push({ type: 'scenario', id: sid, n, title: (m[2] ?? '').trim(), feature: id, steps, cites, text: sectionText(doc, s), file, line: s.line });
      numberedLines.set(s.line, s.endLine);
    }
  }

  if (status === 'removed' && scenarios.length > 0) {
    const nos = scenarios.map((s) => `S${s.n}`);
    findings.push(
      finding('L006', file, behaviourS?.line ?? 1, id, `removed ${id} still holds ${nos.join(', ')}; retire ${nos.length === 1 ? 'it' : 'them'} (retired: [${nos.join(', ')}]) and write None under ## Behaviour`, 'a removed feature describes no behaviour; its tests go with it'),
    );
  }

  const rules: FeatureRule[] = [];
  if (rulesS && !isNone(rulesS.blocks)) {
    const seenN = new Set<number>();
    for (const b of rulesS.blocks) {
      if (b.type !== 'list') {
        findings.push(finding('L006', file, b.line, id, '"## Rules" holds "- R<n>: …" lines, or None', 'turn this text into a "- R<n>: …" line'));
        continue;
      }
      for (const item of listItems(b)) {
        const m = /^R(\d+):\s+(\S.*)$/.exec(item.text);
        if (!m) {
          findings.push(finding('L006', file, item.line, id, `rule "${item.text}" is not "R<n>: <text>"`, 'write the rule as "- R<n>: <text>"'));
          continue;
        }
        const n = Number(m[1]);
        const rid = `${id}/R${n}`;
        if (seenN.has(n)) {
          findings.push(finding('L003', file, item.line, rid, `rule ${rid} is defined twice`, 'give the rule a new number; never reuse one'));
          continue;
        }
        seenN.add(n);
        reused(rid, `R${n}`, item.line);
        const ruleText = (m[2] ?? '').trim();
        const rawRule = item.raw.replace(/^R\d+:[ \t]*/, '');
        const found = readCitations(rawRule, item.line, 'prose', { step: false, feature: null }, audit);
        const cites = [...new Set(found.current)].map((id) => ({ id, line: item.line }));
        const rule: FeatureRule = { type: 'rule', id: rid, n, feature: id, text: ruleText, cites, file, line: item.line };
        rules.push(rule);
        numberedLines.set(item.line, item.line + item.raw.split('\n').length - 1);
        if (legacy) legacy.rules.set(rule, found.legacy);
      }
    }
  }

  const oosS = byTitle('Out of scope');
  if (oosS) findings.push(...checkListOrNone(file, id, oosS));

  const lines = text.split('\n');
  const unnumbered: string[] = [];
  for (let i = 0; i < lines.length;) {
    const end = numberedLines.get(i + 1);
    if (end === undefined) unnumbered.push(lines[i++] ?? '');
    else {
      i = end;
      // Blank lines following a numbered unit separate it from the next block.
      while (i < lines.length && lines[i]?.trim() === '') i++;
    }
  }

  const feature: Feature = {
    type: 'feature',
    id,
    title: data?.title ?? rawString(raw, 'title') ?? '',
    module,
    folderModule,
    status,
    draft: draftOf(data, raw),
    supersededBy: refAt(fm, 'superseded_by', data ? data.superseded_by : rawString(raw, 'superseded_by')),
    links,
    retired,
    moved,
    questions: ownedQuestions(fm, file, id, data ? data.questions : null),
    intent: intentS ? intentS.blocks.map((b) => b.raw).join('\n\n') : '',
    scenarios,
    rules,
    text,
    unnumberedText: unnumbered.join('\n'),
    body: text.slice(bodyStart),
    behaviourText: behaviourS ? sectionText(doc, behaviourS) : '',
    rulesText: rulesS ? sectionText(doc, rulesS) : '',
    lineCount: lineCount(text),
    file,
    line: 1,
  };
  return { feature, findings, legacy };
}
