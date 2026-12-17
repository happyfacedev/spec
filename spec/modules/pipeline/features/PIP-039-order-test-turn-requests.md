---
id: PIP-039
title: Serve test-turn requests in priority order
module: pipeline
status: active
invariants: [INV-002, INV-015, INV-016]
---
## Intent
A test run for `spec merge` gets the next available test turn ahead of other waiting runs. Runs of the same priority are served in request order. A run must still hold its turn when it starts a test command.

## Behaviour
### S1: A waiting merge takes the next turn
Given the only turn is held by a running test command, and a stage test run from `spec check-report` or `spec ticket advance` has asked for a turn and is waiting
When `spec merge` asks for a turn for its candidate's test run through workspace.Merge while the stage run is waiting and before the holder releases its turn
Then the holder keeps its turn through the end of its run, and the merge gets that turn on release ahead of the stage run even if the stage run checks for a free turn first (R1)
And the stage run can take the turn once the merge has given it back, and the merge still needs passing results from its own candidate before publication (R1, INV-002)

### S2: Other test runs keep their places while they wait
Given the only turn is held, and `spec check-report` asks for a turn from a ticket worktree before `spec gaps` asks from the main checkout
When the holder finishes while both requests are waiting, both waiters next check for a turn in reverse order, and a new `spec test` through pipeline.RunTests asks from a worktree reached by a symlink before the first waiter checks again
Then the runs take their turns in the order they asked: `spec check-report`, `spec gaps`, then `spec test` (R1)

### S3: A dead waiter loses its place
Given the only turn is held and `spec check-report`, `spec test` through pipeline.RunTests, then `spec gaps` have asked for it in that order
When the first waiter is killed outright before it takes the turn, the holder gives the turn back, and `spec gaps` checks for the turn before `spec test`
Then `spec test` takes the freed turn and `spec gaps` follows, even if the killed waiter's process number is now used by another process (R1)
And if the first request instead cannot be recognized or its requester cannot be verified, it likewise does not delay the other waiters or supply a test result (R1, INV-016)

### S4: A turn removed before the first test command must be taken again
Given a `spec test` run through pipeline.RunTests holds the only turn while waiting for load, has started no test command, and a second run is already waiting for the turn
When a person removes the holder's pipeline.TestRunTurn record or the whole turn folder before the first run's load wait ends
Then the first run starts no test command under the lost turn and joins the queue as a new request (R2)
And the second run takes the freed turn ahead of the first whether it belongs to a merge or another command, even when the folder has to be made again (PIP-009/R3, R1, R2)
And the first run starts only after it has a new valid turn and completes any remaining load wait, with its full test time and no test result from waiting (PIP-009/R2, PIP-009/R6, R2, INV-016)

### S5: A retry or rerun also needs a turn when it starts
Given a stage check's first test command has timed out with a retry due, or has finished with a failure eligible for a gate rerun, and another stage run is waiting for the only turn
When a person removes the first run's pipeline.TestRunTurn record before the retry or rerun starts
Then the waiting stage run takes the freed turn first, and the first run's retry or rerun starts only after it takes a new turn in queue order (R1, R2)
And the wait does not clear a failure, count as an extra invocation or use a report attempt, and the resumed invocation gets its full test time (PIP-009/R2, R2, INV-015, INV-016)

### S6: A request can use capacity its predecessor cannot use
Given a running test command holds one turn, a waiting stage check's checkout sets format.Config.maxTestRuns to 1, and no merge has requested a turn
When a later `spec test` through pipeline.RunTests requests a turn from a worktree where format.Config.maxTestRuns is 2
Then the later run takes the second turn while the earlier run keeps its place and waits for both held turns to be free (PIP-009/R5, R1)
But when both checkouts set format.Config.maxTestRuns to 2 and both runs are waiting behind two holders, the earlier requester takes the first freed turn and the later requester takes the next one (PIP-009/R5, R1)

### S7: An unverifiable turn cannot authorize a start
Given a `spec test` run through pipeline.RunTests took its own turn and has started no test command
When its pipeline.TestRunTurn record becomes unreadable, invalid or is replaced before the command starts
Then the run cannot start under that record and asks for a new turn (R2)
And if the turn folder cannot be restored or written, the run keeps waiting without starting its test command or giving a result, until it can take a new turn or the caller stops it (R2, INV-016)
And if another run takes the freed turn, its record remains when the first run resumes waiting or is stopped (R2)

## Rules
- R1: For runs that request their own turn, spec shares one order of requests across the repository described in PIP-009/R3. A run asks when it reaches the test gate or is otherwise ready to take a test turn. Among the waiting requests that can take a turn under their own format.Config.maxTestRuns (PIP-009/R5), admit a `spec merge` request before any of the other four commands. Within each group, admit in the order spec received the requests, including when a later waiter checks availability first or when a new request arrives while an earlier one waits. Establish the order once for requests received together. A request that cannot take a turn under its own limit keeps its place while eligible requests can use free capacity. Priority never displaces a holder. Each request stops waiting when it takes the turn, is stopped, or its requesting process is gone; reuse of a process number does not carry over a place. Disregard unknown or unverifiable requests. Freeing a held turn, including by removing its folder, does not change the order of other waiting requests. A CLI version that takes turns but predates this rule still holds a turn under PIP-009/R3; its requests do not participate in this ordering. The initial admission fallback in PIP-009/R3 still applies when a turn cannot be kept.
- R2: Immediately before each attempt to start a test command, including a retry or gate rerun and after any load wait, verify that the run still holds its own valid pipeline.TestRunTurn. An absent, unreadable, invalid or replaced record does not authorize the attempt. The run asks again under R1 at the position of a new request and must hold a valid turn before attempting to start. It waits for one even if the initial admission fallback in PIP-009/R3 would have allowed a first run without a turn. In this case check load under PIP-009/R6 again after taking the replacement turn, within the remaining load-wait budget for this invocation. Time waiting for the replacement turn uses none of the load-wait or test-time budget, does not count as a test invocation, and supplies no results. A run releases only the turn it still holds. Removing a record after an invocation has started frees that turn as in PIP-009/R3 and does not stop that invocation. R2 applies to runs that took a turn of their own; the nested and initial turnless cases follow PIP-009/R3.

## Out of scope
- Which commands need a test turn and how a holder gives one back (PIP-009)
- The order in which merges take the merge lock (WSP-011)
