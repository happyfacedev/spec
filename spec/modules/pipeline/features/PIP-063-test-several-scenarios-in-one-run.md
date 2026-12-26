---
id: PIP-063
title: Test several scenarios in one run
module: pipeline
status: active
decisions: [ADR-038]
invariants: [INV-002, INV-016, INV-023]
writes: [pipeline.TestRun.scenarios, pipeline.TestRun.files, pipeline.TestRun.missingScenarios, pipeline.TestRun.turnWaitSeconds, pipeline.TestCase.failureMessage, pipeline.TestCase.failureFrame]
---
## Intent
A role checks its work many times before it finishes. One call per scenario waits for a test turn each time, and a name filter still makes some runners load every test file. So `spec test` takes several scenario IDs or a ticket ID, runs only the test files that hold them, once, and says why each test failed, so no second run is needed to find out.

## Behaviour
### S1: Several scenarios run once, in their own files
Given the checked project sets format.Config.scenarioTestCommand, and a usable full report maps "PRV-002/S1" and "PRV-002/S3" to "test/prv.test.ts", "SET-001/S1" to "test/set.test.ts" and "CNV-001/S1" to "test/cnv.test.ts", with no test file changed since
When the developer runs `spec test SET-001/S1 PRV-002/S3 PRV-002/S1 PRV-002/S1` through pipeline.RunTests
Then format.Config.scenarioTestCommand runs once, under one test turn, with "test/prv.test.ts" and "test/set.test.ts" once each, whatever their share of the report's file seconds, and format.Config.testCommand does not run (R1, R2)
And stdout has a line for every test those files ran, including tests of other scenarios, then the usual summary, and any failed test among them gives exit code 1 (R1, PIP-009/R1)
And `spec test PRV-002/S1` runs the same command with only "test/prv.test.ts" (R1)

### S2: New and edited tests are found before any full run knows them
Given a usable full report maps "PRV-002/S1" to "test/prv.test.ts" and holds no test of "PRV-002/S4"
And since the report's commit the untracked "test/new.test.ts" gained a group "PRV-002" with a test "S4 Retries", the edited "test/other.test.ts" does not hold "PRV-002" or "PRV_002", and the edited "test/support/agent.ts", which holds "PRV-002", matches format.Config.fullSuiteGlobs
When the developer runs `spec test PRV-002/S1 PRV-002/S4` through pipeline.RunTests
Then the command receives exactly "test/new.test.ts" and "test/prv.test.ts" (R2)
And with no usable full report, it receives every file matching format.Config.testGlobs that holds "PRV-002" or "PRV_002", except "test/support/agent.ts" (R2)
And when only "test/support/agent.ts" holds the new test of "PRV-002/S4", `spec test PRV-002/S4` runs "test/prv.test.ts", the report's file for another scenario of its feature (R2)

### S3: A ticket ID stands for the ticket's scenarios
Given "TASK-101" touches "PRV-002" and violates "SET-001/S1"
When the developer runs `spec test TASK-101` through pipeline.RunTests
Then the run tests every current scenario of "PRV-002" and "SET-001", as if each ID had been given (R3, GRF-011/R1)
And `spec test TASK-101 CNV-001/S1` tests "CNV-001/S1" as well, in the same run (R1, R3)
But an ID of no ticket, as in `spec test PRV-002/S1 TASK-999`, fails with pipeline.InvalidScenarioFilter before any test command or wait (R3, PIP-009/S7)
And a ticket with no scenario in its scope, "TASK-102", fails with pipeline.NoTestResults, stderr "spec test: TASK-102 has no scenario in its scope" and exit code 1, before any test command or wait (R3)

