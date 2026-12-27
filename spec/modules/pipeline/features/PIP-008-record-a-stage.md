---
id: PIP-008
title: Record a finished stage and commit it
module: pipeline
status: active
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.history, tickets.Ticket.questions, tickets.Ticket.changed]
provides: [pipeline.AdvanceTicket]
invariants: [INV-003, INV-006, INV-017, INV-022]
decisions: [ADR-002, ADR-036, ADR-037, ADR-040, ADR-072, ADR-088]
---
## Intent
`spec ticket advance <TICKET>` ends the stage that is running. It applies the role's `check-report` checks and any report-file checks (PIP-053), records the stage in the ticket's history, turns blockers into questions so the gate holds the ticket until a person answers, rebuilds the generated files, and commits the stage as one commit holding only this ticket's work. A report refused under R4 blocks the ticket and commits nothing. A stage that ends blocked, either way, keeps its work: advance stashes it, and the next run of that stage gets it back, so no role reverts or stashes anything itself. One blocked stage is the exception: an implementer whose code is done and whose only blockers are wrong tests hands off. Its work is committed, no person is asked, and the tester runs next against that code. A report that never arrived changes nothing at all, so a transport slip never loses a stage. A full test run can take minutes, and a role runs `check-report` just before its stage is recorded, so advance does not run the tests a second time on the same work: when `check-report` ran them for the same ticket and role on the matching stage cache tree, advance checks the stage on that run. Any difference, or any doubt, and it runs them again. A test run that gives no results (a timeout, a runner that cannot start) says nothing about the report: advance then says the check could not run and to run it again, records nothing and counts no attempt (PIP-022).

## Behaviour
### S1: A done stage is recorded and committed
Given "BUG-301" is in its "tester" stage, its failing test for "PRV-002/S3" is uncommitted, and the clock reads "2026-10-27T12:00:00.000Z"
And stdin is the tester's message ending in a report with summary "Added the PRV-002/S3 test; it fails on main" and changed ["PRV-002/S3"]
When the developer runs `spec ticket advance BUG-301` through pipeline.AdvanceTicket
Then stdout is "BUG-301 tester: Added the PRV-002/S3 test; it fails on main" then "next: implementer", and the exit code is 0
And one commit is added whose subject is that first line and whose message ends in the one trailer line "Spec-Ticket: BUG-301" (R1)
And tickets.Ticket.status is "open", tickets.Ticket.stage is null, and tickets.Ticket.history ends with the pipeline.StageRecord {at "2026-10-27T12:00:00.000Z", role "tester", result "done", summary "Added the PRV-002/S3 test; it fails on main", verdict null, assumed []}
And tickets.Ticket.changed holds "PRV-002/S3"

### S2: JSON output
Given the stage of S1
When the developer runs `spec ticket advance BUG-301 --format json` through pipeline.AdvanceTicket
Then stdout is the pipeline.Advanced {"ticket": "BUG-301", "next": "implementer", "status": "open", "problems": []}

### S3: The last stage finishes the ticket
Given "BUG-301" is in its "reviewer" stage after its tester and implementer stages
When a reviewer report with verdict "approve" and summary "Fix matches PRV-002/R2" is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "done", pipeline.Advanced.next is null, and stdout's second line is "status: done"
And the branch holds one commit per stage, newest first: "BUG-301 reviewer: Fix matches PRV-002/R2", "BUG-301 implementer: …", "BUG-301 tester: …"
And the working tree is clean and `spec lint --ci` exits 0

### S4: A multi-line summary becomes one line
Given a done report whose summary is "Did it" and "well" on two lines
When it is recorded through pipeline.AdvanceTicket for "TASK-101"
Then the commit's subject and pipeline.StageRecord.summary are both "Did it well" (R1)

### S5: A long summary is cut in the commit only
Given a done report whose summary is 215 characters
When it is recorded through pipeline.AdvanceTicket
Then the commit's subject is its first 119 characters, trailing spaces trimmed, followed by "…"
And pipeline.StageRecord.summary keeps all 215 characters (R1)

### S6: A blocked stage turns its blockers into questions
Given "TASK-101" has no questions, and its implementer reports blocked with one pipeline.Blocker {text "Needs a meta field", cites ["conversation.Message.meta"]}
When it is recorded through pipeline.AdvanceTicket
Then tickets.Ticket.questions is exactly [{id "Q1", kind "blocker", text "Needs a meta field", default null, cites ["conversation.Message.meta"], answer null, raised_by "implementer"}] (R2)
And tickets.Ticket.status is "blocked", stdout's second line is "status: blocked", the exit code is 0 and the stage is committed
And a new question takes the number after the highest one the ticket already has

