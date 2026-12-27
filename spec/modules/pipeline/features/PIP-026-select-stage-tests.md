---
id: PIP-026
title: Run the project's selected tests for a stage check
module: pipeline
status: active
invariants: [INV-004, INV-015, INV-016, INV-023]
writes: [pipeline.TestRun.fullRunReason]
---
## Intent
A project can configure spec to select test files by scenario (PIP-041). With only the older changed-path command configured, the runner receives the branch's changed paths and the additional inventory checks of R4 still apply. Merge independently runs the full suite on the merged result.

## Behaviour
### S1: Both stage check entry points use the selected command
Given "TASK-101" has a valid done implementer report and only format.Config.stageTestCommand set for selection, and its selected tests run and pass
When the role checks the report through pipeline.CheckReport, or the driver records it through pipeline.AdvanceTicket with no kept run
Then the selected command runs and format.Config.testCommand does not run (R1, R3)
And both accept the check, with the usual test-running notice for a fresh run (PIP-004/R12)
And the same selection applies when the finish hook checks the report, or the main session advances it from the primary checkout using a report file, stdin or the stored report (R1)
But when the selected test fails and the base tip alone sets format.Config.flakyRerun to false after the split, the report is refused without a rerun, including when advance runs from the primary checkout (R1, PIP-032/R1)
And when only the ticket disables format.Config.flakyRerun, its config edit forces a full run and a named failure on that run can still clear on the base-authorized rerun (R1, PIP-041/R5, PIP-032/R1)
And a docs approval reads the retained base report without starting any test command, even when format.Config.stageTestCommand or format.Config.scenarioTestCommand is set (R1, PIP-044/R2)
And when the base tip alone adds format.Config.scenarioTestCommand after the branches split, the ticket's config stays unchanged and all those entry points use PIP-041 without a changed-path run (R1)

### S2: The runner receives the merge base and each changed path as data
Given "ticket/TASK-101" and the configured base branch have diverged, both after their one common merge base
And the ticket committed an edit and a deletion, renamed a file, has a staged edit and an unstaged edit, and added a non-ignored untracked file
And the base branch alone changed another file, and the ticket tree also holds an ignored untracked file
And the changed paths include "notes/résumé.md", a name with a space, a name with a single quote and shell metacharacters, and a symlink to a path outside the project
When pipeline.CheckReport starts the configured selected command with "{base}", "{files}" and "{report}"
Then the runner receives the common merge base's full commit ID, a fresh report path and a separate literal argument for each changed path, both names of the rename included, but neither the base-only nor the ignored untracked path (R2)
And the runner gets "notes/résumé.md" exactly, not Git's quoted display form; the symlink's own path is passed, case is preserved, and no path is executed or expanded by the shell (R2, INV-023)
And from a relative root, a symlinked root or a legacy skill spec root resolving to the same project, the command runs in the same project root and gets the same changed paths (R2)

### S3: Changed-path selection needs changed paths
Given only format.Config.stageTestCommand is set for selection, it uses "{files}", and the ticket's checked tree has no paths changed from the merge base
When the implementer report is checked through pipeline.CheckReport
Then only the full format.Config.testCommand runs, without a filter, and it still has to give passing results (R1, R2, INV-004)
And a proposal or bug still cannot pass with a required scenario missing from the full results (R3)
But when the selected policy also sets format.Config.scenarioTestCommand and the ticket has a usable in-scope selection from its full report, the empty changed-path list does not force the full command (R1, R2, PIP-041/R5)

### S4: Selected results must cover the implementer's required scenarios
Given a proposal's selected run exits 0 with passing tests for only one of its two added scenarios
When its implementer report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then it is refused with the missing coverage problem of PIP-023/R1 for the omitted scenario, even if a test for it exists outside the selection (R3)
And adding a passing test for that scenario to the selected run lets it satisfy coverage, whether the test uses a scenario ID or another name PIP-011 matches (R3)
But a selected report with all required scenarios and a test that still fails on its rerun, even another test with the same title, refuses the stage and names the failure (R3, PIP-032/R3)

