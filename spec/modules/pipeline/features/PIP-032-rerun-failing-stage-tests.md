---
id: PIP-032
title: Rerun the failing tests of a stage check once
module: pipeline
status: active
writes: [pipeline.StageRecord.flakyTests]
invariants: [INV-004, INV-015, INV-016, INV-023]
---
## Intent
A test that must pass for a stage can fail once under load without costing a report attempt. A narrowly selected rerun can show that the failure was flaky; it cannot replace the original check, its test inventory, or the tester's proof before the fix.

## Behaviour
### S1: Several failing tests pass a single name-filtered rerun
Given a valid done implementer report and a required format.Config.testCommand with a "{filter}" placeholder, and the base tip alone drops format.Config.flakyRerun after the split while false remains set in the ticket and at the merge base
And the original run reports "opens a draft" and "saves a draft" failing and "lists drafts" passing
When the report is checked through pipeline.CheckReport or through pipeline.AdvanceTicket with no kept run
Then there is exactly one rerun using the same command with one selection for both failed tests and not "lists drafts", and it reports both failed tests passing (R1, R2)
And the check or recording succeeds, and after its verdict stderr holds "flaky: opens a draft failed, then passed on the rerun" and "flaky: saves a draft failed, then passed on the rerun", one line each (R5)
And advance records the stage in tickets.Ticket.history with pipeline.StageRecord.flakyTests containing both names, without raising the refusal count (R5)
And the finish hook checks the same way; when advance reuses a matching result, it prints both flaky notices on stderr and records the names only once (R5, PIP-008/R12)
And a test that fails only in the full run because of test order can still pass the filtered rerun and be recorded as flaky (R3)
But for the docs approval in PIP-044/S4, the first test run on the clean base supplies the retained failure. Checking or recording the approval refuses on that evidence and starts zero test commands, even with format.Config.flakyRerun true and a test that would pass on a second invocation (R1)

### S2: A command without name selection reruns only the failing files
Given format.Config.stageTestCommand selects files through "{files}", without name selection, and a selected implementer run fails tests in "test/My Drafts.test" and "test/save.test" but passes every test in "test/list.test"
When the report is checked through pipeline.CheckReport
Then the same command reruns both failing files together once, not the passing file or the original changed paths, and no other command substitutes for these results (R2, INV-023)
And a file reported by absolute path inside the project is selected by its equivalent project-relative path, preserving its case and passing the space literally (R2, INV-023)
And when the original run instead uses format.Config.scenarioTestCommand through "{testFiles}", its rerun targets the same two failing files in one invocation (R2, PIP-041/R6)
And only the original failures that the rerun shows passing are named flaky (R3)

### S3: A second failure still refuses
Given a valid done implementer report whose finished run finds "saves a draft" and "opens a draft" failing
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket and the rerun passes "opens a draft" but fails "saves a draft"
Then the check refuses for "saves a draft" with the ordinary failure diagnostic, names only "opens a draft" as flaky after the verdict and does not run the tests a third time (R3, R5, PIP-006/R5)
And advance does not record an accepted stage or count a flake in its history for this refused report (R5)
And an independent file or suite error or stage lint problem still refuses even if every retried test passes (R3)
And when the initial run and its rerun are selected, a refusing check command still refuses even if every retried test passes (R3, PIP-037/R1)

### S4: The required red result is not retried as a flake
Given a proposal whose tester needs a failing assertion to show new behaviour and the original stage-tree run, either scenario-selected or full, supplies it with "does not lose a draft"
When the report is checked through pipeline.CheckReport
Then that failure alone starts no rerun and is not reported as flaky; the original run supplies the test-first evidence (R1, R4, INV-004)
But if the test runs and passes during a file rerun for a failing test of a documented scenario in the same file, the stage is refused for inconsistent test-first evidence rather than reporting the required red test as flaky (R4, INV-004)
And a failure of a claimed scenario in the tester's proof run is not retried as a flake (R1, PIP-033/R1)

### S5: A rerun without trustworthy passing evidence cannot clear a failure
Given a valid done implementer report whose required run fails "saves a draft"
When it is checked through pipeline.CheckReport or pipeline.AdvanceTicket and the finished rerun omits or skips that test, or a passing same-title result cannot be matched to the same test
Then the original failure still refuses and is not marked flaky (R3, INV-023)
And if the command offers selection but the necessary test identity or file path is unknown, the original failure still refuses without broadening the rerun (R2)
And if the first run had neither its own turn nor a holder's turn under PIP-009/R3, it starts no rerun and the first result remains in force (R6, INV-016)

