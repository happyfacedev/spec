---
id: PROP-137
type: proposal
title: spec merge tests the merged result before the base branch moves, and says what it is doing while it runs
status: done
stage: null
touches: [WSP-006, WSP-007, WSP-010, INS-001]
violates: []
depends_on: []
changed: [ADR-002, CLI-001/S1, INS-015/S16, INS-016/S12, INV-002, INV-024, WSP-006, WSP-006/R1, WSP-006/R7, WSP-006/S4, WSP-006/S9, WSP-006/S16, WSP-006/S18, WSP-006/S25, WSP-006/S26, WSP-006/S27, WSP-006/S28, WSP-006/S29, WSP-007, WSP-007/R4, WSP-007/S23, WSP-007/S26, WSP-007/S27, WSP-009, WSP-009/R3, WSP-009/S2, WSP-010, WSP-010/R1, WSP-010/R2, WSP-010/R6, WSP-010/S1, WSP-010/S5, WSP-010/S6, WSP-011, WSP-011/R1, WSP-011/R2, WSP-011/R3, WSP-011/R4, WSP-011/R5, WSP-011/R6, WSP-011/R7, WSP-011/S1, WSP-011/S2, WSP-011/S3, WSP-011/S4, WSP-011/S5, WSP-011/S6, WSP-011/S7, WSP-011/S8, WSP-011/S9, WSP-011/S10, WSP-011/S11, WSP-011/S12, WSP-011/S13, WSP-011/S14, WSP-011/S15, WSP-011/S16, WSP-011/S17, WSP-011/S18, WSP-011/S19, WSP-011/S20, WSP-011/S21, WSP-011/S22, format.Config, format.Config.checkCommands, format.Config.worktreeSetup, workspace.BaseBranchDirty, workspace.GeneratedRebuildFails, workspace.Merge, workspace.MergeBaseMoved, workspace.MergeConflict, workspace.MergeLockTimeout, workspace.MergeStatus, workspace.MergedCheckFails, workspace.MergedLintFails, workspace.MergedSpecDoesNotBuild, workspace.MergedTestsFail, workspace.NotOnBaseBranch, workspace.PublishRefused]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-137 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decisions: (1) PublishRefused prints the reset command only when the found base tip IS the candidate; in any other state it prints the found tip and the read-only 'git -C <checkout> log --oneline <old tip>..<found tip>', never a reset (R3, S20, contract). (2) The gap between the HEAD recheck and git merge --ff-only is an accepted window; say so. (3) spec runs these Git calls with LC_ALL=C so refusal classification and named paths do not depend on locale. (4) A leftover .git/index.lock at preflight refuses with workspace.PublishRefused naming the lock file and saying to remove it once no Git process runs. (5) S22 is checked at the classification level (state set up directly), not by stopping Git mid-call. (6) MergeLockTimeout says 'held the lock for at least <wait>'. (7) The rebuilt generated output goes into the SAME two-parent merge commit (first parent base tip, second ticket tip), which carries the spec-owned commit token exactly as today's merge commit does; S19 checks both parents. (8) Every merge that holds the lock runs the leftover check; a kept worktree whose name collides refuses with workspace.PublishRefused naming it. Nothing else."
    raised_by: overseer
  - id: Q2
    kind: blocker
    text: 'The detached candidate lacks an installed but untracked pinned CLI, so the shared hook skips index enforcement and merge publishes a governed symlink leaving the project, even in the unreadable-index case. Its changes are kept in git stash "PROP-137 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [INS-016/S12, INS-016/R14, WSP-011/R2, INV-011]
    answer: "Agreed, it is a code regression. Tester: report DONE with your fixture fixes (they come back from your stash); the two enforcement tests (tests/cli/enforcement-suite.ts:3309 and :3699) fail on the implementer's code, so the record will route the ticket to the implementer (PIP-001/R8), who must make the candidate checkout enforce exactly as the base checkout does: an installed but untracked pinned CLI must be available in the temporary candidate worktree, or enforcement for the candidate commit must run from the base checkout's CLI; INS-016/S12 and R14 must hold for the candidate commit."
    raised_by: tester
---
Field report from running the astro project through spec (notes items 19b, 9c, 25). The owner is away; decisions are written here.

1. spec created a merge commit on main, ran the post-merge tests (over ten minutes), and then undid it. Another ticket synced with main during that window and now carries the undone merge. What I want: merge builds the merge commit without moving the base branch (on a temporary ref, checked out in a temporary worktree), runs lint, check commands and tests there, and moves the base branch to that commit only after everything passed and only if the base branch has not moved meanwhile. If the base moved, merge is retried once on the new base; if it moved again, merge is refused with "<base> moved while testing; run spec merge <ID> again". A refused merge never changes the base branch, so nothing has to be undone. The temporary ref and worktree are always removed.

2. A second merge waits silently on the merge lock for up to 30 minutes. What I want: while a merge waits for the lock it prints every minute which ticket holds it and for how long; while a merge runs its gate it prints each step as it starts ("lint", "check: <command>", "tests") with elapsed time. `spec merge --status` prints whether a merge is running, for which ticket, which step and since when, and exits 0.

3. `spec merge` removes the ticket's worktree; a caller whose working directory is inside it breaks with `spawn ENOENT` on every later command. What I want: when the caller's working directory is inside the removed worktree, merge ends with "your working directory <path> was removed; cd <project root>".

Must still hold: what merge accepts and refuses (WSP-007) is unchanged; one merge at a time per repository; verify-history accepts the merge commits as today (same parents, same trailers). WSP-006 is at 246 of 250 lines: put the new scenarios in a new workspace feature.