### S5: The full stage-tree run decides the tester's checks on that tree
Given an otherwise valid done tester report on a proposal with only format.Config.stageTestCommand set for selection
And the selected report looks sufficient for coverage and test first
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the full command also runs unfiltered, and tester coverage, tests naming no scenario, required red or documented passing tests, and errors instead of assertions on the stage tree are checked from that full report, with required passing tests eligible for PIP-032 (R4, INV-004)
And each of these is refused independently: the full report lacks an in-scope scenario, lists a test claiming a nonexistent scenario, shows every test that should start red passing, or holds an error instead of an assertion in a second test with the same title (R4)
And a claimed scenario is refused if it has no stage-tree pass after any eligible rerun; even with that pass, the claim still needs the separate full proof run (R4, PIP-032/R3, PIP-033/R1)
And a valid full report can supply an in-scope test omitted by the selected run (R4)
And a bug's violated scenarios still each need the failing evidence from the full run before the fix, and decisions to skip an implementer after a tester read the full result after applying the rerun policy (R4, PIP-032/R3)

### S6: A build still checks the full inventory and its proof
Given a done build stage using changed-path selection whose run on the stage tree passes
When its report is checked through pipeline.CheckReport
Then the full command also runs on the stage tree; a missing in-scope test or a test for an absent scenario in that full report refuses the report even if selection passed (R4)
And when the stage-tree checks pass, the test-first proof runs the full format.Config.testCommand on the code before the build with the branch's tests, as PIP-024/R2 requires (R4, INV-004)
And a required test that passes in that proof cannot be hidden by selecting only other tests (R4)

### S7: Unavailable or unusable evidence cannot pass a check
Given the stage needs a selected run, and the ticket and configured base have no merge base, Git lists two best merge bases, the changed paths cannot be determined, the configured stage command is invalid, or the committed base policy is unavailable
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then it says which selection input or configuration is invalid or unavailable, runs neither test command nor any check command, and does not accept the report (R2, R5, PIP-037/R1)
And when selection is valid but either required run times out, does not write a report, or writes a report in an unknown format, advance fails with pipeline.CheckCouldNotRun if that is the only problem, leaving the running stage and its attempts unchanged (R5, INV-015)
And if a required selected run exits 143 after writing some results, or writes the cut-off Dart stream of PIP-010/S16, its early-end reason is shown first and no missing coverage or per-test problem is reported from it, even if the required full run passed (R5, PIP-022/R2)
But a completed full result that independently refuses the stage still does so, with its problem after the early-end reason (R5, PIP-022/R2)

### S8: A checked result is reused only for the same selection
Given pipeline.CheckReport got finished selected and full results for a done tester report and kept them with "finished" true
When pipeline.AdvanceTicket checks that same stage with matching cache context under PIP-008/R12 and the same path arguments and commands
Then it reuses both runs, checks the results again and evaluates format.Config.checkCommands independently under PIP-037/R2 (R6, PIP-008/R12)
But if the stage command or mode changes, the cache context or path arguments change, or a required kept result is missing or unreadable or the entry lacks "finished" true, it runs the required commands again instead of reusing the incomplete check (R6)
And neither a full-only run nor a run from a former selection can stand in for a new selected run (R6, INV-023)

### S9: Stage checks and full tests share a turn
Given format.Config.maxTestRuns is 1, and pipeline.CheckReport is running a selected command in a ticket worktree
When the developer runs "spec test" through pipeline.RunTests from the main checkout while the selected command is in progress
Then the full command waits with the usual notice, starts after the selected command gives its turn back, and runs only format.Config.testCommand (R1, PIP-009/R3, INV-016)

### S10: A selection changing during a run cannot be accepted
Given a selected stage run is in progress
When the stage tree or its merge base with the captured revision changes before the check is complete
Then neither pipeline.CheckReport nor pipeline.AdvanceTicket accepts or keeps those results for the changed inputs, and the check says to run it again (R6, INV-023)
And with no other report problem, advance fails with pipeline.CheckCouldNotRun without using an attempt (R5, INV-015)

