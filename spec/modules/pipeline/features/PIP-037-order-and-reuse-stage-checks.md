---
id: PIP-037
title: Order stage checks and reuse successful commands
module: pipeline
status: active
---

## Intent
Refuse a stage before any command when the report itself is wrong. A refusing check command saves the time of a full test run while selected tests can still report problems on the same attempt. Keep successful command evidence for the same work.

## Behaviour
### S1: A report with a structural problem runs no command
Given an implementer stage configures a test command, a string check command and an all-stage check command
When a done report gives a blocker
Then check-report exits 1 without starting any configured command, and ticket advance does the same when it takes that report through "--report -" (R1)
And a reviewer finding with no class gives the refusal in PIP-004/R8 before the all-stage check starts because pipeline.Problem.kind classifies the problem as structural (R1)
And for a tester stage with the same configured commands, check-report and ticket advance with "--report -" both exit 1 with a structural refusal before any configured command starts when a done report omits a required mutation or has a mutations entry naming a rule (R1, PIP-019/R1)
And either spec-writer report problem in PIP-038/S7 gives the same early refusal (R1)

### S2: A matching successful check command serves advance and a read-only role
Given an implementer report passes an all-stage format.Config.checkCommands entry on the stage's tree, and ticket records are stored outside that tree
When ticket advance checks the report, and the next reviewer stage checks and records its report on the same tree with the same base and config
Then the command runs once across all four checks (R2)
And the same reuse applies to a spec-review stage on an identical tree (R2)
And if only the base tip moves by an unrelated commit between check-report and advance, keeping the config and comparison base equal, advance still reuses the successful check command (R2, PIP-008/R12)

### S3: A command without a reliable matching success runs again
Given the passing check command of S2
When a stage checks it after its command, committed base config, comparison base or Git tree changes, or the kept result becomes unreadable
Then the command runs again (R2)
And it also runs again when the implementer repeats check-report with nothing changed (R2)
And a fresh check that fails, ends early or changes its inputs leaves no success for advance to reuse (R2)

### S4: A problem of the stage's work is reported with the commands' results
Given an implementer stage on a proposal has a valid changed-path selection under format.Config.stageTestCommand and a string check command, and the implementer changed a test file under format.Config.testGlobs that its report does not list under testEdits (PIP-005/R1)
When check-report or ticket advance with "--report -" checks its first done report and both the check command and a selected test fail, with the test failure still unresolved after any rerun
Then the check command runs first and its failure is printed on stderr before the selected test command starts (R1)
And the work refusal exits 1 and lists the path problem, the check command failure and "tests fail" together, and ticket advance counts one attempt (R1, PIP-018/R3)
But for the tester report of PIP-048/S1 with an additional code edit forbidden by PIP-006/R6, the refusal lists both the code edit problem and the source claim problem, and neither test command runs (R1, PIP-048/R1)

### S5: Ticket bookkeeping does not invalidate stage check commands by default
Given a done implementer report passes an all-stage format.Config.checkCommands entry, and the project's file ticket store is configured in a subdirectory of the repository
When pipeline.AdvanceTicket records the implementer report and the reviewer starts, checks and records its approval, with only files in the ticket directory changed
Then the command runs once across all four checks under the default format.Config.checkCache policy (R2, PIP-008/R12)
But with format.Config.checkCache set to "strict", the reviewer check runs the command again and the reviewer advance reuses that success (R2)

### S6: A reviewer refusal needs only the applicable check commands
Given a reviewer stage configures a test command and an all-stage model guard
When check-report checks a reviewer report with an approval and the guard fails
Then the report is refused with the guard failure without starting the test command (R1)
And when the base config is unreadable but the checked tree's config is valid, neither command starts. Advance returns pipeline.CheckCouldNotRun with the stage still running and its refusal count unchanged (R1, PIP-005/S22).

### S7: A failed check refuses the report before a full test run
Given an otherwise valid done implementer report requires only the unfiltered format.Config.testCommand, and the lint entry in format.Config.checkCommands fails
And a run in another worktree holds the only test turn
When the report is checked independently through pipeline.CheckReport or through pipeline.AdvanceTicket with "--report -"
Then each exits 1 while the other run still holds its turn, without requesting a test turn or starting the full command (R1)
And both report the failing lint command and append " (tests did not run because this check failed)" to its problem in text and JSON (R1)
And check-report leaves the attempt count as it was, while advance counts one refusal and records no done stage (R1, PIP-018/R3)
And neither entry point writes a full-run evidence entry or leaves a prior full result reusable. Advance gives the same refusal without a test reuse notice when it has a matching kept full result and no kept check-command success (R1, PIP-008/R12)
And for a build stage whose passing stage-tree tests would also require an unfiltered proof under PIP-041/R7, neither entry point starts or reuses the proof after lint refuses the report, including when advance has a matching kept proof (R1, PIP-024/R6)
But when lint later passes after the full-only refusal, check-report and advance each run the full command once the turn is free and accept its passing result (R1)

