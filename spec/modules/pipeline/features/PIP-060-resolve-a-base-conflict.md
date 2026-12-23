---
id: PIP-060
title: Resolve a clash with the base as a stage
module: pipeline
status: active
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.history, pipeline.StageRecord.conflicts]
invariants: [INV-003, INV-004]
---
## Intent
Tickets that run side by side often change the same lines. An agent can usually combine both changes, so a clash with the base does not wait for a person: `spec next` starts a merge stage with the base merge in progress, and a short review reads only the resolution. The merge stage is an implementer stage. The ticket then goes on with the stage it was about to start, or is done again. A person decides only when the agent cannot or when the review keeps asking for changes.

## Behaviour
### S10: A clash between stages starts the merge stage
Given "TASK-101" is ready for its first "implementer" stage and "PROP-201" for its first "tester" stage, and each branch conflicts with "main" in "src/one.ts" and "spec/index.md", while "main" also changed "src/other.ts"
When `spec next <ID> --format json`, an equivalent Claude Code stage request or a wave start reaches pipeline.StartStage for each ticket
Then cli.Next.action is "delegate" and cli.Next.role "implementer" with the implementer's model, tickets.Ticket.status is "in_progress" and tickets.Ticket.stage "implementer" (R1)
And the last entry of tickets.Ticket.history has role "implementer", result "reopened" and pipeline.StageRecord.conflicts ["src/one.ts"], and no tickets.Question is added (R1, PIP-001/R4)
And in the ticket's worktree the merge of "main" is in progress, only "src/one.ts" is unmerged, "spec/index.md" has the copy of "main", and the branch is at the commit it had (R1, PIP-002/R6)
And the task's "## Merge conflicts" group lists "src/one.ts", and says to keep the intent of both sides, to stage each resolved file, never to edit a generated file by hand, and to report blocked when the two sides contradict each other; "## Ticket" says what the ticket is for (R3, PIP-012/R2)
And the implementer runs on "PROP-201" although no tester stage has finished (R1, PIP-001/R12)

### S11: A done ticket that clashes gets a merge stage
Given "TASK-103" is done with no earlier overlap holding its merge, and "main" and "ticket/TASK-103" conflict in "src/export.ts"
When `spec merge TASK-103` refuses with "TASK-103: not merged, merging ticket/TASK-103 conflicts in src/export.ts; run spec next TASK-103", and the session then runs `spec next TASK-103 --format json` through pipeline.StartStage
Then the refused merge has changed nothing, and next returns the merge stage as in S10 with pipeline.StageRecord.conflicts ["src/export.ts"], not action "merge" (R1, WSP-006/R2, CLI-007/R5)
And once the resolution is recorded and its review approves, tickets.Ticket.status is "done" again and `spec next TASK-103` answers "merge" (R5)

### S12: The merge stage may change the conflicting files, whoever owns them
Given the merge stage of "PROP-201" with conflicts in "spec/modules/settings/features/SET-002-keys.md", "tests/keys.test.ts" and "src/keys.ts", and format.Config.testGlobs names "tests/**"
When it reports done having resolved those three files and edited "src/names.ts", which did not conflict, so the two sides work together
Then the path rules accept all four changes, and what the merge of "main" brought by itself is not counted as the stage's change (R2, INV-003)
But an edit to "tests/other.test.ts" or "spec/modules/settings/features/SET-003-theme.md", neither conflicting, is refused as in any implementer stage on a proposal (R2, INV-003)
And a change to a conflicting file under format.Config.protectedGlobs is refused, so the stage reports blocked instead (R2, INV-003)