### S11: An empty selected report cannot show a changed task is green
Given a task in its implementer stage with changed files, and its changed-path command exits 0 with a finished report listing no executed test
When its done report is checked through pipeline.CheckReport
Then the full command also runs, and its result must pass for the stage to pass (R3)
And a failed test in that full run that fails again on the rerun is named and refuses the report (R3, PIP-032/R3)

### S12: Each untracked file in a new folder is its own argument
Given the project root is the repository root and the only changes are the untracked, non-ignored files "src/extra/a.ts" and "src/extra/b.ts" in a new folder
When pipeline.CheckReport runs format.Config.stageTestCommand with "{files}"
Then the two files are passed as separate literal arguments, and no "src/extra/" folder entry is passed (R2)

### S13: A changed path outside the configured root forces a full stage run
Given the spec root is "repo/spec", format.Config.projectRoot is "../app", and format.Config.stageTestCommand is set
And the ticket changed both "repo/app/src/app.ts" and "repo/spec/notes.md"
When the stage is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then only format.Config.testCommand runs, unfiltered, in "repo/app"; the selected command is not run on a partial path list (R1, R2, INV-023)
And the same holds when "repo/spec/notes.md" is the only changed path (R1, R2)

### S14: Selected and full runs both end early
Given a valid done tester report uses changed-path selection and requires both a selected run and a full run; the selected report is cut off before "testResults" as in PIP-010/S17 and the full command and its timeout retry are stopped after spec's 2-second time limit (PIP-034/R2)
When the report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then with "--format json" pipeline.ReportCheck.problems and pipeline.Advanced.problems each contain exactly ["the test command gave no results: the report is cut off or is not valid JSON", "the test command gave no results: the test command timed out after 2s"] in that order (R5, PIP-022/R2)
And in text check-report lists those problems in that order as in PIP-004/S2; advance prints "the check could not run: the test command gave no results: the report is cut off or is not valid JSON" and then "the check could not run: the test command gave no results: the test command timed out after 2s" on separate stderr lines with no heading, fails with pipeline.CheckCouldNotRun and exit code 3, keeps the stage running and counts no attempt (R5, INV-015)
And if both commands and their timeout retries run past the same time limit, that reason appears twice, once per required result (PIP-022/R2, PIP-034/R2)

### S15: A full stage run shows and keeps its reason
Given an otherwise valid done report needs a scenario-based stage-tree check, and the full command gives a finished result eligible to be kept
When pipeline.CheckReport or pipeline.AdvanceTicket checks the report in each of the following cases
Then only the unfiltered command starts, stderr shows the stage-tree notice of R8 with the corresponding reason before it starts, and the kept full result's pipeline.TestRun.fullRunReason equals that reason (R7, R8):
| Case | Reason |
| The project config changed, a different changed path matches a full-suite glob, and no eligible report exists | "config edit" |
| The project config is unchanged, a changed path matches a full-suite glob, and no eligible report exists | "fullSuiteGlobs match" |
| The project config is unchanged, no changed path matches a full-suite glob, and only a clean sibling commit has a retained full report | "no retained report" |
| An eligible report has usable evidence and the selection is over the limit of PIP-041/R4, with no config edit or glob match | "selection above maxSelectedShare" |
| An eligible report identifies the project and tested commit but lacks usable timing for a file with an executed test, with no config edit or glob match | "unavailable evidence" |
And with "--format json" the notice is on stderr and stdout still parses as the command's usual JSON response (R8)
And a different reason supplied by the runner or claimed in the role's report does not replace the required reason in the notice or kept result (R9, INV-023)
But at exactly the limit of PIP-041/R4 with otherwise usable evidence, only the selected run starts, stderr has no full-run reason notice and the kept selected result omits pipeline.TestRun.fullRunReason (R7, R8, PIP-041/R4, PIP-041/R5)

