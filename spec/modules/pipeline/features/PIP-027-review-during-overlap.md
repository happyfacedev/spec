---
id: PIP-027
title: Start a review during an overlap
module: pipeline
status: active
invariants: [INV-003, INV-017]
---
## Intent
An overlap holds back work that can change files and preserves merge order, but it does not hold back a review. The review judges the synced base plus its own ticket's change, not the overlapping ticket's unmerged work. After that work lands, the usual merge gate checks the combined result (WSP-011, INV-002).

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
Given the unmerged proposals in S1 both edit the existing spec unit "providers.ProviderId" in their committed branch diffs, and both have usable first-start evidence
And "PROP-202" is done after its reviewer approved while the earlier "PROP-201" was still running, and the base checkout is clean
When the session tries to land the younger ticket with `spec merge PROP-202` through workspace.Merge while "PROP-201" is running
Then stdout is "PROP-202: not merged, merge PROP-201 first: both change providers.ProviderId" and the exit code is 1; the base and the younger ticket's branch are unchanged (R1)
And with `--format json`, workspace.MergeResult.error is "merge PROP-201 first: both change providers.ProviderId" and workspace.MergeResult.ok is false (R1)
And the same refusal holds once the older ticket is done and has no wait of its own, regardless of either ticket's recorded model or cost (R1, INV-017)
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
Then the next result exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap", and cli.Next.reason.tickets naming "PROP-201"; a diagnostic in cli.Next.blockers names the shared edit "providers.ProviderId" and no merge is offered (R1, CLI-007/R5, CLI-009/R1)
And text and JSON plans list "PROP-202" under Later only, both with no arguments and when asked only for "PROP-202"; tickets.PlanResult.later has an entry with tickets.PlanEntry.stage null and a tickets.PlanEntry.after entry naming "PROP-201" with reason "merge after PROP-201: both change providers.ProviderId" (R1, TKT-011/R1, TKT-011/R9)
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

### S19: The PROP-148 tester waits for the done PROP-193 to merge
Given "PROP-148" started first, has an approved spec review and has tester next; "PROP-193" started later, is approved and done but unmerged, and both have usable first-start evidence
And "PROP-148" adds "format.Config.testLoad", which reaches "FMT-002", while "PROP-193" edits "FMT-002/S12" and "FMT-002/S13"; their branch edits are disjoint, and neither ticket has an explicit dependency on the other
And the merge-order decision receives the admission wait from the case recorded in ADR-074: the tester check for "PROP-148" reports cli.Next.action "waiting" and cli.Next.reason.kind "overlap", with cli.Next.reason.tickets including "PROP-193"
When the session requests `spec next PROP-193` or attempts `spec merge PROP-193 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true and "PROP-193" lands without an explicit dependency or an owner bypass (R1)
And no tester starts as part of deciding that order; a later tester start checks and syncs the base as usual (R1, PIP-002/R6)

### S20: A start-admission wait cannot hold the merge it needs
Given earlier-started "PROP-201" has tester next, "PROP-203" is done, both have usable first-start evidence and edit the existing spec unit "providers.ProviderId" on their unmerged branches, and neither depends explicitly on the other
And in the direct case the read-only admission result for "PROP-201" is an overlap wait naming "PROP-203"; in the chained case "PROP-202" starts between the two and has tester next with an unmerged edit to "providers.ProviderId", and the read-only results are overlap waits naming "PROP-202" for "PROP-201" and "PROP-203" for "PROP-202"
When the session requests `spec next PROP-203` or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true, in both the direct and chained cases, without starting either tester (R1)
But if "PROP-202" instead runs its tester, edits a second existing unit shared only with "PROP-201", and does not edit "providers.ProviderId", the ordinary overlap check names "PROP-202" for "PROP-201"; that wait still prevents "PROP-201" from holding "PROP-203" (R1, PIP-002/R2)
And if a separate earlier-started ticket also edits "providers.ProviderId" and is running, the merge still waits for that ticket, not for "PROP-201" (R1)

### S21: A shared code or test path counts; reach or disjoint numbered edits do not
Given the otherwise startable earlier proposal and done later ticket in WSP-007/S28, but their spec diffs change different scenarios of the same feature and also overlap through reach
When the session requests `spec next PROP-202` or runs `spec merge PROP-202 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true (R1)
But if both branch diffs also change the same test file "tests/app.test.ts", or in a separate case the same code file "src/app.ts", next reports a merge-order wait and merge refuses; both diagnostics name "PROP-201" and the shared path (R1)