### S6: The stage keeps its turn across both commands
Given only one turn is allowed, and a stage test run holds it and reports a failure that can be rerun
When another worktree starts "spec test" through pipeline.RunTests while the first command is still running
Then it waits through the end of the first command and the rerun, and starts only when the stage check has released that same turn, even if the rerun failed or was interrupted (R6, PIP-009/R3, INV-016)
And if the stage check is itself nested under a holder, both its commands use the holder's turn without taking or releasing it, and the other worktree still waits for the holder (R6, PIP-009/R3)

### S7: Disabling the policy leaves the first result in force
Given config.json sets format.Config.flakyRerun to false and an implementer test fails that would pass on its next invocation
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the original failure refuses, with no rerun and no flaky notice or stage history entry for the flake (R1, R5)
And a kept check made under a different setting cannot be used to pass the stage (R5)

### S8: Selection and display treat runner names as data
Given a failing test named "saves [a] draft;\r\nretry", with a carriage return and line break before "retry", and another test that would match if that name were read as a pattern
When the stage is checked through pipeline.CheckReport and the rerun passes that test
Then selection targets the literal failing test, not the other test, and no part of the name is executed as a command or treated as an option (R2, INV-023)
And stderr displays the flaky notice on one line with the carriage return and line break escaped, and likewise escapes DEL and U+009B when present; stdout has only the verdict in text mode or one result in JSON mode (R5)

### S9: A command with no selection reruns in full once
Given a required stage test command offers neither name nor file selection and reports one failed test and one passing test
When the stage is checked through pipeline.CheckReport
Then the same full command runs once more and a matching pass for the failed test clears its failure; the initially passing test is not flaky (R2, R3)
But if the failed test fails again or the rerun cannot match it by name, the original failure refuses the check (R3)

### S10: A failed Jest file clears when the same file passes
Given a finished Jest-format implementer run exits 1 and its "testResults" entry for "test/drafts.test" has "status" "failed", a failed "saves a draft" assertion, and a formatted file message with a Jest heading "● drafts › saves a draft" (PIP-010/R1)
When pipeline.CheckReport checks the finished rerun reporting the same file with "status" "passed" and the same assertion passing
Then the test and file failures clear and the gate passes (R3)
And the flaky notice names only the test (R5)
But a passing file entry does not clear an assertion omitted or skipped on rerun (R3)

### S11: Runner paths resolve against the real project root
Given the stage's project root "/links/app" links to "/work/App", and the configured command can select by file
When pipeline.CheckReport reads a failed test in "test/Save.test", "/links/app/test/Save.test" or "/work/App/test/Save.test"
Then those paths select the same project-relative "test/Save.test" with its case preserved (R2, INV-023)
And if the two reports' resolved path texts differ only by case, such as "/work/App/test/Save.test" and "/work/App/test/save.test", the failure remains unresolved even on a case-insensitive file system (R2, R3)
But a failed test reported in "../other/Save.test" or a path inside the project that links to "/work/other/Save.test" remains unresolved and refuses, even if the rerun reports a same-named pass (R2, R3, INV-023)

### S12: A rerun that ends early uses a report attempt
Given a valid done implementer report whose finished first run fails "saves a draft", and the chosen rerun and its one timeout retry both time out after writing a partial pass (PIP-034/R2)
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the check refuses for the first run's named failure, with no flaky pass taken from the rerun (R3, INV-015)
And advance uses one report attempt under PIP-018/R3 and does not report pipeline.CheckCouldNotRun (R3, PIP-022/R1)

### S13: The failed test itself needs a matching pass
Given a finished stage run reports Jest JSON with "saves a draft" failing in the file result named "test/save.test" (PIP-010/R1)
When pipeline.CheckReport checks the report against a finished rerun
Then that test clears only if it passes in "test/save.test"; a same-named pass in "test/archive.test" or in a file result without a name does not clear it (R3, INV-023)
And a pass with a file identity does not clear a failure with none (R3)
But when neither report gives identity, a same-name pass clears only if the name occurs exactly once in each run; a duplicate in either run or no result for that name leaves the failure unresolved (R3)

### S14: A Jest file still marked failed refuses
Given a Jest file is marked failed in both runs because its afterAll hook fails, even though its originally failed assertion passes on rerun (PIP-010/R1)
When pipeline.CheckReport decides the stage check
Then the matching file entry remains failed and the stage refuses (R3)
And the same holds when a persisting beforeAll error leaves the file failed without a passing result for its assertion (R3)

### S15: A file missing from the rerun does not clear
Given the first Jest run of S10 marks "test/drafts.test" failed and names its failing assertion
When pipeline.CheckReport checks a finished rerun that reports "test/archive.test" passing but no file entry for "test/drafts.test"
Then the missing file stays unresolved and the stage refuses, even if the rerun exits 0 (R3)