### S16: A full fallback can follow a finished selected run
Given a usable scenario selection starts, and its finished result lacks required scope coverage, or the finished result for a changed task lists no executed test
And the full command gives a finished result on its first attempt if it runs
When pipeline.CheckReport or pipeline.AdvanceTicket checks the stage
Then the full command follows the selected run, stderr shows exactly one full-run notice for the stage tree with "unavailable evidence" before the full command starts, and the kept full result alone has pipeline.TestRun.fullRunReason with that value when both results are eligible to be kept (R7, R8, PIP-041/R5)
But when the selected run ends early, no full fallback starts or is announced, and its missing results have the outcome in PIP-022/R1 (R5, R8, INV-015)

### S17: A stage distinguishes its full proof from its stage-tree run
Given a build stage passes its stage-tree checks and needs a separate proof
When pipeline.CheckReport checks the build
Then if a glob match forced the full run on the stage tree and the proof can select its files, stderr gives only the stage-tree notice, with "fullSuiteGlobs match", and the kept proof omits pipeline.TestRun.fullRunReason (R7, R8, PIP-041/R7)
And if the proof cannot select its files after that full run, or its finished selected run needs the full fallback of PIP-041/R7, stderr also gives a proof-tree notice with "unavailable evidence", each notice comes before its own command starts, and each eligible kept full result has its own pipeline.TestRun.fullRunReason (R7, R8, PIP-041/R7, PIP-024/R6)
And if scenario selection supplied the stage-tree evidence but all selected paths are absent on the proof tree, stderr gives only the proof-tree notice with "unavailable evidence", and the eligible kept proof has that pipeline.TestRun.fullRunReason (R7, R8, PIP-041/R7, PIP-024/R6)
And a tester using changed-path selection who also needs a full stage inventory and a full documentation proof sees both notices with "unavailable evidence", and the eligible kept full results have that pipeline.TestRun.fullRunReason (R4, R7, R8, PIP-033/R1)

### S18: Reuse shows the reason recorded with that run
Given pipeline.CheckReport kept an eligible full stage-tree run with "fullSuiteGlobs match" as its pipeline.TestRun.fullRunReason
When pipeline.AdvanceTicket checks the same stage and all reuse conditions hold
Then it starts no test command and shows the reason from that result in the stage-tree notice after the reuse notice (R8, R9, PIP-008/R12)
And an eligible kept full proof gives its own reason after its proof reuse notice (R8, R9, PIP-024/R6)
But when a full kept result lacks a recognized pipeline.TestRun.fullRunReason, or holds an older CLI's "selection above half the file time", advance runs the required checks again and gives the reasons for any new full runs it makes (R7, R9)
And a prior-format kept result for a selected-only check is still eligible under the ordinary reuse conditions (R9)

### S19: The reason survives an early end in the stage output
Given a config edit forces a full stage-tree run and its command gives no results, including on any timeout retry
When pipeline.AdvanceTicket checks an otherwise valid stage report
Then stderr shows "config edit" in the stage-tree notice before the full run starts, and if a timeout retry starts it has a separate notice with the same reason before it starts (R7, R8, PIP-034/R2)
And no unusable result is kept and advance gives pipeline.CheckCouldNotRun without recording the stage or counting a refusal (R5, R8, INV-015)

### S20: Simultaneous checks report the reasons for their own runs
Given a full stage-tree run for one ticket is in progress because its branch changed the project config
When a check for another ticket in a linked worktree starts with no eligible retained full report, no config edit and no glob match
Then the second check reports "no retained report" for its full run and keeps that pipeline.TestRun.fullRunReason on its own result when eligible, while the first check reports and keeps "config edit" for its run (R7, R8)

### S21: A forced full run names the files a selection would have run
Given a usable full report from which PIP-041 would select "tests/a.test.ts" and "tests/b.test.ts" but for a changed path matching format.Config.fullSuiteGlobs
When pipeline.CheckReport or pipeline.AdvanceTicket starts the full stage-tree run
Then stderr gives "tests: a selection would run 2 files: tests/a.test.ts, tests/b.test.ts" once, after the stage-tree notice of R8 and before the command starts, and only the full command runs (R8)
And the same line follows the notice for "config edit" and for "selection above maxSelectedShare", and when the glob match, a config edit and a selection over the limit occur together (R8)
And with 12 files it lists the first 10 and ends ", and 2 more", and with one it is "tests: a selection would run 1 file: tests/a.test.ts" (R8)
But with no usable report, or when any guard of PIP-041/R5 other than those three also forces the full run, that line is absent and the full run goes ahead (R8)

