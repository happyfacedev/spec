---
id: PIP-046
title: Check stages with the base revision's config
module: pipeline
status: active
retired: [S2, S4, R4]
invariants: [INV-002, INV-003, INV-015, INV-016, INV-023, INV-028, INV-031]
writes: [pipeline.StageRecord.routingBase, pipeline.StageStartRecord.routingBase]
---

## Intent

The base branch decides what a ticket has to pass. The stage still checks the ticket's work and compares it against its common ancestor with the base. Both report entry points use the same policy.

## Behaviour

### S1: A ticket cannot redirect its stage comparison
Given the project's configured base is "release" when the CLI starts the first stage
And the ticket inherits or commits a config before or after that start that sets format.Config.baseBranch to "side", a branch pointed at the ticket's HEAD
And relative to "release" the ticket added a scenario and an unremoved "SPEC-STUB" in a code path, and the runner's passing report omits the added scenario
When a done implementer report is checked through pipeline.CheckReport or pipeline.AdvanceTicket from the ticket worktree or the primary checkout
Then the added stub is reported and the stage is refused (R1, PIP-006/R6)
And the stage-start record's pipeline.StageStartRecord.routingBase and the first history entry's pipeline.StageRecord.routingBase are both still "release" (R1)
And with the stub removed the stage still refuses for missing coverage of the added scenario (R1, PIP-023/R1)
And both outcomes also hold for a legacy stage with no authoritative record, when the primary checkout's committed config sets "release" and the ticket's history names "side" (R1)

### S3: Stage policy is fixed for one invocation
Given a valid done implementer report needs a full run, and the base has a passing full test command and no risk match for the ticket's sole code change
When pipeline.CheckReport resolves the base and the ref then moves, before the test invocation, to a commit that changes format.Config.testCommand and adds a matching format.Config.reviewRiskGlobs entry
Then that check starts only the original full test command and keeps its finished run (R1, R2, PIP-008/R12)
And advance on the same stage tree with the first check's finished run kept runs the newly configured command and requires review if the stage passes (R1, PIP-008/R12, PIP-043/R2, INV-031)
But in a separate run where the base moves only by an unrelated commit, the merge base and all other reuse inputs stay equal and advance reuses the finished run (PIP-008/R12)

### S5: Ticket edits cannot change the run inputs or widen cache reuse
Given the base policy uses format.Config.checkCache "strict", format.Config.maxTestRuns 1 and a nonzero load wait in format.Config.testLoad
And the ticket copy changes those values to "tickets-excluded", 2 and a zero load wait
When a done report is checked while another invocation holds the one test turn, and the machine remains above the base load threshold until after the turn is free
Then the stage waits for the turn and, on a direct check, applies the base load wait before starting the command (R2, INV-016, PIP-009/R6)
And when only a ticket file changes after the stage keeps a finished run, the next advance runs the required test command again under the strict policy (R2, PIP-008/R12, PIP-037/R2)

### S6: A base that cannot be resolved gives no stage evidence
Given a running ticket has a recorded base branch that is now missing, and its own valid config points at another branch with a working test command
When a done report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the configuration problem names the missing base, no project command starts and advance leaves the stage running without counting a refusal (R3, PIP-005/S22, INV-015)
And a legacy stage with no authoritative record also has that outcome if the primary checkout is detached, is on a ticket branch, or lacks readable valid committed config, even when both the ticket's history copy and an origin default name a usable branch (R1, R3)

### S7: A nested project reads its own committed base policy
Given the spec root is "apps/example/spec", its project root is "apps/example", and the same repository has a different config at "spec/config.json"
And the fork and ticket have one full test command for the nested project, while the base tip now gives that project a different full command
When a valid done report that requires an unfiltered run is checked from a relative, absolute or symlinked path to the nested spec root
Then the only test command used is the nested project's committed base command, run in the nested project on the ticket tree (R1, R2)

### S8: A config edit cannot remove a required generated-files check
Given the base revision configures a generated-files command, its declared output and a code path changed by the stage
And the ticket's committed config removes that command and the generated glob
When a structurally valid done implementer report is checked and the base command rewrites the stale generated output
Then the check restores the working and staged copies of the output, refuses with the base command named in the problem, and starts no check or test command (R2, PIP-005/R8, INV-028)

### S9: A tester's stub must be in code classified by the base
Given the base classifies "governed/contract.txt" under format.Config.specGlobs, "app/handler.ts" under format.Config.codeGlobs and "governed/**" under format.Config.testGlobs
And the ticket's committed config removes both the spec and code globs
When either report entry point checks a proposal's done tester report with an otherwise valid added "SPEC-STUB" hunk in "app/handler.ts" and a change to "governed/contract.txt"
Then the path problems name "governed/contract.txt" as a spec file and contain no problem for "app/handler.ts" (R2, PIP-005/R5, PIP-005/R9, PIP-006/R6, INV-003)
And if the hunk instead adds an ordinary nonblank line, the check also names "app/handler.ts" for its missing stub (R2, PIP-006/R6)

