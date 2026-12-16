---
id: PIP-027
title: Start a review during an overlap
module: pipeline
status: active
invariants: [INV-003, INV-017]
---
## Intent
An overlap preserves merge order and can hold back work that changes files, but it does not hold back a review. A further spec-writer stage waits only for direct overlaps, not for reach. The review judges the synced base plus its own ticket's change, not the overlapping ticket's unmerged work. After that work lands, the usual merge gate checks the combined result (WSP-011, INV-002).

## Behaviour
### S1: Either review starts on its own synced branch
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", and "PROP-201" started first, has "providers.ProviderId" in tickets.Ticket.changed from a recorded spec-writer stage, and is running another spec-writer stage in another worktree
And "PROP-202" has spec-review or reviewer next, its gate passes, a delegation model is available, and its branch lacks the tip of the base branch but can sync cleanly
When the session runs `spec ticket start <ID> <role>` through pipeline.StartStage or, from the same initial state, `spec next <ID>`
Then the requested review starts in the later ticket's worktree after its branch contains the base tip and its own recorded work, not the earlier proposal's unmerged work (PIP-002/R2, PIP-002/R6)
And a start through `spec next` returns cli.Next.action "delegate"; for reviewer, cli.Next.task shows the later ticket's branch diff (PIP-016/R1)
And the equivalent Claude Code stage request has the same allow response shape as the implementer request in INS-020/S1, but starts the review and supplies its task
And the earlier proposal's stage is still running, and the review itself changes no files (INV-003)
But if the review's branch cannot sync cleanly because a source change conflicts with the base, neither command starts it: the direct start refuses as in PIP-002/S25, and `spec next` returns cli.Next.reason.kind "sync-conflict" (PIP-002/R6, CLI-009/S8)

### S2: The wave admits the review, not its file-changing follow-up
Given the proposals in S1 both touch "providers.ProviderId", the running "PROP-201" still has its recorded change to that contract, and "PROP-202" is in the full lane with spec-review or reviewer next and no other wait
When the session runs `spec plan` through tickets.Plan and lists the wave with `spec next`
Then the plan keeps the earlier ticket in tickets.PlanResult.running and lists the later ticket in tickets.PlanResult.now with tickets.PlanEntry.wave 1, tickets.PlanEntry.stage naming the review, and no overlap in tickets.PlanEntry.after (TKT-011/R5)
And the wave lists that review as startable without starting it; `spec next --start`, run instead, starts it and returns its delegate entry (CLI-007/R3)
When the spec review approves or the reviewer asks for implementation changes, and that result is recorded while the earlier ticket is still running and the overlap remains
Then the plan puts the later ticket's next stage (tester or implementer, respectively) in tickets.PlanResult.later after the earlier ticket, and the wave does not list it (TKT-011/R5, CLI-007/R3)
And a direct start of that next stage is refused with pipeline.StageRefused, and `spec next <ID>` returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap", naming the earlier ticket (PIP-002/R2, CLI-009/R1)
But if the earlier ticket is instead held by a person with recorded work still unmerged, the plan and the wave still list the later ticket's review as startable (TKT-011/R5, TKT-011/R7, TKT-011/R8)

### S3: An older ticket cannot start writing while a younger one writes
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", and earlier-started "PROP-201" has that contract in tickets.Ticket.changed from its recorded spec-writer stage and is between stages with implementer next
And later-started "PROP-202" is already running its implementer in its own worktree
When the session requests the older ticket's next stage through pipeline.StartStage or `spec next <ID>`
Then the direct start refuses with pipeline.StageRefused, or `spec next <ID>` reports cli.Next.reason.kind "overlap"; the older stage does not start and the younger stage is unchanged (PIP-002/R2)
But if "PROP-202" is instead running its reviewer stage, `spec plan` through tickets.Plan lists "PROP-201" in tickets.PlanResult.now with no after entry for "PROP-202", and `spec next PROP-201` starts the older ticket's implementer without changing the running review (PIP-002/R2, TKT-011/R8)

