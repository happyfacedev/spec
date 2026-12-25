---
id: PIP-027
title: Start a review during an overlap
module: pipeline
status: active
decisions: [ADR-081]
invariants: [INV-002, INV-003, INV-017, INV-022]
---
## Intent
An overlap holds back work that can change files and orders the merges of done tickets, but it does not hold back a review. The review judges the synced base plus its own ticket's change, not the overlapping ticket's unmerged work. After that work lands, the usual merge gate checks the combined result (WSP-011, INV-002).

## Behaviour
### S1: Either review starts on its own synced branch
Given the recorded spec diffs of "PROP-201" and "PROP-202" both edit "providers.ProviderId", and "PROP-201" started first and is running another spec-writer stage in another worktree
And "PROP-202" has spec-review or reviewer next, its gate passes, a delegation model is available, and its branch lacks the tip of the base branch but can sync cleanly
When the session runs `spec ticket start <ID> <role>` through pipeline.StartStage or, from the same initial state, `spec next <ID>`
Then the requested review starts in the later ticket's worktree after its branch contains the base tip and its own recorded work, not the earlier proposal's unmerged work (PIP-002/R2, PIP-002/R6)
And a start through `spec next` returns cli.Next.action "delegate"; for reviewer, cli.Next.task shows the later ticket's branch diff (PIP-016/R1)
And the equivalent Claude Code stage request has the same allow response shape as the implementer request in INS-020/S1, but starts the review and supplies its task
And the earlier proposal's stage is still running, and the review itself changes no files (INV-003)
But if the review's branch cannot sync cleanly because a source change conflicts with the base, neither command starts it: the direct start refuses as in PIP-002/S25, and `spec next` goes on to the merge stage, which may change files and so waits for the overlap (PIP-002/R6, PIP-060/R1)

### S2: The wave admits the review, not its file-changing follow-up
Given the recorded spec diffs of the proposals in S1 both edit "providers.ProviderId", "PROP-201" is still running, and "PROP-202" is in the full lane with spec-review or reviewer next and no other wait
When the session runs `spec plan` through tickets.Plan and lists the wave with `spec next`
Then the plan keeps the earlier ticket in tickets.PlanResult.running and lists the later ticket in tickets.PlanResult.now with tickets.PlanEntry.wave 1, tickets.PlanEntry.stage naming the review, and no overlap in tickets.PlanEntry.after (TKT-011/R5)
And the wave lists that review as startable without starting it; `spec next --start`, run instead, starts it and returns its delegate entry (CLI-007/R3)
When the spec review approves or the reviewer asks for implementation changes, and that result is recorded while the earlier ticket is still running and the overlap remains
Then the plan puts the later ticket's next stage (tester or implementer, respectively) in tickets.PlanResult.later after the earlier ticket, and the wave does not list it (TKT-011/R5, CLI-007/R3)
And a direct start of that next stage is refused with pipeline.StageRefused, and `spec next <ID>` returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap", naming the earlier ticket (PIP-002/R2, CLI-009/R1)
But if the earlier ticket is instead held by a person with recorded work still unmerged, the plan and the wave still list the later ticket's review as startable (TKT-011/R5, TKT-011/R7, TKT-011/R8)

### S3: An older ticket cannot start writing while a younger one writes
Given the recorded spec diffs of "PROP-201" and "PROP-202" both edit "providers.ProviderId", and earlier-started "PROP-201" is between stages with implementer next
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

### S6: Done tickets that share an edit merge in start order
Given the unmerged proposals in S1 both edit the existing spec unit "providers.ProviderId" in their committed branch diffs, and both have usable first-start evidence
And both are now done with no wait of their own, "PROP-202" having finished before the earlier-started "PROP-201", and the base checkout is clean
When the session tries to land the younger ticket with `spec merge PROP-202` through workspace.Merge
Then stdout is "PROP-202: not merged, merge PROP-201 first: both change providers.ProviderId" and the exit code is 1; the base and the younger ticket's branch are unchanged (R1)
And with `--format json`, workspace.MergeResult.error is "merge PROP-201 first: both change providers.ProviderId" and workspace.MergeResult.ok is false (R1)
And the same refusal holds regardless of either ticket's recorded model or cost (R1, INV-017)
But after the older ticket lands, the younger ticket merges if the ordinary merge checks pass (R1)

