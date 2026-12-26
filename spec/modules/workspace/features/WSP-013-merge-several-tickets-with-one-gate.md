---
id: WSP-013
title: Merge several done tickets with one gate
module: workspace
status: active
decisions: [ADR-048, ADR-081]
invariants: [INV-002, INV-024]
---
## Intent
Done tickets named in one `spec merge` share one full test run, so a queue of finished work lands sooner. Each ticket keeps its own merge commit. When the shared gate fails, the tickets merge one at a time, so a bad ticket never holds back or blames a good one.

## Behaviour
### S1: Three tickets land after one gate
Given "main" is at B, and done tickets "TASK-101", "TASK-102" and "TASK-103" change different files
When "spec merge TASK-101 TASK-102 TASK-103" runs through workspace.Merge and every gate step passes
Then lint, each merge-eligible check and the full test command run once, on a result that holds all three changes (R2, INV-002)
And the first-parent line of "main" gains three merge commits from B in that order, each with its own ticket's tip as second parent and exactly one trailer, "Spec-Ticket: <ID>" (R2, WSP-006/R3, WSP-011/R1)
And stdout has the line "<ID>: merged (<commit>)" for each ticket in that order, naming its own merge commit, and the exit code is 0 (R3)
And `spec verify-history` reports clean history (INS-016/R1, INS-016/R12)

### S2: The base moves once, to the tested commit
Given "main" is at B and the full tests pause on a batch of "TASK-101" and "TASK-102"
When "spec merge --status" runs through workspace.MergeStatus, and then the tests pass
Then status prints "merge running: TASK-101, tests since <time in UTC>", while "main" and its checkout still show B (R2, INV-002)
And afterwards "main" has moved once, from B straight to the merge commit of "TASK-102" that the tests ran on (R3, INV-002)

### S3: A failing ticket is found by merging one at a time
Given "TASK-101", "TASK-102" and "TASK-103" are done, and "restores a draft" fails on every result that holds "TASK-102"
When "spec merge TASK-101 TASK-102 TASK-103" runs through workspace.Merge
Then stderr has the line "TASK-101, TASK-102, TASK-103: batch not merged, tests failed; merging one at a time" (R4)
And "TASK-101" and "TASK-103" land, each after its own full run (R4)
And "TASK-102" fails with workspace.MergedTestsFail and reopens for that test as in WSP-010/S1 (R4, WSP-010/R2)
And tickets.Ticket.history of "TASK-101" and "TASK-103" has no "reopened" entry (R4)
And stdout has one line per ticket in the order given, and the exit code is 1 (R4)

### S4: Tickets that break lint only together
Given "TASK-101" and "TASK-102" each pass lint alone on "main", but a result that holds both has a lint error
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then stderr has "TASK-101, TASK-102: batch not merged, lint failed; merging one at a time", and no test command runs on the batch (R4)
And "TASK-101" lands, and "TASK-102" fails with workspace.MergedLintFails (R4, INV-002)

### S5: A batch run without results decides nothing
Given the full test command reaches its time limit on a result that holds both "TASK-101" and "TASK-102", and passes on each alone
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then no rerun starts on the batch, and stderr has "TASK-101, TASK-102: batch not merged, tests failed; merging one at a time" (R4, WSP-010/R1)
And "TASK-101" is merged alone next, and neither ticket is reopened for the batch's run (R4)

### S6: An interrupted batch lands nothing
Given the full tests are running on a result that holds both "TASK-101" and "TASK-102"
When the caller interrupts "spec merge TASK-101 TASK-102", started through workspace.Merge
Then the command ends without merging either ticket or starting a merge of one alone (R5)
And "main" has not moved, both tickets are still done, and no temporary ref, temporary worktree or merge lock remains (R5, INV-002)

### S7: A refused ticket does not split the batch
Given "TASK-101" and "TASK-103" are done, "TASK-102" is blocked, and "TASK-999" does not exist
When "spec merge TASK-101 TASK-102 TASK-999 TASK-103" runs through workspace.Merge
Then one full test run covers "TASK-101" and "TASK-103", and both land (R1)
And stdout has four lines in the order given, with workspace.TicketNotDone for "TASK-102" and workspace.TicketNotFound for "TASK-999", and the exit code is 1 (R1)

### S21: A conflict with an earlier ticket ends the batch
Given four done tickets, where only "TASK-101" and "TASK-103" conflict, in "src/export.ts"
When "spec merge TASK-101 TASK-102 TASK-103 TASK-104" runs through workspace.Merge and all tests pass
Then "TASK-101" and "TASK-102" land after one full run (R1)
And only then is "TASK-103" tried, and it fails with workspace.MergeConflict (R1, WSP-006/R2)
And "TASK-104" lands after a second full run (R1)

### S22: An earlier ticket in the batch meets a dependency
Given done "TASK-102" lists done "TASK-101" in tickets.Ticket.depends_on, and neither has landed
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then both land after one full run, "TASK-101" first (R1, WSP-007/R5)

### S23: Unlanded work never reaches another ticket's branch
Given done proposals "PROP-201" and "PROP-202" clash only as in PIP-035/S16, so the second needs a branch sync once the first lands
When "spec merge TASK-101 PROP-201 PROP-202" runs through workspace.Merge and all tests pass
Then done "TASK-101" and "PROP-201" land after one full run, and "ticket/PROP-202" does not move before that (R1)
And "PROP-202" is then synced with "main" and merged after its own full run (R1, PIP-035/R5)

### S24: A config change is in force for the next ticket
Given done "TASK-101" adds "sh new-check.sh" to format.Config.checkCommands, and done "TASK-102" changes another file
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then "TASK-101" lands alone under the old config, and the gate of "TASK-102" runs "sh new-check.sh" and its own full test run (R1, INV-002)

