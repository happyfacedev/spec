---
id: PIP-005
title: Refuse changes outside what the role may change
module: pipeline
status: active
invariants: [INV-003]
decisions: [ADR-001, ADR-036, ADR-081]
---
## Intent
Each role owns one kind of file, so a stage cannot quietly do another role's work: the spec-writer writes the spec, including rule-required shared config edits (R2, PIP-017/R22), the tester the tests, the implementer the code (and, in the build lane, which has no tester, the tests), and the reviewer nothing. Elsewhere the implementer lists each test it repairs, a fix stage may change cited spec text (PIP-061), and an approving spec review may give exact spec texts to write (PIP-072). `check-report` compares a done stage's uncommitted changes against HEAD using the stage's spec root and the base branch's path policy, and names each file to revert. Ticket files are written by the CLI itself, and what `worktreeSetup` made in the ticket's worktree belongs to no role, so neither ever counts.

## Behaviour
### S1: The implementer changes code only
Given "TASK-101" is in its "implementer" stage and "src/a.ts" and "spec/modules/providers/contracts.md" are uncommitted
When a done report is checked through pipeline.CheckReport
Then a problem is "the implementer never changes spec files; revert spec/modules/providers/contracts.md" (INV-003)

### S2: The spec-writer changes spec files only
Given "PROP-201" is in its "spec-writer" stage and "spec/modules/providers/contracts.md" and "src/providers/config.ts" are uncommitted
When a done report is checked through pipeline.CheckReport
Then the only problem is "the spec-writer changes spec files only; revert src/providers/config.ts" (INV-003)

### S3: The tester changes test files only on a bug
Given "BUG-301" is in its "tester" stage and "tests/PRV-002.test.ts" and "src/providers/fallback.ts" are uncommitted, the test failing as it should
When a done report is checked through pipeline.CheckReport
Then the only problem is "the tester changes test files only; revert src/providers/fallback.ts" (INV-003)

### S4: On a proposal the tester may change code only by stubs
Given "PROP-205" is in its "tester" stage and "spec/modules/conversation/contracts.md" is uncommitted besides its tests
When a done report is checked through pipeline.CheckReport
Then a problem is "the tester changes test files only, and code only to add stubs marked SPEC-STUB; revert spec/modules/conversation/contracts.md" (INV-003)

### S5: On a proposal or a bug the implementer lists the tests it changes
Given "PROP-201" is in its "implementer" stage and "src/providers/config.ts", "tests/PRV-001.test.ts" and the deleted "tests/old.test.ts" are uncommitted
When a done report whose pipeline.Report.testEdits names only "tests/PRV-001.test.ts" is checked through pipeline.CheckReport
Then the only problem is "test files changed but not listed under testEdits: tests/old.test.ts; list each as { path, scenario }, or revert it" (R1, INV-003)
And a bug's implementer gets the same problem (R1)
And so does a merge stage on either for a test file that did not conflict, with "{ path, scenario, reason }" in the text (R1, PIP-060/R2)
But once a review of that merge has asked for changes, the text for the merge stage that runs again holds "{ path, scenario }" (R1, PIP-060/R10)

### S6: On a task the implementer may move tests with the code
Given "TASK-101" is in its "implementer" stage, "src/providers/select.ts" and "tests/PRV-001.test.ts" are uncommitted and every test passes
When a done report is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R1)

### S7: The reviewer changes nothing
Given "TASK-101" is in its "reviewer" stage and "src/a.ts" is uncommitted
When a done report with verdict "approve" is checked through pipeline.CheckReport
Then the only problem is "the reviewer edits no files; revert src/a.ts" (INV-003)

### S8: A task changes no spec file in any stage
Given the task "TASK-101" is in a "spec-writer" stage and "spec/modules/providers/contracts.md" is uncommitted
When a done report is checked through pipeline.CheckReport
Then the problems are "a task changes no spec file in any stage; revert spec/modules/providers/contracts.md" and "only proposals change the spec; TASK-101 is a task" (R2)

### S9: Only a proposal has a spec stage
Given the bug "BUG-301" is in a "spec-writer" stage with no uncommitted change
When a done report with a complete checklist is checked through pipeline.CheckReport
Then the only problem is "only proposals change the spec; BUG-301 is a bug" (R2)