### S7: Changed units accumulate
Given "TASK-101" has an empty changed list
When a done implementer report with changed ["PRV-002/S1", "PRV-001/S1"] is recorded through pipeline.AdvanceTicket
Then tickets.Ticket.changed is ["PRV-001/S1", "PRV-002/S1"]: earlier entries kept, duplicates dropped, in ID order (R3)
But a blocked report adds nothing to it

### S8: The spec-writer's changes are read from the tree
Given "PROP-201" is in its "spec-writer" stage, its prior changed is ["PRV-001/R2", "PRV-001/S3", "PRV-001/S5", "SET-001/S3"], and only "SET-001/S3" is in touches. A prior commit added "PRV-001/S4" since the merge base. This stage adds "SET-001/S4", edits the summary, Owns and Non-goals of the "settings" module's own page, restores "PRV-001/S3" to its base text and retires "PRV-001/R2" and "PRV-001/S5". The report's changed list names only units the branch edits (PIP-038/R1)
When it is recorded through pipeline.AdvanceTicket
Then the stage is recorded, tickets.Ticket.changed is ["PRV-001/S4", "SET-001/S3", "SET-001/S4"], with no "settings", and stdout includes "scope: removed PRV-001/R2, PRV-001/S3, PRV-001/S5 from changed" (R3, INV-022). The tester owes no mutation and no new test for the dropped scenarios; coverage of a feature still in scope follows PIP-006/R1 (PIP-019/R1)

### S9: Defaults applied are kept
Given a done implementer report on "PROP-202" with assumed [{ question: "PROP-202#Q1", value: alphabetical }]
When it is recorded through pipeline.AdvanceTicket
Then the new pipeline.StageRecord.assumed is that same list

### S10: A report that fails its checks blocks the ticket
Given "TASK-101" is in its "implementer" stage and its report has a protected-file problem, or a structural one, or its test run fails with "tests fail (exit 1): PRV-001/S1 Streams tokens"
When it is recorded through pipeline.AdvanceTicket
Then it fails with pipeline.InvalidReport: stderr is "report rejected:", the problems as "- " lines, "TASK-101 is blocked; nothing was committed." and "stash: TASK-101 implementer: blocked"; the exit code is 1; a structural problem refuses it before tests start, and a protected-file problem is listed with the test results (PIP-037/R1)
And HEAD is unchanged, and the stage's changes are no longer in the tree but in the git stash "TASK-101 implementer: blocked" (R4, R9)
But a changed "src/generated/assets.ts", which format.Config.generated names, is put back as HEAD has it and is not in the stash (R9)
And tickets.Ticket.status is "blocked", tickets.Ticket.stage is null, and the history ends with {role "implementer", result "blocked", summary "invalid report", verdict null, assumed []}
And the new tickets.Question is a blocker raised by "implementer" with text "The implementer stage ended with an invalid report: tests fail (exit 1): PRV-001/S1 Streams tokens. Its changes are kept in git stash ''TASK-101 implementer: blocked''; the next implementer stage gets them back. Answer to resume."
And with `--format json`, stdout is the pipeline.Advanced with status "blocked", next null and the problems, still exit 1
And for "PROP-215" in a build stage the stash is "PROP-215 build: blocked", in the output line and in the question, which ends "; the next build stage gets them back. Answer to resume." (R9, PIP-021/R11)

### S11: No report anywhere
Given "TASK-103" is in its "implementer" stage, stdin is empty and no report is stored
When the developer runs `spec ticket advance TASK-103` through pipeline.AdvanceTicket
Then it fails with pipeline.NoReport: stderr starts "no report for the implementer stage of TASK-103: pass the role's final message on stdin. Nothing was recorded; the stage is still running." and the exit code is 2
And tickets.Ticket.status is still "in_progress", tickets.Ticket.stage still "implementer", and HEAD is unchanged (R5)

### S12: Report YAML that lost its fence
Given "TASK-103" is in its "implementer" stage with a risky change under PIP-043 and stdin is the bare lines "role: implementer", "ticket: TASK-103", "result: done", "summary: Nothing to simplify safely", with no fence
When it is recorded through pipeline.AdvanceTicket
Then it is read as if fenced, and pipeline.Advanced is next "reviewer", status "open", problems [] (R5)
But bare text that is not a valid report counts as no report, as in S11

