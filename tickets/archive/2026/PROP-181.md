---
id: PROP-181
type: proposal
title: Merge order holds a done ticket only behind an earlier ticket that edits the same unit and can progress now
status: done
stage: null
touches: [PIP-027, TKT-011, WSP-007]
violates: []
depends_on: [BUG-005]
changed: [INV-022, PIP-002/R2, PIP-002/S34, PIP-027, PIP-027/R1, PIP-027/R2, PIP-027/R3, PIP-027/S6, PIP-027/S10, PIP-027/S13, PIP-027/S19, PIP-027/S20, PIP-027/S21, PIP-027/S22, PIP-027/S23, PIP-027/S24, PIP-027/S25, PIP-027/S26, TKT-011/R1, TKT-011/R8, TKT-011/R9, TKT-011/S17, WSP-007/R5, WSP-007/S28, WSP-007/S29, WSP-011/S24, cli.Next, cli.Next.blockers, cli.NextBlocker, cli.NextBlocker.text, tickets.Plan, tickets.Plan.tickets, tickets.PlanEntry, tickets.PlanEntry.wave, tickets.PlanResult, tickets.PlanResult.later, tickets.PlanResult.mergeNotes]
questions:
  - id: Q1
    kind: blocker
    text: 'The finding requires an order or dependency refusal before any merge lock request. WSP-011/R8 describes authoritative checks under the lock, and both refusal paths currently request it. Its changes are kept in git stash "PROP-181 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [WSP-011/R8, WSP-011/S24, PIP-027/R1, WSP-007/R5]
    answer: "WSP-011/R8 keeps the authoritative order and dependency checks under the merge lock, so a refused merge may take the lock; the requirement is only that it skips the load wait and runs no tests. Narrow the WSP-011/S24 test to assert: no load wait notice, no test run, the order or dependency refusal text; and that an unheld ticket under the same load still waits. Do not assert that the merge lock is never requested."
    raised_by: tester
---
Refiled from PROP-178 (which absorbed PROP-171) on 2026-12-06, because `ticket combine` carried PROP-171's stale dependency on PROP-144 (absorbed into the merged PROP-173) into PROP-178, and a ticket's dependencies cannot be edited on main. The owner is away; decisions are written here.

Seen on this repository: (a) 2026-12-05, TASK-011 (test-only, approved) was held by 'merge PROP-140 first' while PROP-140 was still in spec stages waiting on another ticket. (b) 2026-12-06, PROP-127 (done, approved) was held by 'merge PROP-164 first' while PROP-164 was parked until the later PROP-176 merged. A plan that says 'in parallel' became a serial merge order with no warning.

What I want: the merge-order hold of PIP-027/R1 applies to a done ticket only when BOTH hold:
1. The two branches' edits intersect: the numbered spec units each branch's spec diff edits (as PIP-031 defines member-level overlap), or a code or test file both change. Reach alone, or an overlap that ends in disjoint edits, never holds a done ticket.
2. The earlier ticket can progress now: its next stage would be admitted by `spec next` and is not waiting on a later-started ticket (a start wait, a merge wait, or an unmerged dependency that started after the done one). BUG-005's exemption is the special case of this.
A held done ticket's wait names the unit or file both edit. `spec plan` shows the hold under the earlier ticket as soon as the edits intersect, and shows the reason when it does not hold ('PROP-164 waits on PROP-176; PROP-127 may merge first').

Must still hold: two branches that edit the same unit merge in first-stage order whenever both can progress; missing first-start evidence still refuses as PIP-027/S8 says; no cycle of waits; the later-merging ticket syncs with main as any branch does.
