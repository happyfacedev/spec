# pipeline contracts

### pipeline.Role
Kind: type · Status: active
The pipeline stage roles. "spec-review" is the spec review, which runs on a proposal between the spec-writer and the tester (PIP-001); in the build lane the implementer follows it (PIP-021). Type: "spec-writer" | "spec-review" | "implementer" | "tester" | "reviewer"

### pipeline.Result
Kind: type · Status: active
How a stage ended: its work is finished, or it stopped on something only a person can answer. Type: "done" | "blocked"

### pipeline.Verdict
Kind: type · Status: active
The reviewer's or the spec review's decision. The reviewer's: the ticket is finished, or it goes back for changes: to the implementer, or to an earlier stage when a finding names a gap in the spec or asks only for tests (PIP-001). The spec review's: the tester starts, or the spec goes back to the spec-writer. Type: "approve" | "changes"

### pipeline.Report
Kind: entity · Status: active
Decisions: ADR-040
The one fenced `report` block a role ends its final message with: a fence of three or more backticks or tildes with the info string `report`, holding YAML. A key not listed here is refused. A list key with no value is an empty list.

#### pipeline.Report.role
The role that ran the stage. Type: pipeline.Role

#### pipeline.Report.ticket
The ticket the stage was for: `PROP-<n>`, `BUG-<n>` or `TASK-<n>`. Type: string

#### pipeline.Report.result
How the stage ended. Type: pipeline.Result

#### pipeline.Report.summary
One line, 1 to 500 characters; roles are asked for at most 120. Type: string

#### pipeline.Report.changed
Unit IDs the stage changed or covers. Type: string[]?

#### pipeline.Report.assumed
Defaults the stage applied. Type: pipeline.Assumption[]?

#### pipeline.Report.blockers
What stopped a blocked stage. Type: pipeline.Blocker[]?

#### pipeline.Report.verdict
Reviewer and spec-review only. Type: (pipeline.Verdict | null)?

#### pipeline.Report.findings
Reviewer and spec-review only: what the review found. Type: pipeline.ReviewFinding[]?

#### pipeline.Report.documents
On a proposal, a done spec-writer or an eligible done tester may list added or changed scenario IDs that describe existing behaviour. The writer runs the current build on them. Neither role's claim establishes the exemption: the CLI verifies it in the proof run (PIP-006/R10, PIP-006/R11, PIP-033/R1). Type: string[]?

#### pipeline.Report.checklist
Spec-writer only: how the stage covered each item of the case checklist in its brief (PIP-012/R9), one entry per item. A done spec-writer stage needs every item (PIP-007). Type: pipeline.ChecklistItem[]?

#### pipeline.Report.mutations
Tester and build stage (PIP-021/R9) only: for each scenario the tests cover, a plausible wrong implementation its test fails against. A done tester stage on a proposal or bug, and a done build stage, needs one for every scenario the ticket changes (PIP-019). Type: pipeline.Mutation[]?

#### pipeline.Report.lane
Any role, done or blocked: "full" when the stage found that the ticket needs a stage its light lane skips, so the ticket leaves its lane for good (PIP-021/R4). Only "full" is accepted: no report can make a ticket's lane lighter. Left out, the lane stays as it is. Type: "full"?

#### pipeline.Report.expectedModelFailures
A done tester's list of verified failures for invariants or witnesses added by the branch before the first implementer stage (PIP-036/R6, PIP-036/R7). Each string is one failure ID from a protocol command. Omit the list when there are no expected failures. Type: string[]?

### pipeline.Mutation
Kind: type · Status: active
A wrong implementation a test is written to catch. Any other key is refused.

#### pipeline.Mutation.scenario
The scenario the test covers, as `<feature ID>/S<n>`. Type: string

#### pipeline.Mutation.wrong
The wrong implementation, as one non-empty line, for example "returns the configured provider even when it is disabled". Type: string

### pipeline.ChecklistItem
Kind: type · Status: active
One item of the case checklist and what covers it. Any other key is refused.

