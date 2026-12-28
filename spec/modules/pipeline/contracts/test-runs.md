# pipeline contracts: test runs

### pipeline.RunTests
Kind: operation · Status: active
Decisions: ADR-035, ADR-038
`spec test [<scenario ID|TICKET>...]`: runs the project's tests and reads their report, one line per test. Given IDs, it tests those scenarios in one run and says why each test failed (PIP-063). Test runs share turns across the main checkout and every worktree of the repository (PIP-009/R3). A run that needs to wait reports the wait on stderr (PIP-009/R4). Eligible waiting merge runs take precedence over other eligible runs, with requests within each priority served in their recorded order (PIP-039/R1). A run that discovers it lost its own turn at the last ownership check takes a new turn before starting (PIP-039/R2).
Output: pipeline.TestRun | pipeline.InvalidScenarioFilter | pipeline.NoTestResults | pipeline.MissingTestCommand

#### pipeline.RunTests.scenario
The scenarios to test, by scenario ID or by ticket ID (PIP-063/R3); left out, `{filter}` is empty and every test runs. Type: string[]?

### pipeline.TestRunSettings
Kind: type · Status: active
Settings passed on to the test command and every process it starts. For the settings read from the caller, use a value only when it is plain decimal digits (no sign, spaces, point, exponent or prefix) for a whole number of 1 or more below the applicable base limit or default interval; otherwise ignore it. No setting skips a wait, raises a limit or interval, or makes a run pass (INV-016).

#### pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS
A caller-supplied ceiling in milliseconds for one invocation of the test command. It can lower the base from format.Config.testTimeout or format.Config.mergeTestTimeout, as applicable (PIP-034/R1). Type: string?

#### pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS
The effective limit in milliseconds, set by spec for the test command as decimal digits, replacing any value inherited from the caller. A runner can use it for its own cutoff; spec does not read it as an override. Type: string

#### pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS
The local worker ceiling as decimal digits, set by spec for the test command when format.LocalConfig.maxWorkers is present. Spec passes the same ceiling as VITEST_MAX_WORKERS and does not read either value from the caller as an override (PIP-054/R2). Type: string?

#### pipeline.TestRunSettings.SPEC_TEST_RUN_NOTICE_INTERVAL_MS
How often, in milliseconds, a waiting run repeats its waiting line. Default: 60000. Type: string?

#### pipeline.TestRunSettings.SPEC_TEST_RUN_POLL_INTERVAL_MS
How often, in milliseconds, a waiting run looks again for a free turn. Default: 100. Type: string?

#### pipeline.TestRunSettings.SPEC_TEST_LOAD_POLL_INTERVAL_MS
Caller-supplied interval in milliseconds between load checks while waiting for load. Default: 15000. Can only lower that interval (PIP-009/R6). Type: string?

#### pipeline.TestRunSettings.SPEC_TEST_LOAD_NOTICE_INTERVAL_MS
Caller-supplied interval in milliseconds between notices while waiting for load. Default: 60000. Can only lower that interval (PIP-009/R6). Type: string?

### pipeline.TestRunTurn
Kind: type · Status: active
A test turn's state in the repository's common Git directory after resolving symlinks. A waiting request is "<git folder>/spec-test-requests/<pid>". It becomes visible whole and stays there while it waits (PIP-039/R1). A request that a merge has passed is marked by "<git folder>/spec-test-requests/<pid>.passed", which holds that request's pipeline.TestRunTurn.requestId (PIP-039/R3). A held turn's JSON record is "<git folder>/spec-test-runs/<pid>". An ordering-aware CLI writes exactly `pid`, `command`, `ticket`, `startedAt` and `location` in this record, the shape accepted by the pinned CLI at `c91e3647`. Holders are ordered by those records' modification times. A held-turn file that is unreadable, invalid or names a pid other than its file name leaves that turn free (PIP-009/R3).

#### pipeline.TestRunTurn.pid
The requesting or holding process number, equal to the decimal file name. A held turn's file is under `spec-test-runs` in the repository's Git directory; when that directory is `.git`, the path is `.git/spec-test-runs/<pid>`. Type: int

#### pipeline.TestRunTurn.command
The command that requested or holds the turn. A request requires one of the five commands in PIP-009/R3. A held turn with any other text is shown as an unknown run. Type: string

#### pipeline.TestRunTurn.ticket
The ticket whose worktree the run is in, or null. Type: string | null

#### pipeline.TestRunTurn.startedAt
When the turn was taken, an ISO 8601 time. Held turns include it. Waiting requests omit it. Type: string?

#### pipeline.TestRunTurn.location
Where the run is: "ticket" (with a ticket), "main" (the main checkout) or "worktree" (a worktree without a ticket). Required in a request. A held turn with this member omitted is shown as an unknown run. Type: ("ticket" | "main" | "worktree")?

#### pipeline.TestRunTurn.requestedAt
The whole millisecond on the machine's shared monotonic clock when the waiting request becomes visible. It stays fixed for that request. Required for requests and omitted for held turns. Type: int?

#### pipeline.TestRunTurn.maxTestRuns
The requesting run's effective turn limit (PIP-054/R2). Required for requests and omitted for held turns. Type: int?