### S4: The review still waits for dependencies
Given the otherwise startable review in S1 has tickets.Ticket.depends_on naming another, independent ticket that is done but not merged into the base
When the session requests the review through pipeline.StartStage or `spec next <ID>`, or runs `spec plan` through tickets.Plan
Then the direct start refuses with pipeline.StageRefused, `spec next <ID>` returns cli.Next.reason.kind "depends_on", and the review is neither in tickets.PlanResult.now nor in the startable wave (PIP-002/R1, TKT-009/R1, TKT-011/R6, CLI-009/R1)
But once that dependency lands, the review is startable even though the earlier proposal is still running (PIP-002/R2, TKT-011/R5)

### S5: Two calls cannot start the same review
Given the otherwise startable review in S1
When a second `spec next <ID>` arrives while the first holds the ticket's shared start lock to start that review
Then only one call starts and delegates the review and the second returns cli.Next.reason.kind "running" without a second delegation (PIP-002/R7, CLI-009/S6)
But if the review request arrives while a close holds that same lock and the close absorbs the ticket before releasing it, the review neither starts nor delegates (PIP-002/R7, TKT-013/R5, TKT-013/R6)

### S6: Starting the review does not change merge order
Given the proposals in S1 both touch "providers.ProviderId", the earlier "PROP-201" still has that contract in tickets.Ticket.changed, and neither branch is merged
And "PROP-202" is done after its reviewer approved while "PROP-201" was still running, and the base checkout is clean
When the session tries to land the younger ticket with `spec merge PROP-202` through workspace.Merge
Then stdout is "PROP-202: not merged, merge PROP-201 first" and the exit code is 1; the base and the younger ticket's branch are unchanged (R1)
And with `--format json`, workspace.MergeResult.error is "merge PROP-201 first" and workspace.MergeResult.ok is false (R1)
And the same refusal holds once the older ticket is done but not yet merged, regardless of either ticket's recorded model or cost (R1, INV-017)
But after the older ticket lands, the younger ticket merges if the ordinary merge checks pass (R1)

### S7: Exactly one of two concurrent conflicting writers starts
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", "PROP-201" recorded a change to that contract in tickets.Ticket.changed, and both are otherwise ready to start tester in their own worktrees
When a session runs `spec next <ID> --format json` for one ticket while a second session requests the other, both reaching the start before either is marked running, including when one uses a symlinked or relative `--root` path to its spec
Then both starts use one "spec/start.lock" in the common Git directory and take their own per-ticket locks in that same directory (PIP-002/R7)
And exactly one response has cli.Next.action "delegate" and marks its ticket running, and the other has action "waiting" with cli.Next.reason.kind "overlap" and cli.Next.reason.tickets naming only the winner (PIP-002/R2, PIP-002/R7, CLI-009/R1)
And the ticket that gets the wait starts no stage and its branch is unchanged (PIP-002/R7)
But when a process that ended left the repository-wide start lock, the contenders take it over one at a time and the same result holds (PIP-002/R7)

### S8: Missing or unreadable first-start evidence refuses the operation
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", and "PROP-201" runs its first spec-writer stage but its start record (PIP-025/R2) is missing or unreadable and there is no recorded first-stage time to use
And "PROP-202" started its first stage before "PROP-201", and is otherwise ready for a file-changing stage or, in a separate case, is done and unmerged with a clean base checkout
When the session requests that stage through pipeline.StartStage or attempts to merge the done ticket through workspace.Merge, respectively
Then the start fails with pipeline.StageRefused or the merge returns workspace.MergeResult.ok false, each with the diagnostic "PROP-201: first-stage start evidence is unavailable" (PIP-002/R2, R1)
And `spec next PROP-202` reports cli.Next.action "error" in either case rather than delegating or offering a merge (CLI-009/R1, CLI-007/R5)
And no stage starts, neither branch moves and no ticket state changes (PIP-002/R2, R1)
But the same refusal holds if "PROP-201" has a first-stage history entry whose recorded time is unreadable (PIP-002/R2, R1)

