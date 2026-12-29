---
id: PIP-060
title: Resolve a clash with the base as a stage
module: pipeline
status: active
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.history, pipeline.StageRecord.conflicts]
invariants: [INV-003, INV-004, INV-012]
---
## Intent
Tickets that run side by side often change the same lines. An agent can usually combine both changes, so a clash with the base does not wait for a person: `spec next` starts a merge stage with the base merge in progress, and a short review reads only the resolution. The merge stage is an implementer stage. The ticket then goes on with the stage it was about to start, or is done again unless the review lists open work. A person decides only when the agent cannot or when the review keeps asking for changes.

## Behaviour
### S10: A clash between stages starts the merge stage
Given "TASK-101" is ready for its first "implementer" stage and "PROP-201" for its first "tester" stage, and each branch conflicts with "main" in "src/one.ts" and "spec/index.md", while "main" also changed "src/other.ts"
When `spec next <ID> --format json`, an equivalent Claude Code stage request or a wave start reaches pipeline.StartStage for each ticket
Then cli.Next.action is "delegate" and cli.Next.role "implementer" with the implementer's model, tickets.Ticket.status is "in_progress" and tickets.Ticket.stage "implementer" (R1)
And the last entry of tickets.Ticket.history has role "implementer", result "reopened" and pipeline.StageRecord.conflicts ["src/one.ts"], and no tickets.Question is added (R1, PIP-001/R4)
And in the ticket's worktree the merge of "main" is in progress, only "src/one.ts" is unmerged, "spec/index.md" has the copy of "main", and the branch is at the commit it had (R1, PIP-002/R6)
And the task's "## Merge conflicts" group lists "src/one.ts" and says that this stage only resolves the clash and does none of the ticket's other work, that it may edit the listed files whatever its role prompt says about who owns them, to keep the intent of both sides, to stage each resolved file, never to edit a generated file by hand, and to report blocked when the two sides contradict each other; "## Ticket" says what the ticket is for (R3, PIP-012/R2)
And the implementer runs on "PROP-201" although no tester stage has finished (R1, PIP-001/R12)
And when "git stash list" holds "TASK-101 implementer: blocked" from an earlier, answered blocker, the merge stage leaves it there unapplied, and the ordinary implementer stage that follows restores it (R1, PIP-002/R4)

### S11: A done ticket that clashes gets a merge stage
Given "TASK-103" is done with no earlier overlap holding its merge, and "main" and "ticket/TASK-103" conflict in "src/export.ts"
And "TASK-104", which started later and does not clash with "main", is done and unmerged and also changed "src/export.ts"
When `spec merge TASK-103` refuses with "TASK-103: not merged, merging ticket/TASK-103 conflicts in src/export.ts; run spec next TASK-103", and the session then runs `spec next TASK-103 --format json` through pipeline.StartStage
Then the refused merge has changed nothing, and next returns the merge stage as in S10 with pipeline.StageRecord.conflicts ["src/export.ts"], not action "merge" and not a wait for "TASK-104" (R1, WSP-006/R2, CLI-007/R5)
And while that stage runs, `spec next TASK-104` answers "merge", since "TASK-103" is no longer done (PIP-027/R1)
And once the resolution is recorded and its review approves, with "main" unmoved, tickets.Ticket.status is "done" again and `spec next TASK-103` answers "merge" (R5)

### S12: The merge stage may change the conflicting files, whoever owns them
Given the merge stage of "PROP-201" with conflicts in "spec/modules/settings/features/SET-002-keys.md", "tests/keys.test.ts" and "src/keys.ts", and format.Config.testGlobs names "tests/**"
When it reports done having resolved those three files and edited "src/names.ts", which did not conflict, so the two sides work together
Then the path rules accept all four changes, and what the merge of "main" brought by itself is not counted as the stage's change (R2, INV-003)
But an edit to "spec/modules/settings/features/SET-003-theme.md", which did not conflict, is refused, even when the stage also added that path to pipeline.StageRecord.conflicts in the ticket's file or names it in its report, under testEdits included, or when it only writes the exact text an approving spec review gave (R2, PIP-072/R2, INV-003)
And a change to a conflicting file under format.Config.protectedGlobs is refused, so the stage reports blocked instead (R2, INV-003)

