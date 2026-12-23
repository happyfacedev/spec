---
id: PROP-323
type: proposal
title: An unfinished ticket never holds a done ticket's merge
status: absorbed
absorbed_into: PROP-311
stage: null
touches: [PIP-027/R1, TKT-011/R9]
violates: []
depends_on: []
changed: []
questions: []
---
What really happened in the Clustr case, replayed from its logs and branches with the same CLI (2026-12-23). The two refusals were 20 minutes apart, not at once:

- 13:53, PROP-003 was at its spec-review. `spec merge PROP-007` refused: "merge PROP-003 first: both change SES-002/R3".
- 14:13, the review had returned "changes" and PROP-003 was at its spec-writer. `spec next PROP-003` refused: "PROP-007 is done; merge ticket/PROP-007 first". From that moment PROP-007 could merge (PIP-027/R1, PIP-027/S20), and it did.

So there is no simultaneous deadlock to fix, but each ticket in turn was told to wait for the other. The finished one sat for 20 minutes behind a ticket that then had to wait for it anyway.

Wanted, as this ticket already says (Alex approved the fix on 2026-12-23): an earlier-started ticket holds a done ticket's merge only when that earlier ticket is itself done and could merge now. An open, blocked or running earlier ticket never holds it; its next file-changing stage already waits for the done ticket (PIP-002/R2) and its next sync brings that work in. Between two done tickets the order stays as it is: first started, first merged, unless the earlier one is itself waiting.

This should mostly delete: with no unfinished predecessor to judge, merge order no longer needs to evaluate a stage's admission (`readStageAdmission` and what only it uses in `src/cli/tickets.ts`, `Admission` in `src/core/merge-order.ts`), and scenarios that only show that evaluation can be retired or cut down. Keep a "Merge order" note in `spec plan` only where it still tells the reader something the after entries do not. Keep the refusals for missing evidence that a decision still needs.

The `released` set in `models/workspace/concurrency.qnt` can express this without editing the body of `inv_progressMergeOrder`. If any invariant, witness or gate run must be weakened, stop and report a blocker: only Alex can approve that.