### S22: A later dependency or merge wait releases an earlier branch's hold
Given "PROP-164" started before the done "PROP-127", which started before "PROP-176", and all three are unmerged with usable first-start evidence
And "PROP-164" and "PROP-127" edit the same existing spec unit, "PROP-127" has no dependency or other wait, and "PROP-164" has a next stage held on the unmerged explicit dependency "PROP-176"
When the session requests `spec next PROP-127` or runs `spec merge PROP-127 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true, leaving "PROP-164" unmerged (R1)
But the same decision holds if "PROP-164" is itself done and its merge must wait for "PROP-176" (R1)

### S23: The plan shows which merge releases the waiting tester
Given the pre-merge state of "PROP-148" and "PROP-193" in S19
When the session runs `spec plan` through tickets.Plan, with no arguments, with both IDs in either order, or with only one of the two IDs
Then whenever "PROP-148" is in the plan it is in Later, not Start now, with an after entry for "PROP-193" saying it has to merge; "PROP-193" is not in Later behind "PROP-148" (R1, TKT-011/R1, TKT-011/R9)
And text shows that "PROP-148" waits for "PROP-193" to merge and that "PROP-193" may merge before "PROP-148"; with `--format json` tickets.PlanResult.mergeNotes carries the same reason under id "PROP-193" (TKT-011/R9)
But if "PROP-147" is also running its reviewer, started before "PROP-148", and edits "PIP-009/S1" on its unmerged branch, which "PROP-148" also edits in this case, the tester is in Later at one more than the latest blocker wave; its tickets.PlanEntry.after names both "PROP-147" for the running overlap and "PROP-193" for the admission wait to merge (TKT-011/R8, TKT-011/R9)
And if "PROP-148" also depends on a ticket in a later numbered wave, its own wave is one more than that dependency's wave, with a third after entry for the dependency and both overlap reasons kept (TKT-011/R6, TKT-011/R8)
And once "PROP-193" lands, its wait and note disappear; "PROP-148" is in Start now only when otherwise startable (TKT-011/R9)

### S24: The plan explains why a shared edit does not hold a merge
Given the shared-edit cases of S20 and S22 or the person-blocked case of WSP-007/S29
When the session runs `spec plan` through tickets.Plan for the two tickets that edit the same unit, in text or JSON
Then the done ticket is not listed behind the earlier ticket, and the merge-order note names both tickets and the reason the earlier one cannot progress: the start-admission wait, with the chain of IDs when indirect, the dependency or merge wait, or the question or blocker that needs a person, respectively (R1, TKT-011/R1, TKT-011/R9)
And the note adds no wave or after entry for the done ticket (TKT-011/R9)

### S25: A three-ticket wait loop does not hold a done ticket's merge
Given the three overlapping branches, two pending tester stages and read-only admission results in the chained case of S20, with no explicit dependencies
And placing the done "PROP-203" after earlier "PROP-201" would close the loop from "PROP-203" through "PROP-201" and "PROP-202" back to "PROP-203"
When the session runs `spec plan` through tickets.Plan, requests `spec next PROP-203`, or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary checks passing
Then the plan keeps the two admission waits and shows a merge-order note naming all three tickets in the loop, without a merge wait for "PROP-203" on either earlier ticket (R1, TKT-011/R9)
And next offers cli.Next.action "merge", or workspace.MergeResult.ok is true for "PROP-203"; neither admission wait is waived by the merge-order decision (R1)
But if the admission result for "PROP-202" also names "PROP-201", following that route stops at the repeated ID; the other route to "PROP-203" still releases the merge-order hold and the plan keeps both waits for "PROP-202" (R1, TKT-011/R9)

## Rules
- R1: `spec plan`, `spec next` and `spec merge` use the same merge-order decision for a done, unmerged ticket (TKT-011/R9). An earlier-started ticket with an unmerged branch holds its merge only if both branches edit the same spec unit or both change the same code or test path, and the earlier ticket can progress now. Use the committed branch edits at the granularity of PIP-031/R1, PIP-031/R2 and PIP-031/R3, and the first-stage order of PIP-002/R2. Reach, declared work and disjoint numbered edits are not shared edits. An independently added ID exempt under TKT-011/R3 is not a shared edit; the ordinary merge candidate handles collisions under PIP-035/R5. If required first-start evidence is still missing or unreadable after the fallback in PIP-002/R2, report the evidence error, naming the ticket whose evidence is unavailable, rather than deciding the order or offering a merge (S8, S17, INV-017). An earlier ticket can progress now if it is running, its next stage is admissible now under the same checks as `spec next`, or it is done and its merge has no order or dependency wait of its own. Use the live waits, not just the first wait a command displays. A question, blocker, or unresolved start, dependency or merge wait prevents an idle ticket from holding a merge. A ticket waits by admission for another ticket when the read-only start-admission check for its next file-changing stage, the same check `spec next` uses (PIP-002/R2), returns an overlap wait whose ticket IDs include that other ticket. Follow each chain of such waits, from one ticket to the next, without revisiting any ticket on that chain. If following waits from an earlier ticket reaches the done ticket, do not put that merge behind the earlier ticket. Tickets in a wait cycle do not hold each other's merges by overlap order; a done ticket may merge first among them if its other waits and ordinary checks permit. At a repeated ticket stop that chain; do not remove any live admission wait or waive any explicit dependency. Absorbed tickets do not hold; explicit dependencies take precedence and still have to land (TKT-011/R6). A merge-order refusal reports "merge <ID> first: both change <unit-or-path>" for the earliest qualifying predecessor; next reports the same reason as an overlap wait, and the plan shows the order and reasons (TKT-011/R1, TKT-011/R9). Passing this decision does not bypass the ordinary merge checks or the other branch's later sync.

## Out of scope
- Calculating footprints or changing stage order.
