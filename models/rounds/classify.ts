// Classifies every `changes` finding (and the follow-ups beside it) of the last 60 proposals into a problem type, by the
// finding's text, its class (C1-C9) and its role; then prints the counts, the checkability and the rounds each type would save.
// `tsx models/rounds/classify.ts <tickets.json> [--md]`. The rules are ordered: the first match names the type.
import { readFileSync } from 'node:fs';

interface Finding { cites: string[]; text: string; class?: string; tests?: boolean }
interface Entry { role: string; verdict: string | null; at: string; findings?: Finding[] }
interface Ticket { id: string; type: string; status: string; history: Entry[] }

export type Checkable = 'yes' | 'partly' | 'no';
export interface FindingType { id: string; name: string; checkable: Checkable; how: string }

export const TYPES: readonly FindingType[] = [
  { id: 'ledger', name: 'changed/touches list names units the branch does not edit', checkable: 'yes', how: 'compare the report`s changed list with the spec delta (PIP-038/R1)' },
  { id: 'c1', name: 'neighbour accounting: C1 answer misses what spec impact reaches', checkable: 'partly', how: 'a C1 na against a non-empty reach is exact (PIP-038/R2); per-neighbour coverage is not enforced by reviewers (approved stages leave 69% of reach uncovered)' },
  { id: 'checklist', name: 'checklist answer cites a unit that does not show the claim, or na without ground', checkable: 'no', how: 'whether a scenario shows a claim is judgement; trigger-word heuristics caught 0 to 2 of 6 to 25 findings' },
  { id: 'pin', name: 'output not pinned: exit code, message text or stream', checkable: 'partly', how: 'a refusal step without an exit code or quoted text is detectable, but 7 of 71 approved stages do the same' },
  { id: 'build', name: 'scenario cannot be built or tested as written', checkable: 'no', how: 'needs the meaning of Given against Then' },
  { id: 'contradiction', name: 'two units of the spec disagree (rule against scenario, delta against an unchanged neighbour)', checkable: 'no', how: 'semantic; the textual proxy (a sentence edited in one file and left verbatim in another) caught 1 of 31 stale-text findings' },
  { id: 'unspecified', name: 'behaviour left unspecified: lifecycle, ordering, undefined term, missing error or edge case', checkable: 'no', how: 'a missing case is not visible in the text that is there' },
  { id: 'external', name: 'external fact assumed, not verified (C8)', checkable: 'no', how: 'a Git or library fact is checked by running the tool, not by reading the report' },
  { id: 'stale', name: 'stale or inconsistent prose: Intent, glossary, docs, wording', checkable: 'partly', how: 'only an exact repeated sentence is detectable; rare' },
  { id: 'weaktest', name: 'test cannot fail: a mutation survives, a constant is compared with itself, timing decides', checkable: 'partly', how: 'a mutation run of the changed lines (models/stryker), not a text check' },
  { id: 'codebug', name: 'code defect against a stated rule (reproduced, with file and line)', checkable: 'no', how: 'found by running the code' },
  { id: 'unstated', name: 'code adds behaviour no rule states (setting, file, message, variable)', checkable: 'partly', how: 'a new SPEC_ variable or flag missing from the spec is detectable (3 cases in 60 tickets)' },
  { id: 'concurrency', name: 'ordering, race or crash case not specified', checkable: 'no', how: 'a model check, not a text check' },
  { id: 'other', name: 'other', checkable: 'no', how: '' },
];

const nonBlocking = (t: string) => /^\s*(Follow-up|approved:|Nice-to-have|Not blocking)/i.test(t) || /not blocking|nice-to-have/i.test(t.slice(0, 90));