### S10: Protected files never change
Given the config's `protectedGlobs` is ["tests/SET-002.test.ts"], and "PROP-205" is in its "implementer" stage with "src/conversation/copy.ts" and "tests/SET-002.test.ts" uncommitted
When a done report with no pipeline.Report.testEdits is checked through pipeline.CheckReport
Then the problems are, in order, "test files changed but not listed under testEdits: tests/SET-002.test.ts; list each as { path, scenario }, or revert it" and "protected files may not change: revert tests/SET-002.test.ts" (INV-003)
And with the file listed, only the second remains (INV-003)

### S11: Ticket files are not the role's changes
Given "TASK-101" is in its "reviewer" stage and only "tickets/TASK-101.md" is uncommitted
When a done report with verdict "approve" is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R3)

### S12: An invalid stage blocks the ticket and is not committed
Given "TASK-101" is in its "implementer" stage and "tests/SET-002.test.ts", a protected file, was overwritten
When the stage is recorded through pipeline.AdvanceTicket
Then it fails with pipeline.InvalidReport, the exit code is 1 and HEAD is unchanged
And the last tickets.Question.text on "TASK-101" holds "invalid report: " and "protected files may not change" (INV-003)

### S13: What the worktree's setup made is no role's change
Given "spec worktree add PROP-205" ran format.Config.worktreeSetup "ln -s \"$SPEC_MAIN_ROOT/node_modules\" vendor-modules", which git does not ignore, so "vendor-modules" is recorded in "spec/setup/PROP-205.txt" in the repository's git directory
And "PROP-205" is in its "spec-writer" stage in that worktree, with "vendor-modules" its only untracked path
When a done report is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R4, INV-003)
But a file the stage itself adds outside the spec, such as "notes.txt", is still refused with "the spec-writer changes spec files only; revert notes.txt"

### S14: A build stage changes tests and code, and nothing else
Given the config's `protectedGlobs` is ["tests/SET-002.test.ts"], "PROP-215" is in a build stage (PIP-021/R9), and "src/providers/config.ts" and "tests/PRV-001.test.ts" are uncommitted
When a done report is checked through pipeline.CheckReport
Then no problem names either file (R1, INV-003)
But with "spec/config.json" and "tests/SET-002.test.ts" uncommitted too, the problems about paths are, in order, "the implementer never changes spec files; revert spec/config.json" and "protected files may not change: revert tests/SET-002.test.ts" (INV-003)
And once "PROP-215" has left the build lane, its implementer's unlisted change to "tests/PRV-001.test.ts" is refused as in S5 (R1, INV-003)

### S15: Additional spec paths take precedence over test and code globs
Given format.Config.specGlobs names `models/**/*.invariants.ts` and `models/known-gaps.json`, format.Config.testGlobs names `models/**` and format.Config.codeGlobs includes `models/**`
When a proposal's done report is checked through pipeline.CheckReport
Then only the spec-writer may change "models/pipeline/order.invariants.ts" or "models/known-gaps.json" (R5)
And the tester may change "models/pipeline/order.explore.ts", which is refused for the spec-writer and, when unlisted, for the implementer on that proposal (R1, R5)

### S16: A spec root or a tickets folder at the project root has no prefix
Given the spec root and the tickets folder are the project root itself, so each has an empty prefix, and format.Config.specGlobs is empty
When a done spec-writer report for a proposal with "modules/x.md" and "tickets/PROP-201.md" uncommitted, and a done reviewer report with "tickets/PROP-201.md" uncommitted, are checked through pipeline.CheckReport
Then the spec-writer's only problem is "the spec-writer changes spec files only; revert modules/x.md, tickets/PROP-201.md", and the reviewer's is "the reviewer edits no files; revert tickets/PROP-201.md" (R6)
And with specGlobs ["modules/**", "tickets/**"] the spec-writer's report gives no path problem (R5, R6)