### S13: The report stored by the finish check
Given "TASK-103" is in its "reviewer" stage, stdin is empty, and the finish check stored a reviewer report at ".git/spec/reports/TASK-103.md"
When the developer runs `spec ticket advance TASK-103` through pipeline.AdvanceTicket
Then that report is recorded: pipeline.Advanced.status "done"
And the stored report is deleted (R5)

### S14: A fenced report on stdin wins
Given a report is stored for "TASK-103" and stdin also holds a fenced report block
When it is recorded through pipeline.AdvanceTicket
Then the report on stdin is the one checked, and the stored one is deleted (R5). A report-file binding refusal keeps the stored report (PIP-053/R5).

### S15: Only this ticket's files are committed
Given "TASK-101" is being recorded and another ticket's file "tickets/TASK-102.md" is also uncommitted
When the stage is recorded through pipeline.AdvanceTicket
Then the commit holds every other change in the tree and "tickets/TASK-101.md", and "tickets/TASK-102.md" stays uncommitted (R6)

### S16: A stage that changed nothing still commits
Given a reviewer stage on a ticket kept in a tracker, so no ticket file changes
When it is recorded through pipeline.AdvanceTicket
Then an empty commit "<ID> reviewer: <summary>" is added (R6)

### S17: No stage running
Given "TASK-101" has tickets.Ticket.status "open"
When the developer runs `spec ticket advance TASK-101` through pipeline.AdvanceTicket
Then it fails with pipeline.NoStageRunning: stderr "TASK-101 has no stage running; spec ticket start begins one", exit code 1

### S18: The generated files are rebuilt before the commit
Given a done spec-writer stage that changed a feature's title
When it is recorded through pipeline.AdvanceTicket
Then the commit includes the rebuilt `index.md`
And if the build fails, it fails with pipeline.RecordFailed and stderr "build failed after the spec-writer stage: <errors>" after the ticket was already updated

### S19: The features the gate's scope rule requires are added
Given "PROP-201" is in its "spec-writer" stage, "SET-002" writes "settings.ApiKey", the stage extended "settings.ApiKey", and neither the ticket's touches nor its old changed names "SET-002". Only its old changed names "PRV-002", which writes only a contract whose edit the stage reverted
When it is recorded through pipeline.AdvanceTicket
Then tickets.Ticket.changed holds "settings.ApiKey" and "SET-002" (R7)
And stdout's third line is "scope: added SET-002 to changed", followed by "scope: removed PRV-002 from changed", and tickets.Ticket.changed has no "PRV-002" (R3, R7)
And `spec gate PROP-201` through tickets.Gate holds no "scope_gap" blocker for "SET-002"
But if the stage and ticket name only "settings.ApiKey.secret", a feature that writes only "settings.ApiKey.label" is not added to tickets.Ticket.changed or the scope notice; a writer of "settings.ApiKey.secret" or all of "settings.ApiKey" is still added (R7)

### S20: A stage's duration is recorded
Given "BUG-301" is in its "tester" stage since "2026-10-27T12:00:00.000Z", and the clock reads "2026-10-27T12:20:30.000Z"
When the developer runs "spec ticket advance BUG-301" through pipeline.AdvanceTicket
Then the new pipeline.StageRecord has pipeline.StageRecord.duration_s 1230 (R8), and with the clock at "2026-10-27T11:59:00.000Z", before the start, it has duration_s 0 (R8)
And a blocked report, and a report refused by its checks, record pipeline.StageRecord.duration_s too (R8)
And the record's pipeline.StageRecord.model and pipeline.StageRecord.cost_usd are as PIP-025 says, read from the transcript given with "--transcript" (pipeline.AdvanceTicket.transcript) or kept by the finish hook, or from what "spec next" remembered for the stage (R8)

