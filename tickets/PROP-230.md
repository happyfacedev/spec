---
id: PROP-230
type: proposal
title: A merge takes the next test turn ahead of stage runs, and waiting runs are served in the order they asked
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: [INV-016, PIP-009, PIP-009/R3, PIP-009/R4, PIP-009/R6, PIP-009/S19, PIP-009/S25, PIP-039, PIP-039/R1, PIP-039/R2, PIP-039/S1, PIP-039/S2, PIP-039/S3, PIP-039/S4, PIP-039/S5, PIP-039/S6, PIP-039/S7, PIP-039/S8, PIP-039/S9, PIP-039/S10, PIP-039/S11, PIP-039/S12, WSP-011, WSP-011/R2, WSP-011/S23, pipeline.RunTests, pipeline.TestRunTurn, pipeline.TestRunTurn.acquisitionId, pipeline.TestRunTurn.command, pipeline.TestRunTurn.location, pipeline.TestRunTurn.maxTestRuns, pipeline.TestRunTurn.pid, pipeline.TestRunTurn.requestId, pipeline.TestRunTurn.requestedAt, pipeline.TestRunTurn.startedAt]
questions:
  - id: Q1
    kind: blocker
    text: 'The pinned proof checker scans every merge-base test file and rejects the changed passing PIP-009/S19 proof as unverifiable when any file contains a regex literal it cannot compare. The merge base contains such literals. The required spec-writer claim cannot be verified from this tester stage. Its changes are kept in git stash "PROP-230 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [PIP-033/R1, PIP-006/R10, PIP-009/S19]
    answer: "Fixed on main by PROP-241 (merged 05dcdefb): the proof scanner now reads regex literals and only an uncertain file that could hold the proof test blocks a claim. The stage start syncs the branch with main, which brings the fixed bundle; then claim the documented scenario again."
    raised_by: tester
  - id: Q2
    kind: blocker
    text: 'The PIP-009/S19 test passes. The proof checker scans fixtures/pinned-cli/spec-0ca7c31c.cjs.gz as test source and cannot decode it, so it cannot verify that the passing test changed on the branch. PROP-248 fixes the source-file selection. Its changes are kept in git stash "PROP-230 tester: blocked"; the next tester stage gets them back.'
    default: null
    cites: [PIP-033/R1, PIP-009/S19]
    answer: "Fixed on main by PROP-248 (merged 5c9a3fc5): the proof comparison now reads only files with a listed test-source extension, so fixtures/pinned-cli/spec-0ca7c31c.cjs.gz no longer blocks a documents claim. The stage start syncs the branch with main; claim the documented scenarios again."
    raised_by: tester
  - id: Q3
    kind: blocker
    text: 'git stash "PROP-230 tester: blocked" does not apply to ticket/PROP-230: it conflicts in models/workspace/concurrency.gate.json. It also holds new files that only git stash show --include-untracked lists: tests/cli/ordered-turn-command.mjs, tests/cli/ordered-turn-fixture.ts, tests/cli/ordered-turn-preload.mjs, tests/cli/ordered-turns.test.ts. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: "Resolved by hand: the conflict in models/workspace/concurrency.gate.json was two witness appends (main's PROP-145 witnesses and this stage's w_secondMergeGatesOnNewBase); kept main's file and appended the stage's witness. The stash 'PROP-230 tester: blocked' was rebuilt on the synced branch with all 11 files (including the four new test files) and the old one dropped, so the next start restores it cleanly."
    raised_by: tester
  - id: Q4
    kind: blocker
    text: "The pinned CLI at c91e3647 rejects acquisitionId as an unknown field and reaps the current CLI's held record even while its owner is alive. Which compatibility or rollout rule should preserve shared capacity when current holders publish the required field? Its changes are kept in git stash \"PROP-230 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-009/R3, PIP-039/R1, PIP-039/S11, pipeline.TestRunTurn.acquisitionId]
    answer: "Owner decision (compatibility, not rollout): a held turn record must stay valid and unreaped for any CLI that predates PIP-039, because ticket worktrees keep older pins until they sync. So the held record keeps exactly the shape c91e3647 accepts, and pipeline.TestRunTurn.acquisitionId moves out of the record into a sibling file written with it and removed with it (or an equivalent carrier an old CLI ignores). An ordering-aware run that finds no sibling treats the turn as a pre-PIP-039 holder (already allowed by the contract). Spec-writer: amend the acquisitionId contract and PIP-039/R1-R2 accordingly, and add a scenario where a pre-PIP-039 CLI meets a current holder's turn and neither rejects nor reaps it while the holder lives. Then tester and implementer continue from the kept stash."
    raised_by: implementer
---
Measured on 2026-12-16: with maxTestRuns 1 and 8 tickets in flight, `spec merge` waited up to 6,727 s for a test turn while stage runs took it ahead of it (it has no place in line), and two merges gave up. A merge is the only step that delivers work, so it is the constraint to protect (theory of constraints; Google TAP and Uber SubmitQueue give the integration run priority). Want: (1) a waiting `spec merge` gets the next free turn before any waiting stage run; (2) among runs of the same kind, the one that asked first goes first, and a waiter that dies loses its place. This takes over part (2) of PROP-222 (order of waiting runs); PROP-222 part (1) (a run whose turn is freed before it starts) stays with it. Keep the turn limits, nested runs and stale-record reaping as they are, and keep the turns model (models/workspace/turns.qnt) in step: it should get a witness that a waiting merge runs next.

From PROP-222: Say what a run does when its turn is freed before it starts, and in what order waiting runs get a turn

Two behaviours of the test-run turns are not specified. (1) T1 in models/FINDINGS.md (turns.qnt): R3 says removing a record frees its turn, but not what the run that wrote it does when that happens after it took the turn and before its command starts; today it starts anyway, so with the folder removed by a person at that moment a second run can also start and two run with maxTestRuns 1. (2) Order: a run that waits keeps no place, so whichever waiter polls first after a turn frees takes it. On 2026-12-16 a `spec merge` waited over 30 minutes while tester stages on other tickets kept taking the single turn, and was stopped without running. Decide both: for (1) whether a run re-checks that its record still exists before starting its command, and for (2) whether waiting runs are served in the order they asked (and how a crashed waiter's place is dropped), then specify it so the model can check it.
