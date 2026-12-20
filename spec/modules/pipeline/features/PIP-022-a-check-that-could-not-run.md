---
id: PIP-022
title: A check that could not run is not a refused report
module: pipeline
status: active
decisions: [ADR-083]
observes: [tickets.Ticket.history, tickets.Ticket.status, tickets.Ticket.stage]
invariants: [INV-003, INV-015]
---
## Intent
A done tester or implementer report is checked on the required selected or full runs of the project's tests (PIP-026), and any required run can give no results for reasons that have nothing to do with the report: the machine is loaded and the test command times out, the runner cannot start, or the run ends before it can report a complete result. `spec ticket advance` then says the check could not run and to run the same command again, without recording or refusing the stage. The run is not one of the report's three attempts (PIP-018/R3), so a slow machine cannot block a ticket and stash its work, and the same report is accepted on the retry once the tests give results. Only a run that gave results decides a report.

## Behaviour
### S1: A test run that gave no results does not refuse the report
Given "TASK-101" is in its "implementer" stage with "src/app.ts" changed and uncommitted, and one earlier intake of its report was refused, so its refusal count is 1 (PIP-018/R3)
And the report file holds a valid done implementer report and pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS is "2000"
And the test command is still running when spec's time limit stops it with SIGTERM, on both its first invocation and its timeout retry (PIP-034/R2)
When the main session runs "spec ticket advance TASK-101 --report-file report.md" through pipeline.AdvanceTicket
Then it fails with pipeline.CheckCouldNotRun: stderr holds "the check could not run: the test command gave no results: the test command timed out after 2s", its last line tells the driver to run the same command again, and the exit code is 3; the timeout is the first reason and names the limit, not the signal (R1, R2)
And stderr holds neither "report refused" nor "attempt"
And tickets.Ticket.status is still "in_progress", tickets.Ticket.stage is still "implementer", tickets.Ticket.history is unchanged, HEAD is unchanged, "src/app.ts" is still changed in the tree, and the git stash list holds no "TASK-101 implementer: blocked" (R1, INV-015)
And the next report of this stage that is refused for a failing test is attempt 2 of 3, not 3 of 3 (R1, PIP-018/R3)
And with `--format json`, pipeline.Advanced.next is null, pipeline.Advanced.status is "in_progress", pipeline.Advanced.problems is ["the test command gave no results: the test command timed out after 2s"] and the exit code is 3 (R1)
And the same holds when the command runs from the primary checkout, which resolves the ticket's worktree (PIP-018/S1)
And if a process from the first timed-out invocation cannot be stopped, advance gives the same timeout reason and exit code 3 without retrying or counting an attempt (R1, R2, PIP-034/R2)

### S2: The same report is accepted when the retry gets results
Given the stage of S1, the change matches format.Config.reviewRiskGlobs, and the test command now gives results with every test passing
When the main session runs the same "spec ticket advance TASK-101 --report-file report.md" again through pipeline.AdvanceTicket
Then stdout is "TASK-101 implementer: <summary>" then "next: reviewer", and the exit code is 0 (R1)
And tickets.Ticket.history ends with a pipeline.StageRecord with result "done" and pipeline.StageRecord.refusals 1: the run that gave no results was not counted (R1, INV-015)
And a report given on stdin is not stored by the run that could not check it, so the retry gives the same report on stdin again; a report the finish check stored stays stored, so "spec ticket advance TASK-101" with nothing on stdin records it once the tests give results (R1, PIP-008/R5)

### S3: Every way a run gives no results is a check that could not run
Given "BUG-301" is in its "tester" stage and its done tester report is valid
When "spec ticket advance BUG-301" runs through pipeline.AdvanceTicket and the test command fails to start, times out twice, writes no report, or writes one in no known format, or the launch ownership check rejects the run's first three newly taken turns as in PIP-039/S13
Then each time it fails with pipeline.CheckCouldNotRun: stderr holds a line "the check could not run: the test command gave no results: " followed by that reason, and the exit code is 3 (R1, PIP-034/R2)
And for three rejected turns the reason is "could not verify the test turn after 3 attempts", and the test command was never started (R1, PIP-039/R2)
And tickets.Ticket.history and tickets.Ticket.status are unchanged, and no refusal is counted (R1, INV-015)
And the same holds for "PROP-215" in a build stage, its first run passing, when its proof run gives no results for any of these reasons, with "on the code before the build: " before the reason (R1, PIP-024/R5)

