---
id: PIP-027
title: Start a review during an overlap
module: pipeline
status: active
decisions: [ADR-081]
invariants: [INV-002, INV-003, INV-017, INV-022]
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
But if the review's branch cannot sync cleanly because a source change conflicts with the base, neither command starts it: the direct start refuses as in PIP-002/S25, and `spec next` goes on to the merge stage, which may change files and so waits for the overlap (PIP-002/R6, PIP-060/R1)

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
Then the next result exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap", cli.Next.reason.tickets ["PROP-201"], and cli.NextBlocker.text "merge PROP-201 first: both change providers.ProviderId" in cli.Next.blockers (R1, CLI-007/R5, CLI-009/R1)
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
And "PROP-148" adds "format.Config.testLoad", which is absent from the base spec and reaches "FMT-002", while "PROP-193" edits "FMT-002/S12" and "FMT-002/S13" and explicitly names "format.Config" in touches; their branch edits are disjoint with no shared eligible paths, and neither depends on the other
And both tickets have recorded stages, the later branch has no unmerged dependency, and both otherwise pass their respective start or merge checks
When the session requests `spec next PROP-148 --format json`, `spec ticket start PROP-148 tester` through pipeline.StartStage in its worktree, or the equivalent Claude Code stage request
Then the direct overlap reason is "both change format.Config.testLoad" (PIP-031/R2, TKT-011/R2)
And next reports cli.Next.action "waiting", cli.Next.reason.kind "overlap" and cli.Next.reason.tickets ["PROP-193"]; the direct start and stage request refuse, and every response gives the done-ticket wait "PROP-193 is done; merge ticket/PROP-193 first" (PIP-002/R2)
When the session requests `spec next PROP-193` or attempts `spec merge PROP-193 --format json` through workspace.Merge
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true and "PROP-193" lands without an explicit dependency or an owner bypass (R1)
And no tester starts as part of deciding that order; a later tester start checks and syncs against the base containing "PROP-193" (R1, PIP-002/R6)
But when "PROP-193" names only "FMT-002" in touches, the connection is through reach alone: next starts the tester and returns cli.Next.action "delegate", or from the same initial state the direct start and the equivalent stage request each start the tester while "PROP-193" is still done and unmerged (PIP-002/R2, TKT-011/R2)

### S20: A start-admission wait cannot hold the merge it needs
Given earlier-started "PROP-201" has an approved spec review and tester next, "PROP-203" is done, and both have usable first-start evidence and an unmerged recorded spec stage
And their branches edit the same existing "providers.ProviderId" and neither ticket has an explicit dependency or other wait
When the session requests `spec next PROP-201 --format json` and `spec next PROP-203 --format json`, or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary checks passing
Then the request for "PROP-201" returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap" and cli.Next.reason.tickets ["PROP-203"], while the request for "PROP-203" offers "merge" or its merge returns workspace.MergeResult.ok true, without starting the tester (R1, PIP-002/R2)
But when "PROP-201" is held by a conflicting running writer whose only shared edit with it is a second existing spec unit, that running writer gives "PROP-201" an additional start wait and has no merge hold on "PROP-203" (R1, PIP-002/R2)
And if a separate earlier-started ticket also edits "providers.ProviderId" and is running, the merge and next still identify that running ticket as the merge predecessor (R1)

### S21: Only shared spec units and eligible code or test paths hold a merge
Given the otherwise startable earlier proposal and done later ticket in WSP-007/S28, but their spec diffs change different scenarios of the same feature
And both branches regenerate "spec/index.md", paths under "spec/_generated/" and ".spec/bin/", and the same output selected by format.Config.generated inside format.Config.codeGlobs
And both also edit a ticket file selected by format.Config.codeGlobs, an additional spec file selected by format.Config.specGlobs, and a lockfile outside format.Config.codeGlobs and format.Config.testGlobs, with no overlapping edits to those files' contents
When the session requests `spec next PROP-202` or runs `spec merge PROP-202 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true; the generated and excluded paths add no merge-order hold (R1, R2)
And a hand-edited tickets.Ticket.changed claiming that both edited the same scenario does not add a hold, and a claim that neither edited a unit does not remove a hold once the committed diffs show a shared edit (R2, INV-022)
And adding the lockfile to format.Config.codeGlobs on a ticket branch alone does not add a hold (R2, INV-022)
But when the earlier proposal has a startable spec review after a reviewer returned it to the spec-writer, and both recorded tester stages also changed "tests/app.test.ts" under format.Config.testGlobs, next waits with that path in cli.NextBlocker.text and merge refuses with it in workspace.MergeResult.error (R1, R2)
And the same holds when both recorded implementer stages instead changed "src/app.ts" under format.Config.codeGlobs (R1, R2)
And when both paths are shared, their diagnostics are exactly "merge PROP-201 first: both change src/app.ts"; when the branches also both edit "providers.ProviderId" and "providers.ProviderConfig" as existing whole contracts, both diagnostics are exactly "merge PROP-201 first: both change providers.ProviderConfig" (R1, R2)
And the JSON plan under tickets.PlanResult.later then gives the entry for "PROP-202" a tickets.PlanEntry.after reason "merge after PROP-201: both change providers.ProviderConfig" for "PROP-201" (R1, R2, TKT-011/R9)
And the result uses the same repository-relative name when the spec root is reached through a relative, absolute or symlinked path; with only case-distinct committed names "src/App.ts" and "src/app.ts" on the two branches, there is no shared path (R2)
And a path covered only by legacy "generatedGlobs" is excluded just as one covered by format.Config.generated is (R2, FMT-002/R9)

### S22: A later dependency or merge wait releases an earlier branch's hold
Given "PROP-164" started before the done "PROP-127", which started before "PROP-176", and all three are unmerged with usable first-start evidence
And "PROP-164" and "PROP-127" edit the same existing spec unit, "PROP-127" has no dependency or other wait, and "PROP-164" has a next stage held on the unmerged explicit dependency "PROP-176"
When the session requests `spec next PROP-127` or runs `spec merge PROP-127 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true, leaving "PROP-164" unmerged (R1)
But if "PROP-164" is itself done and its explicit dependency on "PROP-176" is still unmerged, `spec next PROP-164 --format json` reports cli.Next.reason.kind "depends_on" and cli.Next.reason.tickets ["PROP-176"], and a merge of "PROP-164" refuses with the gate's dependency diagnostic; "PROP-127" can still land first (R1, WSP-007/R5)