#### pipeline.ChecklistItem.item
Which item. Type: pipeline.CaseItem

#### pipeline.ChecklistItem.outcome
How it ended. Type: pipeline.ChecklistOutcome

#### pipeline.ChecklistItem.ids
What covers it: scenario IDs for scenarios, invariant IDs for invariant, questions as `<owner>#Q<n>` for question. Left out, it is []. Type: string[]?

#### pipeline.ChecklistItem.reason
Why the item does not apply, for na; a note otherwise. Type: string?

### pipeline.CaseItem
Kind: type · Status: active
The items of the case checklist: C1 neighbours, C2 environment axes, C3 concurrency and ordering, C4 trust boundaries, C5 fail closed, C6 preserved behaviour, C8 external facts. C7 (tests that cannot fail) is the tester's, so it is not among them. Type: "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | "C8"

### pipeline.ChecklistOutcome
Kind: type · Status: active
How a checklist item ended: covered by scenarios, by an invariant, by a question, or not applicable. Type: "scenarios" | "invariant" | "question" | "na"

### pipeline.AssumedPreference
Kind: type · Status: active
A default applied to an open preference question of the ticket or of a unit in its scope.

#### pipeline.AssumedPreference.question
The question, as `<owner>#Q<n>`. Type: string

#### pipeline.AssumedPreference.value
The value assumed; a number or boolean is kept as text. Type: string

### pipeline.AssumedNew
Kind: type · Status: active
A default applied to a question the stage met mid-work, which no ticket or unit holds yet.

#### pipeline.AssumedNew.new
The question, in words. Type: string

#### pipeline.AssumedNew.value
The value assumed. Type: string

### pipeline.Assumption
Kind: type · Status: active
One default a stage applied. Type: pipeline.AssumedPreference | pipeline.AssumedNew

### pipeline.Blocker
Kind: type · Status: active
Something a blocked stage cannot decide alone.

#### pipeline.Blocker.text
What is unknown. Type: string

#### pipeline.Blocker.cites
The IDs it is about: spec units, the ticket itself, or the ticket's questions. Type: string[]?

#### pipeline.Blocker.external
True when what is unknown is a fact about another tool or service that the stage could not verify; recording the stage then raises a question of kind "external" instead of "blocker" (PIP-008). Left out, or false, otherwise. Type: bool?

#### pipeline.Blocker.tests
True when the implementer's code is done and only a test is wrong, so the fix is the tester's: a test contradicts its scenario, or encodes behaviour the ticket replaced. When every blocker of a blocked implementer report on a proposal or a bug is so marked, recording the stage hands the implementer's work to the tester instead of raising questions (PIP-008). Only an implementer's blocker may carry it, never in a build stage, which writes the tests itself, nor together with pipeline.Blocker.external (PIP-004). Left out, or false, otherwise. Type: bool?

### pipeline.ReviewFinding
Kind: type · Status: active
One thing the reviewer found.

#### pipeline.ReviewFinding.cites
The IDs it is about, at least one. Type: string[]?

#### pipeline.ReviewFinding.text
What is wrong. Type: string

#### pipeline.ReviewFinding.spec
True when the finding is a gap in the spec: a scenario, rule or invariant the diff needs is missing or wrong, so the code and tests cannot be fixed without the spec changing first. Left out, or false, when the finding is about the code. Only a verdict "changes" may carry it, and only on a proposal in a new reviewer or spec-review report (PIP-004/R13). Type: bool?

#### pipeline.ReviewFinding.tests
True when the finding needs only new or stronger tests: the spec already states the behaviour, and a test is missing or does not check what its scenario says. The ticket then goes to the tester before the implementer (PIP-001). Left out, or false, otherwise. Only a verdict "changes" may carry it. Type: bool?

#### pipeline.ReviewFinding.class
The class of case the finding is about, as the conventions define the finding classes. A reviewer's or spec review's report needs it on every finding (PIP-004); a finding recorded before classes existed has none. Type: pipeline.FindingClass?

