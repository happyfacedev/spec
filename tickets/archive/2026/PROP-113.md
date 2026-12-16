---
id: PROP-113
type: proposal
title: "One full test run at a time per repository: a second one waits its turn and says so"
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: [INS-001, INV-016, PIP-009, PIP-009/R2, PIP-009/R3, PIP-009/R4, PIP-009/R5, PIP-009/S11, PIP-009/S13, PIP-009/S14, PIP-009/S15, PIP-009/S16, PIP-009/S17, PIP-009/S18, PIP-009/S19, PIP-009/S20, PIP-009/S21, PIP-009/S22, PIP-009/S23, PIP-009/S24, PIP-009/S25, PIP-009/S26, PIP-009/S27, PIP-009/S28, PIP-009/S29, format.Config, format.Config.maxTestRuns, pipeline.RunTests, pipeline.TestRunSettings, pipeline.TestRunSettings.SPEC_TEST_RUN_NOTICE_INTERVAL_MS, pipeline.TestRunSettings.SPEC_TEST_RUN_POLL_INTERVAL_MS, pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS, pipeline.TestRunTurn, pipeline.TestRunTurn.command, pipeline.TestRunTurn.location, pipeline.TestRunTurn.pid, pipeline.TestRunTurn.startedAt, pipeline.TestRunTurn.ticket]
questions:
  - id: Q1
    kind: preference
    text: Should the number of test runs allowed at once be configurable?
    default: "Yes: an optional whole number in spec/config.json, 1 or more, default 1"
    cites: [PIP-009]
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: How long does a run wait for its turn before it gives up?
    default: It does not give up on its own; the notice repeats every minute so a person or the session can stop it
    cites: [PIP-009]
    answer: null
    raised_by: null
  - id: Q3
    kind: blocker
    text: 'The five test-runs file runs took 75.69–77.09s (about 4.5s/test), each timing out at PIP-009/S14. Its setup can call readdirSync(markerDirectory) before any starter creates the directory; if absent, the predicate throws before writing the shared go file, then finally waits on wrappers gated by that file instead of checking the scenario. Its changes are kept in git stash "PROP-113 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-009/S14]
    answer: "Agreed, a test defect: S14's setup must not read the marker folder before a starter has made it (treat a missing folder as no markers yet) and must always write the go file. Back to the tester; the implementer's work stays in its stash."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: "tests/cli/test-runs.test.ts:456 failed with 'timeout waiter did not wait'. In timeout mode line 448 sets SPEC_TEST_RUN_TIMEOUT_MS=500, then starts the waiter; under load the 500 ms can expire before the waiter reaches the turn gate. Once the holder's command ends the turn is correctly free, so no waiting notice is required. Gate the timeout command's end on the waiter's waiting-notice event before testing this ending. Its changes are kept in git stash \"PROP-113 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-009/S17]
    answer: "Agreed, a test defect: S17's time-limit ending races under load (a 500 ms limit can expire before the waiter arrives). Make every ending order-independent: wait for the event that the holder's check command has started (so its test command has ended, by whatever ending), then start the second run and assert it runs its test command while the holder is still held open. Back to the tester; the implementer's work stays in its stash."
    raised_by: implementer
---
Review of 2026-11-10. docs/SELF-HOSTING.md records the same failure in batch 6 (P78: three or four suites at once, load average 40-50 on 12 cores, a merge's test run hit ETIMEDOUT after 21 minutes) and again in batch 7 (telling every subagent to run check-report brought the overload back). The fix so far is practice: only one stage at a time should run the full suite. The same document's root cause R4 says a rule that matters must be a check, not a prompt. What I want: every run of the project's test command that spec starts (spec test, check-report, ticket advance, merge) takes one lock shared by the main tree and every ticket worktree of the repository. While another run holds it, the command waits and prints one notice on stderr saying which ticket and command it waits for, instead of running at the same time. A lock whose holder is no longer alive is taken over. Waiting is not a test result: it uses no report attempt and is not 'could not run' (PIP-022).
