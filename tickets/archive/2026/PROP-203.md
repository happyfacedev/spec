---
id: PROP-203
type: proposal
title: "Follow-ups from the sync-renumbering ticket: stated assumptions, unreadable comparisons, race leftovers and wording"
status: absorbed
absorbed_into: PROP-205
stage: null
touches: [PIP-035, PIP-031, CLI-009]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-up to PROP-170 (spec-review rounds 1-3 and reviewer rounds 1-2, 2026-12-07). The owner is away; decisions are written here.

1. State the implementer's enforced, fail-closed rules in the spec:
   - PIP-035/R2: the audit covers every tracked file the branch changed. Shared citations, non-regular or non-UTF-8 files, taken rename destinations and unverifiable staged patches refuse.
   - R3 and R5: the base check on both sides of the renumber commit, the generated-file order, and the start lock and compare-and-swap for a merge without a checkout.
   - PIP-031/R1 step 4: several merge bases give narrow scope only when their specs are equal.
2. An unreadable comparison (a side's committed spec does not parse, or the fork cannot be read) refuses with the sync-conflict path when a collision cannot be ruled out. Today it falls back to a plain merge, which lint then catches. State it in R1, with a scenario.
3. Race leftover: when the renumber commit lands on an intervening parent and does not verify, undo to that parent anyway, as the verified path does (src/cli/tickets.ts:625-629).
4. A bare scenario ID (for example 'S2') in prose outside the rewrite set is not attributed. State in R2 that prose outside the rewrite set is checked only for qualified IDs.
5. A tracked _generated/graph.json that cites a renumbered ID is rebuilt, not refused. The refusal text 'resolve the ambiguity' is used only for ambiguous IDs.
6. CLI-009 and cli.NextReason.paths: the sync-conflict paths include files with ambiguous references. Pin the ambiguous wait's commands and its diagnostic naming the ID.
7. The merge candidate's undo rule, and which refusal carries 'Could not undo the sync', for the moved-base case and the ambiguous case.

Must still hold: nothing the branch did not add is renumbered, and a refused sync leaves the branch at its pre-sync tip with its work kept.