### S9: A review cannot start in another running ticket's worktree
Given the overlap in S1 but "PROP-202" has no checked-out worktree, and the session is in "PROP-201"'s worktree while its spec-writer is still running
When the session requests "PROP-202"'s review there through pipeline.StartStage
Then the start fails with pipeline.StageRefused naming the stage running in the same tree; neither stage nor checkout changes (PIP-002/S14, PIP-002/R2)
But once "PROP-202" has its own worktree, requesting the review there starts it while "PROP-201" is still running (PIP-002/R2)

### S10: A done ticket reports the merge-order wait
Given "PROP-202" is done and its merge is held by the earlier unmerged "PROP-201" in S6
When the main session runs `spec next PROP-202 --format json` and `spec plan` through tickets.Plan
Then the next result exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap", and cli.Next.reason.tickets naming "PROP-201"; it does not offer a merge of "PROP-202" (CLI-007/R5, CLI-009/R1)
And text and JSON plans list "PROP-202" under Later only, both with no arguments and when asked only for "PROP-202"; tickets.PlanResult.later has an entry with tickets.PlanEntry.stage null and a tickets.PlanEntry.after entry naming "PROP-201" with reason "merge after PROP-201" (TKT-011/R1)
And the no-ID wave, with or without `--start`, omits "PROP-202" (CLI-007/R3)
But once "PROP-201" lands, the next result is "merge" and the done ticket is no longer in the plan (CLI-007/R5, TKT-011/R1)

### S11: A busy repository start lock times out without admitting the stage
Given "TASK-101" is otherwise ready for implementer on its own branch, already synced, and another live process holds the repository's "spec/start.lock"
When the session runs `spec ticket start TASK-101 implementer` through pipeline.StartStage while the holder keeps the lock past the wait limit
Then the start gives up after the 60-second limit with pipeline.StageRefused and stderr "another stage start (pid <n>) holds <path>; try again once it ends", naming the holder and the absolute lock path (PIP-002/R7)
And no stage starts and the ticket, branch, checkout, stashes and start record are unchanged; `spec next TASK-101 --format json`, run instead, returns cli.Next.action "waiting" with cli.Next.reason.kind "running" and the same diagnostic in cli.Next.blockers without delegating (PIP-002/R7, CLI-009/R1)
But a positive whole number of milliseconds below 60,000 in `SPEC_START_LOCK_TIMEOUT_MS` lowers the wait limit without changing the result, and a larger or invalid value leaves the default limit in effect (PIP-002/R7)
And with a shortened wait and a held lock whose owner's PID cannot be read, the same refusal and wait print "pid ?" (PIP-002/R7, CLI-009/R1)

### S12: Losing admission after a sync preserves work
Given the overlapping tester starts in S7, but "PROP-202" has answered a tester blocker, has saved work in "PROP-202 tester: blocked", and its clean branch is behind the base but can sync cleanly, bringing in a change to "src/app.ts"
And in a separate case a person makes an uncommitted edit to that same file after the sync and before admission
When `spec ticket start PROP-202 tester` through pipeline.StartStage syncs its branch and "PROP-201" is admitted in its own worktree before "PROP-202" checks admission under the repository lock
Then the start of "PROP-202" fails with pipeline.StageRefused naming the overlap, and without the later edit "ticket/PROP-202" returns to its pre-sync commit and the working tree is clean again with the pre-sync file contents (PIP-002/R6, PIP-002/R7)
And no stage starts for "PROP-202", no saved work is applied, and its stash is unchanged (PIP-002/R4, PIP-002/R7)
And `spec next PROP-202`, run instead in the same case, returns cli.Next.reason.kind "overlap" and preserves the same branch and stash state (PIP-002/R6, CLI-009/R1)
But in the case with the later edit, the refusal leaves the sync commit in place, keeps the uncommitted edit and appends "Could not undo the sync of ticket/PROP-202; its work was kept." (PIP-002/R6)
And if the branch was switched after syncing but before admission, the refusal instead starts "ticket/PROP-202 is no longer checked out in this tree; try again", appends the same undo diagnostic, and leaves the checkout and saved work where they were (PIP-002/R4, PIP-002/R6, PIP-002/R7)

