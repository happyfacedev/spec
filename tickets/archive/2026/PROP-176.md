---
id: PROP-176
type: proposal
title: A scenario that turns out to describe existing behaviour can be marked documented without rerunning the spec stages
status: done
stage: null
touches: [PIP-006, PIP-003, PIP-014]
violates: []
depends_on: []
changed: [INV-004, PIP-001/R3, PIP-001/R5, PIP-001/R6, PIP-001/S36, PIP-006, PIP-006/R10, PIP-006/R11, PIP-006/S27, PIP-006/S28, PIP-006/S29, PIP-006/S30, PIP-006/S31, PIP-008/R11, PIP-008/S24, PIP-014/R4, PIP-014/R6, PIP-014/R7, PIP-014/S8, PIP-014/S11, PIP-014/S12, PIP-021/R8, PIP-021/S7, PIP-024/R2, PIP-024/R3, PIP-024/R5, PIP-024/S6, PIP-024/S10, PIP-024/S11, PIP-024/S15, PIP-026/R4, PIP-026/S5, PIP-029/S6, PIP-029/S11, PIP-032/R1, PIP-032/S4, PIP-033, PIP-033/R1, PIP-033/S1, PIP-033/S2, PIP-033/S3, pipeline.Report, pipeline.Report.documents, pipeline.StageRecord, pipeline.StageRecord.documents]
questions: []
---
Refiled from PROP-158 (2026-12-05) to break a merge-order hold: PROP-158 had started first and was idle waiting on PROP-173, so the done and approved TASK-013 (the fix that makes main's full suite green) could not merge before it. PROP-158's spec work, reviewed for two rounds, stays on ticket/PROP-158; the new writer starts from that diff (git diff main...ticket/PROP-158 -- spec/) and applies the open spec-review round-2 decisions.

Field report from astro (notes 57, 66), 2026-12-03 and 2026-12-04. The owner is away; decisions are written here.

The test-first check exempts only scenarios in the latest done spec-writer's `documents` list, and that list may hold only scenarios the branch ADDED. When a spec review narrows a ticket until a changed scenario describes what the code already does, or the writer forgets `documents`, the tester's green test is refused ("at least one must fail"), and the only sanctioned way back is a blocked tester report, an answer with `--back spec-writer`, a writer rerun and a new spec review: three extra stages for a one-field omission. Leads ended up hand-editing history.

What I want:
1. `documents` may also list scenarios the branch CHANGED (not only added); the writer's check accepts them on the same terms.
2. A tester's done report may list `documents` too, but only scenarios in the ticket's changed or added set, and only on a tester stage with no implementer stage in the history. Those scenarios are treated as documented for the test-first check exactly as the writer's are (their tests must pass now). The next reviewer's brief lists them under "Marked documented by the tester; confirm each describes behaviour the base already had", and a reviewer finding against one routes the ticket back to the spec-writer as a `spec: true` finding does.
3. The spec-review brief flags, for a ticket whose writer listed no documents, each changed scenario whose text differs from the base only in wording (no step's expected value changed), as a hint to check `documents`.

Must still hold: at least one test must still fail first when anything in scope is not documented; documented tests must pass and not be skipped (PIP-006/R10); `documents` listed by any other role is still refused.
