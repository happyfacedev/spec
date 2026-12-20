---
id: PIP-034
title: Set test time limits and report how long tests took
module: pipeline
status: active
observes: [tickets.Ticket.history, tickets.Ticket.status]
invariants: [INV-002, INV-015, INV-016]
---
## Intent
A project's test suite can take longer than ten minutes. The project sets how long to allow. A stage check or `spec test` can make one fresh attempt after a time limit stop; merge does not retry it. The reported times help tell a slow run from a slow file, without deciding whether tests passed.

## Behaviour
### S1: Standalone runs use the project limit
Given format.Config.testTimeout is 1200, format.Config.mergeTestTimeout is 1800, and the runner gives a passing report
When the developer runs `spec test` through pipeline.RunTests or `spec gaps` through adopt.Gaps
Then the runner sees pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "1200000" and the command exits 0 (R1)
And with neither config key set, it sees "600000" instead; with only format.Config.mergeTestTimeout set, it still sees "600000" (R1)

### S2: Stage checks use the same limit for selected, full and proof runs
Given a valid done build-stage report that needs selected, full and proof runs, and the base tip sets format.Config.testTimeout to 1200 and format.Config.mergeTestTimeout to 1800 after the ticket split off with format.Config.testTimeout 60
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket and the required tests and proof satisfy their checks
Then each invocation sees pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "1200000" and the command exits 0, even when the proof checks an older tree (R1, PIP-024/R2)
And direct advance and advance from the primary checkout both use the base revision's limit (R1)
And when the ticket alone edits format.Config.testTimeout, its full stage and proof invocations still see "1200000" (R1, PIP-041/R5)
And when format.Config.testTimeout is omitted on the valid base, the invocations see "600000" before any environment reduction, even if the ticket sets a different value (R1, FMT-002/R15)

### S3: Merge uses its base revision's limits
Given a done ticket whose merge attempt's base revision sets format.Config.testTimeout to 1200 and format.Config.mergeTestTimeout to 1800, while the candidate changes those values to 60
When the ticket is merged through workspace.Merge and the passing gate needs a verified rerun
Then the full command and the gate rerun both see pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "1800000" before the candidate can land, and merge exits 0 (R1, WSP-011/R2, INV-002, INV-016)
And with only format.Config.testTimeout set on the base they see "1200000"; with neither key set they see "600000", even when the candidate sets both keys (R1)

### S4: The caller can only lower the applicable limit
Given format.Config.testTimeout is 1200 and format.Config.mergeTestTimeout is 1800 in the stage worktree and on the merge attempt's base revision, and the caller sets pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS to "1500000" and pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS to "9999999"
When passing tests run through pipeline.RunTests, pipeline.CheckReport, pipeline.AdvanceTicket or workspace.Merge
Then the child sees pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "1200000" outside merge and "1500000" in merge, and the commands exit 0 (R1, INV-016)
And with pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS "1234", all see "1234"; with "0", "1.5" or "1e3", each sees the value from its applicable config limit (R1, INV-016)

### S5: An invalid timeout refuses a test run before it waits
Given either timeout key in format.Config has the value 7201 and another run holds the only turn
When the developer runs `spec test` through pipeline.RunTests
Then it fails with pipeline.MissingTestCommand: stderr is "config.json has no testCommand" and the exit code is 1 (FMT-002/R15, PIP-009/R5)
And no test command or wait starts and no timing line is printed (R3)
But with that value corrected to 7200, the test command waits for the turn as usual and then runs (FMT-002/R15, PIP-009/R3)

