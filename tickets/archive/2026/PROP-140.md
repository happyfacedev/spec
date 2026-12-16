---
id: PROP-140
type: proposal
title: A failing test is rerun once at every gate, and one that passes on the rerun is reported flaky instead of refusing
status: done
stage: null
touches: [PIP-009, WSP-006, PIP-020]
violates: []
depends_on: []
changed: [FMT-002/R14, FMT-002/S24, INS-001, INV-002, INV-023, PIP-006/R5, PIP-006/R10, PIP-006/R12, PIP-006/S8, PIP-006/S29, PIP-006/S35, PIP-008/R12, PIP-008/R14, PIP-008/S26, PIP-008/S29, PIP-009/R2, PIP-009/R3, PIP-009/S17, PIP-009/S30, PIP-010, PIP-010/R1, PIP-010/R2, PIP-010/R3, PIP-010/S22, PIP-020/R11, PIP-020/S1, PIP-020/S2, PIP-020/S4, PIP-020/S18, PIP-021/R5, PIP-021/R7, PIP-021/S2, PIP-021/S5, PIP-021/S17, PIP-022/R1, PIP-022/S4, PIP-024/S7, PIP-026/R1, PIP-026/R3, PIP-026/R4, PIP-026/S1, PIP-026/S4, PIP-026/S5, PIP-026/S11, PIP-032, PIP-032/R1, PIP-032/R2, PIP-032/R3, PIP-032/R4, PIP-032/R5, PIP-032/R6, PIP-032/S1, PIP-032/S2, PIP-032/S3, PIP-032/S4, PIP-032/S5, PIP-032/S6, PIP-032/S7, PIP-032/S8, PIP-032/S9, PIP-032/S10, PIP-032/S11, PIP-032/S12, PIP-032/S13, PIP-032/S14, PIP-032/S15, PIP-032/S16, WSP-006/R5, WSP-006/S16, WSP-006/S17, WSP-006/S28, WSP-007, WSP-010/R1, WSP-010/R2, WSP-010/R3, WSP-010/S1, WSP-010/S3, WSP-010/S4, WSP-010/S5, WSP-010/S7, WSP-010/S10, WSP-010/S12, WSP-010/S13, WSP-011/R2, WSP-011/R5, WSP-011/S3, WSP-011/S4, WSP-011/S9, WSP-011/S17, format.Config, format.Config.flakyRerun, pipeline.StageRecord, pipeline.StageRecord.flakyTests, pipeline.StageRecord.mergeFailures, pipeline.StageRecord.passed, pipeline.Stats, pipeline.StatsResult, pipeline.StatsResult.flakyTests, pipeline.TicketStats, pipeline.TicketStats.flaky, workspace.Merge, workspace.MergedTestsFail]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-140 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then approve if sound. Simplify file/suite clearing: drop message-line matching entirely. A failed file or suite entry clears only when the same entry (matched by its identity) is reported in the finished rerun and is not failed there; otherwise it refuses (covers Jest headings, beforeAll errors and JUnit suite errors without reading messages). Remove any message-comparison rule and data. Also: escape DEL and C1 controls as well as C0, naming one set in PIP-032/R5, WSP-011/R5 and PIP-020/R11; a failed test clears only when that test itself has a passing result in the rerun, by identity when either side gives one, else by name and only if the name is unique in both runs."
    raised_by: overseer
---
Field report from running the astro project through spec (notes items 20b, 20c). The owner is away; decisions are written here.

Load-sensitive tests on main pass alone and fail when several agents share the machine. They refused an urgent fix's implementer twice, for tests it never touched, and nearly blocked it. The merge gate already reruns a failing test command once and labels tests "flaky: failed, then passed on the rerun", but still refuses the merge; stage checks never rerun. A flaky label is computed and then ignored.

What I want, one policy at both gates (stage checks that already run tests and spec merge). Reviewer reports still run no tests:
- When a run has failing tests, spec reruns the test command once, filtered to only the failing tests when the command has a `{filter}` placeholder (one run per failing test name is not acceptable: one rerun, matching all of them), else the whole command.
- A test that failed and then passed on the rerun is flaky. It does not refuse the stage or the merge. The result says, after the verdict, "flaky: <test name> failed, then passed on the rerun" for each, and the accepted report's record stores the flaky test names.
- A test that fails on the rerun too refuses as today.
- The tester's test-first check is not affected: a test the tester must show failing is judged on the first run only, and a test that must fail and passes on rerun is not flaky but a problem as today.
- `spec stats` shows, per ticket, how many flaky tests were seen, and adds a section listing the test names seen flaky across tickets, with counts, most frequent first, so the owner knows which tests to fix.

Must still hold: a test that fails twice in a row is never accepted; no result without running the tests (INV-002, INV-015); test-run turns are unchanged, and the rerun is held inside the same turn.