### S23: The plan shows which merge releases the waiting tester
Given the pre-merge state of "PROP-148" and "PROP-193" in S19
When the session runs `spec plan` through tickets.Plan, with no arguments, with both IDs in either order, or with only one of the two IDs
Then whenever "PROP-148" is requested it is in tickets.PlanResult.later at tickets.PlanEntry.wave 2, with a tickets.PlanEntry.after entry id "PROP-193" and reason "PROP-193 is done; merge ticket/PROP-193 first"; "PROP-193" takes no wave (R1, TKT-011/R1, TKT-011/R8, TKT-011/R9)
And the text section "Merge order" shows "PROP-148 waits on PROP-193; PROP-193 may merge first"; with `--format json` tickets.PlanResult.mergeNotes has that exact reason under id "PROP-193" (TKT-011/R9)
But if "PROP-147" is also running its reviewer, started before "PROP-148", and edits "PIP-009/S1" on its unmerged branch, which "PROP-148" also edits in this case, the tester is in Later at one more than the latest blocker wave; its tickets.PlanEntry.after names both "PROP-147" for the running overlap and "PROP-193" for the admission wait to merge (TKT-011/R8, TKT-011/R9)
And if "PROP-148" also depends on a ticket in a later numbered wave, its own wave is one more than that dependency's wave, with a third after entry for the dependency and both overlap reasons kept (TKT-011/R6, TKT-011/R8)
And once "PROP-193" lands, its wait and note disappear; "PROP-148" is in Start now only when otherwise startable (TKT-011/R9)

### S24: The plan explains why a shared edit does not hold a merge
Given the shared-edit cases of S20 and S22 or the person-blocked case of WSP-007/S29
When the session runs `spec plan` through tickets.Plan for the two tickets that edit the same unit, in text or JSON
Then the done ticket is not listed behind the earlier ticket, and the note is "PROP-201 waits on PROP-203; PROP-203 may merge first" for the direct start wait, or "PROP-164 waits on PROP-176; PROP-127 may merge first" for the later dependency, including when it holds the earlier ticket's merge (R1, TKT-011/R1, TKT-011/R9)
And for the person-blocked case the note names both tickets and includes the question ID or the gate blocker's diagnostic (TKT-011/R9)
And the note adds no wave or after entry for the done ticket (TKT-011/R9)

### S25: A three-ticket wait loop does not hold a done ticket's merge
Given "PROP-201" started before the done "PROP-203", and both have usable first-start evidence and recorded implementer stages that edited "src/app.ts" under format.Config.codeGlobs
And "PROP-201" has tester next because its reviewer asked for test changes, and that code path is the only shared edit between "PROP-201" and "PROP-203"
And the recorded spec diff of "PROP-201" edits "providers.ProviderId", and that of "PROP-203" edits "FMT-002/S12" and "FMT-002/S13"
And the external ticket store now records a dependency from "PROP-201" to the idle proposal "PROP-202", which started between the two, has usable first-start evidence and has an approved spec review and tester next
And the recorded spec diff of "PROP-202" adds "format.Config.testLoad" and edits the existing "FMT-002/S12", which it shares with "PROP-203"; "PROP-202" has no explicit dependency on "PROP-203"
When the session runs `spec plan` through tickets.Plan, requests `spec next PROP-203`, or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary checks passing
Then the plan keeps the dependency wait from "PROP-201" to "PROP-202" and the start-admission wait from "PROP-202" to "PROP-203", and shows "PROP-201 waits on PROP-202, which waits on PROP-203; PROP-203 may merge first" (R1, TKT-011/R9)
And next offers cli.Next.action "merge", or workspace.MergeResult.ok is true for "PROP-203"; after it lands the admission wait clears, while "PROP-201" still depends on "PROP-202" (R1, PIP-002/R2)
But if the external ticket store instead supplies a pre-existing circular dependency between "PROP-201" and "PROP-202", and "PROP-202" has no scope overlap with "PROP-203", the diagnostic for "PROP-203" stops at the repeat without adding a merge-order wait: "PROP-201 waits on PROP-202, which waits on PROP-201; PROP-203 may merge first" (R1, TKT-011/R9)
And the plan and next still allow "PROP-203" first; neither clears the two dependency waits or suppresses the dependency lint error, and merge still requires the ordinary gate (R1, TKT-009/S8, INV-002)