### S6: A timeout retry has its own time and keeps the turn
Given the effective limit is 2 seconds, format.Config.maxTestRuns is 1 and format.Config.flakyRerun is false
And a filtered test command writes a report on its first invocation but is still running when spec stops it, and on the next invocation it gives a passing report before the limit
When the developer runs `spec test PRV-002/S1 --format json` through pipeline.RunTests while another worktree's test run requests a turn during the first invocation
Then stderr says "timed out after 2s; retrying once" exactly once, after the first invocation's timing line and before the retry starts (R2, R3)
And the retry runs the same command with the same filter and pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS "2000", a fresh report path and its own full two seconds, with no other test command between the invocations (R1, R2, PIP-009/R3)
And stdout is one pipeline.TestRun for the retry, with pipeline.TestRun.elapsedSeconds for that invocation alone and only the retry's tests; the exit code is 0 and the waiting run can take the turn (R2, R3, INV-016)

### S7: A second timeout cannot accept or refuse an otherwise valid stage report
Given an otherwise valid done implementer report has one earlier refusal, and both invocations exceed a 2-second limit even though they write passing reports
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then each command prints "timed out after 2s; retrying once" once and prints "ran <elapsed>s of a 2s limit" for each invocation, with its own elapsed time (R2, R3)
And check-report exits 1 with "report rejected:" followed by "- the test command gave no results: the test command timed out after 2s" and advance exits 3 with pipeline.CheckCouldNotRun and the line "the check could not run: the test command gave no results: the test command timed out after 2s" (PIP-022/R1, PIP-022/R2)
And the ticket remains in its running stage, tickets.Ticket.history and the refusal count are unchanged, and the timed-out results are not kept for reuse (R2, INV-015, PIP-022/R3)
But if the retry instead returns usable passing results in time, the otherwise valid report passes check-report and advance; advance records the stage with pipeline.StageRecord.refusals still 1 and exits 0 (R2, INV-015)

### S8: One timeout refuses merge without reopening
Given a done ticket with a 2-second effective merge test limit, and its full test command writes a passing report but is still running at the limit
When the ticket is merged through workspace.Merge
Then the test command and its descendants are stopped, and stderr holds one "ran <elapsed>s of a 2s limit" line and no "timed out after 2s; retrying once" notice (R2, R3, WSP-011/R2)
And for "TASK-101" stdout starts with "TASK-101: not merged, after merging ticket/TASK-101 tests fail (the merge test run ended early: the test command timed out after 2s); ticket/TASK-101 stays unmerged" and the exit code is 1 (R2, WSP-010/R3)
And there is no second invocation, even with format.Config.flakyRerun false; the base does not move, tickets.Ticket.status stays "done" and tickets.Ticket.history is unchanged (R2, WSP-010/R1, INV-002)

### S9: Other early ends and gaps do not retry
Given a runner exits 143, or writes an unfinished report and exits on its own, before spec's time limit expires
When the developer runs `spec test --format json` through pipeline.RunTests
Then the command exits 1 with pipeline.NoTestResults and one pipeline.TestRun with elapsed seconds for the invocation, no tests and the original early-end reason (for exit 143, "the test command exited with status 143"); stderr has the timing line but no "retrying once" notice (R2, R3, PIP-022/R2)
And a completed report with an ordinary test failure also gets no timeout retry (R2)
And if `spec gaps` through adopt.Gaps hits its 2-second limit, it gives no test coverage results, shows "spec gaps: the test command ended early: the test command timed out after 2s" and exits 0 without retrying (R2, ADP-003/R2)

### S10: A finished failure keeps its refusal and its timing
Given an implementer test fails "saves a draft", format.Config.flakyRerun is false and the test command runs for E seconds, below its effective 600-second limit
When the done report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then check-report rejects it and advance says "report refused (attempt 1 of 3):"; both exit 1, keep the same failure problem and also print "ran <E>s of a 600s limit" on stderr (R3, PIP-022/R1)
And if the check is refused without attempting to start a test command, no timing line is printed for a run that did not happen (R3)