### S4: A scenario that no test ran for fails the call
Given "PRV-002/S1" has a passing test in "test/prv.test.ts", which also holds a passing "PRV-002/S10 Later", and no test covers "PRV-002/S9"
When the developer runs `spec test PRV-002/S1 PRV-002/S9 --format json` through pipeline.RunTests
Then the exit code is 1, stderr holds "spec test: no test ran for PRV-002/S9", pipeline.TestRun.missingScenarios is ["PRV-002/S9"], and pipeline.TestRun.tests still holds the passing tests (R4)
And a test of "PRV-002/S10" never counts for "PRV-002/S1", while a skipped test of a requested scenario does count as its result (R4, PIP-011)
And the same check applies to one ID run through format.Config.testCommand (R4)
But with format.Config.scenarioTestCommand set and no test file for any scenario of "CNV-002", `spec test CNV-002/S1 --format json` fails with pipeline.NoTestResults and pipeline.TestRun.error "no test ran for CNV-002/S1", and starts no test command and takes no turn (R2, R4)

### S5: The same call says why each test failed
Given the run's vitest report fails "PRV-002/S3 Falls back" with "AssertionError: expected 1 to be 2" and a stack that names "<project>/node_modules/chai/index.js:10:3" and then "<project>/test/prv.test.ts:12:5"
When the developer runs `spec test PRV-002/S3` through pipeline.RunTests
Then stdout holds these lines together (R5):
```text
FAIL PRV-002/S3 Falls back
  assertion: AssertionError: expected 1 to be 2
  at test/prv.test.ts:12
```
And with `--format json` that test has pipeline.TestCase.failureKind "assertion", pipeline.TestCase.failureMessage "AssertionError: expected 1 to be 2" and pipeline.TestCase.failureFrame "test/prv.test.ts:12" (R5)
And a Dart failure with the error "Expected: <2>\n  Actual: <1>\n" and the stack lines "package:matcher expect" and "test/prv_test.dart 6:33 main.<fn>" prints "  assertion: Expected: <2>", "    Actual: <1>" and "  at test/prv_test.dart:6" (R5)
And in the Dart package "shop", an error whose stack starts with "package:shop/cart.dart 1:15 total" has pipeline.TestCase.failureFrame "lib/cart.dart:1" (R5)
And a message of 25 lines is cut to its first 20, followed by "... 5 more lines", and terminal colour codes in a message are left out (R5, INV-016)
But `spec test` with no ID prints and returns neither the message nor the frame (R5, PIP-009/S2, PIP-009/S5)

### S6: Failures reported outside the test are explained too
Given a Flutter widget test's error is "Test failed. See exception logs above.", and the exception that test printed says "Expected: exactly one matching candidate", then "  Actual: _TextWidgetFinder:<Found 0 widgets>", with a stack naming "<project>/test/cart_test.dart:10:5"
When the developer runs `spec test` with that test's scenario ID through pipeline.RunTests
Then pipeline.TestCase.failureMessage holds those "Expected:" and "Actual:" lines and pipeline.TestCase.failureFrame is "test/cart_test.dart:10" (R5)
And when a vitest file of the run fails to load with "Cannot find module './nope'", stderr holds "spec test: test/cart.test.ts: Cannot find module './nope'" in text and JSON, beside the line of S4 for its scenarios (R4, R5)

### S7: Without a file command, several scenarios run every test once
Given the checked project does not set format.Config.scenarioTestCommand
When the developer runs `spec test PRV-002/S1 SET-001/S1` through pipeline.RunTests
Then format.Config.testCommand runs once with "{filter}" empty, and S4 and S5 hold for its result (R1, R4, R5)
And `spec test PRV-002/S1` still puts "PRV-002/S1" in place of "{filter}" (R1, PIP-009/S1)

### S8: A batch satisfies no gate
Given the project's config sets format.Config.scenarioTestCommand, on the base too, and no full report is retained
And "TASK-101" is in its "implementer" stage with a valid done report on a clean, committed tree, and its scenarios' tests are in only some of the test files
When `spec test TASK-101` passes through pipeline.RunTests by running only those files, and the report is then recorded through pipeline.AdvanceTicket
Then "spec/full-test-reports" in the repository's common Git directory still holds no record when advance starts (R6, PIP-041/R2, INV-023)
And advance runs the unfiltered format.Config.testCommand itself, and stderr holds no line starting "tests: reused" (R6, PIP-008/R12, PIP-041/R5)
And when a test in a file the call did not run fails, advance refuses the report (R6, PIP-006/R5)