### pipeline.FindingClass
Kind: type · Status: active
The finding classes of the conventions: C1 neighbours, C2 environment axes, C3 concurrency and ordering, C4 trust boundaries, C5 fail closed, C6 preserved behaviour, C7 tests that cannot fail, C8 external facts, C9 text and docs, and other. Type: "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | "C7" | "C8" | "C9" | "other"

### pipeline.StageRecord
Kind: type · Status: active
Decisions: ADR-037, ADR-040
One finished stage, as the ticket's `history` keeps it. Any other key, such as one a newer spec added, is kept and ignored, as on tickets.Ticket.

#### pipeline.StageRecord.at
When it was recorded, as an ISO timestamp. Type: string

#### pipeline.StageRecord.role
The role that ran the stage. Type: pipeline.Role

#### pipeline.StageRecord.result
How it ended, or "reopened" for an entry that makes this role's stage run again, by `spec ticket answer --back`, WSP-010 or a clash with the base (PIP-060/R1). Type: pipeline.Result | "reopened"

#### pipeline.StageRecord.summary
The report's summary on one line, or "invalid report". Type: string

#### pipeline.StageRecord.verdict
Reviewer and spec-review stages only. Type: pipeline.Verdict | null

#### pipeline.StageRecord.findings
Reviewer and spec-review stages only: the report's findings, kept whole including pipeline.ReviewFinding.spec, pipeline.ReviewFinding.tests and pipeline.ReviewFinding.class; left out when the report has none. Type: pipeline.ReviewFinding[]?

#### pipeline.StageRecord.checklist
Done spec-writer stages only: the report's checklist, kept whole, so the spec review's brief can show the spec-writer's answers (PIP-012/R11); only the latest done spec-writer stage's checklist counts. Left out when the report has none. Type: pipeline.ChecklistItem[]?

#### pipeline.StageRecord.documents
The documents from a done spec-writer or an eligible done tester (PIP-006/R11, PIP-033/R1). The writer's list is provisional until the proof run; the tester's verified list is kept for the reviewer (PIP-014/R6). Left out when the report has none. Type: string[]?

#### pipeline.StageRecord.stageTests
Status: removed
Formerly selected-stage test history. It is not written and makes no decision. Type: string[]?

#### pipeline.StageRecord.flakyTests
Names of tests that failed and then passed on the stage check's rerun (PIP-032). Left out when none were found or no stage was accepted. Ignore a malformed value without a lint error (PIP-020/R11). Data only, never test evidence for another gate. Type: string[]?

#### pipeline.StageRecord.mergeFailures
Only on a spec-writer or implementer "reopened" entry for a refused merge under WSP-010. The unresolved and new failed test names followed by failed files or suites and their diagnostics from the finished merge reports, as WSP-010/R2 specifies; duplicates are kept. Type: string[]?

#### pipeline.StageRecord.conflicts
Only on an implementer "reopened" entry that starts a merge stage (PIP-060/R1): the paths, relative to the Git checkout, that conflict between the ticket's branch and the base and are not generated, as Git lists them. Left out on every other record. Type: string[]?

#### pipeline.StageRecord.mergeFailedTests
Status: removed
Formerly proposed for detecting repeat merge failures; it is not written or used. Type: string[]?

#### pipeline.StageRecord.mutations
Done tester stages, and done build stages that stay in their lane (PIP-021/R9, R10), only: the report's mutations, kept whole, so the reviewer can check a test against the wrong implementation it names, and a later tester round need not name them again (PIP-019). Left out when the report has none. Type: pipeline.Mutation[]?

#### pipeline.StageRecord.blockers
Implementer stages that handed their work to the tester only (PIP-008/R13): the report's blockers, kept whole, so the stage order and the tester's brief know it. An implementer record that holds it is a hand-off; any other record leaves it out. Type: pipeline.Blocker[]?

