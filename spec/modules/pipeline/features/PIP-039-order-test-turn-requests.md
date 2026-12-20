---
id: PIP-039
title: Serve test-turn requests in priority order
module: pipeline
status: active
writes: [pipeline.TestRunTurn]
observes: [pipeline.CheckCouldNotRun, pipeline.NoTestResults]
invariants: [INV-002, INV-015, INV-016]
retired: [S10, S15]
---
## Intent
A test run for `spec merge` gets the next available test turn ahead of other waiting runs, but it passes each waiting run at most once: back-to-back merges cannot starve a waiting stage recording. Runs of the same priority are served in request order. A run must still hold its turn when it starts a test command.

## Behaviour
### S1: A waiting merge takes the next turn
Given a running test command holds the only turn, and a stage test run from `spec check-report` or `spec ticket advance` has emitted its first turn-wait notice
When `spec merge` through workspace.Merge emits its first turn-wait notice, its process is suspended, and the holder is released with both requests present
Then each notice confirms that its pipeline.TestRunTurn request was already visible with its command and effective limit, and neither request displaced the holder (R1)
And while the merge process remains suspended, the stage run still waits and its next notice says "<command>: waiting for a test turn" even though no turn is held (R1, PIP-009/R4)
And when the merge resumes, it takes the free turn and its request leaves the queue, and the stage run starts only after the merge's test gate gives up its turn (R1)
And publication still requires passing results from the merge's own candidate (INV-002)

### S2: Other test runs keep their places while they wait
Given a running test command holds the only turn, and the first turn-wait notices are observed in succession for `spec check-report` from a ticket worktree and `spec gaps` from the main checkout
And both pipeline.TestRunTurn request records are in the same request folder, with distinct increasing pipeline.TestRunTurn.requestedAt values
When the first two waiters are suspended, the holder finishes, and a new `spec test` through pipeline.RunTests asks from a worktree reached through a symlink with both earlier records still present
Then the newcomer publishes its later pipeline.TestRunTurn request in that same folder and prints its first turn-wait notice while the turn is free (R1, PIP-009/R4)
And resuming `spec gaps` alone gives a turn-wait notice with the turn still free, and resuming `spec check-report` lets it take the turn ahead of both others (R1)
And when `spec check-report` finishes, `spec gaps` takes the next turn ahead of `spec test` (R1)

### S3: A dead waiter loses its place
Given the only turn is held and the pipeline.TestRunTurn request records for `spec check-report`, `spec test` through pipeline.RunTests, then `spec gaps` are visible in that order
When the first waiter is killed outright and its exit is observed before releasing the holder
Then its leftover request is ignored, including if another process uses its process number, and `spec test` takes the freed turn ahead of `spec gaps` (R1)
And the killed waiter supplies no test result (INV-016)

### S4: A turn removed before the first test command must be taken again
Given a `spec test` run through pipeline.RunTests holds the only turn in a load wait, and a stage check and then a merge through workspace.Merge have both published their requests, as shown by their first turn-wait notices
When a person removes the holder's pipeline.TestRunTurn file or moves the whole turn folder away while the load remains high and before the holder's next launch check
Then the merge takes the freed turn first and the stage check follows, with their request records and priority unaltered by removal of the held turn (PIP-009/R3, R1)
And when load falls below the threshold while the merge holds the turn, the first run starts no command under its lost turn and publishes a fresh pipeline.TestRunTurn request behind the stage check (R1, R2)
And if load has risen again when it takes the new turn, only the unspent part of that invocation's load budget is available, excluding time spent waiting for the replacement turn, and it starts with its full test time and no results from either wait (PIP-009/R2, PIP-009/R6, R2, INV-016)

### S5: A retry or rerun also needs a turn when it starts
Given another stage run has published a request for the only turn and the holder's stage check is waiting for load before a timeout retry or a rerun of named failures
When a person removes the first run's pipeline.TestRunTurn record while the load remains high and before the retry or rerun's last ownership check
Then the waiting stage run takes the freed turn first, and the first run's retry or rerun starts only after it takes a new turn in queue order (R1, R2)
And the wait does not clear a failure, count as an extra invocation or use a report attempt, and the resumed invocation gets its full test time (PIP-009/R2, R2, INV-015, INV-016)