### S25: With afterMerge set, tickets merge one at a time
Given the base config sets format.Config.afterMerge, and "TASK-101" and "TASK-102" are done
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then each ticket gets its own full test run and its own afterMerge run, and "TASK-102" is merged onto the result of the first (R1, WSP-006/R6)

### S26: Ticket archive commits do not repeat the batch's tests
Given a batch of "TASK-101" and "TASK-102" passes its tests under the default format.Config.checkCache
When "spec merge TASK-101 TASK-102" runs through workspace.Merge and someone archives closed tickets on "main" during the tests
Then both tickets land on top of the archive commit, each with its own merge commit and tested ticket tip (R3, WSP-011/R9)
And the full test command runs once overall (R3, WSP-011/R9)

### S27: A base that keeps moving refuses the whole batch
Given "TASK-101" and "TASK-102" are done
When "spec merge TASK-101 TASK-102" runs through workspace.Merge and someone commits a source change on "main" during each full test run
Then after the second run each ticket fails with workspace.MergeBaseMoved, naming its own ID in the command to run again (R3, WSP-011/R3)
And no third run starts, neither ticket lands, and both commits stay on "main" (R3, INV-002)

### S28: A publication refusal covers every ticket in the batch
Given a batch of "TASK-101" and "TASK-102", where only "TASK-102" changes "src/app.ts"
When "spec merge TASK-101 TASK-102" runs through workspace.Merge and someone edits "src/app.ts" in the base checkout while the tests run and pass
Then both tickets fail with workspace.BaseBranchDirty, "main" does not move, and the edit is kept (R3, INV-002)
And no ticket is then tried alone, and the exit code is 1 (R3)

### S29: A second merge waits for the whole batch
Given the full tests are running on a batch of "TASK-101" and "TASK-102"
When another "spec merge TASK-102" starts through workspace.Merge and waits more than a minute
Then its waiting notice names "TASK-101" as the lock holder (R2, WSP-011/R4)
And once the batch has landed, it fails with workspace.AlreadyMerged and starts no gate (R3, WSP-007/R1)

### S17: The next merge clears what a killed batch left
Given "spec merge TASK-101 TASK-102" was killed outright during the batch's full tests, and no process still uses its temporary worktree
When "spec merge TASK-101 TASK-102" runs again through workspace.Merge and all tests pass
Then it first clears the killed run's lock, temporary ref and temporary worktree as in WSP-011/S16, and both tickets land after one full run (R5, INV-024)

### S18: An earlier ticket in the batch meets the merge order
Given done "PROP-202" must merge after done "PROP-201" under PIP-027/R1, and its candidate needs no sync
When "spec merge PROP-201 PROP-202" runs through workspace.Merge and all tests pass
Then both land after one full run, "PROP-201" first (R1)

### S19: After a failed batch, a dependent ticket still waits
Given done "TASK-102" lists done "TASK-101" in tickets.Ticket.depends_on, and the tests fail on every result that holds "TASK-101"
When "spec merge TASK-101 TASK-102" runs through workspace.Merge
Then stderr says the batch was not merged, and "TASK-101" fails with workspace.MergedTestsFail after its own full run (R4)
And "TASK-102" is refused with the dependency diagnostic naming "TASK-101", starts no gate and stays done (R4, WSP-007/R5)

### S20: A ticket named twice lands once
Given "TASK-101" is done
When "spec merge TASK-101 TASK-101" runs through workspace.Merge and all tests pass
Then it lands after one full run, the second mention fails with workspace.AlreadyMerged, and the exit code is 1 (R1, WSP-007/R1)

## Rules
- R1: A ticket that passes its own merge checks under the merge lock (WSP-007) starts a batch, and the tickets after it join in the order given. A ticket that WSP-007 refuses on the current base, for a reason other than a dependency or merge order, gets that refusal and is passed over. Any other ticket joins only when its dependencies and merge order are met with the earlier batch tickets counted as landed, its branch is not already in the preceding candidate, and its candidate can be prepared on that one with no sync of its branch (PIP-035/R5). The first ticket that cannot join ends the batch, and the command goes on from it afterwards. A ticket whose branch changes the committed spec config always merges alone. With format.Config.afterMerge set on the base, every ticket does. A ticket alone follows the ordinary merge rules.
- R2: Prepare one candidate per ticket under WSP-011/R1 and R2. The first has the base tip as first parent, and each later one has the preceding candidate. Run the gate of WSP-011/R2 and WSP-010/R1 once, on the last candidate, with the attempt's base revision as its base. Where WSP-011 names the merge's ticket (temporary ref and worktree, SPEC_TICKET, lock holder, notices and status), use the batch's first ticket.
- R3: Publish the batch under WSP-011/R3 with one fast-forward from the first candidate's first parent to the last candidate. A moved base follows WSP-011/R3 and R9 for the batch as a whole: a fresh gate forms the batch again on the new base, and a ticket-only advance rebuilds every candidate. A refusal at publication refuses every ticket in the batch for that reason, and none is tried alone. After publication, clean up each ticket under WSP-006/R8.
- R4: When a gate step fails or gives no result, discard the candidates and print "<IDs>: batch not merged, <step> failed; merging one at a time" on stderr. <IDs> are the batch's tickets joined by ", ", and <step> is "lint", "check: <command>" or "tests", escaped as in WSP-011/R5. Then merge those tickets in order, each as an ordinary merge. The failed batch itself refuses and reopens no ticket, and its failures are not evidence under WSP-010/R2.
- R5: Interrupting the command during a batch ends it with no ticket of the batch landed and none tried alone. Cleanup follows WSP-011/R1.

## Out of scope
- Finding the failing ticket by halving the batch
- Batching tickets named in separate `spec merge` commands
- Landing work without done tickets: WSP-012