## Rules
- R1: Use the resolved base revision's committed config for stage test policy (PIP-046 and PIP-041/R1), including format.Config.testCommand, format.Config.stageTestCommand and format.Config.flakyRerun. Apply PIP-041/R5 first. Otherwise, when the base sets format.Config.scenarioTestCommand, apply scenario selection. With that key absent, use format.Config.stageTestCommand only when set, at least one path changed, and every changed path is inside the project root (R2). In other cases use only the unfiltered full command. The same policy holds when the finish hook checks the report or the driver submits it from another checkout (PIP-018, INS-020). Standalone spec test, spec gaps and spec merge never use stageTestCommand. All modes use the ordinary project root, shell, test-run turn, time limit and report formats (PIP-009, PIP-010, PIP-034); each run gets its own report path. A blocked report starts no selected run. The docs lane starts no run at the spec-writer or at spec-review approval; its tester uses only the recorded uncovered scenarios under the base policy, by name selection (PIP-044/R2 and R4).
- R2: `git merge-base --all` lists the best common ancestors of the ticket branch's tip and the resolved base revision (PIP-046/R1); {base} is the full commit ID only when that list has exactly one entry. {files} is the net difference from that commit to the working tree tested: additions, modifications and deletions, including committed, staged, unstaged and non-ignored untracked changes as seen by that run. It includes both paths of a rename; it excludes paths only the base branch changed after the merge base. Git paths are read NUL-separated (`-z`), retaining their original bytes rather than Git's display quoting. Non-ignored untracked files are listed individually, including inside a new folder, as `git ls-files --others --exclude-standard -z` lists them; no folder entry stands in for its files. If any changed path is outside the project root, use the full command as in R1 rather than omitting that path and running selection on an incomplete list. Without scenario selection, the full command also runs when there are no changed paths. When selection runs, paths are passed relative to the project root with their recorded case and without following symlinks; a path beginning with a dash has "./" prepended. Arguments are literal, one per path. {report} is the temporary report path as one literal argument. If the base or the path list cannot be established, the command is not run with substitute values, even if its template leaves those inputs out.
- R3: When changed-path selection runs, an implementer needs a passing selected report (PIP-006/R5), and an ordinary proposal or bug must show PIP-023/R1 coverage in that report; absence cannot be excused as unselected. A changed task with a finished selected report listing no executed test must also pass the full command under changed-path selection, or use the full result as its stage-tree evidence under scenario selection (PIP-041/R5). The selection never relaxes PIP-011's name matching. Tests remain separate even when their names repeat. For build or recovery with changed-path selection, coverage is read from that full report, but a full run never excuses an unresolved failure in selection (PIP-032).
- R4: When PIP-041 supplies the stage-tree result, including a full fallback, use that result for the tester, tests lane, hand-off and build stage, with a separate proof where required. No extra full inventory run is required. A tester using changed-path selection must also run the full test command with no filter. The full results decide PIP-006/R1 to R4, R8 and R10: scope coverage, tests claiming absent scenarios, required failing or passing tests and errors instead of assertions. Results are checked per test, not collapsed by title. The original full stage-tree result supplies the tester's required failing evidence; required stage-tree passes can clear failures under PIP-032. Documentation claims still need the separate proof run (PIP-033/R1), which follows PIP-041/R7 when the base policy sets format.Config.scenarioTestCommand and is full otherwise. Without scenario selection the full result after applying PIP-032 also decides any tests-lane or hand-off shortcut (PIP-021/R7, PIP-008/R14). Without scenario selection a build stage also needs a passing full run on its stage tree to decide scope coverage and tests claiming absent scenarios (PIP-024/R1). Its proof run remains full under PIP-024/R2; it is not evidence that a test ran on the stage tree. Check commands and stub checks are unchanged.
- R5: An unavailable base policy follows PIP-046/R3. An invalid config or command, or another unavailable required selection input, gives a configuration or selection problem before either test command. A required run that gives no interpretable results, including a selected or full run that ended early (PIP-022/R2), makes the check one that could not run under PIP-022; a passing run of the other command cannot replace it. A change to selection inputs during checking has the same outcome. An independent problem with the report, including one established by another finished required run, still refuses it.
- R6: In addition to PIP-008/R12, advance reuses stage test results only as a complete set of finished runs in an entry with "finished" true, for the same test modes, configured commands and exact path arguments, comparing the tree and its selection inputs before and after checking against the same resolved base tip (PIP-046/R1). When these inputs differ during checking, the results are not kept. The kept run is a local cache under the same local-process trust assumptions as INV-016, not independent evidence and never a substitute for the merge run.
- R7: Apply the pre-run checks under R5 and PIP-046/R3 before assigning any reason. For each required unfiltered stage-tree run, record one pipeline.TestRun.fullRunReason. When more than one condition applies, use the first applicable reason in this order:
  Use "config edit" for the config-change guard in PIP-041/R5.
  Use "fullSuiteGlobs match" for the changed-path glob guard in PIP-041/R5, using the committed base policy under PIP-046/R2.
  Use "no retained report" when the committed base policy sets format.Config.scenarioTestCommand (PIP-041/R1, PIP-046/R2) and no readable retained record can be identified as a report for the project and an eligible commit under PIP-041/R9.
  Use "selection above maxSelectedShare" when usable timing and a file selection put it over the limit of PIP-041/R4.
  Use "unavailable evidence" for all other cases that require a full run. These include an eligible report with unusable file evidence, other guards in PIP-041/R5 that require starting with the full command, missing scope coverage or no executed test in a finished selected result, and a required full run without scenario selection under R1, R3 or R4.
  A full proof, required by PIP-041/R7 or without scenario selection under R4, uses "unavailable evidence", whatever the stage-tree run's reason. These labels describe the decision already made.