### S8: A refusal keeps only complete eligible stage-tree test evidence
Given an otherwise valid done implementer report needs only a selected run on the stage tree, that run finishes and passes, and a check command refuses the report
When pipeline.CheckReport or pipeline.AdvanceTicket checks the report
Then each keeps the finished selected result despite refusing the report (R1, PIP-008/R12, PIP-026/R6)
And if either starts with a matching kept selected result and no kept check-command success, it reports reuse of that result, refuses the report and keeps the selected result (R1, PIP-066/R1, PIP-026/R6)
And if the check command later passes with the same test reuse inputs, either entry point reuses that selected result (R1, PIP-066/R1, PIP-008/R12)
But if the role is a tester using changed-path selection and the check failure refuses the tester under PIP-006/R7, the selected command still runs and the full inventory required for test-first evidence is skipped. Both entry points append " (full tests did not run because this check failed)" to the refusing check problem in text and JSON and keep no stage-tree test result (R1, PIP-026/R4, PIP-026/R6)
And when the check command later passes in the tester case, either entry point runs both stage-tree commands afresh (R1, PIP-008/R12)

## Rules
- R1: Check the report's own fields before running a project command. Use pipeline.Problem.kind to classify each problem as structural or work. A mutations entry that names no scenario or a missing required mutation is structural (PIP-019/R1). A C1 answer of na when impact reaches features or a changed list that names units the branch does not edit is structural (PIP-038/R1, PIP-038/R2). Check-report and ticket advance return a structural refusal without starting check commands or test runs. An unavailable required base policy gives the PIP-005/S22 outcome (PIP-046/R3). An invalid config in the checked tree or an invalid required test selection also stops the check before any project command (PIP-022/S4, PIP-026/S7). For an eligible report, work problems allow the applicable commands to run subject to this rule and the documents source check in PIP-048/R1.
  A full run invokes the resolved base policy's format.Config.testCommand without a test filter. This includes the tester's full inventory for red evidence (PIP-026/R4), a full fallback, and an unfiltered proof at check-report or at advance (PIP-024/R2, PIP-033/R1, PIP-041/R7). A selected run invokes the configured test command with the changed-path, scenario-file or test-name selection required for that stage or proof (PIP-026/R1, PIP-041/R7, PIP-044/R4). A full fallback is the full run required by the selection rules when selection is unavailable or finished selected results are insufficient (PIP-026/R1, PIP-026/R3, PIP-041/R5).
  Run the applicable format.Config.checkCommands entries before starting or reusing the role’s test run. For a tester or implementer, print refusing check-command failures on stderr before any test run. A check-command failure that refuses the report under PIP-006/R7, PIP-006/R13 or PIP-036/R6 prevents starting or reusing any otherwise required full run, including a proof on a separate tree after a check refuses on the stage tree. Do not request a test turn for a skipped run. Start or reuse an otherwise due selected run as usual and report its applicable problems. Collect the required test evidence as usual when no check command refuses the report. The merge gate follows WSP-011/R2.
  Write no test-evidence entry for a skipped full run and leave no older full result eligible for reuse. Keep a finished selected result the refusing check ran or reused only when it completes the required stage-tree set and meets the ordinary evidence rules (PIP-008/R12, PIP-026/R6, PIP-041/R8). Either entry point may reuse that result under those rules even if the earlier report was refused (PIP-066/R1). If the required stage-tree set included a skipped full inventory or fallback, the selected result can report problems on the refusal and the check keeps no stage-tree test result.
  If a full run was skipped because of a refusing check command, append " (tests did not run because this check failed)" to the first refusing command's problem in text and JSON. If the check also ran or reused a selected run, use " (full tests did not run because this check failed)" instead. One refusal holds the work problems, the check-command failures and the available test problems together. Check-report leaves the attempt count unchanged and advance counts one refusal on report intake (PIP-018/R3). A role with no required test run can refuse as soon as its check commands finish. The tests-lane and hand-off decisions use the same check-command outcomes, requiring every command to have succeeded (PIP-021/R7, PIP-008/R14). A hand-off whose paths or stubs already disqualify it starts no check command (PIP-008/R13).
- R2: A stage keeps each format.Config.checkCommands entry's finished exit-zero result locally in the repository's common Git directory. Advance and read-only stage checks reuse the success only for the same project and spec root, ticket and configured command entry, with matching policy, comparison and tree inputs under PIP-008/R12. The role may differ when the entry applies to both roles. A fresh check keeps a success only when the inputs still match after the command. A missing, unreadable, mismatching or unsuccessful entry runs the command again with its normal role policy (PIP-006/R7). A check-report of a role allowed to edit runs the commands again, even when it reuses a test run (PIP-066/R1). The cache uses the local-process trust assumptions of PIP-026/R6 and is never merge evidence.

## Out of scope
- Which test commands a stage must run (PIP-006, PIP-026)
- The merge gate orders steps under WSP-011/R2 and stops at the failed check before the full command in WSP-011/S2.