### S6: A request can use capacity its predecessor cannot use
Given a running test command holds one turn and a stage check has published a pipeline.TestRunTurn request with format.Config.maxTestRuns set to 1
And the primary checkout sets format.LocalConfig.maxTestRuns to 2
When a later `spec test` through pipeline.RunTests requests a turn from a worktree where format.Config.maxTestRuns is omitted
Then the later run takes the second turn while the earlier run keeps its place and waits until no turns are held (PIP-009/R5, R1)
And if the earlier request is from `spec merge` with that limit of 1, the later request with limit 2 can still take the second turn (PIP-009/R5, R1)
But when both requests have limit 2 and the same priority, and both are present behind two holders before either holder is released, the earlier requester takes the first freed turn and the later requester takes the next one (PIP-009/R5, R1)

### S7: An unverifiable turn cannot authorize a start
Given a `spec test` run through pipeline.RunTests has its own pipeline.TestRunTurn and is waiting for load before its first test command
When a person makes the held record unreadable or invalid, replaces it with a different valid record for the same pid while leaving the acquisition file in place, or removes or changes the separate pipeline.TestRunTurn.acquisitionId before releasing the load wait
Then the run does not start under that record and publishes a new pipeline.TestRunTurn request, and when it can take a turn it uses a fresh pipeline.TestRunTurn.acquisitionId (R2)
And a valid replacement record and a valid record without a matching acquisition ID stay intact while the first run waits for its replacement turn and after it is stopped; only the first run's own new turn replaces that file, and other runs' turns stay intact (R1, R2)
But if the only change is the file's modification time within the current boot, the run starts with its original pipeline.TestRunTurn.acquisitionId (R2)
And if the folder instead becomes a regular file before releasing the load wait, the run prints "spec test: cannot keep a required test turn in <git folder>/spec-test-runs; waiting for access" on stderr and stays waiting without starting or giving a result, until it can take a turn or the caller stops it (PIP-009/R4, R2, INV-016)

### S8: A forged merge request gets no priority
Given the only turn is held, an earlier `spec test` through pipeline.RunTests and then a stage check are waiting with visible pipeline.TestRunTurn request records, and a live process outside spec is running
When someone adds a well-formed earlier `spec merge` request naming the non-spec process and edits the stage check's pipeline.TestRunTurn.command to `spec merge` before releasing the holder
Then neither claim gets merge priority or holds a place on the strength of the forged file, and `spec test` takes the turn first (R1, INV-016)
And the stage check's new request uses its real command and its own configured limit, and no forged claim supplies a result (R1, INV-016)

### S9: A waiter whose request is lost asks again
Given a running command holds the only turn and two waiters of the same priority have published their pipeline.TestRunTurn request records in order
When a person deletes the first waiter's request or makes its contents unreadable while the holder is still running and the request clock has advanced past both stamps
Then the first waiter publishes a pipeline.TestRunTurn request with a fresh pipeline.TestRunTurn.requestId at the end of its priority group (R1)
And when the holder finishes with both records again visible, the originally second waiter takes the turn first (R1)
But if the request folder is a regular file when an ordering-aware run reaches admission and the turn folder is writable, the run prints "<command>: cannot keep a test turn request in <git folder>/spec-test-requests; waiting for access" on stderr and starts no test command until it can publish its request and take a turn (R1, PIP-009/R4)

### S11: A pinned CLI can still hold a turn without ordering its requests
Given the only turn is held by an older pinned CLI that keeps turn records but does not publish pipeline.TestRunTurn request files, and a current `spec merge` through workspace.Merge has published its request
And a stage check on that pinned CLI has printed its first waiting notice
When the holder is released while the merge process is suspended with its request still present
Then the pinned stage check takes the freed turn ahead of the merge and publishes a held-turn record without a request record (R1, PIP-009/R3)
And when the merge resumes while that stage check holds the turn, it counts the older holder and keeps its place until the turn is free (R1)

