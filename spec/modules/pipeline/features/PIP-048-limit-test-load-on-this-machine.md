---
id: PIP-048
title: Limit test load on this machine
module: pipeline
status: active
invariants: [INV-002, INV-015, INV-016]
writes: [pipeline.TestRun.machinePolicy]
---

## Intent

The operator can limit test pressure from this project's worktrees with one ignored settings file in the primary checkout.

## Behaviour

### S1: A scoped run and a stage share the same local cap
Given the primary checkout's format.LocalConfig sets format.LocalConfig.maxTestRuns to 1 and format.LocalConfig.maxWorkers to 2, the applicable project configs allow two turns, and a scoped `spec test --format json` through pipeline.RunTests holds its turn in one worktree
And a second worktree's local copy says 3 turns and 6 workers
When a selected stage check through pipeline.CheckReport reaches its test gate in the second worktree, addressed by an absolute, relative or symlinked spec-root path
Then the second run waits for the scoped run and holds no turn of its own until that run exits (R1, R2, PIP-009/R3)
And both test commands receive pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS and VITEST_MAX_WORKERS equal to "2", even if the caller's environment held "6", and each timing line contains `maxTestRuns=1 maxWorkers=2` (R2, R4, INV-016)
And the scoped run's result records pipeline.TestRun.machinePolicy with pipeline.TestMachinePolicy.maxTestRuns 1 and pipeline.TestMachinePolicy.maxWorkers 2 (R4)
But when the turn state cannot be kept and no parent turn is valid, neither run may use the turnless fallback with this local cap present (R2, PIP-009/R3)

### S2: The local load threshold waits before the required stage command
Given the committed stage base selects a test command and omits format.Config.testLoad, while the ticket commits a different command and a load policy with no wait
And format.LocalConfig.testLoad in the primary checkout sets a 1-minute threshold which the machine exceeds, and format.LocalConfig.maxWorkers is 2
When pipeline.CheckReport or pipeline.AdvanceTicket checks an otherwise valid report needing fresh tests, with a turn available
Then the check holds the turn without launching a test command while the machine exceeds the local threshold and time remains, and starts the command if load reaches the threshold exactly (R1, R2, PIP-009/R6)
And the base-selected command then runs on the applicable tree, receives worker limit 2 and reports the local threshold and time spent waiting on its timing line (R2, R4, PIP-046/R2)
And the worker limit also reaches the unfiltered and proof commands when required, and each failure rerun and timeout retry that starts (R2, PIP-026/R1, PIP-032/R2, PIP-034/R2)
And when a built-in finish hook checks the same report, it keeps its load-wait exemption and still uses the local turn and worker limits (R2, PIP-034/R3)

### S3: Merge waits for local load before the lock and still needs a turn
Given the committed base allows two test turns and has no test-load thresholds, the candidate changes those settings, and the primary checkout's format.LocalConfig sets one turn, two workers and a threshold below the current load
And an independent stage test command holds the one turn, and the project's Vitest runner has at least three runnable test files and would otherwise permit more than two workers
When workspace.Merge for a done ticket reaches its load wait
Then it holds neither the merge lock nor a test turn during the wait and its full test command has not started (R2, WSP-011/R8)
And after load falls below the threshold it still waits for the stage to release the turn, then runs the full base-configured command on the candidate with a worker limit of 2 (R1, R2, WSP-011/R2)
And the first invocation's stderr timing line records one turn, two workers, the local threshold and the pre-lock load wait only; a gate rerun still receives two workers and records zero load wait (R2, R4, WSP-011/R8)
And the project's full and selected Vitest commands run with at most two workers at once, without a change to their command text (R2)
And in a separate run where the base permits only one turn, the candidate and the local file permit two, and a stage holds the one turn, merge still waits for the holder and reports one turn (R2, R4, WSP-011/R2)

### S4: The machine settings cannot raise an explicit project turn limit
Given the applicable project config allows one turn and sets format.Config.testLoad with both thresholds, and format.LocalConfig.maxTestRuns is 3 and format.LocalConfig.testLoad sets only a 1-minute threshold
And the current load is below the local threshold
When pipeline.RunTests is invoked with that policy, and a second run arrives while the first command is still running
Then the second run waits for the first to give back its turn and the timing lines report one turn, the local 1-minute threshold and the 5-minute threshold off (R1, R2, R4)
And if instead the project omits its turn limit while the local file permits two, two runs can hold turns together, but a third waits (R2)
And with the local keys absent the applicable project policy supplies the turn and load settings, the command receives no worker limit from spec, and the timing line keeps its existing form; with neither config providing a turn limit, a second run waits for the first (R2, R4)
And setting only the local load object to empty makes a fresh invocation start without a load wait even above the shared thresholds, with `testLoad=off/off loadWaitLimit=off loadWait=0s` on its timing line (R2, R4)

### S5: Invalid machine policy gives no test results
Given the primary checkout's format.LocalConfig independently contains a misspelled key, an unknown load member, an invalid value for a machine setting, malformed JSON, or machine settings in a file tracked by Git
When the operator runs lint.Lint, or invokes pipeline.RunTests, pipeline.CheckReport, pipeline.AdvanceTicket or workspace.Merge in an otherwise valid case requiring test evidence
Then lint reports an L001 error that names the local file and the offending key when identifiable (R3)
And a test-consuming command gives that diagnostic before a load wait, admission or use of a kept test result, and starts no test command (R3, INV-016)
And standalone test and gaps exit 1 without a test result, check-report exits 1, advance gives pipeline.CheckCouldNotRun with the stage still running and no report refusal counted, and merge leaves the base and ticket unchanged (R3, INV-015, INV-002)