### S13: Recording the resolution commits the merge
Given the merge stage of S10 has resolved and staged "src/one.ts" on each ticket, and added "src/names.ts" without staging it
When its done report is recorded through pipeline.AdvanceTicket
Then "spec/index.md" is rebuilt, and lint, the generated files check and the check commands run (R4)
And no test command runs, because neither ticket's implementation is finished, while for "TASK-103" in S11 the required tests run and must pass (R4)
And spec commits the merge as "<ID>: sync with main", whose message ends in the one trailer line "Spec-Ticket: <ID>", before the usual stage commit, and the branch holds the tip of "main" (R4, PIP-008/R1)
And that sync commit holds both "src/one.ts" and "src/names.ts", and the stage commit changes nothing outside the tickets folder (R4)
And pipeline.StageRecord.reviewRequired is true and pipeline.Advanced.next is "reviewer", even when no risk rule of PIP-043 matches (R5)

### S14: An unfinished resolution is refused
Given the merge stage of "TASK-101" in S10
When it reports done through pipeline.AdvanceTicket while "src/one.ts" is still unmerged, or staged exactly as Git's merge left it with its conflict markers, or after the merge of "main" was aborted
Then the report is refused with a problem that names "src/one.ts" in the first two cases and "main" in the third (R4)
And nothing is committed, the stage keeps running and one attempt is used (R4, PIP-018/R3)
But a marker line that the file already held on one of the two sides is not a leftover (R4)

### S15: The review reads only the resolution
Given the resolution of "PROP-201" in S13 is recorded, combining both sides' lines in "src/one.ts"
When `spec next PROP-201` starts the "reviewer" stage and pipeline.Brief builds its brief
Then the brief holds "## Ticket", "## Merge conflicts" with "src/one.ts", "## Diff" and "## Expand", and no other group (R3)
And "## Merge conflicts" says to judge only whether the resolution keeps the intent of both sides, and that ticket work not done yet is not a finding (R3)
And "## Diff" shows how the committed merge of "src/one.ts" and "src/names.ts" differs from Git's automatic merge, and neither the rest of the ticket's changes nor "src/other.ts" nor "spec/index.md" (R3)
And for S12 it shows the resolved spec and test files too, even when no code or test glob matches them, and the command given for a file over the diff budget prints that file's part of this same comparison (R3)
When the review approves
Then pipeline.Advanced.status is "open" and pipeline.Advanced.next is "tester", the stage the ticket was about to start (R5)
And that tester stage is held to test first as if no merge stage had run (R6, INV-004)

### S16: Changes run the merge stage again
Given the review in S15
When it reports verdict "changes" with one finding, whether or not the finding is marked spec or tests, through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer", and that stage is the merge stage again: its brief shows the conflicts and the finding, it may change the same files, and its done report goes to the "reviewer" (R3, R5)
And that review's "## Diff" shows both the resolution and the correction made after it (R3)
And that holds when the reviewer had asked for changes twice on the ticket's own work before the clash, and those two still count once the ticket goes on (R5, R6, PIP-001/R3)
But the third "changes" since the clash began blocks the ticket on a person with the question of PIP-001/S8 (R5)