### S13: Recording the resolution commits the merge
Given the merge stage of S10 has resolved and staged "src/one.ts" on each ticket
When its done report is recorded through pipeline.AdvanceTicket
Then "spec/index.md" is rebuilt, and lint, the generated files check and the check commands run (R4)
And no test command runs, because neither ticket's implementation is finished, while for "TASK-103" in S11 the required tests run and must pass (R4)
And spec commits the merge as "<ID>: sync with main", whose message ends in the one trailer line "Spec-Ticket: <ID>", before the usual stage commit, and the branch holds the tip of "main" (R4, PIP-008/R1)
And pipeline.StageRecord.reviewRequired is true and pipeline.Advanced.next is "reviewer", even when no risk rule of PIP-043 matches (R5)

### S14: An unfinished resolution is refused
Given the merge stage of "TASK-101" in S10
When it reports done through pipeline.AdvanceTicket while "src/one.ts" is still unmerged, or staged with a line "<<<<<<< HEAD" left from the conflict, or after the merge of "main" was aborted
Then the report is refused with a problem that names "src/one.ts" in the first two cases and "main" in the third (R4)
And nothing is committed, the stage keeps running and one attempt is used (R4, PIP-018/R3)
But a marker line that the file already held on one of the two sides is not a leftover (R4)

### S15: The review reads only the resolution
Given the resolution of "PROP-201" in S13 is recorded, combining both sides' lines in "src/one.ts"
When `spec next PROP-201` starts the "reviewer" stage and pipeline.Brief builds its brief
Then the brief holds "## Ticket", "## Merge conflicts" with "src/one.ts", "## Diff" and "## Expand", and no other group (R3)
And "## Diff" shows how the committed merge of "src/one.ts" differs from Git's automatic merge, and neither the rest of the ticket's changes nor "src/other.ts" (R3)
When the review approves
Then pipeline.Advanced.status is "open" and pipeline.Advanced.next is "tester", the stage the ticket was about to start (R5)
And that tester stage is held to test first as if no merge stage had run (R6, INV-004)

### S16: Changes run the merge stage again
Given the review in S15
When it reports verdict "changes" with one finding, whether or not the finding is marked spec or tests, through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer", and that stage is the merge stage again: its brief shows the conflicts and the finding, it may change the same files, and its done report goes to the "reviewer" (R3, R5)
And that review's "## Diff" shows both the resolution and the correction made after it (R3)
But when this is the reviewer's third "changes" in the ticket's history, the ticket blocks on a person as in PIP-001/S8 (R5, PIP-001/R3)

### S17: A blocked merge stage asks a person
Given the merge stage of "TASK-101" in S10 has edited "src/one.ts" and finds that the two sides contradict each other
When it reports blocked with one blocker through pipeline.AdvanceTicket, or a done report is refused for the third time
Then the ticket is blocked with the question as for any other stage, the merge is no longer in progress, the branch is at the commit it had, and "git stash list" holds the work as "TASK-101 merge: blocked", which the question names (R7, PIP-008/R2)
And a blocker marked pipeline.Blocker.tests is a question too, not a hand-off to the tester (R7)
When the person answers and `spec next TASK-101` runs through pipeline.StartStage
Then the merge stage starts again from a fresh merge of "main", and its brief names the stash as work to read; no stage applies it (R3, R7)
But if the branch no longer clashes with "main", the stage the ticket was about to start begins instead (R7)

### S18: A restart keeps the merge, and a refused start leaves none
Given the merge stage of "TASK-101" in S10 is running with "src/one.ts" partly resolved, and the session has confirmed that no subagent is running it
When the session runs `spec next TASK-101 --restart --format json` through pipeline.StartStage
Then cli.Next.action is "delegate" for the same merge stage, the merge and its edits are as they were, and nothing is stashed (R8, CLI-009/R1)
But when a first start of the merge stage loses admission, because the base moved or the repository lock timed out, no merge is in progress, the branch, tickets.Ticket.status, tickets.Ticket.stage and tickets.Ticket.history are as they were, and the answer is the one an ordinary start gives (R1, PIP-002/R6, PIP-002/R7)