### S21: A blocked stage's changes are kept in a stash
Given "TASK-103" is in its "implementer" stage, "src/app.ts" is changed and "src/extra.ts" is new, both uncommitted, and its report is blocked with one pipeline.Blocker {text "Needs a meta field", cites ["conversation.Message.meta"]}
When it is recorded through pipeline.AdvanceTicket
Then stdout's lines are "TASK-103 implementer: Stuck", "status: blocked" and "stash: TASK-103 implementer: blocked", and the exit code is 0 (R9)
And the stage's commit holds only "tickets/TASK-103.md", and nothing is left uncommitted
And the git stash "TASK-103 implementer: blocked" holds "src/app.ts" and "src/extra.ts", and never the ticket file (R9)
And the new tickets.Question has the text "Needs a meta field. Its changes are kept in git stash ''TASK-103 implementer: blocked''; the next implementer stage gets them back."
And once the question is answered, the next `spec ticket start TASK-103 implementer` through pipeline.StartStage brings both files back and drops the stash
But a blocked stage that changed nothing stashes nothing: pipeline.Advanced.stash is left out and the question is the blocker's text alone
But while a rebase, merge, cherry-pick, revert or am is stopped in the ticket worktree, including after the resolution is staged or when Git stops during a report-file wait, advance through stdin or the report-file command fails with pipeline.RecordFailed. It exits 1 with empty stdout in text and JSON, names the operation and gives the recovery commands on stderr, and leaves the stage, history, questions, HEAD, worktree including generated edits, index, operation and stash unchanged. The same holds for a rejected report under R4 or a build stage that gives up its lane under PIP-021/R11 (R9, CLI-009/R1).

### S22: What the worktree's setup made never rides in a stage's commit
Given "PROP-205" is in its "spec-writer" stage in its worktree, whose setup left "vendor-modules", which git does not ignore, recorded in "spec/setup/PROP-205.txt" in the repository's git directory
When a done spec-writer report that changed nothing is recorded through pipeline.AdvanceTicket
Then the stage's commit holds only "tickets/PROP-205.md", and "vendor-modules" is still untracked (R6)

### S23: A reviewer's findings are kept in its record
Given "PROP-201" is in its "reviewer" stage and its report has verdict "changes" and findings [{ cites: ["PRV-001/S3"], text: "no scenario covers a second rate limit", spec: true, class: C1 }]
When it is recorded through pipeline.AdvanceTicket
Then stdout is "PROP-201 reviewer: <summary>" then "next: implementer", and the exit code is 0 (R10)
And tickets.Ticket.history ends with a pipeline.StageRecord with verdict "changes" and pipeline.StageRecord.findings [{ cites ["PRV-001/S3"], text "no scenario covers a second rate limit", spec true, class "C1" }] (R10)
But a stage of any other role, or a reviewer's approval with no findings, records no pipeline.StageRecord.findings

### S24: Documented scenarios are kept in the record of the stage that declared them
Given "PROP-201" is in its "spec-writer" stage, its branch added "PRV-001/S4" and "SET-001/S4", and its done report has pipeline.Report.documents ["SET-001/S4"]
When it is recorded through pipeline.AdvanceTicket
Then tickets.Ticket.history ends with a pipeline.StageRecord with role "spec-writer" and provisional pipeline.StageRecord.documents ["SET-001/S4"] (R11)
And tickets.Ticket.changed holds "PRV-001/S4" and "SET-001/S4"
And recording an eligible done tester report with the required PIP-019/R1 mutations and with pipeline.Report.documents verified under PIP-033/R1 keeps its list in the tester's own pipeline.StageRecord.documents, without changing the spec-writer's record (R11)
But a report with no documents or a blocked report records no pipeline.StageRecord.documents, and when intake finds a claim unproved it refuses the report, names the problem and uses one attempt without recording the claim (R11, PIP-018/R3)

### S25: Advance reuses the test run check-report made on the same tree
Given "TASK-101" is in its "implementer" stage, and "spec check-report implementer TASK-101" ran the test command at "2026-10-31T09:00:00.000Z", every test passed, and it kept that run with "finished" true in "spec/test-runs/TASK-101.json" in the repository's common git directory
And the only file changes since then, if any, are to ticket records in the configured in-repository ticket directory under the default format.Config.checkCache policy
When the developer runs "spec ticket advance TASK-101" through pipeline.AdvanceTicket
Then the test command does not run, and every check reads the kept run (R12)
And the run in the kept entry includes its original pipeline.TestRun.elapsedSeconds and pipeline.TestRun.limitSeconds (R12)
And stderr's first line is "tests: reused the test run made at 2026-10-31T09:00:00.000Z on this tree", and stdout is what it would be had the tests run (R12)
And a successful matching check command is reused under PIP-037/R2, independently of the test run