### S11: File timings come from the finished report
Given the command finishes with a passing report, and one file "test/slow.test" is timed for 320.25 seconds while another "test/edge.test" is timed for 300 seconds, with an effective limit of 600 seconds
When the developer runs `spec test --format json` through pipeline.RunTests
Then pipeline.TestRun.fileDurations is `{"test/slow.test":320.25,"test/edge.test":300}`, pipeline.TestRun.elapsedSeconds measures the command rather than the sum of those file times, and the exit code is 0 (R3, R4, INV-016)
And stderr holds "test/slow.test took 320.25s, more than half of the 600s test limit; split it" and no warning for "test/edge.test" (R4)
And with pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS "500000" and the same finished report, stderr also holds "test/edge.test took 300s, more than half of the 500s test limit; split it" (R1, R4)
And these results hold with vitest or Jest JSON file timestamps, JUnit XML file suites with durations, or a Dart or Flutter event stream with suite paths and timed starts and finishes (R4)
And in the Dart or Flutter stream, a timed pair extends only its own suite's file timing; a pair with an unknown suite ID extends neither file's timing (R4)

### S12: Missing or suspect file timing changes no verdict
Given a finished passing report with no usable file timing, including a file with negative duration and one with no duration
When the developer runs `spec test --format json` through pipeline.RunTests
Then pipeline.TestRun.fileDurations is absent and no file warning is printed, but the result still has pipeline.TestRun.elapsedSeconds and the exit code is 0 (R3, R4, INV-016)
And when a finished report instead gives a path containing a line break and a valid duration above half the limit, the path is reported as data and the warning is a single line with the line break escaped; it changes no exit code or test result (R4, INV-016)

### S13: A refusal on reused results shows the original run's time
Given a bug's tester check kept a finished passing test result for "PRV-002/S3" with pipeline.TestRun.elapsedSeconds 1.25 and pipeline.TestRun.limitSeconds 600, and the same tree and stage still match
When the report is checked by pipeline.AdvanceTicket with pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS now "2000"
Then advance reuses the result and refuses with "the test for PRV-002/S3 passes on the current code; a bug's test must fail before the fix" and exit code 1 (PIP-006/S3, PIP-008/R12)
And after the reuse notice stderr holds "ran 1.25s of a 600s limit", using the time and limit of the original invocation, not the current limit (R3)
But with an otherwise reusable result from an older CLI without timing, or if either timing value is negative or not finite, the refusal and exit code are the same and no timing line is invented (R3, INV-016)

### S14: A retry waits until the timed-out command's children are gone
Given an otherwise valid selected implementer check has a 2-second test limit, and its first invocation writes a passing report but reaches the limit
And a child of that invocation survives SIGTERM long enough to write a tracked file, then restores it before exiting
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the retry does not start while the child or any other process from the first invocation is alive, sees the tracked file's original contents, and only its finished result can pass the check (R2, INV-016)
But if the child exits leaving the tracked file changed, the check leaves that edit alone, does not accept or keep the result for the original tree, and advance exits 3 without counting an attempt (PIP-026/S10, INV-015)
And if any process from the timed-out invocation cannot be stopped, neither command retries or prints "timed out after 2s; retrying once"; check-report exits 1 with "- the test command gave no results: the test command timed out after 2s", and advance exits 3 with pipeline.CheckCouldNotRun without counting an attempt (R2, PIP-022/R2, INV-015)

### S15: A run records its start load, end load and wait
Given a test invocation waits 30 seconds for load after it takes its turn, with load 3/4 when it starts and 5/6 when it ends 4 seconds later, and its test limit is 600 seconds
When the developer runs `spec test --format json` through pipeline.RunTests
Then the result has pipeline.TestRun.startLoad [3, 4], pipeline.TestRun.endLoad [5, 6] and pipeline.TestRun.loadWaitSeconds 30, whether or not the command gives results, and pipeline.TestRun.elapsedSeconds is 4 and stderr includes "ran 4s of a 600s limit", excluding the wait (R3, R5, PIP-009/R6)
And with no thresholds configured, the result records the start and end loads and pipeline.TestRun.loadWaitSeconds 0 (R5)
And on Windows (win32), the result has null for both samples and pipeline.TestRun.loadWaitSeconds 0; on another platform with all-zero readings, it has [0, 0] for both samples and pipeline.TestRun.loadWaitSeconds 0 (R5, PIP-009/R6)
And if the first invocation times out and load is above a threshold again before its timeout retry, the retry checks load anew under the same turn, gets its own wait budget and its full test time, and the final JSON records only the retry's samples and load wait (R2, R5, PIP-009/R6, INV-016)

