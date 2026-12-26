---
id: PIP-041
title: Select a stage's test files by scenario
module: pipeline
status: active
decisions: [ADR-081]
retired: [S9]
invariants: [INV-002, INV-004, INV-015, INV-016, INV-023]
---
## Intent
Spec selects whole test files from the scenarios the ticket affects. A stage checks its own evidence, including the tester's red result and the implementer's green result. Merge checks the full suite on its candidate.

## Behaviour
### S1: The selected files cover the ticket and its test changes
Given the project's config at the merge base sets format.Config.scenarioTestCommand, and the ticket's touches, violates and changed name features directly or by scenario or rule ID
And a usable ancestral full report maps each pre-existing current scenario of those features to its own file, including another scenario of the feature of a violated scenario
And the branch edits a test file, adds a staged test file and adds an untracked test file under format.Config.testGlobs
And another file under format.Config.testGlobs changed since the report's commit and is present on the stage tree
And the branch adds a scenario in scope whose test is in the staged new file, edits another scenario, retires one and renumbers another
And the report maps the retired and old IDs to files still on the stage tree
And graph.Impact.mustChange names a scenario with its own test file, and graph.Impact.reverify names a scenario in another unchanged test file
And format.Config.alwaysRunTestGlobs matches an unchanged test file and one of the files already selected, and the selected files total less than half the report's file seconds
And only the base branch tip after the merge base changes the scenario command, leaving the always-run and test globs as they were
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid done tester or implementer report
Then the base tip's scenario command runs and receives each extant file named above once, except the file solely in the re-verify ring, in project-relative path order (R1, R3, R4)
And a file related to changed code only by imports is omitted, while every test in an included file is eligible to run (R3)
And an ignored untracked test, a deleted test file and a file changed only on a diverged base branch are omitted (R3)

### S2: A finished full report must describe a commit in the branch
Given the opted-in project runs unfiltered `spec test` on clean committed trees at two ancestors of the ticket's tip, testing the earlier commit last
And the scope files are within the limit of R4 in the earlier commit's report and over it in the other report
And a later unfiltered `spec test` on a clean sibling commit also puts the scope files over that limit
When pipeline.CheckReport selects tests
Then it runs the selected command using the earlier commit's report, which finished last among the usable ancestral reports (R9)
And when every eligible report is removed or unreadable, it runs only the unfiltered format.Config.testCommand (R5, R9)

### S3: Scenario names select all their files
Given a scope includes "PRV-002/S1" and a branch retirement names "PRV-003/S2"
And the newest usable full report gives "PRV-002/S1 One", "PRV-002 S1 One" and "test_PRV_002_S1_one" in distinct test files, and "PRV-003 S2" in a fourth file
And only unrelated results name "PRV-002/S10", "PRV-002/R1" or "fallback PRV-002/S1"
When pipeline.CheckReport selects tests
Then it selects all four matching files and none of the unrelated files (R3, PIP-011)
And the same full title reported in two files selects both files, while several matches within one file select that file once (R3)

### S4: Missing scope coverage falls back to the full command
Given a current scope scenario has no extant mapped file in a usable full report
When pipeline.CheckReport or pipeline.AdvanceTicket checks a stage that changed no extant test file
Then only the unfiltered format.Config.testCommand runs (R5)
But when the stage adds a test file whose finished selected result names that scenario, selection alone supplies stage-tree evidence (R5, R6)
And when a finished selected result from the changed files names no test for that scenario, the unfiltered command runs once and its results supply the stage-tree evidence (R5, R6)
And when the scenario maps to an extant unchanged file but the finished selected report names no test for it, the same full fallback supplies the stage-tree evidence (R5, R6)
And if that full result also lacks the scenario on a tester's tree, the coverage problem is the one of PIP-006/R1 (R6)
But if a check command refuses the report and the stage changed no extant test file, the full command is skipped and the check problem ends with " (tests did not run because this check failed)" in text and JSON (R5, PIP-037/R1)
And if selection can start but its finished report lacks the scenario, the selected command still runs, the full fallback is skipped, and the check problem ends with " (full tests did not run because this check failed)" in text and JSON (R5, PIP-037/R1)
And that refusal keeps no stage-tree test result. When the check command later passes with matching test inputs, each entry point runs selection and, if its report still lacks the scenario, the full fallback (R5, PIP-037/R1, PIP-026/R6)