### S26: Anything that differs runs the tests again
Given the kept run of S25
When "spec ticket advance TASK-101" runs through pipeline.AdvanceTicket after any one of these: a tracked file outside the excluded ticket directory changed, staged or not, or was deleted; a non-ignored untracked file outside that directory was added, changed or removed; the base revision's format.Config.testCommand changed; the base revision's format.Config.flakyRerun changes the effective policy; a ticket file changed with the base policy's format.Config.checkCache set to "strict" for both checks; or the stage running is another role's
Then the test command runs over every test and stderr holds no line starting "tests: reused", also when the kept run belongs to another spec root in the same repository with its own "TASK-101" or the kept file cannot be read (R12)
And when the kept implementer check still had a failed test or an unexplained non-zero exit after applying PIP-032, advance runs the tests again although nothing differs (R12)
And when a later check of the stage, by "spec check-report" or advance, gives no results, no run is kept, so the next advance runs the tests (R12); an early-ended entry left by an older CLI is ignored as in PIP-022/S8
And a change to the base config's "size.feature" budget that causes no lint finding still makes advance run the required commands again, even when both checks use the full fallback with identical command text and the tree and merge base stay equal (R12, PIP-026/R6, PIP-041/R8)

### S27: A blocker marked external becomes an external question
Given "PROP-201" is in its "spec-writer" stage with no questions, the stage changed nothing, and its report is blocked with one pipeline.Blocker {text "Does Claude Code expand CLAUDE_PLUGIN_ROOT in skill text?", cites ["PROP-201"], external true}
When it is recorded through pipeline.AdvanceTicket
Then tickets.Ticket.questions is exactly [{id "Q1", kind "external", text "Does Claude Code expand CLAUDE_PLUGIN_ROOT in skill text?", default null, cites ["PROP-201"], answer null, raised_by "spec-writer"}] (R2)
And tickets.Ticket.status is "blocked", and `spec gate PROP-201` through tickets.Gate lists "- question PROP-201#Q1: Does Claude Code expand CLAUDE_PLUGIN_ROOT in skill text?" until the question has an answer (INV-006)
But a blocker with external false, or left out, becomes a question of kind "blocker", as in S6 (R2)

### S28: An implementer blocked only on tests hands its work to the tester
Given "PROP-201" is in its "implementer" stage after a done "tester" stage, has one recorded hand-off, and has uncommitted changes to "src/app.ts" and new "src/extra.ts"
And its committed base omits format.Config.maxHandoffs, and its report is blocked with summary "Code done; one test is wrong" and one pipeline.Blocker {text "The test for PRV-001/S4 expects status 200; the scenario says 201", cites ["PRV-001/S4"], tests true}
When it is recorded through pipeline.AdvanceTicket
Then stdout is "PROP-201 implementer: Code done; one test is wrong", "next: tester" and "hand-off 2 of 4", and the exit code is 0 (R13)
And the stage's commit holds "src/app.ts", "src/extra.ts" and "tickets/PROP-201.md", nothing is left uncommitted, and "git stash list" holds no "PROP-201 implementer: blocked" (R6, R9, R13)
And tickets.Ticket.questions is unchanged, tickets.Ticket.status is "open", and tickets.Ticket.history ends with a pipeline.StageRecord with role "implementer", result "blocked" and pipeline.StageRecord.blockers holding that blocker whole (R2, R13)
And with `--format json`, stdout is the pipeline.Advanced {"ticket": "PROP-201", "next": "tester", "status": "open", "problems": []}, with no stash (R13)
But when the same report has a second blocker with no tests mark, it is recorded as in S21: both files are stashed, each blocker becomes a question of kind "blocker", and tickets.Ticket.status is "blocked" (R2, R9, R13)
And with three earlier hand-offs the default accepts "hand-off 4 of 4", but with four it records an ordinary block as in S21. With the base setting format.Config.maxHandoffs to 2, the second is accepted as "hand-off 2 of 2" and the third records an ordinary block, even if a previously recorded spec stage on the ticket sets the limit to 10 (R13, PIP-046/R2)

### S29: The tester after a hand-off records whether the tests pass
Given "PROP-201" is in its "tester" stage, and the last implementer or reviewer stage in its history is the implementer record of S28
And the combined ticket change is risky under PIP-043, the tester's done report is accepted and its authoritative stage-tree run under PIP-026/R4 passes
When it is recorded through pipeline.AdvanceTicket
Then the new pipeline.StageRecord has pipeline.StageRecord.passed true, and stdout's second line is "next: reviewer" (R14)
And the same holds when "PRV-001/S4 Created" fails in the authoritative run and passes its rerun (R14, PIP-032/R3)
But with "PRV-001/S4 Created" still failing after the authoritative run's rerun, pipeline.StageRecord.passed is false and stdout's second line is "next: implementer", even if a separate changed-path run passed (R14)
And with every test passing but a command of format.Config.checkCommands exiting 1, or a "SPEC-STUB" line the branch added still in "src/app.ts", or with every check passing after a hand-off that a fix stage made (PIP-001/R3), pipeline.StageRecord.passed is false and stdout's second line is "next: implementer" (R14)
And a done tester stage whose last implementer or reviewer stage is not a hand-off records no pipeline.StageRecord.passed (R14)