### S13: A stash conflict after admission withdraws the start but keeps the sync
Given the answered blocker and saved work in PIP-002/S22, but the ticket has a first-stage history entry, its clean branch still has the line of "src/app.ts" from before the conflict, and the base branch now changes that line
When `spec ticket start TASK-101 implementer` through pipeline.StartStage first syncs cleanly with the base and marks the stage running, then attempts to restore its stash
Then the start fails with pipeline.StageRefused for the stash conflict, and the ticket branch stays at the sync commit, with the working files as synced and the entire stash intact (PIP-002/R4, PIP-002/R5, PIP-002/R6)
And tickets.Ticket.status is "blocked" with tickets.Ticket.stage null, and the start record created for the failed attempt is gone; the blocker question is recorded but the history is unchanged (PIP-002/R5)
And the first recorded stage still supplies the ticket's start evidence; the temporary running mark and withdrawn record do not change its position in merge order (PIP-002/R2, INV-017)
And `spec next TASK-101` in the same starting state returns a "question" wait without delegating and leaves the same state (PIP-002/R5, CLI-009/R1)

### S14: The plan reports unavailable first-start evidence
Given the overlap in S8 cannot be ordered even using the fallback in S17, and "PROP-202" is otherwise ready for a file-changing stage or is done and unmerged
When the session runs `spec plan --format json` through tickets.Plan and `spec next PROP-202 --format json`
Then "PROP-202" is listed only under Needs a person in text and in tickets.PlanResult.blocked in JSON, with reason "PROP-201: first-stage start evidence is unavailable", the same diagnostic as in cli.Next.blockers (TKT-011/R8, CLI-009/R1)
And no wave or merge is offered for "PROP-202" and nothing starts or merges (TKT-011/R8)

### S15: A file-changing stage waits without a wave while an earlier review runs
Given the proposals and recorded contract change in S3, but earlier-started "PROP-201" is running its reviewer and later-started "PROP-202" is ready for implementer with no other wait
When the session runs `spec plan` through tickets.Plan and `spec next PROP-202`
Then the plan lists "PROP-202" as waiting in Later without a wave, with a tickets.PlanEntry.after entry naming "PROP-201"; in JSON its tickets.PlanEntry.wave is null (TKT-011/R8)
And `spec next PROP-202` reports cli.Next.reason.kind "overlap" naming "PROP-201", and the no-ID wave does not offer "PROP-202" (PIP-002/R2, CLI-009/R1, CLI-007/R3)
But if an otherwise independent ticket depends on "PROP-202", the plan also lists that dependent in Later without a wave, waiting for "PROP-202" (TKT-011/R6, TKT-011/R8)

### S16: A repository-lock timeout undoes the sync
Given the held repository lock in S11, but "TASK-101"'s clean branch is behind the base and can sync without conflicts
When `spec next TASK-101 --format json` syncs the branch and then the repository-lock wait times out before admission
Then it returns the "running" wait with the lock diagnostic as in S11; the branch returns to its pre-sync commit, the working tree is clean with its pre-sync contents, and no stage or start record is created (PIP-002/R6, PIP-002/R7, CLI-009/R1)

### S17: A recorded time is sufficient for legacy first-start evidence
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", and "PROP-202" has usable first-start evidence earlier than the time recorded for "PROP-201"'s first stage
And "PROP-201" has no stage start record from when it ran that first stage, its first history entry has a readable recorded time but no duration, and it is now running a spec review
When the session runs `spec next PROP-202` with that ticket otherwise ready for a file-changing stage, or, in a separate case, runs `spec merge PROP-202` through workspace.Merge with the ticket done, unmerged and able to pass the ordinary merge checks
Then the start is admitted or the merge succeeds, respectively, using the first stage's recorded time for "PROP-201" instead of refusing for missing evidence (PIP-002/R2, R1)
But while "PROP-201" was still in its first stage with no start record and no first-stage history entry, S8's refusal held only until the first stage had usable recorded timing (PIP-002/R2, R1)