export function typeOf(role: string, f: Finding): string {
  const t = f.text;
  if (/(changed|touches)[: ].{0,80}(names|lists)|ticket's changed|changed list|list is wrong|frontmatter (lists|names)/i.test(t)) return 'ledger';
  if (/\bC1 (answer|is)|spec impact|re-verify|Missed neighbours|neighbour list/i.test(t)) return 'c1';
  if (/\bC[2-8] (answer|is (answered|marked)|entry|item)|checklist|\bC[2-8] (cites|says)/i.test(t)) return 'checklist';
  if (role === 'reviewer') {
    if (f.class === 'C7') return 'weaktest';
    if (/never names|no scenario or rule|no scenario, rule|unstated|states this text|names no |not named/i.test(t) || f.class === 'C4' && /adds|new (file|value|setting)/i.test(t)) return 'unstated';
    if (f.class === 'C3') return 'concurrency';
    if (f.class === 'C9') return 'stale';
    if (f.class === 'C8') return 'external';
    return /\b(src|tests)\/[\w./-]+:\d+|Reproduced|reproduced|probe/.test(t) || /[\w-]+\.ts:\d+/.test(t) ? 'codebug' : 'codebug';
  }
  if (f.class === 'C8' || /Checked on Git|Git 2\.\d|CommonMark/.test(t)) return 'external';
  if (/exit code|exit \d\b|not pinned|pin the|pins no|stderr|first line/i.test(t)) return 'pin';
  if (/cannot be (built|tested|arranged|set up|checked)|trigger is not testable|Given (does|has|sets) no|no Given|cannot both hold|cannot set up/i.test(t)) return 'build';
  if (f.class === 'C3' || /\brace|concurren|crash|killed|interrupt|at the same time|between the check/i.test(t)) return 'concurrency';
  if (/contradict|conflicts? with|cannot both|disagree|but S\d+|still (says|requires|reads|gives|lists|names|pins|describes|uses)|two readings|inconsisten|differ/i.test(t)) return /still (says|reads|lists|describes)|wording|reword|use one name|term/i.test(t) ? 'stale' : 'contradiction';
  if (f.class === 'C9' || /wording|reword|use one (name|term)|term /i.test(t)) return 'stale';
  if (/no scenario|no test|not covered|nothing (shows|pins|checks)|not shown|does not say|no rule says|undefined|nothing says|never says|not stated|missing|unstated|not defined|lifecycle|no rule|is not/i.test(t)) return 'unspecified';
  return 'other';
}

export interface Classified { ticket: string; role: string; round: number; blocking: boolean; type: string; text: string; cites: string[] }

export function classify(tickets: readonly Ticket[]): { rows: Classified[]; rounds: { ticket: string; role: string; round: number; blocking: string[] }[]; proposals: string[] } {
  const done = tickets.filter((t) => t.type === 'proposal' && t.status === 'done' && t.history.length > 0).sort((a, b) => (a.history[0]?.at ?? '') < (b.history[0]?.at ?? '') ? -1 : 1).slice(-60);
  const rows: Classified[] = [];
  const rounds: { ticket: string; role: string; round: number; blocking: string[] }[] = [];
  for (const t of done) {
    const n: Record<string, number> = {};
    for (const h of t.history) {
      if ((h.role !== 'spec-review' && h.role !== 'reviewer') || h.verdict !== 'changes') continue;
      n[h.role] = (n[h.role] ?? 0) + 1;
      const kinds: string[] = [];
      for (const f of h.findings ?? []) {
        const blocking = !nonBlocking(f.text);
        const type = typeOf(h.role, f);
        rows.push({ ticket: t.id, role: h.role, round: n[h.role] ?? 0, blocking, type, text: f.text, cites: f.cites });
        if (blocking) kinds.push(type);
      }
      rounds.push({ ticket: t.id, role: h.role, round: n[h.role] ?? 0, blocking: kinds });
    }
  }
  return { rows, rounds, proposals: done.map((t) => t.id) };
}

if (process.argv[1]?.endsWith('classify.ts')) {
  const file = process.argv[2];
  if (!file) throw new Error('usage: tsx models/rounds/classify.ts <tickets.json>');
  const { rows, rounds, proposals } = classify(JSON.parse(readFileSync(file, 'utf8')) as Ticket[]);
  console.log(`proposals ${proposals.length} (${proposals[0]}..${proposals.at(-1)}); findings ${rows.length}, blocking ${rows.filter((r) => r.blocking).length}; changes rounds ${rounds.length}`);
  const table = TYPES.map((ty) => {
    const mine = rows.filter((r) => r.type === ty.id);
    const inRounds = rounds.filter((r) => r.blocking.includes(ty.id));
    return { ty, spec: mine.filter((r) => r.blocking && r.role === 'spec-review').length, rev: mine.filter((r) => r.blocking && r.role === 'reviewer').length, fu: mine.filter((r) => !r.blocking).length, rounds: inRounds.length, sole: rounds.filter((r) => r.blocking.length > 0 && r.blocking.every((k) => k === ty.id)).length };
  }).sort((a, b) => b.spec + b.rev - (a.spec + a.rev));
  console.log('| type | checkable | spec-review | reviewer | follow-ups | rounds with it | rounds with only it |');
  for (const r of table) console.log(`| ${r.ty.name} | ${r.ty.checkable} | ${r.spec} | ${r.rev} | ${r.fu} | ${r.rounds} | ${r.sole} |`);
  const mixed = (ids: string[]) => rounds.filter((r) => r.blocking.length > 0 && r.blocking.every((k) => ids.includes(k))).length;
  console.log(`rounds whose blocking findings are all ledger or c1: ${mixed(['ledger', 'c1'])}; rounds with exactly one blocking finding: ${rounds.filter((r) => r.blocking.length === 1).length}`);
  if (process.argv[3] === '--sample') {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (const r of [...rows].sort(() => rand() - 0.5).slice(0, 40)) console.log(`[${r.type}] ${r.ticket} ${r.role} ${r.blocking ? '' : 'FU '}${r.text.slice(0, 150).replace(/\n/g, ' ')}`);
  }
}