### S31: A hand-off whose code fails an implementer check is an ordinary block
Given the "PROP-201" of S28, whose stage also changed "tests/PRV-001.test.ts", a file under testGlobs its report does not list, and whose one blocker is marked tests true
When it is recorded through pipeline.AdvanceTicket
Then stdout's lines are "PROP-201 implementer: Code done; one test is wrong", "status: blocked", "not handed to the tester: test files changed but not listed under testEdits: tests/PRV-001.test.ts; list each as { path, scenario }, or revert it" and "stash: PROP-201 implementer: blocked" (R13, INV-003)
And the git stash "PROP-201 implementer: blocked" holds "src/app.ts", "src/extra.ts" and "tests/PRV-001.test.ts", the blocker is a question of kind "blocker" whose text ends " Not handed to the tester: " followed by that problem, tickets.Ticket.status is "blocked", and the record holds no pipeline.StageRecord.blockers (R2, R9, R13)
And the same holds, with that command's problem, when a command of format.Config.checkCommands exits 1 for an error in "src/app.ts", and when a "SPEC-STUB" line the branch added is left in "src/app.ts" (R13)
And when the code makes generated outputs stale, the hand-off is refused before check commands with the exact rebuild command (R13, PIP-005/R8)

### S30: The implementer's and tester's prompts say how to hand off a test fix
Given this version's implementer and tester prompts and a committed base that omits format.Config.maxHandoffs, so the limit is four. Full-lane "PROP-201" and "BUG-201" are each ready for their implementer turn, in separate cases with one and four recorded hand-offs. "TASK-101" and build-lane "PROP-215" are also ready for their implementer turn, with zero hand-offs
When `spec brief implementer <TICKET>` runs and `spec next <TICKET> --format json` prepares each implementer task, with each ticket's ID in place of "<TICKET>", and `spec next PROP-201 --format json` prepares the tester task on the tester turn immediately after a hand-off
Then each direct and inlined brief for "PROP-201" and "BUG-201" shows "Tests-only hand-off 2 of 4" with one hand-off and "0 hand-offs remaining" with four. The implementer's paragraph beginning "When your code is done and the remaining fixes belong to the tester" says to report blocked, mark each blocker "tests: true", cite the affected scenario and name the wrong assertion or the file and diagnostic. Lint and typecheck failures qualify when every diagnostic is in a tester-owned file (PIP-057/R1) and the other checks pass (R13). The blocker example includes "tests: true" with the comment "tests: true only when a tester stage exists, the code is done and the remaining fixes belong to the tester". Both prompts describe "the configured limit (default four)". The tester task says the branch holds the implementer's commit, the brief lists "## Implementer's test blockers", and the tester runs the cited tests and fixes the cited test defects or diagnostics in tester-owned files against that code (R15)
But for "TASK-101" and build-lane "PROP-215", neither brief shows a line beginning "Tests-only hand-off" or the line "0 hand-offs remaining". The composed tasks omit the entire named paragraph and remove "tests: true" and its explanatory comment from the report form's blocker example. The build-lane instruction in the prompt still says "no blocker is marked `tests: true`, since you fix your own tests". After "PROP-215" widens to full and completes its tester stage, its next implementer brief and task include the hand-off guidance, with progress "Tests-only hand-off 1 of 4" (R15, PIP-004/R9, PIP-001/R12)