### S12: A pinned CLI waits for a current holder
Given an ordering-aware `spec test` through pipeline.RunTests holds the only turn in the main checkout and its test command is still running
When a `spec test` pinned at `c91e3647` requests a turn from another worktree of the same repository
Then the holder's pipeline.TestRunTurn JSON record parses to an object equal to the one with its process number as `pid`, `spec test` as `command`, null as `ticket`, its acquisition time as `startedAt`, and `main` as `location`, and the pipeline.TestRunTurn.acquisitionId is in the sibling acquisition file (R1, R2)
And while the holder is still running, the pinned CLI names it in the first and next test-turn wait notices, leaves both files intact, and keeps its own test command waiting (R1, PIP-009/R3, PIP-009/R4)
And when the current holder gives up its turn, both files are removed and the pinned CLI starts its test command (R1, R2)

### S13: Repeated rejection of a newly taken turn ends the invocation
Given the first invocation has an effective test limit of 120 seconds, the load-wait cap is zero and a free turn is available, and each of the run's first three newly taken turns is removed before its last ownership check
When standalone `spec test` through pipeline.RunTests, or a required stage test run from `spec check-report` or `spec ticket advance`, attempts to start the test command
Then the first and second rejections each produce one new pipeline.TestRunTurn request when the run next has a chance to publish after 100 ms and 200 ms respectively have elapsed since the rejection, even if the wall clock changes during the delay (R2)
And a second eligible run can take the free turn during that delay, while stopping the original run during the delay prevents its next request and any test command (R1, R2)
And if the run continues, its third rejection ends the invocation without a fourth request, without starting the test command and without leaving its own request or a turn it still owns (R2, PIP-009/R6, INV-016)
And standalone `spec test` gives pipeline.NoTestResults, exits 1 and prints "spec test: could not verify the test turn after 3 attempts" on stderr; with `--format json` it exits 1 and stdout parses to a pipeline.TestRun object equal to `{"exitCode":null,"tests":[],"error":"could not verify the test turn after 3 attempts","elapsedSeconds":0,"limitSeconds":120,"startLoad":null,"endLoad":null,"loadWaitSeconds":0}` (R2, PIP-022/R1)
And the stage check reports "the test command gave no results: could not verify the test turn after 3 attempts" as its only test problem, and advance of an otherwise valid report gives pipeline.CheckCouldNotRun with exit 3 and the stderr line "the check could not run: the test command gave no results: could not verify the test turn after 3 attempts", without recording or counting a refusal (R2, PIP-022/R1, INV-015)
But when the third turn survives the check, the invocation starts once with its full test-time budget, and a later retry or rerun has its own count of rejections (R2, PIP-009/R2)

### S14: An incomplete process check preserves the waiting order
Given the only turn is held and a genuine earlier waiter and a later waiter have published eligible pipeline.TestRunTurn requests of equal priority
When the holder gives up the turn while the earlier waiter is suspended, and the later waiter's process inspection reaches its one-second deadline or `ps` errors, exits nonzero or overflows its output limit
Then even with partial output or no output, the later waiter publishes no held turn, starts no test command, supplies no result, and keeps its original pipeline.TestRunTurn.requestId and pipeline.TestRunTurn.requestedAt through repeated incomplete inspections (R1, INV-016)
And with both folders accessible it gives the ordinary turn-wait notice and retries on a later poll; a successful inspection while the earlier waiter is still suspended keeps the later one waiting (R1, PIP-009/R4)
And when the earlier waiter resumes, it takes the turn first, and the later waiter takes it after the earlier waiter releases it (R1)

### S17: A run never waits on a record that names its own process
Given format.Config.maxTestRuns is not set, a `spec test` run through pipeline.RunTests in the main checkout holds the only turn as process 4242 and is waiting for load before its first test command, and `spec check-report` on "PROP-112" has printed its first turn-wait notice naming that run
When a person writes a different pipeline.TestRunTurn.acquisitionId into "<git folder>/spec-test-runs/4242.acquisition", leaving the valid held record "<git folder>/spec-test-runs/4242" in place, and the load then falls below the threshold
Then process 4242 starts no test command under that record and publishes a new pipeline.TestRunTurn request, and none of its turn-wait notices names "(pid 4242)" (R1, R2, PIP-009/R4)
And `spec check-report` keeps counting the record of process 4242 as a holder and keeps waiting while that record is valid (R1, PIP-009/R3)
And process 4242 then takes its replacement turn without anyone removing a file: "<git folder>/spec-test-runs/4242" holds its new record, "4242.acquisition" holds a fresh pipeline.TestRunTurn.acquisitionId different from the one the person wrote, and its test command starts with its full test time (R1, R2, PIP-009/R2)
And when its test command ends, both files are removed and `spec check-report` takes the turn (R2, PIP-009/R3)
And a run that finds a valid held record already named after its own process number when it first asks for a turn, left by an earlier process with that number, takes the free turn without waiting and replaces that record with its own (R1, PIP-009/R3)

