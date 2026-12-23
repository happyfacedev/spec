---
id: PROP-311
type: proposal
title: Two tickets that touch one unit never wait on each other at once
status: open
stage: null
touches: [PIP-031, PIP-027/R1, TKT-011/R9]
violates: []
depends_on: []
changed: [PIP-027, PIP-027/R1, PIP-027/R3, PIP-027/S6, PIP-027/S8, PIP-027/S10, PIP-027/S14, PIP-027/S17, PIP-027/S18, PIP-027/S20, PIP-027/S21, PIP-027/S22, PIP-027/S23, PIP-027/S24, PIP-027/S25, PIP-027/S26, PIP-031/S16, TKT-011/R8, TKT-011/R9, TKT-011/S17, WSP-007/S28, WSP-011/S24, tickets.PlanResult.mergeNotes]
questions: []
---
Seen on Clustr (spec 466e75b): PROP-003 (open, back at its spec-writer after review) and PROP-007 (done, reviewed) both change SES-002/R3. `spec merge PROP-007` refused with 'merge PROP-003 first: both change SES-002/R3', while `spec next PROP-003` refused with 'PROP-007 is done; merge ticket/PROP-007 first'. Neither could move until PROP-003's state changed. A done ticket should be mergeable when the other overlapping ticket is not done (or the open one should not wait on it); the two orderings must agree so the pair cannot deadlock.

From PROP-323: An unfinished ticket never holds a done ticket's merge

What really happened in the Clustr case, replayed from its logs and branches with the same CLI (2026-12-23). The two refusals were 20 minutes apart, not at once:

- 13:53, PROP-003 was at its spec-review. `spec merge PROP-007` refused: "merge PROP-003 first: both change SES-002/R3".
- 14:13, the review had returned "changes" and PROP-003 was at its spec-writer. `spec next PROP-003` refused: "PROP-007 is done; merge ticket/PROP-007 first". From that moment PROP-007 could merge (PIP-027/R1, PIP-027/S20), and it did.

So there is no simultaneous deadlock to fix, but each ticket in turn was told to wait for the other. The finished one sat for 20 minutes behind a ticket that then had to wait for it anyway.

Wanted, as this ticket already says (Alex approved the fix on 2026-12-23): an earlier-started ticket holds a done ticket's merge only when that earlier ticket is itself done and could merge now. An open, blocked or running earlier ticket never holds it; its next file-changing stage already waits for the done ticket (PIP-002/R2) and its next sync brings that work in. Between two done tickets the order stays as it is: first started, first merged, unless the earlier one is itself waiting.

This should mostly delete: with no unfinished predecessor to judge, merge order no longer needs to evaluate a stage's admission (`readStageAdmission` and what only it uses in `src/cli/tickets.ts`, `Admission` in `src/core/merge-order.ts`), and scenarios that only show that evaluation can be retired or cut down. Keep a "Merge order" note in `spec plan` only where it still tells the reader something the after entries do not. Keep the refusals for missing evidence that a decision still needs.

The `released` set in `models/workspace/concurrency.qnt` can express this without editing the body of `inv_progressMergeOrder`. If any invariant, witness or gate run must be weakened, stop and report a blocker: only Alex can approve that.