### S26: Unavailable merge-order facts refuse the decision
Given the shared-edit merge check in S20 and a third ticket running its first spec-writer stage, with no usable start record or fallback
And the third ticket conflicts with the earlier tester through a second contract only, which is outside the work of the done ticket
When the session runs `spec plan --format json` through tickets.Plan, `spec next PROP-203 --format json` or `spec merge PROP-203 --format json` through workspace.Merge
Then plan lists "PROP-203" only in tickets.PlanResult.blocked, next returns cli.Next.action "error", and merge returns workspace.MergeResult.ok false; each diagnostic names the third ticket with "first-stage start evidence is unavailable" (R1, R3, TKT-011/R8)
But if a contender's committed branch diff cannot be read, including when Git cannot determine its merge base, all three give "<ID>: committed branch edits are unavailable" naming that contender and no merge is offered (R3, INV-022)
And if the committed edits are readable but another required admission fact cannot be checked, all three give "<ID>: stage admission could not be determined" naming the ticket whose stage is being evaluated, and no stage starts or branch moves (R3)

## Rules
- R1: `spec plan`, `spec next` and `spec merge` use the same merge-order decision for a done, unmerged ticket (TKT-011/R9). An earlier-started, unmerged ticket holds its merge only when the two branches share an edit (R2) and the earlier ticket can progress now. Use the first-stage order of PIP-002/R2. A running ticket can progress. Between stages, admission must pass the same checks as `spec next`, evaluated without starting a stage, and all live waits count even when the command prints only one. A done predecessor can progress when its own merge is free of order and dependency waits. A question, blocker or any unresolved start, dependency or merge wait makes an idle predecessor ineligible to hold a merge. Explicit dependencies still have to land (TKT-011/R6), and absorbed tickets are excluded. The predecessor's own live wait decides its eligibility. Follow dependency, admission and merge waits only to explain that decision (TKT-011/R9), ending each route when it reaches the done ticket or repeats a ticket. A repeat leaves every existing wait in effect. Adding a merge-order wait must never close a cycle. Merge refuses with "merge <ID> first: both change <unit-or-path>" for the earliest qualifying predecessor. Next reports that diagnostic as an overlap wait and the plan shows the order and reasons (TKT-011/R1, TKT-011/R9). The ordinary merge gate and subsequent branch sync still apply (INV-002, PIP-002/R6).
- R2: Use the committed edits on each branch since its merge base with the configured base branch. Compare spec units at the granularity of PIP-031/R1, PIP-031/R2 and PIP-031/R3. Use actual edited units, with the more specific unit named for a whole-unit edit intersecting one of its members, scenarios or rules. Reach, declared scope and disjoint numbered edits cannot establish the shared edit (INV-022). An independently added ID exempt under TKT-011/R3 is resolved by the ordinary merge candidate under PIP-035/R5. Compare file paths only if they match format.Config.codeGlobs or format.Config.testGlobs of the base revision. Exclude paths under the spec root, paths selected by format.Config.specGlobs, ticket-store files, and generated paths handled by PIP-002/R6, including legacy "generatedGlobs" (FMT-002/R9). Use the committed Git checkout-relative paths as written, with case preserved, regardless of how the checkout or spec root was reached. For each predecessor choose the first shared spec unit in ID order, or, if there are no shared units, the first shared eligible path in ascending case-sensitive order. Use this same choice in merge, next and plan.
- R3: If required first-start evidence is unavailable after the PIP-002/R2 fallback, including evidence needed by an admission check on another ticket, report "<ID>: first-stage start evidence is unavailable" for the ticket whose timing is missing (S8, S17, INV-017). Keep the evidence check for a conflicting first-stage ticket before its first recorded stage, even when it has no confirmed edit yet (S8). When a required committed diff or its merge base cannot be read, report "<ID>: committed branch edits are unavailable". If any other required admission fact cannot be checked, report "<ID>: stage admission could not be determined". Missing required facts refuse the merge-order decision. Next returns an error, merge refuses, and the plan puts the affected ticket only under Needs a person (S26, TKT-011/R8).

## Out of scope
- Calculating footprints or changing stage order.
