---
id: PIP-054
title: Limit test load on this machine
module: pipeline
status: active
invariants: [INV-002, INV-015, INV-016]
retired: [S6, S7]
---

## Intent

The operator can limit test pressure from this project's worktrees with one ignored settings file in the primary checkout.

## Behaviour

### S1: A scoped run and a stage share the same local cap
Given the primary checkout's format.LocalConfig sets format.LocalConfig.maxTestRuns to 1 and format.LocalConfig.maxWorkers to 2, the applicable project configs allow two turns, and a scoped `spec test --format json` through pipeline.RunTests holds its turn in one worktree
And a second worktree's local copy says 3 turns and 6 workers
When a selected stage check through pipeline.CheckReport reaches its test gate in the second worktree, addressed by an absolute, relative or symlinked spec-root path
Then the second run waits for the scoped run and holds no turn of its own until that run exits. Its pipeline.TestRunTurn request carries a limit of 1, and the scoped run's held record keeps the shape that older pins can read (R1, R2, R5, PIP-009/R3)
And both test commands receive pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS and VITEST_MAX_WORKERS equal to "2", even if the caller's environment held "6", and each timing line contains `maxTestRuns=1 maxWorkers=2` (R2, R4, INV-016)
And if the request or turn state is unusable and there is no valid parent turn, the run prints the applicable "waiting for access" notice, starts no test command and produces no test result while waiting, and takes its turn when access returns and capacity allows (R2, PIP-009/R4, PIP-039/R1)

### S2: The local load threshold waits before the required stage command
Given the committed stage base selects a test command and omits format.Config.testLoad, while the ticket commits a different command and a load policy with no wait
And format.LocalConfig.testLoad in the primary checkout sets a 1-minute threshold which the machine exceeds, and format.LocalConfig.maxWorkers is 2
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid report needing fresh tests, with a turn available
Then the check holds the turn without launching a test command while the machine exceeds the local threshold and time remains, and starts the command if load reaches the threshold exactly (R1, R2, PIP-009/R6)
And the base-selected command then runs on the applicable tree, receives worker limit 2 and prints the local threshold on its timing line (R2, R4, PIP-046/R2)
And the worker limit also reaches the unfiltered and proof commands when required, and each failure rerun and timeout retry that starts (R2, PIP-026/R1, PIP-032/R2, PIP-034/R2)
And when a built-in finish hook checks the same report above the threshold, it starts as soon as the local turn limit allows and passes the worker limit of 2 (R2, PIP-034/R3)

### S3: Merge waits for local load before the lock and still needs a turn
Given the committed base allows two test turns and has no test-load thresholds, the candidate changes those settings, and the primary checkout's format.LocalConfig sets one turn, two workers and a threshold below the current load
And an independent stage test command holds the one turn, and the project's Vitest runner has at least three runnable test files and would otherwise permit more than two workers
When workspace.Merge for a done ticket reaches its load wait
Then it holds neither the merge lock nor a test turn during the wait and its full test command has not started (R2, WSP-011/R8)
And after load falls below the threshold it still waits for the stage to release the turn, then runs the full base-configured command on the candidate with a worker limit of 2 (R1, R2, WSP-011/R2)
And the first invocation's stderr timing line reports one turn, two workers and the local threshold, and a gate rerun receives the same worker limit and starts when it has a turn even if load has risen again (R2, R4, WSP-011/R8)
And the project's full and selected Vitest commands run with at most two workers at once, without a change to their command text (R2)
And in a separate run where the base permits only one turn, the candidate and the local file permit two, and a stage holds the one turn, merge still waits for the holder and reports one turn (R2, R4, WSP-011/R2)

### S4: The machine settings cannot raise an explicit project turn limit
Given the applicable project config allows one turn and sets format.Config.testLoad with both thresholds, and format.LocalConfig.maxTestRuns is 3 and format.LocalConfig.testLoad sets only a 1-minute threshold
And the current load is below the local threshold
When pipeline.RunTests is invoked with that policy, and a second run arrives while the first command is still running
Then the second run waits for the first to give back its turn and the timing lines report one turn, the local 1-minute threshold and the 5-minute threshold off (R1, R2, R4)
And if instead the project omits its turn limit while the local file permits two, two runs can hold turns together, but a third waits (R2)
And with the local keys absent the applicable project policy supplies the turn and load settings, the command receives no worker limit from spec, and the timing line keeps its existing form; with neither config providing a turn limit, a second run waits for the first (R2, R4)
And setting only the local load object to empty makes a fresh invocation start without a load wait even above the shared thresholds, with `maxTestRuns=1 maxWorkers=off testLoad=off/off` on its timing line (R2, R4)

### S5: Invalid machine policy gives no test results
Given the primary checkout's format.LocalConfig is unreadable or independently contains a misspelled key, an unknown load member, an invalid value for a machine setting, or malformed JSON
When the operator runs lint.Lint, or invokes pipeline.RunTests, pipeline.CheckReport, pipeline.AdvanceTicket or workspace.Merge in an otherwise valid case requiring test evidence
Then lint reports an L001 error that names the local file and the offending key when identifiable (R3)
And a test-consuming command gives that diagnostic before a load wait, admission or use of a kept test result, and starts no test command (R3, INV-016)
And standalone test and gaps exit 1 without a test result, check-report exits 1, and advance gives pipeline.CheckCouldNotRun with the stage still running and no report refusal counted (R3, INV-015)
And a merge headed for a test gate exits 2 before requesting the merge lock, prints the same diagnostic as the test commands as its first stderr line, and leaves the base and ticket unchanged (R3, INV-002)