### S16: A refusal or a check that could not run shows the starting load
Given the applicable base's format.Config.testLoad or the primary checkout's format.LocalConfig.testLoad supplies at least one effective threshold and the test invocation starts at load 3/4
When a finished test failure refuses the report, or the test command gives no results, through pipeline.CheckReport or pipeline.AdvanceTicket
Then stderr includes "test start load 3.00/4.00" on a separate line; the refusal or could-not-run problems, attempts and exit code are unchanged by the load data (R5, PIP-022/R1, INV-015)
And with the local policy set, the timing line on failure or a failed start includes the effective turn limit, worker cap and load thresholds (R3, PIP-054/R4)
And with an all-zero start reading on a platform other than Windows, the line is "test start load 0.00/0.00" (R5, PIP-009/R6)
And a refusal based on a reused run shows that run's recorded start load, not the current load, without waiting for load again; no load line is invented for an older result without a sample (R5, INV-016)
And if load stays high until the wait cap and the test command then gives no results, waiting does not accept or refuse the report; advance still exits 3 and uses none of the report's attempts (R5, PIP-009/R6, INV-015)
And a failed merge test gate shows its starting load when the pre-lock policy supplied a threshold, even if the candidate removed it, and does not move the base branch (R5, PIP-009/R6, INV-002)
But when only the candidate config sets a threshold and no local threshold applies, when load is unavailable or when the refusal happens without a test attempt or reused result, there is no start-load line (R5)

### S17: High load inside the parent command does not delay a nested test
Given format.Config.testLoad sets format.TestLoadConfig.max1m to 3.5, the parent holds the turn and starts its test command at load 3, and that command calls `spec test PRV-002/S1` on the same repository after the 1-minute load rises to 5
And the load stays high for longer than the parent's test limit, but the nested and parent test commands would finish with passing reports within that limit if not delayed
When the nested run reaches its test invocation through pipeline.RunTests
Then it starts at once under the parent's turn, with neither a load-wait notice nor a deadline line, and its result records pipeline.TestRun.loadWaitSeconds 0 (R5, PIP-009/R6, PIP-009/S27)
And the parent finishes within its test time limit with passing results and no timeout retry (R2, INV-016)

### S18: A built-in finish hook does not wait for load
Given a ticket has its implementer stage running, a valid done report for that stage needs tests, a test turn is free, and load stays above a configured threshold for the entire default load-wait cap, with no cap override
When spec's Claude Code before-handback or subagent-stop hook receives the report through install.Hook and passes the expected running stage to the advance (R3)
Then the test command starts as soon as the run takes the free turn, with neither a load-wait notice nor a deadline line, and retains the same test-running notice, timing and time limits as the same hook below the threshold (R3, PIP-009/R6)
And passing tests that complete in time allow the check to pass; a Claude Code finish hook records the stage before its ordinary deadline (R3, INS-020/S14, INS-020/R19)