#### pipeline.StageRecord.expectedModelFailures
Verified IDs of expected protocol model failures on an accepted done tester report (PIP-036/R6), in report order. Left out when the report has none. These IDs describe the completed stage. Later checks use their own results. Type: string[]?

#### pipeline.StageRecord.passed
Done tester stages that follow a hand-off only (PIP-008/R14): true only when the hand-off checks pass, among them the authoritative stage-tree run under PIP-026/R4 (PIP-041/R6). True goes to the final review decision (PIP-043), and false goes to the implementer (PIP-001). Left out on every other record. Type: bool?

#### pipeline.StageRecord.reviewRequired
The final review decision for an accepted implementation or a passed tester hand-off (PIP-043/R3). True schedules review and false makes that stage the last one before merge. Left out for all other records, including histories from before the decision was recorded. Type: bool?

#### pipeline.StageRecord.uncoveredScenarios
Only on an accepted spec-review approval that stays in the "docs" lane. The scenario IDs needing tests after that approval. [] means the ticket finishes at approval (PIP-044/R2). Type: string[]?

#### pipeline.StageRecord.lane
The ticket's first record holds the light lane the ticket started in, "docs", "tests" or "build", read from tickets.Ticket.lane, and from then on the order reads the lane from here alone (PIP-021/R2). Any record holds "full" when recording it moved the ticket out of a light lane: the report asked for it, or the CLI found the ticket needs a stage the lane skips (PIP-021/R3); from that record on, the ticket runs the full order of its type. Left out on every other record, and a first record without it means the full lane. Type: tickets.Lane?

#### pipeline.StageRecord.assumed
The defaults the stage applied, for the main session to report. Type: pipeline.Assumption[]

#### pipeline.StageRecord.duration_s
Whole seconds elapsed from the stage's start to its recording, waiting for a test-run turn (PIP-009) included and not subtracted, never below 0 (PIP-008/R8). Data only (INV-017). Type: int

#### pipeline.StageRecord.waits
How long the start of this stage was refused before it began, in whole seconds per reason: a cli.NextReason.kind other than "running" and "busy", or "noted" with 0 for a start with an overlap note. Left out when there was none (PIP-064). Data only (INV-017). Type: map<string, int>?

#### pipeline.StageRecord.model
The model that ran the stage: the one the role's transcript reports, else the one `spec next` remembered for this stage (CLI-007/R17); left out when neither is known. 1 to 100 printable ASCII characters, U+0020 to U+007E (PIP-025/R1, R3). Data only (INV-017). Type: string?

#### pipeline.StageRecord.cost_usd
What the stage cost in US dollars, as the role's transcript reports it: a finite number, 0 or more and below 1000000; left out otherwise, never estimated (PIP-025/R1, R3). Data only (INV-017). Type: number?

#### pipeline.StageRecord.brief
The brief measurement captured for this run when it started, left out when unavailable (PIP-047/R2, R3). Data only (INV-017). Type: pipeline.BriefMeasure?

#### pipeline.StageRecord.refusals
How many of this stage's reports were refused at intake (PIP-018/R3), including a third refusal that blocked it; left out when none was. Type: int?

#### pipeline.StageRecord.routingBase
The history copy of pipeline.StageStartRecord.routingBase, written on the first stage record. PIP-046/R1 checks it for consistency with the authoritative value. A ticket's history cannot provide the authoritative ref. Type: string?

### pipeline.StageStartRecord
Kind: type · Status: active
The CLI's shared start state for a ticket. The JSON record is "spec/stages/<ID>.json" in the repository's common Git directory (PIP-025/R2).

#### pipeline.StageStartRecord.reportRun
Status: removed
Formerly proposed for report annotations. Type: string?

#### pipeline.StageStartRecord.ticketTip
The full Git object ID of the ticket branch at the start of a reviewer or spec-review stage (PIP-053/R4). Older start records can omit it. Type: string?

#### pipeline.StageStartRecord.routingBase
The ref used for the ticket's first stage admission. The CLI writes it at that start and retains it for later stages (PIP-046/R1). This record is outside the ticket branch. A same-user process with access to the common Git directory can write it (INV-017). Older records may omit the member. Type: string?