### S8: Local config edits retain machine settings and validate the whole file
Given the primary checkout's format.LocalConfig sets format.LocalConfig.maxTestRuns, format.LocalConfig.maxWorkers and format.LocalConfig.testLoad
When the operator runs `spec config set delegation.claude-code.reviewer opus --local` through cli.ConfigSet in that checkout
Then the file sets the reviewer model and retains the three machine settings with their original values (R3, CLI-008/R5)
But when the file has an unknown key, the same command exits 2 with the same diagnostic as the test commands and leaves the file unchanged (R3, CLI-008/R4, INS-016/R23)

### S9: Primary local config errors do not hide a report refusal
Given the forbidden path change and report of PIP-022/S10, and the ticket worktree's local config is valid but the primary checkout's format.LocalConfig.maxWorkers is invalid
When "spec ticket advance" through pipeline.AdvanceTicket starts from either checkout with that report
Then the refusal is counted and names both the path change and the primary checkout's local config error, without starting a project command (R1, R3, PIP-022/R1)

## Rules

- R1: Read machine test settings only from the ignored format.LocalConfig at the corresponding spec path in the repository's primary checkout, regardless of which worktree supplied the checked tree or the command's starting path. Outside Git use the tested project's local spec file. Read the local settings once per CLI invocation and use that snapshot for all its test commands and admission requests. Ignore copies in ticket, proof and merge worktrees. Stage and merge still use their applicable committed base for the test command, selection, time limits, retries, reruns, reuse and what counts as passing (PIP-046/R2, WSP-011/R2, INV-016). A local file cannot override those settings.
- R2: The effective turn limit is the smaller of format.LocalConfig.maxTestRuns and the applicable format.Config.maxTestRuns when both are set, the one set when just one is present, and 1 when neither is set. Projects that require serial runs set the shared limit to 1 explicitly. Use the effective limit for every PIP-009/R3 entry point. With a local turn limit set, a run that needs a turn waits for access under PIP-009/R4 and PIP-039/R1 if it cannot read or write the required turn or request state. A valid nested run uses its parent's turn. The local format.LocalConfig.testLoad replaces the applicable format.Config.testLoad as a whole when present. An empty object disables the wait, and omitting the key retains the shared policy. Wait in the phases and with the exceptions in PIP-009/R6 and WSP-011/R8. For each fresh invocation set the command's SPEC_TEST_MAX_WORKERS and VITEST_MAX_WORKERS to the decimal local format.LocalConfig.maxWorkers when set, overriding inherited values. Spec's Vitest 4 and later commands enforce the latter. Other test commands must honor the former or propagate it to their runner's worker limit. With the local worker limit omitted, leave the command's worker settings alone. No part of the machine policy is interpolated into shell command text or changes the tests required.
- R3: A missing local file supplies no settings. A present file must be a readable JSON object with only the supported keys of FMT-015/R3 and format.LocalConfig. Its load settings follow FMT-002/R17. The local count limits and the shared turn limit use the same bound: a whole number of 1 or more. A problem with the local file or a key gives an L001 error on the local path. Identify the offending key or member when available. Before waiting for load or a turn, starting the test command or using kept test evidence, a test-consuming command stops with that diagnostic. Standalone test and gaps exit 1 without a test result. Check-report exits 1. Advance gives the uncounted could-not-run outcome if the local diagnostic is the only problem. An independently refusing problem takes precedence and is counted, with both problems reported (PIP-022/R1). A merge headed for a test gate exits 2 before requesting the merge lock, prints the same diagnostic as the test commands on the first stderr line, and leaves the base and ticket unchanged. Merges that run no tests because the ticket is already merged or no test command is configured (WSP-011/S24) skip reading the machine policy and follow the ordinary cleanup or refusal. A `spec config set --local` write keeps the keys it does not set. An unknown key in the resulting file makes the write fail with the same diagnostic (CLI-008/R5, INS-016/R23).
- R4: When any of the three local test settings is present, append `; maxTestRuns=<runs> maxWorkers=<workers> testLoad=<max1m>/<max5m>` to the PIP-034/R3 stderr timing line of each fresh invocation, including a failed start. Report the effective turn limit, the worker cap passed by spec and the effective load thresholds. Use `off` for an unset worker cap or threshold. At merge, report the load thresholds of the pre-lock policy (WSP-011/R8).
- R5: Held test-turn records and waiting requests keep their existing shapes (pipeline.TestRunTurn). The request's existing limit is the effective value from R2. A pin that recognizes the existing record format but predates machine policy ignores the local test keys and continues counting compatible held records using its own applicable limit. Sync older pins before relying on the machine limits.

## Out of scope

- Temporary-directory placement, direct calls to runners outside spec, and the number of scenario IDs accepted by one `spec test` call.