## Rules
- R15: A task never has a tester stage. A build-lane proposal has none until it widens to full (PIP-004/R9, PIP-021/R3). When the current pipeline has a tester stage, the direct and inlined implementer briefs show "Tests-only hand-off <next> of <limit>" with the next ordinal and effective base limit, or "0 hand-offs remaining" once exhausted. The implementer task includes S30's hand-off paragraph and blocker example, subject to R13 and PIP-057/R1, with the same comment in the shipped and installed report forms. Without a tester stage, both briefs omit the progress line, and task composition drops the paragraph beginning "When your code is done and the remaining fixes belong to the tester" and removes "tests: true" and its explanatory comment from the blocker example. Keep the build-lane instruction including its prohibition on marking blockers "tests: true". After an eligible hand-off, the tester prompt gives S30's repair instructions and follows PIP-029/S5 when the test is right and the code is wrong.
- R14: A done tester stage recorded while the last implementer or reviewer stage in the history (a reopened entry is not a stage) is a hand-off keeps pipeline.StageRecord.passed: true only when the tree, the implementer's committed code with the tester's tests, passes the hand-off checks: the authoritative stage-tree run passes after applying PIP-032 to its results (PIP-026/R4, PIP-041/R6), every command of format.Config.checkCommands exits 0, and no "SPEC-STUB" line the branch added is left; false otherwise, and always while a reviewer's "changes" still awaits the done implementer stage of PIP-061/R2, so that the implementer runs again; the next stage is the one PIP-001/R8 names. Every other record leaves passed out.
- R13: A blocked implementer report on a proposal or a bug whose every blocker has pipeline.Blocker.tests true is a hand-off, unless its prior implementer records with pipeline.StageRecord.blockers already number at least format.Config.maxHandoffs from the committed base under PIP-046, or the stage's changes fail a check a done implementer stage gets, failing tests aside: the path rules (PIP-005, INV-003), each command of format.Config.checkCommands (PIP-006/R7, PIP-006/R13, with the exception defined in PIP-057/R1) and the SPEC-STUB check (PIP-006/R6); the test command does not run. A report refused by a check is recorded as R2 and R9 say, its output adds the line "not handed to the tester: <problems joined by '; '>" after "status: blocked", and its last question ends " Not handed to the tester: <problems>". A hand-off stashes nothing and raises no question: the stage is committed with the tree's changes as a done stage is (R6), its generated files rebuilt, and its record keeps the blockers whole in pipeline.StageRecord.blockers. The ticket's status becomes "open", and text stdout prints "hand-off <ordinal> of <limit>" after its second line, "next: tester". The ordinal counts the hand-off just recorded. pipeline.Advanced has next "tester", status "open" and no stash. When PIP-061/R1 sends the ticket to the spec-writer, both say "spec-writer" instead. Any other blocked report, including one that mixes marked and unmarked blockers or one after the limit is reached, is recorded as R2 and R9 say.
- R12: The kept run is "spec/test-runs/<ID>.json" in the repository's common git directory. Every check of a done tester or implementer report, by `check-report` or by advance (a `--report-file` intake included), first deletes it, then keeps the run it checked only when every required test run in the entry finished and gave results, whatever the stage's outcome. The JSON entry has a top-level "finished" field set to the boolean true, the run or runs, each with its own pipeline.TestRun.elapsedSeconds and pipeline.TestRun.limitSeconds (PIP-034/R3), the time and the context: the spec root's absolute path, the ticket, the role, the exact test command, the effective rerun policy from format.Config.flakyRerun in the resolved base revision's config (PIP-026/R1), the tree, the merge base when used, and a digest of the bytes of the committed base config (PIP-046/R1), including for a full fallback. A base tip move with identical config bytes, the same merge base and otherwise matching inputs allows reuse. The tree used for reuse comes from staging every tracked change and every untracked file Git does not ignore into a temporary index, leaving the real one untouched. Under the base revision's default format.Config.checkCache policy and when using the configured file ticket store, remove the configured ticket directory from that index before `git write-tree`. Match its repository-relative path literally, keeping all other paths including a file or symlink at the directory path. A path outside the repository, the repository root itself, or a directory containing the spec root is never removed. Under "strict", or with a command ticket store or a different directory supplied by a flag, keep the full tree. When applying the exclusion, the cache context also includes the excluded repository-relative directory. Use the complete working tree for selection path arguments and for assembling the proof tree. Advance uses the kept run in place of running the test command only when its whole context matches advance's own and its "finished" field is the boolean true (PIP-022/R3). An implementer result that fails the check after applying PIP-032 is kept but never reused. If a rerun was needed, reuse requires complete results from both commands, for the same rerun policy (PIP-032/R5). In every other case, a kept file it cannot read included, advance runs the commands the stage requires (PIP-026); PIP-026/R6 and PIP-041/R8 add the conditions for reusing selection and fallback. Every report check is made again on the kept test run. Check commands have separate reuse conditions (PIP-037/R2). A reused run adds the first stderr line "tests: reused the test run made at <time> on this tree" and prints any flaky notices on stderr (PIP-032/R5); the verdict and pipeline.Advanced do not change.
- R11: A done spec-writer stage's provisional documents and a done tester stage's verified documents (PIP-033/R1) are kept in their own pipeline.StageRecord.documents. A stage with none, or a blocked one, records none. A claim the checks refuse is a report problem, not an item to drop and continue: at intake it uses one attempt under PIP-018/R3 and is not recorded.
- R10: A reviewer stage's findings are kept whole, each with its class, in its pipeline.StageRecord.findings, so the stages that follow, and their briefs (PIP-012), see what the review found, and the next stage is the one PIP-001/R3 names.
- R8: Every recorded stage, blocked ones and a report refused by its checks included, carries duration_s: whole seconds elapsed from the stage's start to its recording, any wait for a test-run turn (PIP-009) included and not subtracted (PIP-025/S6), and 0 when the clock reads earlier than the start, never below 0. Its model and cost_usd are recorded as PIP-025 says.
- R9: Before a blocked stage is recorded, a hand-off aside (R13), whether its report says blocked or fails its checks, its uncommitted changes, new files included, outside the tickets folder and the paths its worktree's setup made, are stashed as "<ID> <role>: blocked", or as PIP-021/R11 says for a build stage, one that gives up its lane with a done report included; the project's own generated files are left out and put back as HEAD has them (WSP-009/R5). The output adds the line "stash: <name>", pipeline.Advanced.stash names it, and the last question the stage adds says where its changes are kept. When there is nothing to stash, nothing is stashed. The stash is made under the repository's stash lock (PIP-002/R4, PIP-042/R1). Before stashing or putting back generated files, apply CLI-009/R1. If it refuses, fail with pipeline.RecordFailed. When that check or Git refuses, or the lock stays held, nothing is recorded and the stage is still running
- R1: A stage's commit subject is "<ID> <role>: <summary>", the summary on one line with runs of whitespace as one space, cut to 120 characters with "…"; the history keeps the whole one-line summary. The message ends with a blank line and exactly one trailer line "Spec-Ticket: <ID>", for done and blocked stages alike, whether or not spec's git hooks are installed (INS-016/R12).
- R2: Each blocker of a blocked report, a hand-off's aside (R13), becomes a question on the ticket, raised by the role, with no default and no answer: of kind "external" when its pipeline.Blocker.external is true, else of kind "blocker"; the ticket's status becomes "blocked".
- R3: A done spec-writer stage sets tickets.Ticket.changed, deduplicated and sorted by ID, from the spec units the stage tree adds, edits or removes against the ticket branch's merge base under PIP-046/R1, plus prior entries that are still live and explicitly named in touches, and the providers required by R7. Each unit contributes its own edits. An edit to a numbered unit or contract member alone does not add its containing units. An edit to a module's own page adds no unit: the module's own ID never enters tickets.Ticket.changed. A retired scenario or rule is excluded and owes no coverage or mutation. Use the actual diff irrespective of IDs claimed in the report or previously recorded (INV-022). If the base or diff cannot be established, leave the stage unrecorded under PIP-022/R1. After the stage result and any R7 notice, text stdout lists former entries absent from the replacement as "scope: removed <IDs joined by ', '> from changed", in ID order, when any dropped out. Other done stages add their reported units to the prior list, deduplicated and sorted by ID. Blocked stages leave the list alone.
- R4: A report that was read but fails its checks blocks the ticket with a question listing the problems, records a blocked stage, and commits nothing; its changes go to the stash R9 names.
- R5: The report is taken from a fenced block on stdin, else from the one the finish check stored for this ticket, else from stdin as bare report YAML; with none of these, nothing changes. The finish check stores the report under `spec/reports` in the checkout's Git directory, at `.git/spec/reports/<ticket>.md` when that directory is `.git`. The stored report is deleted once read, except when a report-file binding refusal keeps it (PIP-053/R5).
- R6: Every recorded stage is one commit holding the tree's changes outside the tickets folder and the paths its worktree's setup made, plus this ticket's own file, even when that is nothing (ADR-002).
- R7: After a done spec-writer stage, use the ticket's touches and the changed units recomputed under R3 before adding providers. Add every active feature that writes or emits a contract or member in those lists and is in neither. A whole-contract name matches its writers or emitters and those of any member; a member name matches only writers or emitters of that member or of the whole contract, never a sibling (TKT-008/R5). The output names providers newly entering changed on a line "scope: added <IDs> to changed" after the "next:" line; the gate then finds no scope gap for what the stage changed. These additions name features reached through the contract, not feature edits or edits to any numbered unit (TKT-011/R9).

## Out of scope
- Which stage comes next (PIP-001)
- The main session's report transport and optional transcript path: CLI-007
- Answering the questions it raises: `spec ticket answer` (tickets)