#### pipeline.StageStartRecord.routingEvidence
Retained first-write evidence for pipeline.StageStartRecord.routingBase. The CLI keeps it in `spec/stages/<ticket>.routing` in the repository's common Git directory, shared by all worktrees. The CLI creates an empty file at first admission and writes the UTF-8 text `recorded` followed by one line feed when it records the first stage. Later starts keep the recorded phase (PIP-046/R1). The file records the phase of the first write. The ref comes from pipeline.StageStartRecord.routingBase. Older pinned CLIs can replace the JSON start record without writing this file. As with other shared start state under INV-017, a same-user process with write access to the common Git directory can alter the file. Protection from such writes is outside the branch-content guarantee. Type: string?

### pipeline.StartStage
Kind: operation · Status: active
Decisions: ADR-030
`spec ticket start <TICKET> <role>`: checks that the stage may begin, switches to the ticket's branch and marks the stage running.
Output: pipeline.StageStarted | pipeline.StageRefused | tickets.UnknownTicket | pipeline.UnknownRole | cli.UsageError

#### pipeline.StartStage.ticket
The ticket ID. Type: string

#### pipeline.StartStage.role
The role whose stage begins. Type: pipeline.Role

### pipeline.StageStarted
Kind: type · Status: active
What `spec ticket start --format json` prints when the stage begins.

#### pipeline.StageStarted.ticket
The ticket ID. Type: string

#### pipeline.StageStarted.branch
`ticket/<ID>`. Type: string

#### pipeline.StageStarted.created
Whether the branch was created by this call, from the base branch. Type: bool

#### pipeline.StageStarted.stage
The role whose stage is running. Type: pipeline.Role

#### pipeline.StageStarted.status
Type: "in_progress"

### pipeline.CheckReport
Kind: operation · Status: active
Decisions: ADR-036, ADR-042
`spec check-report <role> <TICKET> [--report-file <path>] [--fresh]`: validates a finished stage's final message, read from the file or else on stdin, against the ticket, the working tree, lint and, when needed, the tests. It does not record or refuse the stage; it may update the kept-run file (PIP-008/R12).
Output: pipeline.ReportCheck | pipeline.UnknownRole | pipeline.UnknownTicket | pipeline.UnreadableReportFile

#### pipeline.CheckReport.role
The role of the stage being checked. Type: pipeline.Role

#### pipeline.CheckReport.ticket
The ticket ID. Type: string

#### pipeline.CheckReport.message
The role's final message: the content of pipeline.CheckReport.reportFile when that is given, else stdin. Type: string

#### pipeline.CheckReport.reportFile
`--report-file <path>`: the file that holds the final message, with the same meaning as on `ticket advance` (PIP-018/R1): a relative path is read from the project root. Left out, the message is read from stdin. Type: string?

#### pipeline.CheckReport.fresh
`--fresh`: run the required tests again instead of reusing kept results (PIP-066/R2). Type: bool

### pipeline.UnreadableReportFile
Kind: error · Status: active
`spec check-report` was given a `--report-file` path that names no file, or a file that cannot be read. stderr is the path, then " does not exist" when nothing is there; for any other path that cannot be read, stderr starts with the path and holds no stack trace. stdout is empty and the exit code is 2. No check runs.

#### pipeline.UnreadableReportFile.path
The path as given. Type: string

### pipeline.ReportCheck
Kind: type · Status: active
What `spec check-report --format json` prints. Its `found` array holds one pipeline.Problem for each entry in `problems`, in the same order.

#### pipeline.ReportCheck.ok
True when there are no problems. Type: bool

#### pipeline.ReportCheck.problems
Each problem with the stage report or its checks. Early-end problems come first, one per run, selected before full when both end early, each "the test command gave no results: <reason>" (PIP-022/R2). For finished runs, failed file and suite messages precede their per-test problems (PIP-006/R12). Other problems stay in check order. Type: string[]