### S5: Compare the selected file seconds with the limit
Given the deduplicated historical file durations in a usable report total 100 seconds, and the base revision's config omits format.Config.maxSelectedShare
And the report also lists an empty file and a file with only skipped tests, each without timing or an independent failure
When pipeline.CheckReport selects files whose historical durations total 80 seconds, including a new file without historical timing
Then the selected command runs and the empty and skipped files each count as zero seconds even when selected (R4, R5, INV-016)
And those files still count as zero if the report supplies nonzero durations for them (R4)
But a selection of 80.001 seconds runs only the unfiltered format.Config.testCommand, regardless of report wall time or test count (R4, R5)
And when only the base tip sets format.Config.maxSelectedShare to 0.5 after the ticket diverges, 50 seconds still runs the selected command and 55 seconds runs only the full command (R1, R4, R5)
And when it is 1, a selection of all 100 seconds runs the selected command (R4)
And a report that lacks usable timing for a file with an executed test or independent failure, or has only zero file seconds, cannot supply that comparison (R4, R9)

### S6: A shared path forces the full command
Given the ticket otherwise has a usable selection, and the base revision's format.Config.fullSuiteGlobs is ["tests/setup.ts", "package*.json"]
When pipeline.CheckReport checks a stage that adds, edits, deletes or renames a matching project path
Then only the unfiltered format.Config.testCommand runs, including when only the old name of a rename matches (R5)
And if the base tip alone clears its glob list after the ticket diverges and selection is otherwise usable, the selected command runs (R1, R5)
And if the base tip adds the matching glob after the ticket diverges, the full command runs even though the ticket and merge base lack it (R1, R5)
And the full command also runs when the ticket clears the list in its own config and edits "tests/setup.ts" (R5)
And a change outside the checked project root or an empty file selection likewise runs only the full command (R5, INV-023)

### S7: Test first and the hand-off use the stage-tree result
Given a tester can use scenario selection, and its selected run has all required scenario tests and supplies its required red assertion on the old code
When pipeline.CheckReport checks its done report
Then the tester's checks read that result, with no companion full inventory run (R6, INV-004)
And the same stage is refused for a test still named for a retired scenario, a missing required red assertion, or an error in a second test with the same title, under the usual PIP-006 rules (R6)
And an implementer with the same failing assertion is refused unless its required pass is shown under PIP-032 (R6, INV-004)
And a tests-lane or hand-off tester uses the result under PIP-032 for its pass check without another run, with its normal stub and check-command guards (R6, PIP-021/R7, PIP-008/R14)

### S8: Stage and proof results come from their own trees
Given a done build report has a usable scenario selection and the stage-tree tests pass and cover its scope
When pipeline.CheckReport checks the build
Then its stage-tree command runs once and its proof runs format.Config.scenarioTestCommand on the PIP-024/R2 proof tree with exactly the files that hold a test of an added scenario in the stage-tree result, including the branch's new test file and leaving out a selected file that holds only tests of other scenarios (R6, R7)
And when an added scenario also has a test with no path inside the project root in that result, the proof runs the stage's whole selection instead, excluding a selected path absent from the proof tree (R7, INV-023)
And a required pass on the stage tree cannot supply red proof, and a passing proof test cannot supply missing stage-tree coverage (R7, INV-004)
And a tester's documented claims use a separate selected proof under PIP-033/R1, where a missing required pass still refuses the claim (R7, INV-004)

### S31: A proof after a full stage run runs only the files its evidence needs
Given a changed path matching format.Config.fullSuiteGlobs, or a config edit, forces the full command on a build's stage tree, and the base revision's config sets format.Config.scenarioTestCommand
And the finished passing result holds tests of the added scenario "PRV-001/S4" in two files and tests of other scenarios in other files
When pipeline.CheckReport checks the build
Then the proof runs format.Config.scenarioTestCommand with exactly those two files, and the unfiltered command does not run on the proof tree (R7, PIP-024/R2)
And a test of "PRV-001/S4" that fails there with an error in either file refuses the report, whatever the other file shows (R7, PIP-024/R3, INV-004)
And after a tester's full stage run, the proof of a documented scenario runs every file holding a test of it, skipped or failing tests included, and every file that result marks failed as a whole (R7, PIP-033/R1)
But when one of those tests or failed files has no path inside the project root in the stage result, or none of the files is on the proof tree, the unfiltered command runs there (R7, INV-023)