### S10: A branch cannot raise the stage's lint budget
Given an otherwise clean spec has a 110-line feature, the committed base sets format.Config.budgets "size.feature" to 100 and the ticket's valid config raises it to 200
When the built-in lint step checks a done spec-writer report through pipeline.CheckReport or pipeline.AdvanceTicket
Then the stage is refused with an L011 error naming the 110-line feature and its 100-line budget (R2, LNT-015/R2, LNT-015/R3, PIP-030/R1)
And standalone `spec lint` on the same ticket tree has no L011 finding for that feature (LNT-015/R2, LNT-015/R3)

### S11: Selection uses the commands and file globs at the base tip
Given a task's config is unchanged from its merge base and sets format.Config.stageTestCommand to an old changed-path command, omitting format.Config.scenarioTestCommand
And the base tip has a different changed-path command and adds format.Config.scenarioTestCommand and format.Config.alwaysRunTestGlobs matching only "tests/smoke.test.ts"
And the task changes a source file outside the base's full-suite globs
And an eligible full report retained before the merge base, when scenario selection was enabled, maps the task's in-scope scenario to "tests/scope.test.ts"; the two selected files together take less than half the report's file time
And either selected command gives a finished passing result with the in-scope scenario executed
When an otherwise valid done implementer report is checked
Then the only test command is the base tip's scenario command, with "tests/scope.test.ts" and "tests/smoke.test.ts" in project-relative order (R2, PIP-041/R1, PIP-041/R3, PIP-041/R4)
And in a separate check where the base tip omits the scenario command and leaves the new changed-path command set, the only test command is that changed-path command, which receives the task's changed source path (R2, PIP-026/R1, PIP-026/R2)

### S12: A config edit takes effect after publication
Given an otherwise valid ticket changes format.Config.testCommand from command A to command B and has a usable scenario selection aside from that config edit
When its done implementer report is checked, it passes review and its merge succeeds
Then the stage runs the unfiltered command A on the ticket tree (R2, PIP-041/R5)
And the merge runs the full command A on the candidate containing the committed config with command B (INV-002, WSP-011/R2)
And a later stage governed by that published base which requires a full run uses command B (R1, R2, PIP-026/R1)

### S13: Editing the history copy cannot redirect a check
Given a ticket's first stage started with "release" as its base and its first recorded stage copied that value into history
And the branch commits an edit to the history copy naming "side", a usable branch with a different test command
When either report entry point checks an otherwise valid later stage
Then the problem identifies the authoritative value "release" and the history value "side", no project command starts and advance leaves the stage running without counting an attempt (R1, R3, PIP-005/S22, INV-015)
And removing the history value gives the same outcome, identifying the history value as missing (R1, R3)

## Rules

- R1: At first stage admission the CLI writes the project's configured base ref used for admission to pipeline.StageStartRecord.routingBase and preserves it across recording and later starts. When it records that stage it copies the value to pipeline.StageRecord.routingBase. Checks use the stage-start record as authority. After the CLI has recorded the first stage, a missing or different history copy makes the policy unavailable and the problem gives both values, marking an absent value as missing. For a legacy ticket without an authoritative value, ignore the history copy and use format.Config.baseBranch from the primary checkout's committed config on a non-ticket branch. A detached primary checkout, a branch under "ticket/", or an unreadable or invalid committed config there makes that legacy policy unavailable. The configured base must be outside "ticket/". Ticket-branch config and the origin default cannot choose the ref, including at first admission. An unreadable or malformed authoritative record makes the policy unavailable. Resolve the ref under PIP-045/R2 once per invocation. Use the resulting commit for policy and its merge base with the ticket for changes, scenario deltas, added stubs and proof code.
- R2: Read policy from the project's repository-relative config path at that commit. Role path policy follows PIP-005/R9, check commands and protocol selection follow PIP-036/R4, and risk follows PIP-043/R2. The same config supplies generated-file settings, built-in stage lint budgets, test selection (PIP-026 and PIP-041), proof setup (PIP-024), test limits (PIP-009 and PIP-034), reruns (PIP-032) and cache policy (PIP-008/R12). Run the checks on the applicable stage or proof tree. Use the same policy for check-report, finish hooks, advance and eligible hand-offs, including when invoked from the primary checkout. Keep the resolved revision through the invocation even if the ref moves.
- R3: An unavailable authoritative base or missing, unreadable or invalid committed base config gives the PIP-005/S22 could-not-run outcome under PIP-022/R1. Name the unusable source and, when known, the base ref. Start no project command and use no cached result. A hand-off cannot proceed without its required checks (PIP-008/R13). If the pin cannot read the base config's version or keys, tell the driver to sync the ticket to update its pin. Omitted optional keys take defaults only from a valid config. With a valid base config, a missing or invalid config on the checked tree still gives a counted lint refusal for that tree (PIP-022/S4). Stop before starting project commands in that case.

## Out of scope

- Policy for standalone tests, standalone lint, non-Git checks and merge