#### pipeline.ReportCheck.report
The parsed report, or null when none could be read. Type: pipeline.Report | null

### pipeline.Problem
Kind: type · Status: active
An entry in `found` from `spec check-report --format json`. It gives the problem's `kind`, its `class` as determined by that kind, and its `text` as printed in the corresponding `problems` entry.

#### pipeline.Problem.kind
The kind determines the class used by PIP-037/R1.

- Class `structural` applies to `unreadable`, `identity`, `result`, `blocker`, `cites`, `verdictOwner`, `findingShape`, `findingClass`, `verdict`, `fieldOwner`, `checklist`, `ledger`, `neighbours`, and `mutations`.
- Class `work` applies to `documents`, `lint`, `paths`, `protected`, `stubs`, `specChange`, `removal`, `ruleShown`, `takenNumbers`, `tests`, `checkCommands`, `generated`, `proof`, and `unavailableEvidence`.

Type: string

### pipeline.AdvanceTicket
Kind: operation · Status: active
Decisions: ADR-036, ADR-037, ADR-072
`spec ticket advance <TICKET>`: checks the running stage's report, records it in the ticket, rebuilds the generated files, commits the stage and names the next stage.
Output: pipeline.Advanced | pipeline.InvalidReport | pipeline.CheckCouldNotRun | pipeline.NoReport | pipeline.NoStageRunning | pipeline.UnknownTicket | pipeline.RecordFailed

#### pipeline.AdvanceTicket.ticket
The ticket ID. Type: string

#### pipeline.AdvanceTicket.message
The role's final message on stdin; may be empty when a report was stored by the finish check. Type: string

#### pipeline.AdvanceTicket.transcript
`--transcript <path>`: the role's transcript (JSONL), where the harness reports the stage's model and cost. Without it, the transcript the finish hook kept with the stored report. A model it reports within PIP-025/R3 wins over the one `spec next` remembered for the stage (PIP-025/R1). Type: string?

### pipeline.Advanced
Kind: type · Status: active
What `spec ticket advance --format json` prints.

#### pipeline.Advanced.ticket
The ticket ID. Type: string

#### pipeline.Advanced.next
The role whose stage runs next, or null when the ticket is done or blocked. Type: pipeline.Role | null

#### pipeline.Advanced.status
The ticket's status after the stage. Type: tickets.TicketStatus

#### pipeline.Advanced.problems
Why the report was refused or the check could not run; empty when it was recorded. Early-end problems are one "the test command gave no results: <reason>" entry per early-ended run, selected before full if both ended early, ahead of any independent problems (PIP-022/R2). Type: string[]

#### pipeline.Advanced.stash
A blocked stage, or a build stage that gives up its lane, only: the git stash that holds its uncommitted changes, "<ID> <role>: blocked", or "<ID> build: blocked" for a build stage (PIP-021/R11). Left out when the stage left none. Type: string?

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

### pipeline.Brief
Kind: operation · Status: active
Decisions: ADR-032, ADR-033, ADR-066
`spec brief <role> [<ID>] [--base <ref>] [--query <text>]`, or `spec brief --stdin [--base <ref>]` with the arguments on standard input: the part of the spec, the ticket and the diff one role needs for one stage, as Markdown on stdout. It always exits 0.
Output: string

#### pipeline.Brief.role
A role, or with no ID an ID to show; empty for the home brief. Type: string

#### pipeline.Brief.id
A ticket or unit ID. Type: string?

#### pipeline.Brief.base
The reviewer's explicitly selected diagnostic diff base. When left out, use PIP-046/R1 (PIP-016/R1). Type: string?

#### pipeline.Brief.query
The whole argument text a skill was loaded with. Given a role name as its first word, it is that role's brief; otherwise it is searched, except that a lone unit, module, ticket or glossary term is shown as it is (PIP-015/R4). Type: string?

#### pipeline.Brief.stdin
The whole argument text on standard input, used in place of the role, the ID and the query: its first word is the role, its second the ID and all of it the query (PIP-015/R5). Type: string?