### S32: A selected proof that misses a required test falls back to the full proof
Given a build's stage-tree checks pass, its added scenario "PRV-001/S4" has its only test in "tests/a.test.ts", and format.Config.scenarioTestCommand does not run that test while the unfiltered format.Config.testCommand does
When pipeline.CheckReport checks the build and the selected proof finishes with no test of "PRV-001/S4" and no failed file
Then the unfiltered command runs once on the proof tree, and the report is accepted when the test fails there on its assertion (R7, PIP-024/R3, INV-004)
And the report is refused when that full result also lacks the test or shows it passing (R7, PIP-024/R3, INV-004)
But when the selected proof marks "tests/a.test.ts" as failed to load, the unfiltered command does not run there and the problem is the one of PIP-024/S5 (R7, PIP-024/R3)
And a selected proof that ends early starts no full proof (R7, PIP-024/R5, INV-015)

### S21: The docs lane starts no selected run
Given the base revision's config sets format.Config.scenarioTestCommand and a docs-lane spec-writer rewords "PRV-002/S1"
When pipeline.AdvanceTicket records the done report
Then the record keeps lane "docs" and next is "spec-review", and neither the selected nor the unfiltered command runs (R6, PIP-021/R5, PIP-044/R2)

### S10: Selected arguments are literal and stay inside the project
Given the selection includes a test path with spaces, a quote and shell metacharacters, a path beginning with a dash, and a mixed-case name reported as an absolute path
When pipeline.CheckReport runs format.Config.scenarioTestCommand from a symlinked path to the configured project root
Then the command runs from the project root and receives the three paths as separate project-relative arguments in recorded case, with "./" before the leading dash (R4, INV-023)
And the report path is fresh and no test path is interpreted as shell text or a runner option (R4, INV-023)
But if the only purported map names a path that resolves outside the project root, it is unusable and only the unfiltered command runs (R5, R9, INV-023)

### S11: Advance compares the selected arguments and kept policy
Given pipeline.CheckReport kept a finished scenario-selected run
When pipeline.AdvanceTicket recomputes the selection
Then different file arguments cause advance to run the tests again with those arguments (R8)
And identical arguments allow reuse when the other conditions of PIP-008/R12 and PIP-026/R6 hold (R8)
But when the merge base changes to a commit with identical config contents, and the tree, report, commands and arguments stay the same, advance runs the selected command again (R8, PIP-008/R12)
And a kept run that lacks the required policy evidence in PIP-008/R12 is ineligible when the rest of its context matches (R8)

### S12: Partial results supply no verdict, and merge still runs the suite
Given a scoped command ends early with the cut-off report of PIP-010/S17
When pipeline.CheckReport or pipeline.AdvanceTicket checks its stage
Then the selected run supplies no coverage or test-first evidence, and no full retry is started for missing coverage (R5, R6, PIP-022/R2, INV-015)
And on a completed run the usual PIP-032 rerun can target the files of unresolved failures through "{testFiles}" (R6)
And a passing selected stage check and a kept full report do not change the command workspace.Merge runs on its candidate, which is the base revision's unfiltered format.Config.testCommand (R1, INV-002)

### S13: Recovery selects the files implicated in the failed merge
Given an implementer is repairing a ticket reopened after merge recorded "restores a draft" as a failure in pipeline.StageRecord.mergeFailures
And its usable ancestral report maps that name to two still-present files outside its scope, whose inclusion leaves the selection under half the suite
When pipeline.CheckReport or pipeline.AdvanceTicket checks the implementer's done report
Then the selected command includes both files, and an unresolved failure from either prevents the stage from going to review (R3, R6, WSP-010/R5)
But when the recorded failure cannot be mapped to any extant file, the stage runs only the full command (R5, WSP-010/R5)

### S14: A changed task must actually execute a test
Given a task has changed paths and runs the scenario-selected command
When a finished report lists no executed test
Then the stage runs the unfiltered command and uses its result for the task's required passing run (R5, PIP-026/R3)