### S4: A run that gave results, or a report with another problem, is still refused
Given "TASK-101" is in its "implementer" stage and its report file holds a valid done implementer report
When "spec ticket advance TASK-101 --report-file report.md" runs through pipeline.AdvanceTicket and the test command gives results with "PRV-001/S1 Streams tokens" failing
Then it is refused: stderr holds the heading "report refused (attempt 1 of 3):" and the problem "tests fail (exit 1): PRV-001/S1 Streams tokens", and the exit code is 1 (R1, PIP-018/R3)
And if a rerun of that named failure ends early, the finished first run still supplies the failure and the same attempt is counted (R1, PIP-032/R3)
And for a separate, otherwise valid proposal's spec-writer report with valid base policy but no "config.json" in the checked tree, no project command starts, the problem reports the L001 finding "the spec has no config.json", the attempt is 1 of 3 and the exit code is 1 (R1, LNT-004/S6, PIP-046/R3)
But when the checked tree has valid config and the required base policy is unavailable, the otherwise valid report has the uncounted outcome in PIP-005/S22, with exit code 3 (R1, PIP-046/R3)
And with valid base policy, if the intent command selected for an otherwise valid spec-writer report exits 3, advance returns pipeline.CheckCouldNotRun with the PIP-036/S23 problem, exits 3 and uses no refusal attempt (R1, PIP-036/R9, INV-015)
And when spec stops both invocations of the test command after the 2-second limit of S1 on "PROP-205", a proposal whose implementer also changed "tests/PRV-001.test.ts" under testGlobs, the report is refused with the problems "the test command gave no results: the test command timed out after 2s" then "on a proposal the tests are the tester's and the implementer changes code only; revert tests/PRV-001.test.ts, or report a blocker that cites the scenario whose test is wrong", the attempt is 1 of 3 and the exit code is 1 (R1, R2, PIP-005/R1, PIP-037/R1, INV-003)
And a done reviewer report is recorded as in PIP-008/S3 although the test command would time out, because the test command does not run for it (PIP-006/S10)

### S5: An interrupted command cannot establish test coverage
Given "BUG-301" is in its "tester" stage with a valid done report, and the test command writes the vitest or jest output of PIP-010/S1 with its "PRV-002/S3" assertion omitted
When the command is killed by SIGTERM, or exits 143, and the report is checked through pipeline.CheckReport and pipeline.AdvanceTicket
Then pipeline.ReportCheck.problems contains one problem that starts "the test command gave no results: " and identifies "SIGTERM" or exit status 143, respectively; it does not say "no test covers PRV-002/S3" (R1, R2)
And advance fails with pipeline.CheckCouldNotRun and exit code 3, and pipeline.Advanced.problems contains only that same problem with "--format json" (R1)
And tickets.Ticket.stage and tickets.Ticket.history stay unchanged, no refusal is counted, and the retry runs the tests again (R1, INV-015)

### S6: A report that ended early cannot establish test coverage
Given "BUG-301" is in its "tester" stage with a valid done report, and the test command writes an early-ended report of PIP-010/S13, PIP-010/S16 through PIP-010/S19, or PIP-010/S21, without a signal-style exit
When the report is checked through pipeline.CheckReport and pipeline.AdvanceTicket
Then the only test problem is "the test command gave no results: <reason>", naming the cutoff, unfinished marker or execution error, with no "no test covers" or per-test failure problem (R1, R2, PIP-006/R5)
And the problem is first and alone when the stage report has no other problem, and advance fails with pipeline.CheckCouldNotRun and exit code 3 without counting an attempt or changing tickets.Ticket.history, whether the report came by file, stdin, or the finish check (R1, INV-015)
And a build stage whose whole-tree run passed but whose proof run ended early gives the same outcome with the proof-run reason of S3 (R1, PIP-024/R5)
But a complete vitest or jest JSON report with "success" false, no failed assertion and no test for "PRV-002/S3", with no other sign of interruption, still gives a missing-coverage problem for that scenario as in PIP-006/S6 (PIP-010/R5)
And when "PROP-205" has the forbidden test-file change of S4 as well as an early-ended run, advance still refuses it with exit code 1 and counts an attempt; it lists the early-end problem before the file-change problem and still gives no coverage or per-test problem (R1, R2, INV-003)

### S7: A second check never receives the first check's partial run
Given "BUG-301" is in its "tester" stage, and with one test-run turn a "spec check-report tester BUG-301" is still running the test command, which has written some tests but not its final Dart "done" event
When "spec ticket advance BUG-301" reaches its check through pipeline.AdvanceTicket while that first test command is still running, and the first command then exits 143
Then advance waits for the first test command to end and runs the test command itself rather than reading the first run from the cache (R3, PIP-009/R3)
And the first command's partial result is not kept; only the new run, if it finishes, can decide advance's test checks (R3, INV-015)

### S8: Advance ignores an older cache entry for a partial run
Given "BUG-301" is in its "tester" stage with a matching kept entry from an older CLI, with no "finished" field and a run holding "exitCode" 143, "error" null and a partial "tests" list
When the developer runs "spec ticket advance BUG-301" through pipeline.AdvanceTicket
Then advance runs the test command again and prints no "tests: reused" line for that entry, even if the old entry instead says exit 0, or has "finished" false or "finished" "true" (R3, PIP-008/R12)
But an otherwise eligible entry that the current CLI kept with "finished" true is still reused as in PIP-008/S25 (R3)