### S7: Exactly one of two concurrent conflicting writers starts
Given the recorded spec diffs of "PROP-201" and "PROP-202" both edit "providers.ProviderId", and both are otherwise ready to start tester in their own worktrees
When a session runs `spec next <ID> --format json` for one ticket while a second session requests the other, both reaching the start before either is marked running, including when one uses a symlinked or relative `--root` path to its spec
Then both starts use one "spec/start.lock" in the common Git directory and take their own per-ticket locks in that same directory (PIP-002/R7)
And exactly one response has cli.Next.action "delegate" and marks its ticket running, and the other has action "waiting" with cli.Next.reason.kind "overlap" and cli.Next.reason.tickets naming only the winner (PIP-002/R2, PIP-002/R7, CLI-009/R1)
And the ticket that gets the wait starts no stage and its branch is unchanged (PIP-002/R7)
But when a process that ended left the repository-wide start lock, the contenders take it over one at a time and the same result holds (PIP-002/R7)

### S8: Missing or unreadable first-start evidence refuses the operation
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId", and "PROP-201" runs its first spec-writer stage but its start record (PIP-025/R2) is missing or unreadable and there is no recorded first-stage time to use
And "PROP-202" started its first stage before "PROP-201", has a recorded spec diff that edits that contract, and is otherwise ready for a file-changing stage
When the session requests that stage through pipeline.StartStage
Then the start fails with pipeline.StageRefused and the diagnostic "PROP-201: first-stage start evidence is unavailable" (PIP-002/R2)
And `spec next PROP-202` reports cli.Next.action "error" with that diagnostic rather than delegating (CLI-009/R1)
And no stage starts, neither branch moves and no ticket state changes (PIP-002/R2)
And the same refusal holds if "PROP-201" has recorded an edit to that contract with a first-stage history entry whose recorded time is unreadable (PIP-002/R2)
But if "PROP-202" is instead done and unmerged and the ordinary merge checks pass, `spec next PROP-202` offers cli.Next.action "merge" and workspace.Merge returns workspace.MergeResult.ok true in each of those cases, because "PROP-201" is not done (R1, R3)
And if both tickets are done and unmerged, share an edit, and the recorded time of the first stage of "PROP-201" is unreadable, `spec next PROP-202` reports cli.Next.action "error" and workspace.Merge returns workspace.MergeResult.ok false, each with the same diagnostic, and neither branch moves (R3, CLI-007/R5)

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
Given the overlap in S8 cannot be ordered even using the fallback in S17, and "PROP-202" is otherwise ready for a file-changing stage or, in S8's case of two done tickets, is done and unmerged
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
Given "PROP-201" and "PROP-202" both touch "providers.ProviderId" and their recorded spec diffs both edit it, and "PROP-202" has usable first-start evidence earlier than the time recorded for "PROP-201"'s first stage
And "PROP-201" has no stage start record from when it ran that first stage, and its first history entry has a readable recorded time but no duration
When the session runs `spec next PROP-202` with that ticket otherwise ready for a file-changing stage while "PROP-201" runs a spec review, or, in a separate case with both tickets done, unmerged and sharing an edit, runs `spec merge PROP-202` through workspace.Merge with the ordinary merge checks passing
Then the start is admitted or the merge succeeds, respectively, using the first stage's recorded time for "PROP-201" instead of refusing for missing evidence (PIP-002/R2, R1)
But while "PROP-201" was still in its first stage with no start record and no first-stage history entry, S8's refusal of the start held only until the first stage had usable recorded timing (PIP-002/R2)

### S18: Independent additions need no merge order
Given two proposals with usable first-start evidence add different new features under the same ID on separate branches, neither makes any edit or reaches the other's work, and both proposals are done
When the session runs `spec next <ID>` for the younger proposal while the older branch is unmerged
Then it offers "merge" rather than an "overlap" wait; the plan lists no merge predecessor for that ID (R1, TKT-011/R1, TKT-011/R3)
And if its merge is run and passes the ordinary gate, it may land first; the older branch remains as it was until its own sync (R1, PIP-035/R5)