### S15: Full runs on committed trees seed the shared store
Given an opted-in project with no retained full report and a full command that returns a finished report with named tests, file paths and positive file timing
When the developer runs unfiltered `spec test` on a clean commit, pipeline.CheckReport or pipeline.AdvanceTicket runs a full fallback on a clean commit, or workspace.Merge publishes the candidate it ran the full command on
Then each invocation independently adds a complete record of its full run to "spec/full-test-reports" in the repository's common Git directory, with its tested commit, its completion time and the repository-relative project root (R2)
And a later ticket containing that commit and selecting less than half the suite uses the map from that record in another worktree, including after the merge's temporary worktree is removed (R2, R9)
And a different project root in the same repository cannot use that record (R9)
And a finished unfiltered `spec test` or clean stage fallback with failed assertions still supplies a record of the original result (R2)
And a clean stage fallback still retains its report when the base revision's config sets format.Config.scenarioTestCommand and the tested commit removes the key (R2)

### S16: Ineligible runs leave the store empty
Given an opted-in project with no retained full report
When the developer runs filtered `spec test`, runs unfiltered `spec test` with a staged, unstaged or non-ignored untracked change, or runs it on a clean tree and the command ends early with no finished retry
Then no full report is retained in "spec/full-test-reports" in the repository's common Git directory (R2)
And a run that changes the tested tree, a proof, a flaky rerun and a merge whose candidate is discarded do not add records (R2)
And a later opted-in stage with no retained report runs only the unfiltered command (R5, R9)
And a clean, finished `spec test` with format.Config.scenarioTestCommand absent also leaves the store empty (R2)
And a clean stage fallback leaves it empty when only the tested commit sets format.Config.scenarioTestCommand (R2)

### S17: Tests synced from the base branch are selected
Given a usable report maps a scope scenario to "tests/first.test.ts"
And after its tested commit the base branch adds a second test for the scenario to "tests/second.test.ts", which matches format.Config.testGlobs
And the ticket syncs that base change, so the second file is unchanged relative to the ticket's merge base, and the selection is below half the suite's file seconds
When pipeline.CheckReport selects tests
Then the selected command receives both test files (R3)

### S18: A must-change entry without scenarios requires a full run
Given the ticket has a usable report and would otherwise have a usable selection
And graph.Impact.mustChange has an entry with no scenarios listed
When pipeline.CheckReport checks the stage
Then it runs only the unfiltered format.Config.testCommand (R5)

### S19: A change to config.json forces the full command
Given the project has a scenario command at both the merge base and base tip, its format.Config.fullSuiteGlobs is empty and the stage otherwise has a usable selection
When pipeline.CheckReport or pipeline.AdvanceTicket checks a stage whose only edit relative to the merge base is whitespace in the project's config.json
Then the only initial test command on the stage tree is the unfiltered format.Config.testCommand, and its result supplies the stage-tree evidence (R5, R6, PIP-026/R1)
And the same holds whether that edit is committed, staged or unstaged (R5, PIP-026/R2)
And if the ticket instead replaces format.Config.testCommand with a command that would pass while the base's full command fails, only the base command runs and its failure refuses the stage (R5, R6, PIP-046/R2)

### S20: Unavailable base config stops the stage before any test command
Given the ticket and its merge base have valid config with a full test command and both selection commands
And the resolved base revision's committed config is missing, unreadable or invalid, and in one case a finished run was kept before the committed config became unreadable
When pipeline.CheckReport or pipeline.AdvanceTicket checks the stage
Then pipeline.CheckReport exits 1 with pipeline.ReportCheck.ok false and the committed base config problem specified by PIP-046/R3, and pipeline.AdvanceTicket fails with pipeline.CheckCouldNotRun (R5, PIP-046/R3, PIP-022/R1)
And no check command, stage-tree test, proof, rerun or timeout retry starts, no test turn is taken, and the stage is neither accepted from the kept run nor recorded (R5, PIP-046/R3)
And when check-command selection, path classification and final review routing all apply, the base config problem is followed by the problems of PIP-036/S21, PIP-005/S22 and PIP-043/S8 in that order (PIP-046/R3)
And when the pin cannot read the config's version or keys, that problem ends with " (sync the ticket worktree with main to update its pinned CLI)" (PIP-046/R3)

### S22: This project's full-suite globs cover test infrastructure
Given the spec project's own format.Config.fullSuiteGlobs
When the globs are matched against this project's paths
Then they cover the shared test setup and helpers, the fixture inputs, the build scripts and the test and build configuration (R10)
And every file under "evals/" and "examples/ticket-adapters/" matches as a shared test input (R10)
And no product source path under "src/" matches, including generated product source (R10)

