---
id: PROP-185
type: proposal
title: Dependencies follow absorbed tickets, closes do not wait for merges, and a ticket can be withdrawn
status: absorbed
resolved_by: ADR-085
stage: null
touches: [TKT-012, TKT-011, TKT-005]
violates: []
depends_on: []
changed: []
questions: []
---
Field findings from running spec on itself, 2026-12-06 (companion to PROP-180). The owner is away; decisions are written here.

1. PROP-171 depended on PROP-144, which was absorbed into PROP-173, which merged. The dependency never resolved, `spec plan` said 'depend on PROP-173 instead' with no command to do it, and depends_on cannot be edited on main. `ticket combine PROP-178 PROP-171` then copied the stale dependency into PROP-178. What I want: a dependency on an absorbed ticket follows its absorber (and is satisfied when the absorber merged); combine drops dependencies already satisfied; every plan fix hint names a real command.
2. `spec ticket close` refuses with 'a merge is running; run the close again when it ends' even when the merge is another ticket's. What I want: a close waits only for a merge of the ticket it closes (or of its replacement); otherwise it proceeds under the ticket-file lock.
3. BUG-007 was already fixed by another commit, could not be closed (it absorbed BUG-006), could not be combined (blocked, has a worktree, other type), and its started branch held a done proposal's merge ('merge BUG-007 first'). A person removed its worktree and branch by hand. What I want: `spec ticket withdraw <ID>` for a ticket whose branch changes only its ticket file: it removes the worktree and branch, keeps the branch tip under refs/spec/withdrawn/<ID>, and returns the ticket to open with no stage; it refuses (naming the paths) when the branch changes anything else.

Must still hold: closing never loses work; withdraw never deletes a commit that changes code, tests or spec.