#### pipeline.TestRunTurn.requestId
A fresh identifier for each request, including when the same process asks again. Required for requests and omitted for held turns. Type: string?

#### pipeline.TestRunTurn.acquisitionId
A fresh identifier assigned each time an ordering-aware run takes a turn. It is stored as text in the sibling file "<git folder>/spec-test-runs/<pid>.acquisition", which the run publishes with the held record (PIP-039/R2). The held record and waiting request both omit this member. A valid held record without the acquisition file counts toward capacity as a pre-PIP-039 holder (PIP-039/R1). An ordering-aware run recognizes its own held turn by its pid and matching acquisition ID, and still requires a valid held record under PIP-009/R3. Changing only the held record's modification time within the current boot preserves ownership. Type: string?

### pipeline.TestStatus
Kind: type · Status: active
Type: "passed" | "failed" | "skipped"

### pipeline.TestFailureKind
Kind: type · Status: active
Decisions: ADR-042
Type: "assertion" | "error"

### pipeline.TestCase
Kind: type · Status: active
Decisions: ADR-035
One test from the report.

#### pipeline.TestCase.name
The test's name as the report gives it. Type: string

#### pipeline.TestCase.status
Type: pipeline.TestStatus

#### pipeline.TestCase.failureKind
Failed tests only: "assertion" when the report says the test failed on a check, "error" when it says the test failed by an error raised, for example a type error or a missing function. Left out when the test did not fail or the report does not tell the two apart. Type: pipeline.TestFailureKind?

#### pipeline.TestCase.firstErrorLine
Failed tests only: the first non-blank line of the failure's message, when the report gives one. Type: string?

#### pipeline.TestCase.failureMessage
Failed tests of a `spec test` given IDs only: the failure's message without its stack, at most 20 lines and then a count of the rest (PIP-063/R5). Left out when the report gives none. Type: string?

#### pipeline.TestCase.failureFrame
Failed tests of a `spec test` given IDs only: the first project line in the failure's stack, as "<project path>:<line>" (PIP-063/R5). Left out when there is none. Type: string?

### pipeline.TestRun
Kind: type · Status: active
What one run of the test command gave, as `spec test --format json` prints it.

#### pipeline.TestRun.exitCode
The test command's exit code when it returned one (including a signal-style exit status), or null when it could not run or was killed without an exit code. Type: int | null

#### pipeline.TestRun.tests
Every test the finished report holds, in report order; empty when the run gave no results. Type: pipeline.TestCase[]

#### pipeline.TestRun.error
Why there are no results, including what ended an early run, or null for a finished run. Type: string | null

#### pipeline.TestRun.elapsedSeconds
Nonnegative wall-clock seconds from the attempt to start the test command until it ends or fails to start. Excludes waiting for a turn or for load, report reading and other invocations (PIP-034/R3, PIP-009/R6). Type: number

#### pipeline.TestRun.limitSeconds
Effective time limit for this invocation in seconds, including any lowering by the caller. Type: number

#### pipeline.TestRun.fileDurations
Seconds by reported test file path, when the finished report gives usable timing (PIP-034/R4). Left out when no file has usable timing. Type: map<string, number>?

#### pipeline.TestRun.startLoad
Exactly two numbers, the machine's 1-minute and 5-minute load averages in that order, sampled at the attempt to start the test command after any waits. Null if unavailable; may be absent on a result recorded by an older CLI (PIP-034/R5). Type: (number[] | null)?

#### pipeline.TestRun.endLoad
The same pair sampled when the test command ends or fails to start. Null if unavailable; may be absent on a result recorded by an older CLI (PIP-034/R5). Type: (number[] | null)?

#### pipeline.TestRun.loadWaitSeconds
Nonnegative seconds spent waiting for load for this invocation, excluding waits for a turn or merge lock. At merge, attribute any pre-lock load wait only to the first test invocation for that ticket (WSP-011/R8). Zero if there was no load wait; may be absent on a result recorded by an older CLI (PIP-034/R5). Type: number?

#### pipeline.TestRun.fullRunReason
The reason an unfiltered stage-tree or proof run was required (PIP-026/R7). Present on each such result in a new kept stage check. May be absent from older kept runs. Omitted on selected runs, standalone test results and merge runs. Type: ("config edit" | "fullSuiteGlobs match" | "no retained report" | "selection above maxSelectedShare" | "unavailable evidence")?

#### pipeline.TestRun.scenarios
A `spec test` given IDs only: the scenarios it was asked to test, once each, in ID order (PIP-063/R7). Type: string[]?

#### pipeline.TestRun.files
A `spec test` given IDs only: the project-relative test files it passed to the command. Left out when it passed none (PIP-063/R7). Type: string[]?

#### pipeline.TestRun.missingScenarios
A `spec test` given IDs only: the requested scenarios no test ran for. Left out when every one has a test (PIP-063/R4). Type: string[]?

#### pipeline.TestRun.turnWaitSeconds
A `spec test` given IDs only: nonnegative seconds the call waited for test turns, including a replacement turn (PIP-063/R7). Type: number?
