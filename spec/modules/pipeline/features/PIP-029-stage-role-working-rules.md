---
id: PIP-029
title: Give stage roles the repository's working rules
module: pipeline
status: active
---
## Intent
The shipped prompts give stages the rules they need to work in a ticket worktree and report without avoidable refusals. Projects receive the shipped text when they update their prompts (INS-005/S4); their local additions are kept (INS-005/S19).

## Behaviour
### S1: Check changed files before reporting
Given the project's tester and implementer prompts are this version's, and the project has format.Config.checkCommands
When `spec next` prepares a task for each role
Then each prompt tells the role to run the applicable commands in format.Config.checkCommands in `spec/config.json`, such as lint and typecheck, before reporting and check the files it changed, because the stage check runs those commands (PIP-006/R7, PIP-036/R4)
And the tester prompt describes when it can list verified failures in pipeline.Report.expectedModelFailures (PIP-036/R6)

### S2: Changed lists units, not file paths
Given the project's tester and implementer prompts are this version's
When `spec next` prepares a task for each role
Then each prompt tells the role to put only unit IDs such as feature, scenario or contract IDs in its report's `changed` list, never file paths (PIP-004/R3)

### S3: Mutations cover scenarios the tester did not change
Given the project's tester prompt is this version's
When `spec next` prepares the tester's task
Then the prompt tells the tester to name a mutation for each scenario the proposal adds or changes, including scenarios under the ticket's `changed` that another role changed and the tester did not touch, or each scenario the bug violates
And it keeps the earlier-round exception and the requirement to name a mutation when the tester changes a test in this round (PIP-019/R1, PIP-019/R4)

### S4: Separate shared test restructuring from the bug fix
Given the project's tester prompt is this version's, a bug ticket needs a fix to a test file, and other tickets also edit that file
When `spec next` prepares the tester's task
Then the prompt tells the tester not to restructure the shared file, such as by moving a harness or renaming shared helpers, as part of the bug ticket, but to have the restructuring done as a separate task and merged first

### S5: Leave the regression failing after a hand-off
Given the project's tester prompt is this version's and the tester's brief includes an implementer's test blockers after a hand-off
When `spec next` prepares the tester's task
Then the prompt tells the tester that if the cited tests agree with the spec and the code is wrong, to leave those tests failing, put the affected scenario IDs in the report's `changed` list and name them in its `summary`, use `result: done`, and never bend a test to the code
And it says a blocked report would stop the ticket for a person, while recording a valid done report with failing tests sets `passed: false` and sends the ticket to the implementer without using another hand-off or a report-refusal attempt (PIP-008/R2, PIP-008/R14, PIP-001/R8, PIP-018/R3)
And it says the implementer can hand off up to the configured limit (default four), after which a tests-only block asks a person (PIP-008/R13, PIP-008/R15)
And it tells the tester not to use `spec ticket answer <ticket> <question> <answer> --back implementer` for the regression: the hand-off is not a finished implementer stage, and going back is refused without a finished one (TKT-006/R4)

### S6: Write only the spec delta the ticket needs
Given the project's spec-writer prompt is this version's
When `spec next` prepares the spec-writer's task
Then the prompt tells the spec-writer to write the smallest delta that satisfies the ticket, adding no invariant, state, field or message unless a needed scenario cannot be written without it
And it tells the spec-writer to put added or changed scenarios that document existing behaviour under `documents` as provisional claims (PIP-006/R11, PIP-033/R1) and units new on the branch under `changed` (PIP-008/R3)

### S7: Keep skill and tool references inside the repository
Given a project has updated its stage prompts to this version's with `spec init <repo> --update-roles --yes` (INS-005/S4)
When `spec next` prepares a task for each stage role
Then the shared rules in every role's prompt tell it to name only skills and tools the repository ships and never to read the operator's home, including `~/.claude`, `~/.codex` and `~/.astro`, or plugins outside the repository

### S8: Leave linked dependencies alone
Given the project's tester and implementer prompts are this version's
When `spec next` prepares a task for each role
Then each prompt tells the role never to run package managers, including `npm ci` or `npm install`, in a ticket worktree whose dependencies are linked from the main checkout

### S9: Block when an ambiguous scenario prevents judging a hand-off
Given the project's tester prompt is this version's
When `spec next` prepares a tester task after a hand-off, and an ambiguous scenario leaves the tester unable to tell whether the test or the code is right
Then the prompt tells the tester to report `result: blocked` with a blocker citing the ambiguous scenario, so a person decides (PIP-008/R2)

### S10: Block when a bug's test requires restructuring a shared test file
Given the project's tester prompt is this version's and a bug ticket needs a fix to a test file that other tickets also edit
And the tester cannot write the bug's test without the restructuring that S4 forbids
When `spec next` prepares the bug's tester task, including on the first run before any hand-off
Then the prompt tells the tester to report `result: blocked` and name the file in the blocker text rather than restructure it, so a person decides (PIP-008/R2)

### S11: The tester prompt explains how to document a scenario that already passes
Given the project's tester prompt is this version's
When `spec next` prepares a tester task
Then the prompt says that a done tester on a proposal with no implementer stage in its history may list added or changed scenarios in `documents` when their tests pass on the base code, that a changed scenario needs a test the branch added or changed, and that the CLI verifies both the spec-writer's and tester's claims in the proof run (PIP-006/R11, PIP-033/R1)
And its report form holds a "documents: []" line

### S12: Reviewer prompts send spec gaps on bugs and tasks to a proposal
Given the project's reviewer prompt is this version's
When `spec next` prepares a reviewer task for a bug or task
Then the prompt says "a bug or task cannot change spec (PIP-005/R2): mark it a Follow-up and file a proposal" and tells the reviewer not to set pipeline.ReviewFinding.spec true on a bug or task (PIP-004/R13)
And for a proposal the prompt still tells the reviewer to mark a spec gap `spec: true` on a verdict of changes (PIP-004/R6, PIP-001/R5)

### S13: Repository lint catches a stale spec-writer prompt
Given this repository's installed spec-writer prompt in `spec/roles/spec-writer.md` differs from the shipped `roles/spec-writer.md` prompt with its shared rules expanded
When `npm run lint` runs in this repository
Then it fails and names the differing prompt (R1)
But an identical installed copy passes this check even when `spec/roles/spec-writer.local.md` adds instructions or another installed prompt differs from its shipped prompt (R1)

## Rules
- R1: In this repository, `spec/roles/spec-writer.md` is the installed copy of `roles/spec-writer.md` with the shared rules expanded. Repository lint keeps this pair equal; it compares neither local additions nor other installed prompts.

## Out of scope
- Which checks a stage runs and which work gets recorded: PIP-006, PIP-008, PIP-026, PIP-036
- How delegated tasks are assembled: PIP-017