### S17: A blocked merge stage asks a person
Given the merge stage of "TASK-101" in S10 has edited "src/one.ts", which is still unmerged, and "src/names.ts", and finds that the two sides contradict each other
When it reports blocked with one blocker through pipeline.AdvanceTicket, or a done report is refused for the third time
Then the ticket is blocked with the question as for any other stage, the merge is no longer in progress, the branch is at the commit it had and nothing outside the tickets folder is uncommitted (R7, PIP-008/R2)
And "git stash list" holds "TASK-101 merge: blocked", which the question names, with "src/one.ts" and "src/names.ts" as the stage left them, and not "src/other.ts", which only "main" changed (R7)
And a blocker marked pipeline.Blocker.tests is a question too, not a hand-off to the tester (R7)
When the person answers and `spec next TASK-101` runs through pipeline.StartStage
Then the merge stage starts again from a fresh merge of "main", and its brief names the stash and gives, for each of "src/one.ts" and "src/names.ts", a command that puts the file back as the blocked stage left it; spec applies nothing itself, and the stash is kept (R3, R7)
And after those commands both files hold the blocked stage's text, and "src/one.ts" is still unmerged until the stage stages it (R3, R4)
But when "main" has changed "src/one.ts" again since the stage blocked, the brief says so for that file and its command only shows the kept version, while "src/names.ts" keeps the command that puts it back (R3)
But if the branch no longer clashes with "main", because the person merged it by hand or "main" changed, the stage the ticket was about to start begins instead (R7)
And in that case "TASK-103" of S11, which had no stage left, has tickets.Ticket.status "done" again, committed on its branch, and `spec next TASK-103` answers "merge" (R7)

### S18: A restart keeps the merge, and a refused start leaves none
Given the merge stage of "TASK-101" in S10 is running with "src/one.ts" partly resolved, "main" has moved since it started, and the session has confirmed that no subagent is running it
When the session runs `spec next TASK-101 --restart --format json` through pipeline.StartStage
Then cli.Next.action is "delegate" for the same merge stage, the merge of the earlier tip of "main" and its edits are as they were, and nothing is stashed (R8, CLI-009/R1)
And its resolution can be recorded without the newer work on "main", which the next stage's sync brings in (R4, R8)
But when a first start of the merge stage loses admission, because the base moved or the repository lock timed out, no merge is in progress, the branch, tickets.Ticket.status, tickets.Ticket.stage and tickets.Ticket.history are as they were, and the answer is the one an ordinary start gives (R1, PIP-002/R6, PIP-002/R7)

### S19: Colliding IDs are renumbered before the merge stage begins
Given "PROP-201" and "main" each added a different "SET-002/S5" and also changed the text of "SET-002/R1" differently, and "tests/keys.test.ts" on the ticket's branch cites the branch's "SET-002/S5"
When `spec next PROP-201` runs through pipeline.StartStage
Then the merge stage starts with the usual renumber commit as the newest commit of the ticket's branch, and that branch's scenario and its cite in "tests/keys.test.ts" have the replacement ID (R9, PIP-035/R3)
And the merge of "main" then in progress conflicts in the feature file of "SET-002", whose resolution can keep both scenarios without a duplicate ID (R9)
But when the two sides changed "SET-002/R1" the same way, so that the added scenarios are all that is left, no merge stage starts: the ticket is synced and renumbered as in PIP-035/S1 (R9)

### S20: Some clashes still need a person
Given "TASK-101" is between stages and clashes with "main" in "src/one.ts" and in its own ticket file or "spec/config.json", or clashes only in "src/one.ts" while the installed Git is older than 2.38
When `spec next TASK-101 --format json` runs through pipeline.StartStage
Then cli.Next.action is "waiting" with cli.Next.reason.kind "sync-conflict", the conflicting paths and the manual steps of CLI-009/S8, whose last command is the same request without "--restart" (R9, CLI-009/R4)
And no stage starts, no merge is in progress, and the branch, tickets.Ticket.status and tickets.Ticket.history are as they were (R9)

### S21: A review that did not finish runs again
Given the review in S15 reports blocked, or its report is refused for the third time, so the ticket is blocked on a question
When the person answers and `spec next PROP-201` runs through pipeline.StartStage
Then cli.Next.role is "reviewer" with the brief of S15, not "tester", although the branch no longer clashes with "main" (R5)

