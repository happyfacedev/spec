---
id: PIP-046
title: Check stages with the base revision's config
module: pipeline
status: active
invariants: [INV-003, INV-016, INV-023, INV-028, INV-031]
---

## Intent

The base branch decides what a ticket has to pass. The stage still checks the ticket's work and compares it against its common ancestor with the base. Both report entry points use the same policy.

## Behaviour

### S1: A ticket cannot redirect its stage comparison
Given the project's configured base is "release", and the ticket inherited or already committed a config that sets format.Config.baseBranch to "side", a branch pointed at the ticket's HEAD
And relative to "release" the ticket added a scenario and an unremoved "SPEC-STUB" in a code path, and the runner's passing report omits the added scenario
When a done implementer report is checked through pipeline.CheckReport or pipeline.AdvanceTicket from the ticket worktree or the primary checkout
Then the added stub is reported and the stage is refused (R1, PIP-006/R6)
And with the stub removed the stage still refuses for missing coverage of the added scenario (R1, PIP-023/R1)
And both outcomes also hold for a running ticket with no recorded routing base that predates this rule (R1)

### S2: The base supplies the checks and the path policy
Given the base revision lists a string check, a format.StageCheckCommand and a format.ProtocolCheckCommand whose protocolGlobs match a changed path
And it marks a changed path as protected with format.Config.protectedGlobs and uses format.Config.testGlobs to classify a test changed by an ordinary implementer
And the ticket's committed config removes those commands and globs and lists a different check
When the otherwise valid done report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the three base checks run in their configured order, the ticket's replacement does not run, and the stage is refused for both the protected path and the test path (R2, INV-003, PIP-005, PIP-037/R1)
And the all-stage and protocol entries receive the merge base with the resolved base revision as "SPEC_CHECK_BASE" (R1, PIP-006/R13, PIP-036/R4)
And when only the ticket adds a protocol entry or widens its globs to match the changed path, that change does not add a protocol run (R2)

### S3: Stage policy is fixed for one invocation
Given the resolved base has a passing full test command and no risk match for the ticket's sole code change
When the test run is in progress and the base branch moves to a commit that changes format.Config.testCommand and adds a matching format.Config.reviewRiskGlobs entry
Then this invocation uses the original revision for its check and final review decision (R1, PIP-043/R2, INV-031)
And a second invocation on the same stage tree, with that first check's finished run kept, runs the newly configured command and requires review if the stage passes (R1, R2, PIP-026/R6)

### S4: The project's source lint rejects a fallback to ticket config
Given a change to this project's stage gate uses a nullish fallback from its committed base config to the ticket worktree's config
When the developer runs `npm run lint`
Then the command fails and its diagnostic identifies the fallback and the affected source location (R4)
But when the stage gate reports unavailable base policy instead, the rule reports no finding there (R4)

### S5: Ticket edits cannot change the run inputs or widen cache reuse
Given the base policy uses format.Config.checkCache "strict", format.Config.maxTestRuns 1 and a nonzero load wait in format.Config.testLoad
And the ticket copy changes those values to "tickets-excluded", 2 and a zero load wait
When a done report is checked while another invocation holds the one test turn, and the machine remains above the base load threshold until after the turn is free
Then the stage waits for the turn and, on a direct check, applies the base load wait before starting the command (R2, INV-016, PIP-009/R6)
And when only a ticket file changes after the stage keeps a finished run, the next advance runs the required test command again under the strict policy (R2, PIP-008/R12, PIP-037/R2)

### S6: A base that cannot be resolved gives no stage evidence
Given a running ticket has a recorded base branch that is now missing, and its own valid config points at another branch with a working test command
When a done report is checked through pipeline.CheckReport or pipeline.AdvanceTicket
Then the configuration problem names the missing base, no project command starts, and no done stage is recorded (R3)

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

## Rules

- R1: For each stage check or advance, resolve the project's configured base tip once. Use the base recorded at stage admission or in ticket history when available. For a legacy stage without a recorded base, use the project's base determined independently of the ticket, from the primary checkout's committed configuration on a non-ticket branch, then the repository's non-ticket origin default branch, then "main". A ticket's format.Config.baseBranch never chooses the comparison. For changes, scenario deltas, added stubs and proof code use the merge base with the resolved tip. For policy read the committed config at the resolved tip, using the project's repository-relative config path. A base ref moving in mid-check cannot replace that invocation's revision. A new invocation resolves it again.
- R2: The committed base config supplies every setting used to decide the stage's checks, including path classification and roots, generated-files checks, lint budgets, format.Config.checkCommands and their protocol globs, coverage and selection, the full, selected and proof commands, proof-tree setup, retry policy, test time and load limits, and check and test cache policy. Run on the appropriate stage or proof tree. Validate the checked spec as usual. The base settings apply also to legacy stages and to checks through finish hooks, a hand-off, or advance from the primary checkout.
- R3: If the base revision cannot be resolved or its committed config is missing, unreadable or invalid, a stage check requiring that policy fails with a configuration problem that names the base and the config. Run no generated-files check, check command or test command and accept no cached result. For a done report follow PIP-022/R1 on advance. A blocked implementer report cannot hand off without the required checks (PIP-008/R13). Where final review also needs that policy, report its problem under PIP-043/R2. Only a valid committed config can supply defaults for omitted optional keys. If the base config is valid but the checked tree's config is missing or invalid, refuse the checked tree under its normal config validation (FMT-002/S30, PIP-022/S4).
- R4: This project's source lint flags a nullish fallback from a required committed config to the checkout's config in stage gate code.

## Out of scope

- Changing the command or configuration used by standalone tests, standalone lint or merge