### S33: A standalone run of chosen scenarios uses its own config and seeds no report
Given an opted-in project with no retained full report, checked out at a clean commit whose format.Config.scenarioTestCommand differs from the base revision's
When the developer runs `spec test PRV-002/S1 SET-001/S1` there through pipeline.RunTests and it finishes
Then the checked-out config's scenario command runs, not the base revision's (R1, PIP-063/R1)
And no full report is retained in "spec/full-test-reports" in the repository's common Git directory (R2, PIP-063/R6)
But `spec test` with no ID there runs only format.Config.testCommand and retains its report (R1, R2)

## Rules
- R1: Read the committed config at the resolved base tip (PIP-046/R1). It supplies format.Config.scenarioTestCommand, format.Config.fullSuiteGlobs, format.Config.maxSelectedShare, format.Config.alwaysRunTestGlobs and the format.Config.testGlobs used by R3. Use the merge base from PIP-026/R2 for comparisons. Apply R5 before choosing a selection mode. Otherwise a scenario command in that config takes precedence over changed-path selection, including in the tests lane, hand-off, build and merge recovery. Only an otherwise required run is selected. When the valid base config omits the scenario command, use PIP-026/R1. `spec gaps` and a standalone `spec test` with no ID keep their own commands; a standalone `spec test` given IDs runs the scenario command of the checked project's own config when it sets one (PIP-063/R1). The first merge test run is always full (WSP-010/R1).
- R2: Retain the original finished report from unfiltered `spec test` (one given no ID, PIP-063/R6), the unfiltered stage fallback in `spec check-report` or `spec ticket advance`, or the first unfiltered run on a merge candidate that is published (WSP-010/R1), only if the applicable valid config sets format.Config.scenarioTestCommand. For standalone tests use the tested project's config; for a stage fallback use the base revision's config from R1; for merge use the attempt's base revision.
  Before and after the test command the tested tree must correspond to the same Git commit, with no staged, unstaged or non-ignored untracked changes. A finished timeout retry under PIP-034 can supply that run's original result. Failed assertions are eligible. Filtered runs, any `spec test` given IDs, proofs, flaky reruns, early-ended runs and discarded merge candidates do not write records. A stage publishes its record after its checks finish.
  Keep complete JSON records in "spec/full-test-reports" in the repository's common Git directory, shared across its worktrees. Each record holds the repository-relative project root, tested commit ID, completion time and full result, with file identities normalized relative to the tested project root under R4 so the reading worktree can resolve them. Concurrent readers see only complete records.
- R3: Select the union of extant in-project files matching the base revision's format.Config.alwaysRunTestGlobs, the changed test files below, and the report files for the scenarios in this rule. Use PIP-011 to match test names to scenarios, including old names absent from the current spec.
  Include every report file matching a current scenario of a feature in the ticket's scope (GRF-011/R1), a scenario added, changed, reworded, retired or renumbered relative to the merge base (both IDs of a renumbering), or a scenario listed on an entry of graph.Impact.mustChange for the ticket.
  Changed test files are extant paths matching format.Config.testGlobs from the resolved base revision's config (PIP-046/R1, PIP-046/R2) that differ from the merge base under PIP-026/R2 or from the retained report's tested commit, in both cases comparing with the tree to be tested and including additions and rename destinations. For merge recovery also include every extant file that the report associates with a current pipeline.StageRecord.mergeFailures entry by test name, suite name or test file path. The import graph supplies no files.
- R4: Normalize file identities under PIP-032/R2 using the project root of the tree that produced the report. Select only paths still resolving to files inside the real project root of the tree to be tested. Deduplicate paths, sort them lexicographically by project-relative spelling and pass them as literal arguments with the path protections of PIP-026/R2. Command expansion follows FMT-002/R18.
  Use the longest finite, nonnegative time from pipeline.TestRun.fileDurations once per normalized file (PIP-034/R4). A reported file with no tests or only skipped tests counts as zero seconds, unless it has an independent file or suite failure. Every other reported file needs usable timing. The selection is within the limit when the selected files' known seconds are at most format.Config.maxSelectedShare of the full report's positive finite total. This share stands in for the selected run's share of the full run's elapsed time; it is an estimate, not a measured time. A new file absent from the report contributes no historical time.