### S19: The PROP-148 tester waits for the done PROP-193 to merge
Given "PROP-148" started first, has an approved spec review and has tester next; "PROP-193" started later, is approved and done but unmerged, and both have usable first-start evidence
And "PROP-148" adds "format.Config.testLoad", which is absent from the base spec and reaches "FMT-002", while "PROP-193" edits "FMT-002/S12", "FMT-002/S13" and the own text of "format.Config" and names that contract in touches; there are no shared eligible paths, and neither depends on the other
And both tickets have recorded stages, the later branch has no unmerged dependency, and both otherwise pass their respective start or merge checks
When the session requests `spec next PROP-148 --format json`, `spec ticket start PROP-148 tester` through pipeline.StartStage in its worktree, or the equivalent Claude Code stage request
Then the direct overlap reason is "both change format.Config.testLoad" (PIP-031/R2, TKT-011/R2)
And next reports cli.Next.action "waiting", cli.Next.reason.kind "overlap" and cli.Next.reason.tickets ["PROP-193"]; the direct start and stage request refuse, and every response gives the done-ticket wait "PROP-193 is done; merge ticket/PROP-193 first" (PIP-002/R2)
When the session requests `spec next PROP-193` or attempts `spec merge PROP-193 --format json` through workspace.Merge
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true and "PROP-193" lands without an explicit dependency or an owner bypass (R1)
And no tester starts as part of deciding that order; a later tester start checks and syncs against the base containing "PROP-193" (R1, PIP-002/R6)
But when "PROP-193" edits only the two scenarios, even though it still names "format.Config" in touches, the connection is through reach alone: next starts the tester and returns cli.Next.action "delegate", or from the same initial state the direct start and the equivalent stage request each start the tester while "PROP-193" is still done and unmerged (PIP-002/R2, TKT-011/R2)

### S20: An unfinished earlier ticket never holds a done ticket's merge
Given earlier-started "PROP-201" has an approved spec review and tester next, "PROP-203" is done, and both have usable first-start evidence and an unmerged recorded spec stage
And their branches edit the same existing "providers.ProviderId" and neither ticket has an explicit dependency or other wait
When the session requests `spec next PROP-201 --format json` and `spec next PROP-203 --format json`, or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary checks passing
Then the request for "PROP-201" returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap" and cli.Next.reason.tickets ["PROP-203"], while the request for "PROP-203" offers "merge" or its merge returns workspace.MergeResult.ok true, without starting the tester (R1, PIP-002/R2)
And when "PROP-201" is instead running a stage, has a spec review it can start now, or is blocked on a question, next still offers "merge" for "PROP-203" and its merge returns workspace.MergeResult.ok true, leaving the branch, status and stage of "PROP-201" unchanged (R1)

