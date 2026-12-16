---
id: PROP-050
type: proposal
title: A merge that dies after its commit leaves no worktree or setup state behind
status: done
stage: null
touches: [WSP-006]
violates: []
depends_on: []
changed: [WSP-001, WSP-002, WSP-002/R3, WSP-002/S11, WSP-002/S12, WSP-003, WSP-003/R1, WSP-003/S9, WSP-007, WSP-007/R1, WSP-007/S1, WSP-007/S2, WSP-007/S3, WSP-007/S4, WSP-007/S5, WSP-007/S6, WSP-007/S7, WSP-007/S8, WSP-007/S9, WSP-007/S10, WSP-007/S11, WSP-007/S12, WSP-007/S13, WSP-007/S14, WSP-007/S15, workspace.AlreadyMerged, workspace.ListWorktrees, workspace.WorktreeBusy, workspace.WorktreeRow, workspace.WorktreeRow.merged]
questions:
  - id: Q1
    kind: blocker
    text: 'Both findings fixed in code; the tester adds regressions for an orphan .failed with no worktree and for list marking with an external ticket store. Its changes are kept in git stash "PROP-050 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - WSP-007/R1
      - WSP-003/R1
    answer: "Agreed: the tester adds the two regressions."
    raised_by: implementer
---
Candidate from PROP-049's review. `spec merge` commits the merge, then removes the ticket's worktree and setup state under the per-ticket lock. If the process dies between the commit and that cleanup (killed, crashed, machine off), the ticket is merged but its worktree, `.failed` marker and lock can stay behind, and nothing cleans them up later. Define what the next `spec merge`, `spec worktree list` or `spec worktree remove` does with a merged ticket's leftovers, and make the cleanup idempotent.
