---
id: PROP-251
type: proposal
title: The final code review runs only for risky changes, and spec-only changes skip the tester and implementer
status: absorbed
resolved_by: bd68ee4ac35848b2fa0a2a2e5a4778b0f068d0bb
stage: null
touches: [PIP-001, PIP-021]
violates: []
depends_on: []
changed: []
questions: []
---
Decisions D3 and D8 of spec.worktrees/_research/target-process.md (2026-12-17). Measured that day: the final reviewer approved 94% of tickets in its first round (median 14 min). With an independent tester writing tests from the spec and a full suite before merge, it mostly repeats what the structure already guarantees. Four implementer stages spent 3.6 h committing 'no code changes needed' for spec-only changes. (1) The reviewer stage runs only when the change is risky: it edits gate or pipeline code paths listed in config, it edits two or more features, or it edits an existing contract member or invariant; otherwise the ticket goes from implementer to merge. (2) A spec-only change, one that clarifies or completes the spec where the code already behaves that way, runs spec-writer and spec-review, then a tester only for scenarios without a test, and never an implementer. Build on the existing lanes (PIP-021) where possible, rather than adding a parallel mechanism. Keep spec review for every spec change.