### S22: Closing a ticket during its merge stage keeps the work
Given the merge stage in S17 is still running with "src/one.ts" unmerged, and "TASK-102" is a valid superseding ticket
When the person runs `spec ticket close TASK-101 --superseded-by TASK-102` through tickets.TicketClose
Then the close succeeds, no merge is in progress in the ticket's worktree, and "git stash list" holds "spec: TASK-101 closed" with the same files as in S17 (R7, INV-012)

### S23: The merge stage names the units that clash
Given the branch of "PROP-201" changed the rules "SET-002/R1", "SET-002/R2" and "SET-002/R3" and added the scenario "SET-002/S10", while "main" changed only "SET-002/R3", differently, and added "SET-002/S9" at the same place
When `spec next PROP-201` runs through pipeline.StartStage
Then the merge stage starts, and "## Merge conflicts" lists the feature file with "SET-002/R3" and no other unit (R1, R3)
And in the worktree that file is as Git's merge left it (R1, PIP-035/R8)
But when "main" did not change "SET-002/R3" and the two sides also clash in "src/one.ts", the group lists both files and names no unit (R3, PIP-035/R8)

### S24: Two tickets that change one rule at the same time lose neither change
Given "PROP-201" started before "PROP-202", their recorded spec stages change the rule "SET-002/R3" differently, and both run their tester at the same time in their own worktrees
When "PROP-202" is done and merged into "main", "PROP-201" records its tester stage, and the session runs `spec next PROP-201` through pipeline.StartStage
Then the merge stage starts in place of the implementer, and its task lists the feature file with "SET-002/R3" as the clash (R1, R3, PIP-002/R9, PIP-035/R8)
And that file in the worktree of "PROP-201" holds both versions of the rule between Git's conflict markers, and "main" still holds the version of "PROP-202" (R1)
But when "PROP-202" is done and not merged, the same request starts nothing and returns cli.Next.action "waiting" with "PROP-202 is done; merge ticket/PROP-202 first" in cli.Next.blockers (PIP-002/R2)

### S25: A merge stage mends a test the base broke
Given the merge stage of the full-lane "PROP-201", which had no stage left, with a conflict in "src/keys.ts" only
And "main" renamed a helper that "tests/keys.test.ts" uses, so that test file fails on the merged code although it does not conflict, and format.Config.testGlobs names "tests/**"
When the stage resolves "src/keys.ts", uses the new name in "tests/keys.test.ts", and its done report with pipeline.Report.testEdits [{path: "tests/keys.test.ts", scenario: "SET-002/S4", reason: "main renamed readKey to loadKey"}] is recorded through pipeline.AdvanceTicket
Then the path rules accept both files, the required tests run with the mended file, and the new pipeline.StageRecord.testEdits is the report's list (R2, R4, INV-003)
And the "## Diff" of the review that follows starts with "### Tests the implementer changed", which holds the line "- tests/keys.test.ts: SET-002/S4: main renamed readKey to loadKey" and that file's patch, and shows "src/keys.ts" after it (R3)
And the merge stage's brief said when it may change such a test and how to list it, and the review's brief says to judge also whether each listed edit only follows what the base changed and weakens no test (R3)
But when the report leaves the entry or its pipeline.TestEdit.reason out, even if the stage added the path to pipeline.StageRecord.conflicts in the ticket's file, it is refused with "test files changed but not listed under testEdits: tests/keys.test.ts; list each as { path, scenario, reason }, or revert it" (R2, INV-003)
And when format.Config.protectedGlobs names "tests/keys.test.ts", the edit is refused, listed or not (R2, INV-003)