### S17: The implementer may change files that are neither code, tests nor spec
Given "TASK-101" is in its "implementer" stage and "src/a.ts", "docs/readme.md" and "Makefile" are uncommitted, and none is a spec file, a protected file or under `testGlobs`
When a done report is checked through pipeline.CheckReport
Then no problem names any of the three files (R7)
But "docs/readme.md" listed in `protectedGlobs`, or `specGlobs`, is refused as S10 and R5 say (R5, R7)
And a spec file is refused as in S1, but not in the fix stage of PIP-061/S1 or for the given text of PIP-072/S1 (R5, R7, PIP-061/R1, PIP-072/R2)

### S18: Stale generated files are refused before any stage command
Given an implementer changes code and format.Config.generated.command updates, creates or removes generated files
When check-report or ticket advance checks a valid done report
Then the generated files return to their state before the command, the index is unchanged, and the refusal names the stale paths and gives the exact rebuild command (R8)
And neither the test command nor any check command starts until the generator finds the outputs current (R8)
And after the role runs the rebuild and submits again, advance checks and commits the regenerated files with the code (R8, PIP-008/R6)

### S19: A failed generator or a change to an intent file cannot pass
Given the stage of S18
When its generated command fails or would alter a file under format.Config.specGlobs even though it also matches a generated glob
Then the stage is refused and names the exact command and the failure or disallowed path (R5, R8)
And the changed generated files return to their state before the command and no test command or check command starts (R8)

### S20: A stage that changes only tests does not run the generator
Given an implementer of a task changes only a test file and format.Config.generated.command is set
When check-report checks a valid done report
Then it runs the stage's required checks without starting the generator (R8)

### S21: The base branch decides who may edit model files
Given the configured base's format.Config.testGlobs includes "models/**" and format.Config.specGlobs includes "models/**/*.invariants.ts"
And a proposal's branch already contains a config edit that moves "models/workspace/turns.qnt" to format.Config.specGlobs, "models/run.ts" to format.Config.codeGlobs and leaves "models/workspace/turns.gate.json" under format.Config.testGlobs
When otherwise valid reports are checked through pipeline.CheckReport or pipeline.AdvanceTicket for separate stage changes to those files
Then before the config edit reaches the base branch, the spec-writer's Quint edit and the implementer's runner edit are refused, each naming the edited path (R1, R9)
And after the base branch contains the new policy, the spec-writer's Quint edit and the implementer's runner edit are accepted, even when the ticket checkout still has the old globs (R5, R9)
And under the new base policy a tester can edit the gate manifest, but changing the Quint file or changing an ordinary line of the runner without a stub is refused and names the edited path (R5, R9, PIP-006/R6)
And under the new base policy an implementer's unlisted edit to the gate manifest on a full-lane proposal is refused and names the manifest (R1, R9)
And for an otherwise valid tester report with a check-command failure naming only the runner, the old base policy refuses the report and names the failed command and the runner, and the new base policy accepts the report (R9, PIP-006/R7)

### S22: A stage cannot use its own path policy when the base policy is unavailable
Given an otherwise valid Git-backed stage with an uncommitted path to classify and a valid config in its checkout
When pipeline.CheckReport or pipeline.AdvanceTicket checks the stage and the configured base or its committed path policy cannot be read or is invalid
Then the check reports that it could not establish the stage's path policy from the base, and pipeline.ReportCheck.ok is false (R9)
And pipeline.AdvanceTicket returns pipeline.CheckCouldNotRun and keeps the stage running without using a report attempt (R9, PIP-022/R1)

### S24: A machinery task changes the paths it names, and nothing else
Given "TASK-900" is in its "implementer" stage, its ticket file on the base branch has tickets.Ticket.touches ["spec/config.json", ".spec/bin"], and "spec/config.json" and ".spec/bin/spec.cjs" are uncommitted
When a done report is checked through pipeline.CheckReport
Then no problem names either file (R2, R10, INV-003)
But with "AGENTS.md", "spec/roles/tester.md", "src/a.ts" and "tests/a.test.ts" uncommitted too, the only problem about paths is "TASK-900 changes only the machinery it names (spec/config.json, .spec/bin); revert AGENTS.md, spec/roles/tester.md, src/a.ts, tests/a.test.ts" (R10, INV-003)
And that problem is the same when the ticket file on "ticket/TASK-900" was edited to name those four paths too (R10)
And with the base's `protectedGlobs` ["spec/config.json"], a problem is "protected files may not change: revert spec/config.json" (R10, INV-003)
And when only the ticket file on "ticket/TASK-900" names machinery and the one on the base branch names "PRV-001", a problem is "the implementer never changes spec files; revert spec/config.json" (R2, R10)