### S6: A replay uses the policy from the original invocation
Given a reusable finished stage result includes its pipeline.TestRun.machinePolicy, and the primary checkout's valid local machine settings have changed since that invocation
When pipeline.AdvanceTicket refuses on that reused evidence
Then it repeats the original timing line with the original policy and wait, without starting a command or using the new limits in the display (R4, PIP-034/R3, INV-016)
And for an otherwise reusable result predating the applied policy fields it repeats the elapsed and limit with no policy suffix and gives the same refusal (R4)

### S7: A local limit still counts a turn held by an older pin
Given the primary checkout has a local turn limit of 1 and a worktree with a pin that keeps turns but predates machine policy is holding one valid turn under its shared limit of 2
When a current CLI asks for a turn from another worktree
Then it waits for the older holder and starts only after that record is released, publishing a held record the older pin can still count with its existing reader (R2, R5, PIP-009/R3)
And its timing line reports one turn while the older pin still follows its shared limit of two (R4, R5)

## Rules

- R1: Read machine test settings only from the ignored, untracked format.LocalConfig at the corresponding spec path in the repository's primary checkout, regardless of which worktree supplied the checked tree or the command's starting path. Outside Git use the tested project's local spec file. Read the local settings once per CLI invocation and use that snapshot for all its test commands and admission requests. Ignore copies in ticket, proof and merge worktrees. Stage and merge still use their applicable committed base for the test command, selection, time limits, retries, reruns, reuse and what counts as passing (PIP-046/R2, WSP-011/R2, INV-016). A local file cannot override those settings.
- R2: The effective turn limit is the smaller of format.LocalConfig.maxTestRuns and the applicable format.Config.maxTestRuns when both are set, the one set when just one is present, and 1 when neither is set. Use this limit for every PIP-009/R3 entry point. With format.LocalConfig.maxTestRuns set, a run that needs its own turn and cannot take or safely wait for one because the shared turn state is unreadable or unwritable gives the turn-state diagnostic and no test results. A valid nested run still uses its parent's turn. The local format.LocalConfig.testLoad replaces the applicable format.Config.testLoad as a whole when present; an empty object disables the wait, while omitting the key retains the shared policy. Wait in the phases and with the exceptions in PIP-009/R6 and WSP-011/R8. For each fresh invocation set the command's SPEC_TEST_MAX_WORKERS and VITEST_MAX_WORKERS to the decimal local format.LocalConfig.maxWorkers when set, overriding inherited values. Spec's Vitest 4 and later commands enforce the latter; other test commands must honor the former or propagate it to their runner's worker limit. With the local worker limit omitted, leave the command's worker settings alone. No part of the machine policy is interpolated into shell command text or changes the tests required.
- R3: A missing local file supplies no settings. A present file must be a readable JSON object with only the supported keys of FMT-015/R3 and format.LocalConfig. Its load settings follow FMT-002/R17, and both local count limits are integers from 1 through 9007199254740991. A problem with the file or a key gives an L001 error on the local path; identify the offending key or member when available. Before waiting for load or a turn, starting the test command or using kept test evidence, a test-consuming command stops with the same diagnostic. Standalone test and gaps exit 1 without a test result; check-report exits 1, and advance gives the uncounted could-not-run outcome under PIP-022/R1. Merge refuses before requesting its lock, without reopening or publishing. A Git-tracked primary local file cannot supply machine test settings.
- R4: With any of the three local test settings present, record the effective turn limit, the worker cap passed by spec, and the effective load policy for each fresh invocation in pipeline.TestRun.machinePolicy. At merge the load settings in this display come from the pre-lock policy, even when a fresh gate reads a newer base under the lock (WSP-011/R8). Append the following to the PIP-034/R3 stderr timing line, including on failure or a failed start: `; maxTestRuns=<runs> maxWorkers=<workers> testLoad=<max1m>/<max5m> loadWaitLimit=<cap> loadWait=<wait>s`. Use `off` for an unset worker cap or threshold, and for the load-wait cap when both thresholds are unset; otherwise give the configured or default cap in seconds with an `s`. Use pipeline.TestRun.loadWaitSeconds and the seconds notation of PIP-034/R3 for the measured wait. Skipped load waits report zero seconds. A refusal that repeats the timing of a kept run uses only that run's valid recorded policy and wait; if either is missing or invalid, omit the suffix. This display does not control cache eligibility or any test outcome.
- R5: Held test-turn records and waiting requests keep their existing shapes (pipeline.TestRunTurn). The request's existing limit is the effective value from R2. A pin that recognizes the existing record format but predates machine policy ignores the local test keys and any recorded timing policy. It continues counting compatible held records using its own applicable limit. Sync older pins before relying on the machine limits. No local settings are required to upgrade.

## Out of scope

- Temporary-directory placement, direct calls to runners outside spec, and the number of scenario IDs accepted by one `spec test` call.
