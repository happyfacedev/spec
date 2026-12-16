---
id: PROP-134
type: proposal
title: A test run that ended early is a check that could not run, never a list of tests that cover nothing
status: done
stage: null
touches: [PIP-022, PIP-010, PIP-006, PIP-026]
violates: []
depends_on: []
changed: [ADP-003/R2, ADP-003/S11, PIP-004, PIP-006, PIP-006/R5, PIP-006/R12, PIP-006/S6, PIP-006/S35, PIP-008/R12, PIP-008/S25, PIP-008/S26, PIP-009, PIP-009/R1, PIP-009/R2, PIP-009/S2, PIP-009/S6, PIP-009/S29, PIP-010/R2, PIP-010/R3, PIP-010/R5, PIP-010/S3, PIP-010/S5, PIP-010/S6, PIP-010/S13, PIP-010/S16, PIP-010/S17, PIP-010/S18, PIP-010/S19, PIP-010/S20, PIP-010/S21, PIP-022, PIP-022/R1, PIP-022/R2, PIP-022/R3, PIP-022/S1, PIP-022/S2, PIP-022/S3, PIP-022/S4, PIP-022/S5, PIP-022/S6, PIP-022/S7, PIP-022/S8, PIP-022/S9, PIP-024, PIP-024/S10, PIP-026/R3, PIP-026/R5, PIP-026/R6, PIP-026/S7, PIP-026/S8, PIP-026/S11, PIP-026/S14, WSP-006/R5, WSP-006/S3, WSP-006/S16, WSP-007, WSP-010/R1, WSP-010/R2, WSP-010/R3, WSP-010/S3, WSP-010/S5, WSP-010/S8, adopt.GapReport, adopt.GapReport.scenariosWithoutTests, adopt.GapReport.testsWithoutScenario, pipeline.Advanced, pipeline.Advanced.problems, pipeline.CheckCouldNotRun, pipeline.CheckReport, pipeline.NoTestResults, pipeline.ReportCheck, pipeline.ReportCheck.problems, pipeline.TestRun, pipeline.TestRun.error, pipeline.TestRun.exitCode, pipeline.TestRun.tests, workspace.MergedTestsFail]
questions: []
---
Field report from running the astro project through spec (notes items 1, 9e, 19a, 19a-2). The owner is away; decisions are written here.

Seen: a Flutter run died partway ("Bad state: Cannot close sink while adding stream" after 8,242 tests) and spec refused the stage with "no test covers DPR-001/S5", although that test exists and would have passed; the refusal cost an attempt. Another run was interrupted by the project's own runner at its cutoff (exit 143, a partial report), the next suite never started, and spec refused with "no test covers MEN-001/S6" plus "(sidecar suite failed)". A partial run with exit 143 was also kept in the test-run cache and reused by the next record.

What I want:
- A run that ended early counts as a check that could not run (PIP-022): not a refusal, uses no attempt, exit 3, and the problem says which way it ended early. Ended early means any of: the test command was killed by a signal or exited 128+n; the report is cut off or its runner marks the run as not finished (vitest/jest `success:false` with no failed test and fewer tests than expected is NOT enough on its own; use only signals the report format really carries, such as a Dart/Flutter stream without its final `done` event, a JUnit file cut off, a jest/vitest report whose `testResults` hold a suite with a run-level failure message and no assertions); or the report holds a run-level error entry.
- "no test covers X" is claimed only after a run that finished. When a run ended early, those lines are not shown; the could-not-run problem is shown instead, first and alone.
- When the run did finish and also carries a run-level error message, that message is shown before any per-test problem.
- A run that ended early is never kept in or read from the test-run cache; only a finished run is reused.

Must still hold: a run that finished with real failing tests is refused exactly as today; a report with another, field-level problem is still refused (PIP-022/S4); INV-002 and INV-015 (no result without running the tests) are unchanged. Use concrete report shapes from PIP-010 in the scenarios.