- R5: A missing, unreadable or invalid committed config at the base revision stops the stage under PIP-046/R3 before any test command or reuse. With valid base policy, a removed config.json in the checked tree gives a counted lint refusal (PIP-022/S4, PIP-046/R3). If a valid config.json is added or edited relative to the merge base under PIP-026/R2, use the unfiltered format.Config.testCommand from the resolved base revision's config (PIP-046/R1, PIP-046/R2). This applies regardless of which keys changed or whether scenario selection is enabled.
  For scenario selection also start with only the full command when no report is usable, the selection is empty, the selection is over the limit of R4, any changed path matches format.Config.fullSuiteGlobs from the resolved base revision's config (PIP-046/R1, PIP-046/R2), any changed path is outside the project root, any graph.Impact.mustChange entry lists no scenarios, or any recorded merge failure required by R3 has no extant file.
  A current scope scenario without an extant mapped file also requires a full run when there are no extant changed test files. Otherwise use the finished selected report to check that every current scope scenario has a test under PIP-011. For an unmapped scenario the test must be in a changed test file from R3.
  If a finished selected report lacks that coverage or lists no executed test on a changed task, run the full command once and use its result as the sole stage-tree evidence, including for rerun targets. Both an initial full run and a full fallback after a selected run are subject to PIP-037/R1 when a check command refuses the report. A run that gives no results follows PIP-022 and PIP-034. Invalid checked-project config and an indeterminate merge base or change list follow PIP-026/R5. Failure and timeout reruns follow their own rules.
- R6: Apply the normal stage checks to the selected result or its full fallback under R5. The tester reads its original result for PIP-006/R1 to R4 and R8, and applies PIP-032 to required passes under PIP-006/R10. A selected report may establish scope coverage. The implementer, tests lane and hand-off read the required pass from the same authoritative run after PIP-032, retaining their check-command and stub guards. A build also checks coverage and names of absent scenarios from that result under PIP-024/R1. A docs-lane spec-writer and a spec-review approval start no run, so they never select by scenario (PIP-021/R5, PIP-044/R2, S21). A rerun of the selected command can use its file selection.
- R7: When a separate proof is required, take its files from the original finished result of the run the stage-tree check used as evidence, selected or full: every file holding a test, whatever its status, of a scenario whose proof evidence PIP-024/R3 or PIP-033/R1 requires, matched under PIP-011, and every file the result marks failed as a whole. Pass them under R4's path rules, omitting paths absent on the proof tree. R4's limit and R5's guards do not apply to a proof, which reads no other scenario's results.
  When that result gives no such file, or one of those tests or failed files has no path inside the project root, use the stage's own selection instead, omitting paths absent on the proof tree, or start with the full command if the stage's evidence came from the full command. In either mode, also start with the full command when no selected path remains on the proof tree.
  When a finished selected proof holds no test of a scenario whose evidence is required, and marks none of the files that held its tests in the stage-tree result as failed, run the full command once on the proof tree and use its result as the sole proof. If it marks such a file as failed, the refusal of PIP-024/R3 or PIP-033/R1 stands without a full run. Test results are read only as PIP-024 and PIP-033 specify. A stage-tree result cannot replace a proof or vice versa.
- R8: At advance, recompute the mode and any selection. Reuse a selected run or full fallback only under PIP-026/R6 and PIP-008/R12.
- R9: Use the retained usable report for the same repository and project root with the latest completion time among reports for commits the ticket tip contains, including the tip itself. A usable report has interpretable file identities for all reported tests and failed files or suites (PIP-010) and usable timing under R4. Skip malformed records and reports with a path escaping the project root. If completion times tie, use the lexicographically first tested commit ID, then the lexicographically first file paths, titles and durations in path order.
- R10: The spec project's own format.Config.fullSuiteGlobs covers its shared test setup and helpers, fixtures, build scripts, test and build configuration, and the shared test inputs under "evals/" and "examples/ticket-adapters/". It excludes product source under "src/". Projects configure their own list under FMT-002/R18. Stage fallbacks identify their reason under PIP-026/R7. The merge gate still runs the full suite under WSP-010/R1.

## Out of scope
- Test report formats (PIP-010), test name matching (PIP-011) and the merge gate (WSP-010)
- A selected tester run checks pre-existing orphan tests under PIP-006/R4 only in the files it runs.
- Finding additional scenario files from changed product code is specified in PIP-059.