### S20: A merge passes a waiting stage run only once
Given a running `spec test` through pipeline.RunTests holds the only turn, and a stage test run from `spec check-report` and then `spec merge` through workspace.Merge have each emitted their first turn-wait notice
When the holder finishes, the merge takes the turn, and while the merge's test command runs a second `spec merge` publishes its pipeline.TestRunTurn request and emits its first turn-wait notice
Then "<git folder>/spec-test-requests/<pid>.passed" for the stage run's process holds the stage run's pipeline.TestRunTurn.requestId (R3)
And when the first merge gives up its turn while the stage run's process is suspended, the second merge keeps waiting with its ordinary turn-wait notice and the turn stays free (R3, PIP-009/R4)
And when the stage run resumes, it takes the turn ahead of the second merge, and its passed mark is gone once its request leaves the queue (R3, R1)
And the second merge takes the next turn when the stage run gives it up (R1)

### S21: A passed mark counts only for the request it names
Given a merge has taken the only turn ahead of a waiting `spec gaps` run, so the `spec gaps` request has a passed mark naming its pipeline.TestRunTurn.requestId
When a person deletes the `spec gaps` request, its waiter asks again with a fresh pipeline.TestRunTurn.requestId, a second `spec merge` through workspace.Merge then emits its first turn-wait notice, and the holder finishes
Then the second merge takes the turn ahead of `spec gaps`, because the renewed request starts unmarked and the old mark names another request ID (R3, R1)
And once a run has read the request folder, the old `<pid>.passed` file is gone, and so is any `<pid>.passed` file with no corresponding request file (R3)
But when either the request or the mark changes after a run reads a stale pair and before its final cleanup check, that cleanup leaves the current mark intact (R3)
But if someone instead writes a mark naming the new pipeline.TestRunTurn.requestId, `spec gaps` takes the turn ahead of the second merge, which asked after it, still runs its own test command and gives only its own result (R3, INV-016)

### S22: Each waiting stage run waits behind at most one later merge
Given a running `spec test` through pipeline.RunTests holds the only turn, two stage test runs from `spec check-report` have emitted their first turn-wait notices in order, and then `spec merge` through workspace.Merge has done the same
When the holder finishes, the merge takes the turn, and while it runs a second `spec merge` through workspace.Merge emits its first turn-wait notice
Then both stage runs have a `<pid>.passed` mark naming their own pipeline.TestRunTurn.requestId (R3)
And when the first merge gives up its turn, the first stage run takes the next turn and then the second stage run takes the one after it, each ahead of the second merge (R3, R1)
And the second merge takes the turn only after both stage runs have given theirs up (R1)

### S23: Failure to publish the second mark defers the merge
Given three eligible verified stage requests precede a waiting `spec merge` through workspace.Merge in R1 request order, and a running test command holds the only turn
When the holder finishes and publication of the second stage request's mark fails
Then the merge publishes the first request's mark, stops at the failure and leaves the third request unmarked. The first mark may remain (R3)
And the merge removes its provisional pipeline.TestRunTurn held record and pipeline.TestRunTurn.acquisitionId, and its request retains the same pipeline.TestRunTurn.requestId and pipeline.TestRunTurn.requestedAt (R3)
And while deferred, the merge prints "spec merge: cannot keep a test turn request in <git folder>/spec-test-requests; waiting for access" on stderr under PIP-009/R4's notice timing, starts no test command and supplies no result (R3, INV-016)
But if releasing either provisional file fails, the merge retries the release on each poll and starts no test command while release is pending (R3)
And once release succeeds and mark publication is available again, the merge retries admission in queue order and starts its test command only after it has published matching marks for every earlier eligible waiter it is still passing (R1, R3)

