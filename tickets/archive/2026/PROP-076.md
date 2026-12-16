---
id: PROP-076
type: proposal
title: An implementer's test-side blocker goes to the tester with the implementer's code kept in place
status: done
stage: null
touches: [PIP-002, PIP-007]
violates: []
depends_on: [PROP-060]
changed: [INV-003, PIP-001/R2, PIP-001/R8, PIP-001/S25, PIP-004/R9, PIP-004/S23, PIP-008/R2, PIP-008/R9, PIP-008/R13, PIP-008/R14, PIP-008/R15, PIP-008/S28, PIP-008/S29, PIP-008/S30, PIP-008/S31, PIP-012/R14, PIP-012/S2, PIP-012/S27, PIP-019/R1, PIP-019/R4, PIP-019/S4, PIP-019/S5, pipeline.Blocker, pipeline.Blocker.tests, pipeline.StageRecord, pipeline.StageRecord.blockers, pipeline.StageRecord.mutations, pipeline.StageRecord.passed]
questions:
  - id: Q1
    kind: blocker
    text: syncing ticket/PROP-076 with main conflicts in spec/modules/pipeline/features/PIP-012-brief-a-role-on-a-ticket.md; a person must merge
    default: null
    cites: []
    answer: "Merged main by hand: kept PROP-078's PIP-012 S24-S26/R13 and this ticket's S27/R14."
    raised_by: spec-review
---
Measured on this repo (SELF-HOSTING P39, P42): of the 10 tickets merged on 2026-10-31, the clean ones took 4 stages and the churned ones 7-10. The main cause, in 5 of 6 churned tickets (PROP-062, 064, 065, 066, 060), was the same loop. The implementer finishes the code, and existing or new tests turn out wrong for the changed behaviour: old tests that encode the old flow pass on the old code, so the tester could not see them fail. The implementer may not edit tests, so it blocks. Advance stashes its code, and the person must answer with `--back tester`, or the ticket goes back to the implementer for nothing. The tester then works without the code it is fixing tests for, and restoring the stash later conflicts on generated files. Change: an implementer blocker can carry `tests: true`, the same mark review findings use. When every blocker of a blocked implementer report is marked tests, advance commits the implementer's work on the ticket branch instead of stashing it. The ticket goes straight to a tester stage without a question, and the blockers go into the tester's brief. That tester runs against the real code and fixes only tests. When its tests pass, the ticket goes to the reviewer; when they fail, it goes to the implementer. The implementer prompt says to mark a blocker tests when the fix is only in tests.
