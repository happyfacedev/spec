// PIP-038 on the real spec stages it was mined from (models/ROUNDS.md; regenerate with models/rounds/measure.ts --fixtures).
// Each refused example is a spec-writer stage whose spec review then wrote a finding of the same kind; the approved sample is
// the first 20 stages a spec review approved, in ticket order. The check refuses the examples and none of the sample.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ledgerProblem, neighbourProblem, unbackedChanges } from '../../src/core/stage-claims';

interface Stage { ticket: string; round: number; verdict: string; changed: string[]; edited: string[]; existing: string[]; c1: string | null; reached: string[]; findings: string[] }
const fixture = JSON.parse(readFileSync(new URL('./../fixtures/rounds/historical.json', import.meta.url), 'utf8')) as { examples: Stage[]; approvedSample: Stage[] };
const index = (s: Stage) => ({ byId: new Map(s.existing.map((id) => [id, {}])) }) as unknown as Parameters<typeof unbackedChanges>[2];
const problems = (s: Stage) => [...ledgerProblem(unbackedChanges(s.changed, s.edited, index(s))), ...neighbourProblem(s.c1 ?? undefined, s.reached)];

describe('PIP-038 against the stages it was mined from', () => {
  it('PIP-038/R1 refuses the historical stages whose spec review found a changed list that the branch contradicts', () => {
    const ledger = fixture.examples.filter((s) => s.findings.some((f) => /changed|touches/i.test(f)));
    expect(ledger.map((s) => `${s.ticket}r${s.round}`)).toEqual(expect.arrayContaining(['PROP-115r1', 'PROP-139r1', 'PROP-139r2']));
    for (const s of ledger) expect(ledgerProblem(unbackedChanges(s.changed, s.edited, index(s))), `${s.ticket} round ${s.round}`).not.toEqual([]);
  });

  it('PIP-038/R2 refuses the historical stage that answered C1 na while spec impact reached features', () => {
    const c1 = fixture.examples.find((s) => s.ticket === 'PROP-119' && s.round === 1);
    expect(c1?.c1).toBe('na');
    expect(neighbourProblem(c1?.c1 ?? undefined, c1?.reached ?? [])).toEqual([expect.stringMatching(/^checklist C1 is na, but spec impact reaches \d+ features? \(/)]);
  });

  it('PIP-038/R3 refuses none of the first 20 stages a spec review approved', () => {
    expect(fixture.approvedSample).toHaveLength(20);
    for (const s of fixture.approvedSample) expect(s.verdict).toBe('approve');
    expect(fixture.approvedSample.flatMap((s) => problems(s).map((p) => `${s.ticket}r${s.round}: ${p}`))).toEqual([]);
  });
});