- R8: Both stage check entry points print an additional stderr line "tests: full run on <tree>: <reason>" before starting each unfiltered stage-tree or proof invocation, using "stage tree" or "proof tree" for <tree> and the reason from R7. This includes a run that gives no results and a timeout retry of the full invocation under PIP-034/R2, which uses the original reason. On reuse, print the same line after the corresponding reuse notice.
  When only a config edit, a glob match, the limit of PIP-041/R4 or a combination of these kept PIP-041 from starting a selected run, also print "tests: a selection would run <n> files: <paths>" once ("1 file" for one), after the notice and before the first full stage-tree invocation. List the paths in PIP-041/R4's order, separated by ", ", with control characters escaped, at most 10 and then ", and <k> more". It is display only: leave it out when that selection cannot be established. Preserve the existing running, waiting and reuse notices, the stdout response and the check outcome. In the kept results governed by PIP-008/R12 and PIP-024/R6, put the reason on each full result as pipeline.TestRun.fullRunReason, including the full companion to a selected result. Selected runs, targeted reruns, standalone tests and merge runs receive no such reason or line.
- R9: For a full result to be reused, require a recognized pipeline.TestRun.fullRunReason in addition to the applicable reuse checks in R6, PIP-008/R12 and PIP-024/R6. Run the required checks again if that reason is missing or unrecognized. An older entry for a selected run still qualifies under the usual conditions. The CLI derives the reason from its own decision under R7 and never from the role's report or runner output. A local process with access to the kept run can alter the reason shown on reuse or invalidate the entry. A reason is diagnostic data only and cannot authorize a different command, qualify test evidence or bypass any reuse condition (INV-016, INV-023).

## Out of scope
- Merging and recovering from a failed full test run (WSP-010)
- How runner reports are read (PIP-010)