## Rules
- R8: After the pure checks pass, a stage with changes under codeGlobs that are neither test, spec nor generated paths must run format.Config.generated.command in the project root when configured. Run it before the test and check commands, including for an eligible implementer hand-off before its check commands (PIP-008/R13). Compare the tracked and unignored tree before and after the command. Restore any changed generated paths without changing the stage's index. If the outputs differ or the command fails, refuse and give the exact command so the role can rebuild and submit again. A command that touches an undeclared, spec-owned or protected path is refused and names the path. Only generated paths are restored; other edits are left for the role to inspect. This check grants no permission to edit files under R1 to R7.
- R7: The implementer's path rules refuse a spec file (R2, R5) except in a fix stage that PIP-061/R1 lets change the spec and for a text PIP-072/R2 lets it write, a file under `testGlobs` where R1 holds, and a protected file (INV-003); no other path is refused, so a file that is neither code, test nor spec is the implementer's to change, whatever its name. Code is not a category the check enforces: `codeGlobs` limits the tester's stubs (PIP-006/R6), not the implementer.
- R6: A spec root or a tickets folder with an empty prefix, the project root itself, holds no path by position: a path is under a folder only when the folder is named. Nothing is then left out of the path rules as a ticket file (R3), and only the paths `specGlobs` names are spec files (R5).
- R1: On a ticket whose pipeline has a tester stage (proposal, bug), the implementer's report lists each file under `testGlobs` it changes, adds or removes, with a scenario that file checks, in pipeline.Report.testEdits (PIP-061/R3); an unlisted one is refused. A build stage (PIP-021/R9), which writes the tests, and a task need no list. Elsewhere a merge stage lists only the test files that did not conflict, each with a pipeline.TestEdit.reason (PIP-060/R2) unless it answers a review of its merge (PIP-060/R10).
- R2: Only a proposal's stages change spec files, except the machinery a task names (R10): a spec-writer stage on a bug or a task is refused, and so is any spec change on a task by any role but the implementer, whose own rule already refuses it.
- R3: Files under the tickets folder are left out of every path rule.
- R4: The untracked paths recorded when the ticket's worktree was set up (WSP-001) are left out of every path rule, and out of the stubs the implementer must replace; a ticket with no record leaves nothing out.
- R5: format.Config.specGlobs adds governed paths to the spec root's ownership. A matching path counts as spec even if a test or code glob also matches it. Only a proposal's spec-writer, a fix stage under PIP-061/R1, or a stage that writes a given text under PIP-072/R2, may edit it, subject to protected paths (R2, INV-003). Treat it as spec on the build proof tree (PIP-024). The spec review sees it (PIP-012/R11).
- R9: For changed-path permissions on a Git-backed ticket, both stage checking and stage recording use format.Config.codeGlobs, format.Config.testGlobs, format.Config.specGlobs and format.Config.protectedGlobs from the same committed base tip resolved for the check as in PIP-043/R2. Use that policy for a blocked implementer's hand-off and when classifying a path named by a failing tester check command (PIP-006/R7). A ticket's config edits take effect for these checks when they reach the configured base branch. If the required policy cannot be established, the check follows S22 and PIP-022/R1. Match the Git paths as in PIP-016/R3.
- R10: On a task whose touches name machinery (TKT-001/R15), the implementer changes only the paths those entries cover, in place of R1, R2, R5 and R7. Protected files stay refused, and R3 and R4 still apply. Whether a ticket names machinery, and which, is read from its file at the base tip of R9, so nothing a stage writes on the ticket's branch adds or removes a path; with a command store it is read from the live ticket. A ticket with no readable file at the base tip names none.

## Out of scope
- Which code changes count as stubs (PIP-006)
- Edits refused while the stage runs: the harness's edit hook (install)
