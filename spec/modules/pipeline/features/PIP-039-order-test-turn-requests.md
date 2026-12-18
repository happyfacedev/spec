---
id: PIP-039
title: Serve test-turn requests in priority order
module: pipeline
status: active
writes: [pipeline.TestRunTurn]
invariants: [INV-002, INV-015, INV-016]
retired: [S10]
---
## Intent
A test run for `spec merge` gets the next available test turn ahead of other waiting runs. Runs of the same priority are served in request order. A run must still hold its turn when it starts a test command.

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
And when the shared config allows two turns but format.LocalConfig.maxTestRuns supplies the cap of one, the waiting request records pipeline.TestRunTurn.maxTestRuns 1 and stays ineligible until the held turn is freed (R1, PIP-048/R2)

### S6: A request can use capacity its predecessor cannot use
Given a running test command holds one turn and a stage check has published a pipeline.TestRunTurn request with format.Config.maxTestRuns set to 1
When a later `spec test` through pipeline.RunTests requests a turn from a worktree where format.Config.maxTestRuns is 2
Then the later run takes the second turn while the earlier run keeps its place and waits until no turns are held (PIP-009/R5, R1)
And if the earlier request is from `spec merge` with that limit of 1, the later request with limit 2 can still take the second turn (PIP-009/R5, R1)
But when both requests have limit 2 and the same priority, and both are present behind two holders before either holder is released, the earlier requester takes the first freed turn and the later requester takes the next one (PIP-009/R5, R1)

### S7: An unverifiable turn cannot authorize a start
Given a `spec test` run through pipeline.RunTests has its own pipeline.TestRunTurn and is waiting for load before its first test command
When a person makes the held record unreadable or invalid, replaces it with a different valid record for the same pid while leaving the acquisition file in place, or removes or changes the separate pipeline.TestRunTurn.acquisitionId before releasing the load wait
Then the run does not start under that record and publishes a new pipeline.TestRunTurn request, and when it can take a turn it uses a fresh pipeline.TestRunTurn.acquisitionId (R2)
And a valid replacement record, a valid record without a matching acquisition ID, and other runs' turns stay intact even if the first run resumes waiting or is stopped (R1, R2)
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

## Rules
- R1: A run that needs its own turn publishes a pipeline.TestRunTurn request when it reaches the test gate or is otherwise ready to take a turn, before it can acquire one. Create the request folder on demand if it is absent. Its first ordinary turn-wait notice confirms publication (PIP-009/R4). The run recognizes its own request by the request ID and other fields it published. To verify a request, match its repository, request ID and all recorded fields to the waiting registration of the same live spec process instance. That registration must be attributable to the process independently of the queue files and bound to its process identity, including which instance owns the pid. It stays verifiable between checks and during temporary process suspension. A live pid or matching command line alone proves no waiting registration. Disregard unknown, malformed or unverified requests. Among verified requests with fewer held turns than their own effective turn limit (PIP-048/R2), admit `spec merge` ahead of the other commands. Within each priority, the lowest pipeline.TestRunTurn.requestedAt wins, with ties going to the lowest numeric pipeline.TestRunTurn.pid. All contenders use those recorded values for the same order, independent of poll order and file modification times. An ineligible waiter keeps its place and does not block eligible requests. Admission removes the request and never displaces a holder. A canceled or dead waiter loses its place, including when its pid is reused. A live waiter whose request is removed, corrupted, or replaced asks again as a new request in its actual priority group. Removing the turn file or folder does not remove requests or change their order. A pinned CLI that keeps turns but predates request ordering ignores the separate acquisition ID and counts a current holder's valid record toward capacity under PIP-009/R3. An ordering-aware CLI counts a valid held record without an acquisition file as a pre-PIP-039 holder. An acquisition file on its own takes no turn. A pinned CLI without ordering can still take a free turn ahead of an ordered waiter. The PIP-009/R3 initial turnless fallback still applies. Otherwise, when the request folder cannot be read or written, wait with the diagnostic in PIP-009/R4 until ordering can be honored.
- R2: On admission an ordering-aware run publishes the held record and its separate pipeline.TestRunTurn.acquisitionId before the first ownership check. After any load wait and immediately before each attempt to start a test command, including a retry or gate rerun, require the run's own valid held record for its pid and the matching acquisition ID published for that record. A missing, unreadable, invalid or replaced record, or a missing, unreadable, invalid or different acquisition ID, requires a replacement turn. The run makes a new request under R1 and waits until it holds a new valid turn, even if the folder failure would have permitted initial turnless admission under PIP-009/R3. After taking the replacement turn, apply PIP-009/R6 with the invocation's remaining load-wait budget. At merge there is no further load wait with the merge lock held (WSP-011/R8). Waiting for a replacement uses neither the load-wait nor test-time budget, counts as no invocation, and supplies no results. A run releases only a turn it still owns. An ordering-aware CLI removes the acquisition file when it releases or reaps the corresponding held record. Removing a record after the last ownership check frees the turn under PIP-009/R3 and does not stop the invocation. Nested and initial turnless cases continue to follow PIP-009/R3.

## Out of scope
- Which commands need a test turn and how a holder gives one back (PIP-009)
- The order in which merges take the merge lock (WSP-011)