### S26: An approved merge with open findings goes on with the ticket's work
Given the review of the merge stage of "TASK-103" in S11, whose brief says that a fault in the ticket's own work is a finding on an approval, not a reason for "changes"
When it reports verdict "approve" with one finding that has pipeline.ReviewFinding.tests true, cites "PRV-001/S1" and says "The test of the empty export is missing", through pipeline.AdvanceTicket
Then the report is accepted, pipeline.Advanced.status is "open" and pipeline.Advanced.next is "implementer" (R3, R5)
And that stage is a fix stage, not a merge stage: "## Review findings" in its brief holds the finding, and the "reviewer" runs after it and reads that fix (R6, PIP-001/R3, PIP-016/R7)
And the new pipeline.StageRecord.verdict is "approve", which is no round toward the limit in PIP-001/R3 (R6)
But when the approval has no finding, or only findings whose text starts "Follow-up:", tickets.Ticket.status is "done" as in S11 (R5)
And in S15, where a stage was left, an approval with the same finding is refused as in PIP-004/S18 and PIP-004/S20 (R5)

### S27: An open finding sends a docs ticket back to its spec-writer
Given "PROP-210" finished in the "docs" lane, with or without a tester stage (PIP-044/R1), and is in the review of its merge stage
When that review reports verdict "approve" with one finding that has pipeline.ReviewFinding.spec true and cites "PRV-002/S2", through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "open" and pipeline.Advanced.next is "spec-writer", whose brief holds the finding in "## Review findings" (R5, R6, PIP-012/R8)
And once that stage is done, the "spec-review" runs next, and its approval decides as in PIP-044/S1 and PIP-044/S2 whether a tester runs or the ticket is "done" (R5)

### S28: A correction may change what the review of the merge asks for
Given the recorded merge stage of "PROP-201" in S25, except that "main" renamed no helper and the stage changed no test, and its review asked for "changes" with one finding with pipeline.ReviewFinding.spec true citing "SET-002/R1" and one with pipeline.ReviewFinding.tests true citing "SET-002/S4"
And the merge stage that runs again changed the text of "SET-002/R1" in "spec/modules/settings/features/SET-002-keys.md" and the test of "SET-002/S4" in "tests/keys.test.ts"
When its done report with pipeline.Report.testEdits [{path: "tests/keys.test.ts", scenario: "SET-002/S4"}] is recorded through pipeline.AdvanceTicket
Then the report is accepted once the required tests pass, with no proof run, and pipeline.Advanced.next is "reviewer" (R4, R5, R10, INV-003, PIP-001/R3)
And that stage's brief told it to answer the findings, named "SET-002/R1" as spec text it may change, and said that any other spec change outside the conflicting files is refused and that such a test edit needs no reason (R10, PIP-061/R4)
And the "## Diff" of the next review shows the resolution and both edits, the test first with the line "- tests/keys.test.ts: SET-002/S4", and its brief says to judge a listed edit without a reason against its scenario (R3, R10)
And the same report is accepted when "main" clashed anew in "src/keys.ts" before that stage and also changed "SET-002/R3" in that feature file, which did not conflict (R2, R10)
But a report that does not list the test is refused with "test files changed but not listed under testEdits: tests/keys.test.ts; list each as { path, scenario }, or revert it" (R10, PIP-005/R1)
And when the stage also edited "SET-002/R2", which no spec finding cites, added a scenario to "SET-002" or edited "spec/config.json", the report is refused with a problem that names the file, and no spec-writer stage follows (R10, PIP-061/R1)
And when no finding of that review is a spec finding, the edit to "SET-002/R1" is refused as in PIP-061/S3 (R10, INV-003)
And when format.Config.protectedGlobs names either file, its edit is refused, listed or not (R2, INV-003)
And in the merge stage before that review, the same edit to "SET-002/R1" is refused as in PIP-061/S3, and the same test edit as in S25 for its missing reason (R2, INV-003)