## Rules
- R1: A merge stage starts when a start through `spec next` that is not a restart (a named ticket, an equivalent Claude Code stage request or a wave start) finds that merging the base into the ticket's branch conflicts in a file that is not generated. It starts in place of whatever stage was next, a review included. A done, unmerged ticket gets one the same way when it is requested by name and no earlier overlap holds its merge. Every wait that comes before the base sync still comes first (CLI-009/R1), and the stage counts as one that may change files (PIP-002/R2). The start leaves the merge of the base in progress in the ticket's worktree, takes the base's side of each generated conflict, and appends a "reopened" implementer entry whose pipeline.StageRecord.conflicts lists the other conflicting paths. PIP-001/R12 does not hold it. The deferred gate checks of PIP-002/R1 wait for the next ordinary start, since the merged spec does not exist yet. A start refused at admission aborts the merge and drops the entry. A saved stash of any other stage is left alone.
- R2: The stage's changes are what differs from Git's automatic merge of the two sides. It may change each path in pipeline.StageRecord.conflicts whoever owns it, in place of PIP-005/R1, PIP-005/R2 and PIP-005/R5, and otherwise only what an ordinary implementer stage of that ticket may change. Only the paths the CLI recorded from Git count, never a path a report or the ticket's text names. Protected paths stay refused (INV-003).
- R3: The implementer brief of a merge stage adds "## Merge conflicts" after "## Ticket": the conflicting paths, quoted as data, the instructions in S10, the "<ID> merge: blocked" stash if there is one, and after a review its findings in "## Review findings". The brief of the review that follows holds only the groups in S15. Its "## Diff" covers every merge stage recorded since the clash began: each sync commit against Git's automatic merge of its parents, and each later correction against the commit before it. The size limit, the listing of omitted files and the reasons for an unavailable diff are as in PIP-016.
- R4: A done report is refused while a path is unmerged in the index, while a changed file holds a conflict marker line, one starting "<<<<<<< " or ">>>>>>> ", that neither side has, or when neither the merge in progress nor the branch holds the base tip the stage started on. Then generated files are rebuilt and checked, and lint and the check commands run. Before the ticket's implementation is finished, a string check command refuses only as it does for a tester (PIP-006/R7). The implementation is finished when the stage the ticket goes on with is the reviewer, or none is left; only then do the tests an implementer's stage requires run, and they must pass (PIP-026). No coverage, stub, mutation or build proof check applies. On acceptance spec commits the merge in progress as "<ID>: sync with <base>" with the trailer of PIP-002/R6, then records the stage as usual (PIP-008). The subagent never commits.
- R5: A reviewer stage always follows a done merge stage, whatever PIP-043 decides. After "approve" the ticket goes on with the stage it was about to start, or is done again when none was left. After "changes" the merge stage runs again, whatever marks the findings carry, and then the reviewer. These rounds count with the ticket's other reviewer rounds toward the limit in PIP-001/R3.
- R6: The entries of a merge stage and its review count for the round limit, for a widened lane and for measures. Every other rule that reads the history, such as the stage order, test first, hand-offs, findings in briefs and the final review decision, reads it as if they were not there.
- R7: A blocked report, or a report refused for the third time, is recorded as for any other stage (PIP-008/R2, PIP-008/R4), with no hand-off to the tester. Uncommitted work is stashed as "<ID> merge: blocked" and an unfinished merge is aborted. After the answer the next `spec next` looks for the clash again as R1 says. When a review had already asked for changes to a committed resolution, the merge stage runs again even without a new clash.
- R8: A restart of a running merge stage stashes nothing. It keeps the merge in progress with its edits and returns the stage's entry again. If no merge is in progress and the branch does not hold the base tip the stage started on, it starts the merge again.

## Out of scope
- Conflicts only in generated files, and IDs renumbered at a clean sync, which need no stage (PIP-002/R6, PIP-035)
- A restart of any other running stage, a merge a person began, and stopped Git operations, which keep the manual wait (CLI-009)