### S21: Only shared spec units and eligible code or test paths hold a merge
Given the two done proposals in S6, but their spec diffs change different scenarios of the same feature
And both branches regenerate "spec/index.md", paths under "spec/_generated/" and ".spec/bin/", and the same output selected by format.Config.generated inside format.Config.codeGlobs
And both also edit a ticket file selected by format.Config.codeGlobs, an additional spec file selected by format.Config.specGlobs, and a lockfile outside format.Config.codeGlobs and format.Config.testGlobs; a trial merge of the two branch tips conflicts in every one of these and the generated files, but not in "src/api.ts", which both also change under format.Config.codeGlobs
When the session requests `spec next PROP-202` or runs `spec merge PROP-202 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true; the generated and excluded paths add no merge-order hold (R1, R2, R4)
And a hand-edited tickets.Ticket.changed claiming that both edited the same scenario does not add a hold, and a claim that neither edited a unit does not remove a hold once the committed diffs show a shared edit (R2, INV-022)
And adding the lockfile to format.Config.codeGlobs on a ticket branch alone does not add a hold (R2, INV-022)
But when both recorded tester stages also changed the same line of "tests/app.test.ts" differently under format.Config.testGlobs, next waits with that path in cli.NextBlocker.text and merge refuses with it in workspace.MergeResult.error (R1, R2)
And the same holds when both recorded implementer stages instead changed the same line of "src/app.ts" differently under format.Config.codeGlobs (R1, R2)
And when both paths clash in this way, their diagnostics are exactly "merge PROP-201 first: both change src/app.ts"; when the branches also both edit "providers.ProviderId" and "providers.ProviderConfig" as existing whole contracts, both diagnostics are exactly "merge PROP-201 first: both change providers.ProviderConfig" (R1, R2)
And the JSON plan under tickets.PlanResult.later then gives the entry for "PROP-202" a tickets.PlanEntry.after reason "merge after PROP-201: both change providers.ProviderConfig" for "PROP-201" (R1, R2, TKT-011/R9)
And the result uses the same repository-relative name when the spec root is reached through a relative, absolute or symlinked path; with only case-distinct committed names "src/App.ts" and "src/app.ts" on the two branches, there is no shared path (R2)
And a path covered only by legacy "generatedGlobs" that also conflicts in the trial merge is excluded just as one covered by format.Config.generated is (R2, FMT-002/R9)

### S22: A later dependency or merge wait releases an earlier branch's hold
Given "PROP-164" started before "PROP-127", which started before "PROP-176", and all three are done and unmerged with usable first-start evidence
And "PROP-164" and "PROP-127" edit the same existing spec unit, "PROP-127" has no dependency or other wait, and "PROP-164" has an explicit dependency on "PROP-176"
When the session requests `spec next PROP-127` or runs `spec merge PROP-127 --format json` through workspace.Merge with the ordinary merge checks passing
Then next offers cli.Next.action "merge", or workspace.MergeResult.ok is true, leaving "PROP-164" unmerged (R1)
And `spec next PROP-164 --format json` reports cli.Next.reason.kind "depends_on" and cli.Next.reason.tickets ["PROP-176"], and a merge of "PROP-164" refuses with the gate's dependency diagnostic (R1, WSP-007/R5)
And "PROP-127" can land first in the same way when "PROP-164" has no dependency but its merge is held by an even earlier done ticket that shares an edit with "PROP-164" and none with "PROP-127" (R1)

### S23: The plan shows which merge releases the waiting tester
Given the pre-merge state of "PROP-148" and "PROP-193" in S19
When the session runs `spec plan` through tickets.Plan, with no arguments, with both IDs in either order, or with only one of the two IDs
Then whenever "PROP-148" is requested it is in tickets.PlanResult.later at tickets.PlanEntry.wave 2, with a tickets.PlanEntry.after entry id "PROP-193" and reason "PROP-193 is done; merge ticket/PROP-193 first"; "PROP-193" takes no wave (R1, TKT-011/R1, TKT-011/R8, TKT-011/R9)
And the text has no "Merge order" section and the JSON has no tickets.PlanResult.mergeNotes, because "PROP-148" is not done (TKT-011/R9)
But if "PROP-147" is also running its reviewer, started before "PROP-148", and edits "PIP-009/S1" on its unmerged branch, which "PROP-148" also edits in this case, the tester is in Later at one more than the latest blocker wave; its tickets.PlanEntry.after names both "PROP-147" for the running overlap and "PROP-193" for the admission wait to merge (TKT-011/R8, TKT-011/R9)
And if "PROP-148" also depends on a ticket in a later numbered wave, its own wave is one more than that dependency's wave, with a third after entry for the dependency and both overlap reasons kept (TKT-011/R6, TKT-011/R8)
And once "PROP-193" lands, its wait disappears; "PROP-148" is in Start now only when otherwise startable (TKT-011/R9)

### S24: The plan notes a done ticket that may merge before an earlier done one
Given the done tickets "PROP-164", "PROP-127" and "PROP-176" in S22, with "PROP-164" depending on "PROP-176"
When the session runs `spec plan` through tickets.Plan for "PROP-164" and "PROP-127", or for only one of them, in text or JSON
Then the text section "Merge order" shows "PROP-164 waits on PROP-176; PROP-127 may merge first", and tickets.PlanResult.mergeNotes has that exact reason under id "PROP-127" (R1, TKT-011/R9)
And "PROP-127" has no wave or after entry (TKT-011/R1, TKT-011/R9)
But when "PROP-164" depends on "PROP-127" instead, or the earlier ticket is not done as in S20 or WSP-007/S29, neither output has a note for the pair (TKT-011/R9)

### S25: A three-ticket wait loop does not hold a done ticket's merge
Given "PROP-201" started before the done "PROP-203", and both have usable first-start evidence and recorded implementer stages that changed the same line of "src/app.ts" differently under format.Config.codeGlobs
And "PROP-201" has tester next because its reviewer asked for test changes, and that code path is the only shared edit between "PROP-201" and "PROP-203"
And the recorded spec diff of "PROP-201" edits "providers.ProviderId", and that of "PROP-203" edits "FMT-002/S12" and "FMT-002/S13"
And the external ticket store now records a dependency from "PROP-201" to the idle proposal "PROP-202", which started between the two, has usable first-start evidence and has an approved spec review and tester next
And the recorded spec diff of "PROP-202" adds "format.Config.testLoad" and edits the existing "FMT-002/S12", which it shares with "PROP-203"; "PROP-202" has no explicit dependency on "PROP-203"
When the session runs `spec plan` through tickets.Plan, requests `spec next PROP-203`, or runs `spec merge PROP-203 --format json` through workspace.Merge with the ordinary checks passing
Then the plan keeps the dependency wait from "PROP-201" to "PROP-202" and the start-admission wait from "PROP-202" to "PROP-203", and gives no merge note (R1, TKT-011/R9)
And next offers cli.Next.action "merge", or workspace.MergeResult.ok is true for "PROP-203"; after it lands the admission wait clears, while "PROP-201" still depends on "PROP-202" (R1, PIP-002/R2)

### S26: Unavailable merge-order facts refuse the decision
Given the two done tickets in S6, but the committed branch diff of "PROP-201" cannot be read, including when Git cannot determine its merge base
When the session runs `spec plan --format json` through tickets.Plan, `spec next PROP-202 --format json` or `spec merge PROP-202 --format json` through workspace.Merge
Then plan lists "PROP-202" only in tickets.PlanResult.blocked, next returns cli.Next.action "error", and merge returns workspace.MergeResult.ok false, each with the diagnostic "PROP-201: committed branch edits are unavailable", and neither branch moves (R3, TKT-011/R8, INV-022)
But when "PROP-201" is not done, its unreadable diff does not matter: next offers cli.Next.action "merge" for "PROP-202" and plan does not list it in tickets.PlanResult.blocked (R1, R3)

### S29: Edits to one file that merge cleanly hold nothing
Given "PROP-201" is running implementer and later-started "PROP-202" is otherwise ready for implementer, each in its own worktree with usable first-start evidence, and they have no dependency and share no edit but the ones below
And both branches committed edits to "src/app.ts" under format.Config.codeGlobs and both recorded diffs edit the screen "UI-001", each time in separate parts of the file, so a trial merge of the two branch tips has no conflict in either file, only in "notes.txt", which both branches changed and which is outside format.Config.codeGlobs and format.Config.testGlobs
When the session runs `spec plan` through tickets.Plan, or requests the implementer of "PROP-202" through pipeline.StartStage or, from the same initial state, `spec next PROP-202`
Then the plan lists "PROP-202" in tickets.PlanResult.now with no after entry for "PROP-201", and each request starts its implementer (R4, TKT-011/R2, PIP-002/R2)
When both tickets are instead done and unmerged and the ordinary merge checks pass, and the session runs `spec plan`, `spec next PROP-202` or `spec merge PROP-202 --format json` through workspace.Merge
Then the plan gives "PROP-202" no after entry, next offers cli.Next.action "merge", and workspace.MergeResult.ok is true while "PROP-201" stays unmerged (R1, R2, R4)
But if both also edit the text of the existing contract "providers.ProviderId" in ways that merge cleanly, the plan, stage requests and merge give the waits and refusals of S30 with "both change providers.ProviderId" (R2, R4)

### S30: Edits that clash in a trial merge hold the stage and the merge
Given the running and ready tickets in S29, but the two branches change the same line of "src/app.ts" differently, and both also change "src/api.ts" in ways that merge cleanly
When the session makes the plan, stage and merge requests of S29, each from its own initial state
Then the plan puts "PROP-202" in tickets.PlanResult.later after "PROP-201" with the reason "both change src/app.ts", the direct start refuses with pipeline.StageRefused and that reason, and `spec next PROP-202` returns cli.Next.reason.kind "overlap" with it (R4, TKT-011/R2, PIP-002/R2)
And with both tickets done, next waits and the merge refuses, each with "merge PROP-201 first: both change src/app.ts" (R1, R2, R4)
And when the branches instead change the same line of "UI-001" differently and nothing else clashes, the same responses name "UI-001" (R2, R4)
And when "PROP-201" instead renames "src/app.ts" to "src/main.ts" and both branches change the same line of it differently, so the trial merge conflicts in "src/main.ts", the same responses name "src/main.ts"; when it instead deletes "src/app.ts" and "PROP-202" edits that file, they name "src/app.ts" (R4)
And a ".gitattributes" with "src/app.ts merge=union" that is uncommitted in the checkout where `spec plan` runs, or committed only on a ticket branch, does not remove the plan's wait; committed on the base branch, it puts "PROP-202" in tickets.PlanResult.now with no after entry for "PROP-201" (R4, INV-022)

## Rules
- R1: `spec plan`, `spec next` and `spec merge` use the same merge-order decision for a done, unmerged ticket (TKT-011/R9). An earlier-started ticket holds its merge only when that ticket is itself done and unmerged, the two branches share an edit (R2), and neither an explicit dependency nor this same merge order holds the earlier ticket's own merge. Use the first-stage order of PIP-002/R2. An open, blocked or running ticket never holds a merge: its next file-changing stage waits for the done ticket to land (PIP-002/R2), and its next sync brings that work in (PIP-002/R6). The done ticket's own explicit dependencies still have to land (TKT-011/R6). Merge refuses with "merge <ID> first: both change <unit-or-path>" for the earliest qualifying predecessor. Next reports that diagnostic as an overlap wait and the plan shows the order and reasons (TKT-011/R1, TKT-011/R9). The ordinary merge gate and subsequent branch sync still apply (INV-002, PIP-002/R6).
- R2: Use the committed edits on each branch since its merge base with the configured base branch. Compare spec units at the granularity of PIP-031/R1, PIP-031/R2 and PIP-031/R3. Use actual edited units, with the more specific unit named for a whole-unit edit intersecting one of its members, scenarios or rules. Reach, declared scope and disjoint numbered edits cannot establish the shared edit (INV-022). An independently added ID exempt under TKT-011/R3 is resolved by the ordinary merge candidate under PIP-035/R5. Compare file paths only if they match format.Config.codeGlobs or format.Config.testGlobs of the base revision. Exclude paths under the spec root, paths selected by format.Config.specGlobs, ticket-store files, and generated paths handled by PIP-002/R6, including legacy "generatedGlobs" (FMT-002/R9). Use the committed Git checkout-relative paths as written, with case preserved, regardless of how the checkout or spec root was reached. A screen or path that both branches edited is a shared edit only when it clashes under R4. For each predecessor choose the first shared spec unit in ID order, or, if there are no shared units, the clashing path R4 names. Use this same choice in merge, next and plan.
- R3: The merge-order decision needs facts only about done, unmerged tickets; a missing fact about any other ticket never refuses it (S8, S26). If the first-start evidence of either of two done tickets that share an edit is unavailable after the PIP-002/R2 fallback, report "<ID>: first-stage start evidence is unavailable" for the ticket whose timing is missing (S8, S17, INV-017). When a committed diff needed to compare two done tickets, or its merge base, cannot be read, report "<ID>: committed branch edits are unavailable". Missing required facts refuse the merge-order decision. Next returns an error, merge refuses, and the plan puts the affected ticket only under Needs a person (S26, TKT-011/R8).
- R4: When two branches changed the same eligible path (R2), or both recorded diffs edit the same screen, a trial merge of the two committed branch tips decides whether those edits clash, for plan, stage starts, next and merge order alike. Paths clash when Git lists an eligible path that either branch changed as conflicting, whatever the kind of conflict, such as a deletion against an edit; name the first such path in ascending case-sensitive order. A screen clashes when it reports a conflict in that screen's file. Conflicts in other files do not count, and a clean trial merge never clears a shared edit of any other spec unit. Use `git merge-tree --write-tree`, taking ".gitattributes" from the base revision and not from a checkout or ticket branch (INV-022). Git settings kept outside the commits, such as ".git/info/attributes", apply as in any other merge. Git 2.41 added `--attr-source`, which reads attributes from a named revision ([release notes](https://github.com/git/git/blob/v2.41.0/Documentation/RelNotes/2.41.0.txt)); an older Git gives no readable trial merge. Exit 0 is a clean merge, and exit 1 with a list of paths is a conflict in those paths ([Git manual](https://git-scm.com/docs/git-merge-tree#_exit_status)). On any other result every shared path and screen clashes, and the path named is the first shared eligible path. A screen counted as edited because a recorded diff is unreadable (PIP-031/R1) clashes without a trial merge. Run a trial merge only for a pair with such a path or screen, at most once per pair of tips in one command. It changes no branch, index or working tree and leaves no object in the repository.

## Out of scope
- Calculating footprints or changing stage order.