## Rules
- R1: A merge stage starts when a start through `spec next` that is not a restart (a named ticket, an equivalent Claude Code stage request or a wave start) finds that merging the base into the ticket's branch conflicts in a file that is not generated, a merge by unit (PIP-035/R8) and R9 aside. It starts in place of whatever stage was next, a review included. A done, unmerged ticket gets one the same way when it is requested by name and no earlier overlap holds its merge. Every wait that comes before the base sync still comes first (CLI-009/R1), and the stage counts as one that may change files (PIP-002/R2), except that, in place of the done-ticket wait in PIP-002/R2, a done ticket's does not wait for a later-started done ticket, whose merge waits for it (PIP-027/R1). The start leaves the merge of the base in progress in the ticket's worktree, takes the base's side of each generated conflict, and appends a "reopened" implementer entry whose pipeline.StageRecord.conflicts lists the other conflicting paths. PIP-001/R12 does not hold it. The deferred gate checks of PIP-002/R1 wait for the next ordinary start, since the merged spec does not exist yet. A start refused at admission aborts the merge and drops the entry and any renumber commit. A saved stash of any other stage is left alone, in place of PIP-002/R4.
- R2: The stage's changes are what differs from Git's automatic merge of the two sides. It may change each path that conflicts in that merge whoever owns it, in place of PIP-005/R1, PIP-005/R2 and PIP-005/R5, and otherwise only what an ordinary implementer stage of that ticket may change; until a review of it asks for changes (R10), it is no fix stage, so PIP-061/R1 opens no spec text to it. An approving spec review's text opens none to it, before or after such a review (PIP-072/R2). Where an ordinary stage must list a test file it changes (PIP-005/R1), the merge stage lists each one that did not conflict, with a pipeline.TestEdit.reason. Each check works the conflicting paths out again from Git, for every merge the coming review will read (R3). pipeline.StageRecord.conflicts only shows them, so an edit to it, or a path the ticket's text or a report names, such a listed test aside, allows nothing. Protected paths stay refused (INV-003).
- R3: The implementer brief of a merge stage adds "## Merge conflicts" after "## Ticket": the conflicting paths, each with the names PIP-035/R8 gives to what clashes in it, quoted as data, the instructions in S10 and S25, the "<ID> merge: blocked" stash if there is one, and after a review its findings in "## Review findings". For each file in that stash it gives a command, copyable as in PIP-016/R6. When neither side has changed the file since the stage blocked, the command puts it back as that stage left it, or removes it if that stage had, and is to be run before any other edit to the file. Otherwise, or when spec cannot tell, the brief says so and the command only shows the kept version, to carry over by hand. The brief of the review that follows holds only the groups and instructions in S15, with those of S25 and S28 when a test edit is listed and that of S26 in place of the one on work not done yet when no ordinary stage was left. Its "## Diff" shows first, as in S25, the test files those merge stages listed under testEdits, and covers every merge stage recorded since the clash began: each sync commit against Git's automatic merge of its parents, and each later correction against the commit before it. It covers every changed path, whatever format.Config.codeGlobs and format.Config.testGlobs say, except ticket files and the generated files of PIP-002/R6. The size limit, the listing of omitted files and the reasons for an unavailable diff are as in PIP-016, with commands that replay this comparison.
- R4: A done report is refused while a path is unmerged in the index, while a file that conflicted or that the stage changed holds a conflict marker line, one starting "<<<<<<< " or ">>>>>>> ", that neither side has, or when neither the merge in progress nor the branch holds the base tip the stage started on. Then generated files are rebuilt and checked, and lint and the check commands run. Before the ticket's implementation is finished, a string check command refuses only as it does for a tester (PIP-006/R7). The implementation is finished when the stage the ticket goes on with is the reviewer, or none is left; only then do the tests an implementer's stage requires run, and they must pass (PIP-026). No coverage, stub, mutation or build proof check applies. On acceptance spec commits the merge in progress as "<ID>: sync with <base>" with the trailer of PIP-002/R6. That commit takes in all the stage's changes, staged or not, new files included. Then spec records the stage as usual (PIP-008). The subagent never commits.
- R5: A reviewer stage always follows a done merge stage, whatever PIP-043 decides, and only its "approve" lets the ticket go on: a review that ends blocked runs again after the answer. After "approve" the ticket goes on with the stage it was about to start. When none was left it is done again, unless the approval has an open finding, one whose text does not start with "Follow-up:" (PIP-004/R5): then it goes on as after a reviewer's "changes" with the open findings (PIP-001/R3), except that in the docs lane, which has no implementer, the spec-writer runs next and the order goes on from there (PIP-044/R1). PIP-004/R5 and PIP-004/R6 do not refuse that approval. After "changes" the merge stage runs again, whatever marks the findings carry, and then the reviewer. These rounds do not count toward the ticket's limit in PIP-001/R3, and the "approve" does not start that count anew. They have a count of their own, from the start of the clash to that "approve", with the same limit, question and answer (PIP-002/R8), so a review that keeps asking still reaches a person.
- R6: The entries of a merge stage and its review count for a widened lane, for measures and for their own count of rounds (R5). Every other rule that reads the history, such as the stage order, the ticket's round limit, test first, hand-offs, findings in briefs and the final review decision, reads it as if they were not there, once the review has approved or no resolution was committed. The one exception is an approval that sends the ticket on for its open findings (R5): those rules read it as an ordinary reviewer's "changes" with these findings, the docs lane's next stage in R5 aside, while the measures read the "approve" it is and the ticket's round limit reads neither a round nor an approval.
- R7: A blocked report, or a report refused for the third time, is recorded as for any other stage (PIP-008/R2, PIP-008/R4), with no hand-off to the tester. Setting the stage's work aside, here as "<ID> merge: blocked" or at a close under the close's own stash name (TKT-013/R2), first aborts a merge in progress. The stash then holds each file that conflicted or that the stage changed, whole, as the stage left it, and nothing else the base brought. After the answer the next `spec next` looks for the clash again as R1 says. When a review had already asked for changes to a committed resolution, the merge stage runs again even without a new clash. Otherwise, with no clash left, the ticket goes on as after an "approve" (R5); a ticket that is then done again is saved so by `spec next` in a commit on its branch with the usual ticket trailer.
- R8: A restart of a running merge stage stashes nothing. It keeps the merge in progress with its edits, whether or not the base has moved since, and returns the stage's entry again; the check for the current base tip at admission (PIP-002/R6) is not made, and a refused restart leaves the merge as it is too. If no merge is in progress and the branch does not hold the base tip the stage started on, it sets any edits aside as R7 says and starts the merge again.
- R9: What clashes is judged after the ticket's colliding additions are renumbered (PIP-035). If a merge stage starts, the renumber commit of PIP-035/R3 goes on the ticket's branch before the merge begins, not after it, with the index rebuilt from the branch's own spec; if PIP-035 leaves no conflict in a file that is not generated, the sync is an ordinary one. No merge stage starts, and `spec next` reports the manual wait instead, when the renumbering is refused (PIP-035/R2), when the ticket's own files or the project config conflict, because spec itself must read them, or when the installed Git cannot rebuild an automatic merge (before 2.38) (CLI-009/R4).
- R10: A merge stage that runs after the last done review of its merge asked for "changes" is also a fix stage for that review, even when the base clashes anew. Besides what R2 allows, it may change the text of the units that review's spec findings cite, judged as PIP-061/R1 says on the stage's changes in R2. Any other spec change outside the conflicting files is refused instead of sent to the spec-writer, because the resolution is still under review. Where R2 has it list a test file, the entry needs no pipeline.TestEdit.reason. In everything else it stays a merge stage: it gets no proof run (PIP-061/R2), is no build stage (PIP-021/R8) and hands nothing to the tester (R7).

## Out of scope
- Conflicts only in generated files, spec files merged by unit, and IDs renumbered at a clean sync, which need no stage (PIP-002/R6, PIP-035)
- A restart of any other running stage, a merge a person began, and stopped Git operations, which keep the manual wait (CLI-009)