### S24: Equal request times use lower process numbers for ordering and marking
Given the only turn is held and two verified stage requests and one verified `spec merge` request through workspace.Merge share the same pipeline.TestRunTurn.requestedAt (tie the times with a clock seam in tests), with one stage pipeline.TestRunTurn.pid below the merge's and one above it
When the holder finishes and the merge takes the turn
Then the stage request with the lower pid has a passed mark naming its pipeline.TestRunTurn.requestId and the stage request with the higher pid has no passed mark (R1, R3)
And if the two stage requests instead contend at the same priority with no merge waiting, the lower pid takes the turn first even if the higher pid polls first (R1)

### S25: Conclusive inspection removes a dead waiter and its matching mark
Given a merge took the only turn ahead of a verified stage request and the waiter then exited leaving its pipeline.TestRunTurn request and matching passed mark intact
When the merge gives up its turn and a later `spec merge` through workspace.Merge inspects the waiting processes but reaches the inspection deadline
Then the later merge leaves both files intact and keeps waiting (R1, R3)
And a `ps` error, nonzero exit or output overflow also leaves both files intact (R1, R3)
And when a completed snapshot shows the waiter's pid is absent, the later merge removes both files and takes the free turn (R1, R3)
But if the waiter is still live and a completed snapshot shows its pid without a matching registration, the later merge disregards the request for that inspection and leaves both files intact (R1, R3)
And if either file changes before the dead-pair cleanup's final check, the replacement stays intact (R1)

### S26: A merge admitted after a timed-out inspection marks earlier stage waiters
Given two stage runs have published earlier eligible-looking pipeline.TestRunTurn requests while the only turn is held, and a later `spec merge` through workspace.Merge is waiting with no eligible-looking predecessor at merge priority
When the holder finishes and the merge's process inspection reaches its deadline
Then the merge publishes a passed mark naming each stage run's pipeline.TestRunTurn.requestId before keeping the turn and starting its test command, even though neither request was verified by that inspection (R3)
And after the merge gives up its turn and the stage requests are verified, both stage waiters rank ahead of a second merge that requested its turn after them (R1, R3)

