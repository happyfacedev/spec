---
id: PROP-186
type: proposal
title: Writers may change re-verify scenarios the ticket contradicts, and invariant wording edits do not serialize citers
status: open
stage: null
touches: [PIP-031, PIP-012, PIP-007]
violates: []
depends_on: []
changed: [PIP-002/R2, PIP-002/S34, PIP-004/R3, PIP-004/S10, PIP-004/S13, PIP-004/S19, PIP-007/R6, PIP-007/R12, PIP-007/R13, PIP-007/S15, PIP-007/S29, PIP-008/R10, PIP-008/S23, PIP-012/R9, PIP-012/R11, PIP-012/S13, PIP-012/S20, PIP-012/S21, PIP-027, PIP-027/R1, PIP-027/R2, PIP-027/S18, PIP-027/S19, PIP-031/R4, PIP-031/S14, PIP-031/S15, PIP-031/S16, PIP-039, PIP-039/R1, PIP-039/S1, PIP-039/S2, TKT-011/R2, TKT-011/R5, TKT-011/S22, pipeline.Report, pipeline.Report.findings, pipeline.StageRecord, pipeline.StageRecord.findings]
questions: []
---
Field findings from running spec on itself, 2026-12-06. The owner is away; decisions are written here.

1. PROP-149 widened INV-022's wording (Git also decides whether a rebase, cherry-pick, revert or am is stopped); PROP-170 edited it too. Both then waited for PROP-132, an unrelated ticket, only because INS-020/S27 cites INV-022. What I want: an invariant is compared per sentence, like a contract member (PIP-031): a ticket reaches the citers of an invariant only when it edits or removes a sentence of it, not when it adds a sentence; plan names the sentence.
2. PROP-170's writer blocked because the brief forbids changing flagged re-verify scenarios, while the ticket exists to remove the behaviour those scenarios pin (the numbering refusals). One question and answer later it could proceed. What I want: a writer may change a re-verify scenario when the ticket body explicitly asks to remove or change that behaviour; it lists the scenario under changed with a one-line reason in the checklist, and spec-review judges it. The brief says so.
3. A latent bug surfaced only because a tester had to name a test for every scenario of a changed feature (LNT-004/S5 reported the wrong line). Keep this; but when the unchanged scenario's test fails, the tester report says so in a finding so the reviewer sees it was not in the ticket's intent.

Must still hold: an edit that changes an invariant's meaning still reaches every citer; re-verify scenarios the ticket does not ask to change stay frozen.

From PROP-198: A ticket whose spec stages have started is not held by reach for its next spec stage

Addendum to PROP-186 (2026-12-07). PROP-148 got a spec-review changes verdict. Its spec-writer round 2 then had to wait for PROP-180, a ticket started later, only because PROP-180 reaches a contract member that PROP-148's new feature calls (pipeline.ReviewFinding.spec ← CheckReport). The owner is away; decisions are written here.

What I want: a ticket whose spec stages have already started is not held by reach for its next spec stage. Only a direct edit of the same unit, or a new-number collision, holds it.

Must still hold: an edit that changes an invariant's meaning still reaches every citer for tickets that have not started.
