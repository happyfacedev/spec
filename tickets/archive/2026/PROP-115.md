---
id: PROP-115
type: proposal
title: A stage's check may run a project-supplied narrower test command; merge always runs the full one
status: done
stage: null
touches: [PIP-004, PIP-008, PIP-009, FMT-002]
violates: []
depends_on: []
changed: [FMT-002, FMT-002/R13, FMT-002/S23, INS-001, INV-002, INV-004, INV-023, PIP-001, PIP-001/R4, PIP-001/S12, PIP-004, PIP-006, PIP-006/R5, PIP-006/R10, PIP-006/S8, PIP-006/S9, PIP-006/S38, PIP-008, PIP-008/R12, PIP-008/R14, PIP-008/S26, PIP-008/S29, PIP-009, PIP-009/R2, PIP-009/S11, PIP-012, PIP-012/R2, PIP-012/R7, PIP-012/R13, PIP-012/S2, PIP-012/S24, PIP-012/S26, PIP-013, PIP-013/R2, PIP-013/R3, PIP-013/S4, PIP-013/S13, PIP-021, PIP-021/R7, PIP-021/S5, PIP-023, PIP-023/R1, PIP-023/S3, PIP-024, PIP-026, PIP-026/R1, PIP-026/R2, PIP-026/R3, PIP-026/R4, PIP-026/R5, PIP-026/R6, PIP-026/S1, PIP-026/S2, PIP-026/S3, PIP-026/S4, PIP-026/S5, PIP-026/S6, PIP-026/S7, PIP-026/S8, PIP-026/S9, PIP-026/S10, PIP-026/S11, PIP-026/S12, PIP-026/S13, WSP-006, WSP-006/R5, WSP-006/S2, WSP-006/S3, WSP-006/S16, WSP-006/S17, WSP-006/S27, WSP-007, WSP-007/S23, WSP-010, WSP-010/R1, WSP-010/R2, WSP-010/R3, WSP-010/R4, WSP-010/R5, WSP-010/R6, WSP-010/R7, WSP-010/S1, WSP-010/S2, WSP-010/S3, WSP-010/S4, WSP-010/S5, WSP-010/S6, WSP-010/S7, WSP-010/S8, WSP-010/S9, WSP-010/S10, WSP-010/S11, format.Config, format.Config.stageTestCommand, format.Config.testCommand, pipeline.StageRecord, pipeline.StageRecord.mergeFailedTests, pipeline.StageRecord.mergeFailures, pipeline.StageRecord.passed, pipeline.StageRecord.result, pipeline.StageRecord.stageTests, workspace.MergeResult, workspace.MergeResult.next, workspace.MergedTestsFail]
questions:
  - id: Q1
    kind: preference
    text: What placeholders does the stage test command get besides {report}?
    default: "{base}, the merge base of the ticket branch and the base branch, and {files}, the paths the branch changed, so any runner can select by either"
    cites: [FMT-002]
    answer: null
    raised_by: null
  - id: Q2
    kind: preference
    text: When merge's full run fails on a test no stage ran, where does the ticket go?
    default: Merge is refused as today and names the failing tests; the ticket returns to the implementer with those tests in its brief, without asking a person
    cites: [PIP-008]
    answer: null
    raised_by: null
  - id: Q3
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-115 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: REMOVE the repeat-block rule (WSP-010/R7, S11, mergeFailedTests and the INV-023 sentence about it) entirely; every full-merge failure simply reopens the ticket for the implementer as R2 says. The loop risk is accepted: flaky tests are handled by PROP-140 (rerun, flaky does not refuse), and a failure already on the base branch is named in the refusal for a person to see. This closes findings 1-3 and follow-ups 4 and 6. Follow-up 5: a changed path outside the project root forces the full testCommand for that check (no omission); state it in PIP-026/R1-R2."
    raised_by: overseer
---
Review of 2026-11-10. Every tester and implementer stage runs the project's whole test suite (14 min here), and those two roles are 77% of the 146 recorded agent-hours; spec merge then runs the whole suite again on the merged result. PROP-059 first tried running only the ticket's own scenarios in the tester's check (16 s against 188 s) and was withdrawn: review reproduced three ways it approved stages it should refuse (identifier-style test names never selected, errors lost when titles repeat, incomplete inventories). What I want instead: spec/config.json may name a second, optional test command for stage checks, for which the project uses its own runner's dependency knowledge (for example vitest related, or a changed-since-base mode) to run every test the stage's changed files could affect. check-report and ticket advance use it when it is set; without it they run the full command as today. spec merge always runs the full testCommand, so the full suite still stands between every ticket and the base branch. The stage checks that need the whole list of tests (a test for each in-scope scenario, tests for no scenario, test-first) must stay sound: say, for each, whether it reads the narrower run or needs the full list, and refuse rather than approve when the narrower run cannot answer. The spec must also say what happens when merge's full run fails a test no stage ran: who is told, and how the ticket gets back to a stage. PIP-008 is at 245 of its 250 lines, so new scenarios need a split or another home.