### S16: A JUnit suite clears only on a matching non-failed result
Given a JUnit report contains a failed testcase and a failure or error directly under its named suite (PIP-010/R3)
When pipeline.CheckReport checks the finished rerun
Then the suite failure clears if that same suite is reported without a direct failure or error; the testcase still needs its own matching pass (R3)
But if the suite is missing or still has a direct failure or error, the stage refuses (R3)

## Rules
- R1: When a required stage run gives finished results and names failures of tests that the stage needs to pass, rerun those failures once if format.Config.flakyRerun in the resolved base revision's config (PIP-026/R1, PIP-046/R2) is true or omitted. A docs tester uses the base policy under PIP-044/R4 and any rerun stays within that selection. The authoritative runs that decide the tests-lane and hand-off shortcuts also apply this policy (PIP-026/R4, PIP-041/R6). An initial run with no results and a passing run are not retried by this policy. The policy changes no stage's required runs. Reviewers still run no tests (PIP-006/S10, PIP-004/S28). It does not apply to a standalone test run, the docs approval's coverage check (PIP-044/R2), or a proof run (PIP-024, PIP-033).
- R2: Use the same configured command on the same checked tree with a fresh report. When the command provides precise test-name selection, including "{filter}" on format.Config.testCommand, pass one selection matching all the failed tests, not one command per test. If matching a shared name alone would also select unrelated tests, use their file identity to narrow the selection. Otherwise select only the files of those failures together, using the command's file selection, including "{testFiles}" on format.Config.scenarioTestCommand and "{files}" on format.Config.stageTestCommand. When the command offers neither form of selection, rerun it in full once. When it offers selection but a target cannot be established, leave that failure unresolved instead of widening selection. Names and paths are literal selection data, not shell text, options, or runner pattern instructions. Resolve runner paths against the realpath of the project root. Compare the resolved realpath texts case-sensitively, without using file-system identity to make a case-only mismatch equivalent. Pass a project-relative path with its recorded case to file selection. A path that cannot be resolved inside the real project root leaves its failure unresolved, even if the runner offers name selection. A report author cannot pick the rerun targets or assert their outcome.
- R3: A failed test clears only when that test has a passing result in the finished rerun. If either report supplies a file or suite identity, match the name and all supplied identities (PIP-010/R1, PIP-010/R2, PIP-010/R3). Otherwise match by name only, and only if the name occurs exactly once in each run. A missing identity on just one side, an ambiguous match, a skipped or missing test, or a repeated failure leaves it unresolved. A failed file or suite entry clears only when the finished rerun reports the same entry by identity and it is not failed there. A missing, ambiguous or still-failed entry remains unresolved. File or suite results and individual test results do not clear one another. A test that fails only in the full run due to order or shared state may pass a filtered rerun and count as flaky; the rerun does not prove it would now pass in the full run. An independent file or suite error, a new rerun failure or an unexplained nonzero exit still refuses a check that needs passing tests. Coverage and test inventory still come from the original run. If a rerun ends early or gives no results, it clears nothing: a named first-run failure that would refuse the report still refuses and uses one attempt under PIP-018/R3, rather than a could-not-run outcome (PIP-022/R1).
- R4: For the tester's test-first check, only the original result serving as stage-tree evidence (PIP-026/R4, PIP-041/R6) can supply required failing evidence. Do not select a test for a rerun on account of a required red assertion. A test that supplied required red evidence but flips to passing on a rerun for other failures is a test-first problem, not a flake; reruns cannot turn an original test-first problem into a pass.
- R5: For each flaky test, after the verdict, write "flaky: <test name> failed, then passed on the rerun", with the name on one line, escaping C0 (U+0000 to U+001F), DEL (U+007F) and C1 (U+0080 to U+009F), as WSP-011/R5 does for commands. Notices go to stderr in text and JSON modes, including when advance reuses a kept run; the JSON verdict on stdout remains one value. When a stage is accepted and recorded, keep the names in pipeline.StageRecord.flakyTests and omit the member if none were found. Use only results from the stage check, not claims in the report. Advance can reuse complete matching evidence under PIP-008/R12 and PIP-026/R6, including the rerun, only under the same rerun policy. Reuse does not run the tests again or create a separate history record.
- R6: A stage run and its rerun take one repository-wide test-run turn under PIP-009/R3. Do not release it between them. Release it after the last command, before unrelated checks, also on failure or interruption. A nested run and its rerun use the holder's turn without taking or releasing it. A first run permitted by PIP-009/R3 to run with neither its own turn nor a holder's turn starts no rerun.

## Out of scope
- Which stages run tests and how the first run is selected (PIP-006, PIP-026)
- The standalone test command and test-report formats (PIP-009, PIP-010)