### pipeline.UnknownRole
Kind: error · Status: active
Decisions: ADR-034
The role is not a pipeline stage. stderr: "Unknown role <role>. Roles: spec-writer, spec-review, tester, implementer, reviewer" and the usage text; exit 2.

### pipeline.UnknownTicket
Kind: error · Status: active
`spec check-report` or `spec ticket advance` was given an ID that is not a ticket ID, or that no ticket has. stderr: "Unknown <ID>." (or "Unknown (none)." when the ID is missing), a blank line and the usage text; exit 2. Unlike tickets.UnknownTicket, it never suggests a close ID.

### pipeline.StageRefused
Kind: error · Status: active
`spec ticket start` will not begin the stage. stderr holds the reason and the exit code is 1. A failed gate read, gate refusal or admission refusal after sync uses the guarded undo in PIP-002/R6, including its checkout handling. A stash conflict or an ambiguous renumbering can block the ticket as in PIP-002/R5 and PIP-002/R6.

### pipeline.InvalidReport
Kind: error · Status: active
The report was read but failed its checks: the ticket is blocked on a question listing the problems, and nothing is committed; exit 1.

### pipeline.NoReport
Kind: error · Status: active
Decisions: ADR-072
No report reached `spec ticket advance`: nothing is recorded and the stage keeps running; exit 2.

### pipeline.CheckCouldNotRun
Kind: error · Status: active
`spec ticket advance` could not establish the evidence for a required check under PIP-022/R1 or PIP-053/R5, and no independent reason to refuse the report takes precedence. Nothing is recorded and no refusal is counted (INV-015). After any test-running or waiting notices, text stderr gives one line per problem in pipeline.Advanced.problems order, each "the check could not run: <problem>", with no separate heading. The finish hook uses the same problem lines for its reason (INS-020/R8). The last text stderr line gives the remedy in PIP-053/R5 for a report-file binding problem, or says "Run the same command again." otherwise. Exit code 3.

### pipeline.NoStageRunning
Kind: error · Status: active
The ticket has no stage running. stderr: "<ID> has no stage running; spec ticket start begins one", or "<ID> is closed; nothing recorded" when its live status is "absorbed"; exit 1.

### pipeline.RecordFailed
Kind: error · Status: active
The stage could not be recorded: the project is not a git repository, the ticket store refused the write, the build failed, git add or commit failed, the stage's work could not be set aside (PIP-008/R9), or a close stash still needs restoring (TKT-013/R6). stderr says which; exit 1.

### pipeline.InvalidScenarioFilter
Kind: error · Status: active
`spec test` was given something other than scenario IDs and IDs of existing tickets. stderr: "Unknown <arg>. spec test takes scenario IDs, ticket IDs, or nothing for every test.", naming the first such argument, and the usage text; exit 2.

### pipeline.NoTestResults
Kind: error · Status: active
The test command gave no results: it failed to start, timed out, wrote no report, wrote one in no known format, or ended early (PIP-022/R2, PIP-010/R5). The same error applies when `spec test` is given IDs and finds nothing to run (PIP-063/R3, PIP-063/R4), and when a run never starts the test command because three newly taken turns fail its launch ownership check (PIP-039/R2). In text mode, `spec test` prints "spec test: <reason>" on stderr and exits 1. For three rejected turns the reason is "could not verify the test turn after 3 attempts". In that case `spec test --format json` exits 1 and stdout parses to an object with exactly these members: `exitCode` null, `tests` an empty array, `error` the reason above, `elapsedSeconds` 0, `limitSeconds` the effective test limit in seconds, `startLoad` and `endLoad` null, and `loadWaitSeconds` the seconds already spent waiting for load for this invocation. Time waiting for a turn or backing off never contributes to `elapsedSeconds` or `loadWaitSeconds`.

### pipeline.MissingTestCommand
Kind: error · Status: active
There is no config to take `testCommand` from. stderr: "config.json has no testCommand"; exit 1.