### S18: Independent additions need no merge order
Given two proposals with usable first-start evidence add different new features under the same ID on separate branches, neither makes any edit or reaches the other's work, and the younger proposal is done
When the session runs `spec next <ID>` for the younger proposal while the older branch is unmerged
Then it offers "merge" rather than an "overlap" wait; the plan lists no merge predecessor for that ID (R1, TKT-011/R1, TKT-011/R3)
And if its merge is run and passes the ordinary gate, it may land first; the older branch remains as it was until its own sync (R1, PIP-035/R5)
But before it was done, if the younger ticket had a further spec-writer round next while the older ticket was running tester, the shared new numbered ID held that start under R2, without changing either ticket's merge priority (R1)

### S19: Reach does not put a further spec-writer round in a later wave
Given "PROP-201" has an unmerged done spec-writer stage and its spec review has asked for changes, so spec-writer is next again
And "PROP-202" started later in another worktree, has recorded an edit to a contract member that a scenario edited by "PROP-201" uses, has no direct spec edit or new-number collision with it, and is running tester
When the session runs `spec plan --format json PROP-202 PROP-201` through tickets.Plan and lists the startable wave with `spec next`
Then "PROP-201" is in tickets.PlanResult.now with no after entry for "PROP-202", and the wave offers its spec-writer stage (TKT-011/R5, TKT-011/R8, R2)
And the same reach-only result holds if the only recorded spec-writer stage was blocked, its blocker has been answered, and its declared feature work is reached but its branch has no intersecting edit (R2)
But if "PROP-201" has not recorded a spec-writer stage and declares work on the feature that uses the member, the plan holds it after "PROP-202" for reach and the wave does not offer it (TKT-011/R2, R2)
And with the recorded spec-writer round but with both branches editing the same existing scenario, or adding different scenarios under the same new numbered ID, the plan holds "PROP-201" after "PROP-202" and names that ID in the reason (R2)
And if the two branches instead have an unreadable comparison for a feature both work on, the plan retains the whole-feature overlap; if the only hold is an explicit dependency on "PROP-202", it retains the dependency (TKT-011/R6, R2)

## Rules
- R1: An overlap skipped at stage admission is not permission to merge out of order. An independently added ID that TKT-011/R3 exempts from overlap does not hold a merge; the merge candidate handles a collision under PIP-035/R5. Such an ID holds a stage only in the case of R2. Using the same footprints (TKT-011/R9) and first-stage order (PIP-002/R2), `spec merge` refuses a ticket while an earlier-started conflicting ticket has an unmerged branch, whether running, idle, blocked or done, and reports "merge <ID> first". If required first-start evidence stays missing or unreadable after the fallback in PIP-002/R2, refuse instead of guessing the order and identify the ticket whose evidence is unavailable (S8, S17). Overlap merge order is only as trustworthy as that start evidence (INV-017). Absorbed tickets do not hold merges, and explicit dependencies take precedence over overlap order (TKT-011/R6, TKT-011/R8).

- R2: When the next stage is spec-writer and the ticket branch holds an unmerged recorded spec-writer stage, done or blocked (a reopen entry by itself does not count), hold the stage for overlap only for intersecting spec edits or a proved collision between independent additions under the same new numbered spec ID on the unmerged branches; name the shared ID. This is a stage-admission exception to TKT-011/R2 and TKT-011/R3, not a change to merge order, report checks or sync. Reach in either direction and declarations alone are not direct edits. Whole-unit fallbacks under PIP-031/R1 and PIP-031/R4 still count as edits where the required comparison is unavailable. Use this same restriction for wave placement, after reasons and person waits (TKT-011/R5, TKT-011/R7, TKT-011/R8). A first spec-writer stage, other file-changing roles, dependencies and the ordinary gate are unchanged; both review roles still skip overlap (PIP-002/R2).

## Out of scope
- Calculating footprints or changing stage order.
