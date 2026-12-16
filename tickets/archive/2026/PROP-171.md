---
id: PROP-171
type: proposal
title: A done ticket is held behind an earlier ticket only when both branches edit the same unit
status: absorbed
absorbed_into: PROP-178
stage: null
touches: [PIP-027, WSP-007, TKT-011]
violates: []
depends_on: [PROP-144]
changed: []
questions: []
---
Seen on this repository, 2026-12-05. spec plan listed PROP-140 (next spec-writer), TASK-010 and TASK-011 (next implementer) under 'Start now, in parallel', and all three started. TASK-011 changed only tests/cli/test-runs.test.ts and was reviewed and approved within the hour. Then `spec merge TASK-011` refused with 'merge PROP-140 first', because PROP-140's spec-writer since recorded changes to PIP-009 and PIP-027/R1 orders merges by first-stage start. PROP-140 is still in spec stages, waiting on another ticket, so a finished, test-only task is held for hours behind a spec that has not reached code. TASK-010 will be held the same way. The plan's 'in parallel' became a serial merge order with no warning. The owner is away; decisions are written here.

What I want: the merge-order hold of PIP-027/R1 applies only when the two branches' edited units intersect: the numbered spec units each branch's spec diff edits (as PROP-144 defines them), and the code and test files each branch changes. Reach alone, or an overlap that ends in disjoint edits, never holds a done ticket. A held done ticket's wait names the unit or file both edit. spec plan shows the hold under the earlier ticket as soon as the edits intersect, not only at merge.

Must still hold: two branches that edit the same unit still merge in first-stage order, and a missing first-start evidence still refuses as PIP-027/S8 says. A merge that lets the later ticket go first leaves the earlier one to sync as any branch does.