### S9: Each call records what it ran and how long it waited
Given another worktree's run holds the only test turn, and keeps it for a time after the call asks for one
When the developer runs `spec test SET-001/S1 PRV-002/S1 --format json` through pipeline.RunTests in the project of S1
Then pipeline.TestRun.scenarios is ["PRV-002/S1", "SET-001/S1"], pipeline.TestRun.files is ["test/prv.test.ts", "test/set.test.ts"], pipeline.TestRun.turnWaitSeconds is at least that time, and pipeline.TestRun.elapsedSeconds does not include that wait (R7, PIP-034/R3)
And in text and JSON stderr holds one line "spec test: ran PRV-002/S1, SET-001/S1 in test/prv.test.ts, test/set.test.ts; waited <n>s for a turn" (R7)
But a run with no ID prints no such line, and its JSON has none of these members (R7)

## Rules
- R1: `spec test` takes any number of scenario and ticket IDs and tests their scenarios, each once, in one run. When the checked project's own config sets format.Config.scenarioTestCommand, that command runs with the files of R2 and no name filter, so other tests in those files run and count too. Otherwise format.Config.testCommand runs, with the ID as its filter for one scenario and unfiltered for several. The turn, load wait, time limit, timeout retry and exit code are those of any `spec test` (PIP-009, PIP-034).
- R2: A scenario's files are the union of two sets. The first is the files the full report gives for it, using the report PIP-041/R9 selects, with the checked-out commit in place of the ticket tip. The second is the changed test files whose text holds its feature ID, written with "-" or "_". A changed test file matches the checked project's format.Config.testGlobs, does not match its format.Config.fullSuiteGlobs, and differs from the report's commit, counting uncommitted and non-ignored untracked files. With no usable report, every such file counts as changed. A scenario still without a file takes the report's files for the other scenarios of its feature. PIP-041/R4 normalizes, confines, sorts and passes the paths, but its limit does not apply. The report only chooses files; it never supplies a result (INV-023).
- R3: A ticket ID stands for every current scenario of the features in the ticket's scope (GRF-011/R1). An argument that is neither a scenario ID nor the ID of an existing ticket refuses the whole call. A ticket with no such scenario gives no results.
- R4: In a finished run given IDs, each requested scenario needs at least one test that covers it (PIP-011). Those without one are named in one line on stderr and in pipeline.TestRun.missingScenarios, and the exit code is 1. When R2 finds no file for any of them, the call ends there with that reason.
- R5: In a run given IDs, each failed test shows its kind, its message and its frame, whichever of them the report gives, on lines indented by two spaces under its FAIL line. The message is the runner's own text before any stack, which is where runners state the expected and actual values. The frame is the first stack line, or line of text when the report has no separate stack, that names a line of an existing project file outside "node_modules", shown as "<project path>:<line>". A Dart "package:" path of the project's own package counts as its file under "lib". When a Flutter error only points to the exception logs, both come from the exception that test printed: its message is the lines after "The following ... was thrown" up to a blank line. Terminal colour codes are left out, and control characters other than line breaks are escaped. A failed file or suite with no failed test of its own is named on stderr as "spec test: " and its diagnostic in the form of PIP-006/R12. This text is data and decides no result (INV-016).
- R6: A run given IDs keeps no result for a stage check, recording, coverage or merge, whatever it ran, and leaves results kept from other runs as they were. It is never an unfiltered `spec test` for PIP-041/R2 or PIP-044/R2, even though a run by file has no name filter. Those gates run and select their own tests as before (PIP-041, WSP-010/R1, INV-002).
- R7: A run given IDs records its scenarios in ID order, the files it passed, and the seconds it waited for test turns, beside the run time of PIP-034/R3. It prints them in one line on stderr, using that rule's seconds notation and leaving out " in <files>" when it passed none.

## Out of scope
- The stage check's wider selection: neighbours, always-run files and changed code (PIP-041, PIP-059)
- Rerunning a failed test (PIP-032)
