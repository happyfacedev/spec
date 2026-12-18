---
id: PIP-053
title: Check report-file freshness and the review's starting tip
module: pipeline
status: active
writes: [pipeline.StageStartRecord.ticketTip]
invariants: [INV-032]
retired: [S2, S6, S7, R1, R2, R6, R7]
---
## Intent
`spec ticket advance <TICKET> --report-file <path>` checks the report file's modification time against the running stage's start. For a reviewer or spec-review stage it also checks that the ticket branch is still at the revision where the review started.

## Behaviour
### S1: A report file must be newer than the running stage
Given an otherwise admissible non-review stage report and a running stage with a known start time
When the main session submits the report through pipeline.AdvanceTicket with `--report-file`, using a relative path, an absolute path or a symlink to the file, with an independent stage for each case
Then a file modified strictly after the start is recorded on an otherwise passing check if its time is at or before the CLI clock, or exactly two seconds ahead of it (R3)
But a file modified before the start, exactly at the start, more than two seconds ahead of the CLI clock, or with an unavailable modification time fails with pipeline.CheckCouldNotRun before any project command runs (R3, R5, INV-032)
And the problem names the path, the file's modification time, or that it is unavailable, and the stage start time (R3)
And the last stderr line is "Write the report again for the current stage." (R5)
But when the stage's start time cannot be established, the problem identifies the missing evidence and the last stderr line gives the restart command in S3 (R3, R5)

### S3: A review report records against the tip at admission
Given `spec next` starts a reviewer or spec-review stage after an admission sync changes the ticket tip
And the ordinary report passes the file-time check
When the main session submits the review through pipeline.AdvanceTicket with `--report-file` with the ticket branch still at that synced tip
Then pipeline.StageStartRecord.ticketTip is the synced tip and the report is recorded (R4)
But on separate runs, if an ordinary commit, a sync commit, or an ID renumber commit moves the ticket tip after the stage starts, even to a commit with the same tree, advance returns pipeline.CheckCouldNotRun before any project command runs and identifies the starting and live tips (R4, R5, INV-032)
And its last stderr line is "Run spec next <TICKET> --restart.", with the ticket's ID in place of "<TICKET>" (R5)
But if the start record is from an older CLI and has no starting tip, or the live ticket tip cannot be resolved, advance returns pipeline.CheckCouldNotRun identifying the unavailable evidence with the same last line (R4, R5)

### S4: The file and the review tip are checked again before publication
Given a file report passes binding at intake through pipeline.AdvanceTicket and all required checks otherwise pass
When a configured check command sets the report file's modification time to the stage's start time after intake
Then the publication check refuses with the file-time problem and last stderr line in S1 (R3, R5)
But on a separate run, while advance waits for a test turn, when a restart succeeds with a start time later than the submitted file's modification time and the file keeps that time
Then advance refuses the file against the new start time before recording anything for that stage, with the last stderr line in S1 (R3, R5)
But on a separate review run, when a configured check command moves the ticket tip after intake and leaves the report file fresh
Then the publication check refuses with the moved-tip problem and last stderr line in S3, leaving the moved tip as it is (R4, R5)
And none of the refusals adds history or writes a stage commit, and the current stage remains running (R5)

### S5: A binding refusal preserves the running stage and its stored report
Given a running stage with a stored report and one refusal already counted, and no restart during advance
When an otherwise admissible report through pipeline.AdvanceTicket with `--report-file` fails binding at intake or publication
Then the exit code is 3, the stage is still running, the refusal count is still one, and the stored report has its original contents (R5, PIP-008/R5)
And tickets.Ticket.history, the ticket's questions and the Git tip are as they were immediately before the refusal, with no new stash (R5)
But if the binding fails at intake and base policy is unavailable under PIP-046/R3, the binding problem comes first, and the last stderr line gives the binding remedy (R5)
And with `--format json`, pipeline.Advanced.status is "in_progress", pipeline.Advanced.next is null and pipeline.Advanced.problems lists the binding problem before the base-policy problem (R5)

## Rules
- R3: At intake and again at publication, use the modification time of the file whose report is being checked and the current stage's recorded start time (PIP-025/R2). The file time must be known, strictly later than the start, and at most two seconds ahead of the CLI clock at that check. Refuse when either time is unavailable or the bounds fail. The problem names the path, file time and stage start, identifying an unavailable time as such. Apply the same rule to the file reached by a relative path, an absolute path or a symlink. The publication check runs under the ticket's start lock, uses the live stage start and precedes any report consumption, refusal count change or recording. Release the start lock during a test-turn wait and reacquire it before resuming the stage check (TKT-013/R6). If the turn is granted while the start lock is busy, release the turn before waiting for the lock and requesting another turn. Recheck the live ticket and binding under the lock, using the new start time if a restart took effect during the wait.
- R4: A successful reviewer or spec-review start, including restart, records the ticket branch's tip in pipeline.StageStartRecord.ticketTip. Task measurement updates and stage recording preserve it along with the start time, and the next successful start replaces it or leaves it out for a non-review stage. At intake and at publication under the start lock, advance may record a reviewer's or spec-reviewer's file report only when the live ticket branch tip equals the revision in the current stage's start record. An unavailable tip on either side or any moved tip, including a sync or renumber commit, fails the check. The problem identifies both tips, or which one is unavailable. The relay records before syncing. `spec next` syncs at admission (PIP-002/R6), so the review starts at the synced tip.
- R5: For a report accepted by the existing shape, ticket and role checks (PIP-003, PIP-004/R1, PIP-018/R2), a failure of R3 or R4 uses pipeline.CheckCouldNotRun. It leaves the stage running, counts no refusal and keeps any stored report (PIP-008/R5). It neither updates the ticket nor commits or stashes the work. Check file time before the review tip and list the binding problem ahead of any PIP-046/R3 base-policy problem, including in pipeline.Advanced.problems. The last text stderr line is "Run spec next <TICKET> --restart." with the ticket ID if the stage start is unavailable or the review tip check fails. For any other file-time problem it is "Write the report again for the current stage."

## Out of scope
- Reports supplied on stdin, finish-hook reports and their report forms.
- Proving authorship or when the contents were written (INV-032).