## Rules
- R1: A run that needs its own turn publishes a pipeline.TestRunTurn request when it reaches the test gate or is otherwise ready to take a turn, before it can acquire one. Create the request folder on demand if it is absent. Its first ordinary turn-wait notice confirms publication (PIP-009/R4). The run recognizes its own request by the request ID and other fields it published. To verify a request, match its repository, request ID and all recorded fields to the waiting registration of the same live spec process instance. That registration must be attributable to the process independently of the queue files and bound to its process identity, including which instance owns the pid. It stays verifiable between checks and during temporary process suspension. A live pid or matching command line alone proves no waiting registration. A process inspection is complete only if the `ps` snapshot finishes within the one-second deadline, exits 0 and has untruncated output. A deadline, `ps` error, nonzero exit or output overflow makes the inspection incomplete. An eligible-looking request is well-formed and has fewer held turns than its recorded effective turn limit (PIP-054/R2), regardless of whether its registration is verified. Disregard unknown, malformed or unverified requests once inspection completes. If inspection is incomplete and an eligible-looking predecessor needs checking, defer admission, keep the published request and recheck on a later poll under PIP-009/R4, with the ordinary wait notice when the folders are accessible. Among eligible-looking requests that are verified, admit `spec merge`, and requests with matching passed marks (R3), ahead of the other commands. Request order is ascending pipeline.TestRunTurn.requestedAt, with ties going to lower numeric pipeline.TestRunTurn.pid. Compare requests by this order both within each priority and when identifying the earlier requests a merge passes under R3. Poll order and file modification times do not affect either comparison. An ineligible waiter keeps its place and does not block eligible requests. Admission removes the request and never displaces a holder. A canceled or dead waiter loses its place. Only a pid's absence from a completed snapshot proves a request dead. Re-read the request and mark immediately before removing a dead request and any mark naming it, and remove only if both still match what was read. A pid present without a matching registration is disregarded for that inspection and its files stay intact, including when the pid has been reused. Incomplete inspection gives no grounds to remove a request or its matching mark. A live waiter whose request is removed, corrupted, or replaced asks again as a new request in its actual priority group. Removing the turn file or folder does not remove requests or change their order. A pinned CLI that keeps turns but predates request ordering ignores the separate acquisition ID and counts a current holder's valid record toward capacity under PIP-009/R3. An ordering-aware CLI counts a valid held record without an acquisition file as a pre-PIP-039 holder. A run never counts a held record named after its own pid as a holder, never waits on it and never names it in a notice, whatever the record or acquisition file holds: when it takes its turn, its new record and acquisition ID replace both files. Every other run still counts that record toward capacity while it is valid, and no run removes another process's valid record. An acquisition file on its own takes no turn. A pinned CLI without ordering can still take a free turn ahead of an ordered waiter. If an older pin reaps the record for a stage's test run, S13 still bounds its launch retries, and reaping can cause a spurious wait or exceed the turn cap but cannot supply a test result (INV-016). The PIP-009/R3 initial turnless fallback still applies. Otherwise, when the request folder cannot be read or written, wait with the diagnostic in PIP-009/R4 until ordering can be honored.
- R2: On admission an ordering-aware run publishes the held record and its separate pipeline.TestRunTurn.acquisitionId before the first ownership check. After any load wait and immediately before each attempt to start a test command, including a retry or gate rerun, require the run's own valid held record for its pid and the matching acquisition ID published for that record. A missing, unreadable, invalid or replaced record, or a missing, unreadable, invalid or different acquisition ID, requires a replacement turn. A record that is still valid but no longer the run's own stays in place, and the replacement turn replaces it under R1 rather than waiting for it. The run requests a replacement under R1, even if the folder failure would have permitted initial turnless admission under PIP-009/R3. Count rejections of turns newly taken for this pending invocation, including its initial turn if it took one. Before publishing a replacement after the first or second such rejection, wait 100 ms or 200 ms respectively in elapsed time, interruptibly and without holding the admission gate. Waiting for capacity, access, load or request verification does not add to or reset this count. After the third consecutive rejection, end the invocation with reason "could not verify the test turn after 3 attempts", without requesting another turn or starting the test command. Clear the run's pending request and give back any turn it can still prove it owns. Standalone `spec test` returns pipeline.NoTestResults. A required stage run gives no results under PIP-022/R1, including its rules for pipeline.CheckCouldNotRun and independent refusals. Use the existing no-result handling for other callers. Each invocation, including a retry or rerun, begins with a fresh count. After taking the replacement turn, apply PIP-009/R6 with the invocation's remaining load-wait budget. At merge there is no further load wait with the merge lock held (WSP-011/R8). Waiting for a replacement, including the backoff, uses neither the load-wait nor test-time budget, counts as no invocation, and supplies no results. A run releases only a turn it still owns. An ordering-aware CLI removes the acquisition file when it releases or reaps the corresponding held record. Removing a record after the last ownership check frees the turn under PIP-009/R3 and does not stop the invocation. Nested and initial turnless cases continue to follow PIP-009/R3.
- R3: A merge passes each waiting request at most once. Before an ordering-aware `spec merge` can keep its provisional turn after a completed inspection, it must publish a passed mark for every eligible verified request of another command that is earlier in R1 request order and that it would pass. If R1 permits admission after a timed-out or otherwise failed inspection, publish a mark for every eligible-looking earlier request of another command, verified or not. Each "<git folder>/spec-test-requests/<pid>.passed" holds the waiter's pipeline.TestRunTurn.requestId. Publish required marks in R1 request order and stop at the first failure. Marks published before the failure may remain. On failure release the provisional held record and acquisition ID, keep the merge's original request, and defer admission. If release fails, retry it on each poll until it succeeds before retrying admission. While deferred, print "spec merge: cannot keep a test turn request in <git folder>/spec-test-requests; waiting for access" on stderr under PIP-009/R4. The deferred attempt starts no test command and supplies no result (INV-016). A matching mark ranks a verified waiter with `spec merge` requests in R1 request order, so it takes a turn before every merge later in that order. A mark counts only while it names the current request ID of a waiting request. The waiter removes its own mark when its request leaves the queue or it asks again. A run that reads the request folder removes stale marks with no request or with an ID that names no current request. As with dead-pair cleanup, re-read both the request and mark immediately before removal and remove only if both still match what was read, including continued absence where applicable. Only a completed snapshot showing the pid is absent permits dead-pair cleanup under R1. A pid present without a matching registration or an incomplete snapshot leaves a matching pair intact. A mark only reorders verified waiting requests and cannot displace a holder, skip a wait or supply a result (INV-016).

## Out of scope
- Which commands need a test turn and how a holder gives one back (PIP-009)
- The order in which merges take the merge lock (WSP-011)