### S9: A finished tester run shows a suite's message before test problems
Given a proposal's tester submits a done report and its finished full run exits 1 with the load error and failed hook of PIP-006/S35
And a new scenario's test in another suite failed by an error, not an assertion, as in PIP-006/S23
When the report is checked through pipeline.CheckReport
Then the stage is refused, "tests/core/app.test.ts: Cannot find module './nope'" and "tests/core/db.test.ts: db is down" precede the failing test's problem, and the run is not treated as having given no results (PIP-006/R5, PIP-006/R12)
And if the failing test's file is marked failed and its message repeats that test's error, that file is named before the per-test problem too (PIP-006/R12)
But when there is no file-load or hook failure, and the only failed test is a required red assertion with a file message repeating it, a tester report that otherwise meets the test-first rules is accepted (PIP-006/R5)

### S10: A bad local config preserves an independent report refusal
Given "PROP-205" has a valid done implementer report and the forbidden test-file change of S4
And the primary checkout's format.LocalConfig.maxWorkers is invalid under PIP-054/R3
When the main session checks the report through pipeline.CheckReport or submits it through pipeline.AdvanceTicket with a current report file or on stdin
Then both checks report the forbidden test-file change and the L001 diagnostic naming "config.local.json" and "maxWorkers", and no project command starts (R1, PIP-054/R3, INV-003)
And advance refuses with exit 1 and counts attempt 1 of 3, with both problems and the attempt in its JSON output or the ordinary refusal heading in text (R1, PIP-018/R3)
But with the forbidden test-file change reverted and the same invalid local config, advance returns pipeline.CheckCouldNotRun with exit 3 and uses no refusal attempt (R1, PIP-054/R3, INV-015)

## Rules
- R1: The check of a done tester or implementer report could not run when a required run gave no results (pipeline.TestRun.error is set: the command failed to start, timed out, wrote no report, wrote one in no known format or ended early, or the run never started the command because its own newly taken turn was rejected three times at launch under PIP-039/R2). This applies to required selected and full runs (PIP-026) and to a build stage's proof run (PIP-024/R5) when a testCommand is set. For the three-rejection case, the only test problem for that run is "the test command gave no results: could not verify the test turn after 3 attempts", with the proof-run reason prefixed as in S3. Without an independent refusal, text-mode advance prints the problem prefixed with "the check could not run: " and exits 3. It also applies when required stage policy is unavailable under PIP-046/R3, when the risk comparison or policy cannot be established under PIP-043/R2 or coverage evidence cannot be established under PIP-044/R2 or R4, or a required intent comparison cannot be made under PIP-036/R9. With no independent reason to refuse the report, advance fails with pipeline.CheckCouldNotRun. No ticket, history, commit, stash or tree file changes, and no stored report is created, changed or deleted. The kept-run file is not a stored report and is outside this list (PIP-008/R12). A retry gives the report again by the same means (a report on stdin or in a file) or, for a report the finish check stored, finds it still stored. The stage's refusal count (PIP-018/R3) is not raised, so the run is never one of the three attempts and the ticket does not block on it. It holds on every way the report reaches advance (`--report-file`, `--report -`, stdin, the finish check's stored report) and in the ticket's worktree or the primary checkout. A report with another independently refusing problem, a run that gave results but failed its checks, and a checked tree with no config when the base policy is valid are refused and counted. An invalid format.LocalConfig or unavailable required stage policy preserves any independently refusing problems already found, and adds its own diagnostic to the refusal. No project command runs to replace the unavailable evidence (PIP-054/R3, PIP-046/R3). A finished first run's named failure that would refuse the report still counts when a rerun gives no results (PIP-032/R3). Direct advance places no limit on uncounted could-not-run retries; if they keep failing, the finish hook can ask for a blocked report naming the reason (INS-020/S9).
- R2: A run gives no results as an early end only if spec stopped the test command at its own time limit, the command was killed by a signal or exited with 128 plus a signal number, or the report shows an early end under PIP-010/R5. If a time limit stop gives no results after applying PIP-034/R2, the reason is "the test command timed out after <n>s", with the configured limit in seconds (PIP-009/R2), not the signal used to stop it. Otherwise the signal or exit status takes precedence over any report reason. An early-ended run contributes exactly one problem, "the test command gave no results: <reason>", ahead of other problems; when both the selected and the full run end early, the selected problem comes first and the full problem comes next on its own line (PIP-026/S14). Missing coverage, failure and other per-test claims are not made on partial results. Independent problems still apply, including a failure that would refuse the stage on another required run that finished (R1, PIP-026/R5).
- R3: A run that ended early is never kept in or reused from the test-run cache (PIP-008/R12, PIP-024/R6, PIP-026/R6). A kept entry without the JSON boolean "finished" true is ignored and a fresh run is made, including after an upgrade from a CLI that did not write the field. A run in progress is not available for reuse.

## Out of scope
- The refusal count and the third refusal's block: PIP-018
- The test run itself and what it reports: PIP-006
