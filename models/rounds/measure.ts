// Runs PIP-038's two checks over the replayed spec-writer stages of the last 60 proposals and prints what they catch of
// the findings the spec review wrote, and what they would have refused of the stages it approved.
// `tsx models/rounds/measure.ts <tickets.json> [--fixtures <file>]`: tickets.json is the parsed ticket histories (see models/ROUNDS.md, Method).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { classifyId } from '../../src/core/ids';
import { ledgerProblem, neighbourProblem, reachedFeatures, unbackedChanges } from '../../src/core/stage-claims';
import { type WriterStage, reportChangedOf, writerStages } from './replay';

interface Ticket { id: string; type: string; status: string; history: { role: string; result: string; verdict: string | null; at: string; findings?: { cites: string[]; text: string; class?: string }[] }[] }

const repo = resolve(import.meta.dirname, '../..');
const [file, flag, out] = process.argv.slice(2);
if (!file) throw new Error('usage: tsx models/rounds/measure.ts <tickets.json> [--fixtures <file>]');
const all = JSON.parse(readFileSync(file, 'utf8')) as Ticket[];
const proposals = all.filter((t) => t.type === 'proposal' && t.status === 'done' && t.history.length > 0).sort((a, b) => (a.history[0]?.at ?? '') < (b.history[0]?.at ?? '') ? -1 : 1).slice(-60);

const LEDGER_FINDING = /(changed|touches)[: ].{0,80}(names|lists)|ticket's changed|changed list|list is wrong/i;
const C1_FINDING = /\bC1 (answer|is)|re-verify|spec impact|neighbour list|Missed neighbours/i;
const blocking = (s: WriterStage) => s.findings.filter((f) => !/^\s*(Follow-up|approved:)/i.test(f.text));

interface Row { stage: WriterStage; changed: string[]; edited: string[]; unbacked: string[]; c1: string | undefined; reached: string[]; ledgerHit: boolean; c1Hit: boolean }
const rows: Row[] = [];
for (const t of proposals) {
  for (const stage of writerStages(repo, t.id, t.history)) {
    const changed = reportChangedOf(repo, stage);
    const edited = [...stage.delta.added, ...stage.delta.changed, ...stage.delta.reworded, ...stage.delta.removed];
    const unbacked = unbackedChanges(changed, edited, stage.index);
    const c1 = stage.checklist.find((c) => c.item === 'C1')?.outcome;
    const before = { ...stage.ticket, data: { ...stage.ticket.data, changed: stage.ticket.data.changed.filter((id) => !changed.includes(id)) } };
    const reached = reachedFeatures(stage.spec, stage.index, before, edited);
    rows.push({ stage, changed, edited, unbacked, c1, reached, ledgerHit: ledgerProblem(unbacked).length > 0, c1Hit: neighbourProblem(c1, reached).length > 0 });
  }
}
const judged = rows.filter((r) => r.stage.verdict !== null);
const approved = judged.filter((r) => r.stage.verdict === 'approve');
const clean = approved.filter((r) => r.stage.round === 1);
const rejected = judged.filter((r) => r.stage.verdict === 'changes');
const pct = (n: number, d: number) => `${n}/${d} = ${d === 0 ? 0 : Math.round((1000 * n) / d) / 10}%`;
console.log(`replayed spec-writer stages: ${rows.length}, judged by a spec review: ${judged.length} (approved ${approved.length}, changes ${rejected.length})`);
for (const [name, hit, finding] of [['ledger', (r: Row) => r.ledgerHit, (r: Row) => blocking(r.stage).some((f) => LEDGER_FINDING.test(f.text))], ['neighbours', (r: Row) => r.c1Hit, (r: Row) => blocking(r.stage).some((f) => C1_FINDING.test(f.text))]] as const) {
  console.log(`\n${name}: refuses ${pct(approved.filter(hit).length, approved.length)} of approved stages, ${pct(clean.filter(hit).length, clean.length)} of first-round approvals, ${pct(rejected.filter(hit).length, rejected.length)} of stages sent back`);
  const targeted = judged.filter(finding);
  console.log(`${name}: stages with a matching blocking finding ${targeted.length}, refused ${targeted.filter(hit).length}: ${targeted.filter(hit).map((r) => `${r.stage.ticketId}r${r.stage.round}`).join(' ')}`);
  console.log(`${name}: refused though approved: ${approved.filter(hit).map((r) => `${r.stage.ticketId}r${r.stage.round}`).join(' ') || 'none'}`);
}
if (flag === '--fixtures' && out) {
  const slim = (r: Row, why: string) => ({
    ticket: r.stage.ticketId, round: r.stage.round, commit: r.stage.commit.slice(0, 10), verdict: r.stage.verdict, why,
    changed: r.changed, edited: r.edited.filter((id) => r.changed.some((c) => c === id || id.startsWith(`${c}/`) || id.startsWith(`${c}.`) || c.startsWith(`${id}.`))),
    existing: r.changed.filter((id) => r.stage.index.byId.has(id)),
    c1: r.c1 ?? null, reached: r.reached.filter((id) => classifyId(id) === 'feature'),
    findings: blocking(r.stage).filter((f) => LEDGER_FINDING.test(f.text) || C1_FINDING.test(f.text)).map((f) => f.text.slice(0, 220)),
  });
  const hits = judged.filter((r) => (r.ledgerHit && blocking(r.stage).some((f) => LEDGER_FINDING.test(f.text))) || (r.c1Hit && blocking(r.stage).some((f) => C1_FINDING.test(f.text))));
  const sample = approved.slice(0, 20);
  writeFileSync(out, `${JSON.stringify({ examples: hits.map((r) => slim(r, 'refused-example')), approvedSample: sample.map((r) => slim(r, 'approved-sample')) }, null, 1)}\n`);
  console.log(`\nfixtures: ${hits.length} refused examples, ${sample.length} approved sample -> ${out}`);
}