## Rules
- R5: Record pipeline.TestRun.startLoad and pipeline.TestRun.endLoad at the attempt to start the test command and when it ends or cannot start, and pipeline.TestRun.loadWaitSeconds for that invocation alone (PIP-009/R6). Use the machine's load, not data from a test report. When a test run with an effective threshold under PIP-054/R2 leads to a refusal or a check that could not run, print "test start load <1m>/<5m>" on stderr using the recorded start load to two decimal places per average, also for a reused result after its reuse notice. This is separate display data, not a new problem or input to the verdict, retry or reuse decision. Do not invent a sample if one is unavailable (INV-002, INV-015, INV-016).
- R1: For each stage invocation, including selected, full, proof, failure reruns and timeout retries, read format.Config.testTimeout from the resolved base revision's valid committed config (PIP-046, PIP-041/R5). For standalone spec test and spec gaps use the tested project's config. For every invocation at merge use the attempt's base revision's format.Config.mergeTestTimeout or its fallback under WSP-011/R2. Apply pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS only to lower the applicable limit. Pass the resulting milliseconds as pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS on every invocation (INV-016).
- R2: At the effective limit, stop the test command and every process it started, as for an interrupt (PIP-009/S24), and discard its report. Only a stage check or `spec test` retries a timeout, once, and only after verifying that none of those processes is still alive. If a process cannot be stopped or its exit cannot be verified, give no results and do not retry. The retry keeps the same turn, if any, and command inputs, with a fresh report path and a fresh limit of the same length. Before starting it, print "timed out after <n>s; retrying once" on stderr, where n is the effective limit in whole seconds rounded up (PIP-009/R2). Only the retry's finished result can pass; a second timeout gives no results. A changed stage tree still follows PIP-026/R6. Do not retry for any other cause. This timeout retry is separate from failure reruns (PIP-032, WSP-010) and applies even when format.Config.flakyRerun is false. A timed-out or partial report never passes and is not kept for reuse (INV-002, INV-015).
- R3: Each invocation records pipeline.TestRun.elapsedSeconds and pipeline.TestRun.limitSeconds and prints "ran <elapsed>s of a <limit>s limit" on stderr when it ends or cannot start, including when the tests fail, a check cannot run or a gate is refused. For a fresh invocation, append the applied machine settings under PIP-054/R4 when a local test setting is configured. The clock starts at the attempt to start the test command; neither a test-turn wait nor a load wait, including a pre-lock merge wait, counts towards elapsed test time or uses any of the test time limit (PIP-009/R6, WSP-011/R8). A nested test run skips the load wait because its parent could already wait. Test runs started by spec's built-in Claude Code finish hooks (`spec hook claude-code before-handback` and `spec hook claude-code subagent-stop`) also skip the load wait. The signal is the expected running stage the hook passes to the advance: the selected ticket, its running role and its history length. These runs start as soon as their normal turn rules allow, without changing ordinary notices, test timing or limits, or the hook deadline (INS-020/S14, INS-020/R19, PIP-009/R3). An external hook's `spec check-report` follows the same load-wait rules as a direct call. Use decimal seconds to millisecond precision without unnecessary trailing zeroes; elapsed can exceed the limit. These are separate timing lines, not new refusal problems. A refusal based on a reused run repeats its recorded timing line after the reuse notice, only when both timing values are finite and nonnegative; lack of timing on a kept run never changes its eligibility for reuse. A refusal with no test-command attempt or reused result has no timing line. In JSON, `spec test` prints only the final pipeline.TestRun on stdout, even when it exits 1.
- R4: For a finished report, record pipeline.TestRun.fileDurations for the paths with finite, nonnegative timings. For vitest and Jest JSON use each file result's "name" and "endTime" minus "startTime" in milliseconds. For JUnit use a "testsuite" with "file" and "time" in seconds, not a testcase time or classname. For Dart and Flutter use "suite.path" and the span from the earliest start to the latest completion among timed pairs for that suite, in milliseconds, including timed loading tests. Pair a "testStart" with a "testDone" when "test.id" equals "testID"; the pair belongs to the suite whose "suite.id" equals the start event's "test.suiteID". Do not infer a file duration from missing or invalid timestamps or unrelated tests. If the same path has several usable timings, show its longest, not their sum. For each file strictly above half the effective limit before display rounding, print "<file> took <n>s, more than half of the <limit>s test limit; split it" on stderr, using the seconds notation of R3 and escaping control characters in the displayed path to keep one line. Timing and warnings do not decide results (INV-016).

## Out of scope
- Test coverage and test-first checks (PIP-006), and the decision to rerun a finished test failure (PIP-032, WSP-010)
