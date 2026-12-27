---
id: PIP-044
title: Finish a spec-only proposal in the docs lane
module: pipeline
status: active
decisions: [ADR-081]
invariants: [INV-013, INV-031]
---
## Intent
Use the existing "docs" lane to clarify or complete the spec for behaviour that the code already provides. The spec-writer and spec review always run. A tester fills missing scenario coverage, and a proposal that stays in the lane finishes without an implementer or final reviewer.

## Behaviour
### S1: Missing coverage sends an approved spec to the tester
Given "PROP-210" is in the "docs" lane and its branch adds "PRV-002/S9", changes the steps of "PRV-002/S2" and rewords the title of "PRV-002/S3"
And the complete retained base report has a passing test covering "PRV-002/S2" under PIP-011 and no tests covering either other scenario
When a spec-review approval is accepted through pipeline.AdvanceTicket
Then the approval records pipeline.StageRecord.uncoveredScenarios ["PRV-002/S3", "PRV-002/S9"], keeps the proposal in the "docs" lane, and reports next "tester" and status "open" (R1, R2, INV-031)
And pipeline.StartStage accepts "tester", and asking for "implementer" instead exits 1 with "the next stage of PROP-210 is tester, not implementer" (R1, PIP-001)
And pipeline.Brief for the tester lists "PRV-002/S3" and "PRV-002/S9" under "## Uncovered scenarios", immediately after "## New in the spec" and before "## Features in scope", with the instruction "Write passing tests for these scenarios on the existing code." (R3)
And neither approval entry point starts a test command (R2)

### S2: Covered specs finish at spec approval
Given "PROP-210" is in the "docs" lane and its retained base report shows a pass and no failing test for every added, changed or reworded scenario and every scenario required by R5
When the spec review approval is accepted through pipeline.AdvanceTicket
Then it records pipeline.StageRecord.uncoveredScenarios [], pipeline.Advanced.status "done" and pipeline.Advanced.next null (R1, R2)
And the same holds without a retained report when there are no scenarios to check and no existing contract member or invariant was edited (R2, R5)
And an edit to more than one feature alone still qualifies for the docs lane (R1)

### S3: A docs tester proves the missing cases on existing code
Given the approved proposal of S1 is in its tester stage
When the tester adds a passing test for each recorded uncovered ID, and its otherwise valid done report is checked through pipeline.CheckReport and recorded through pipeline.AdvanceTicket
Then the tester check runs only the tests for "PRV-002/S3" and "PRV-002/S9" on the existing code, and credits the retained pass for the unchanged "PRV-002/S2" test without rerunning it (R3, R4)
And pipeline.Advanced.status is "done" and pipeline.Advanced.next is null (R4)
But when the tester leaves "PRV-002/S9" uncovered or its test fails, the report is refused and neither implementer nor reviewer is scheduled (R4)
And a report that introduces a source stub is refused with a problem "the docs lane cannot add a SPEC-STUB; report lane: full if code must change" (R4)

### S4: Failed coverage is distinct from missing coverage
Given a "docs" proposal in spec review changes "PRV-002/S2" and the only retained evidence is from the first test run of an earlier unfiltered `spec test` on the clean base, with any covering test named "PRV-002/S2 Fallback enabled"
When its approval is checked through pipeline.CheckReport or submitted through pipeline.AdvanceTicket
Then a complete report with that test failing refuses the approval with a problem "docs lane: PRV-002/S2 has a failing test: PRV-002/S2 Fallback enabled" (R2)
And a finished base report with that test skipped and no passing test covering the scenario refuses with "docs lane: PRV-002/S2 has tests but none passed" (R2)
And with no complete usable base report, such as when the only run ended early, advance exits 3 with "docs lane: no complete coverage report for the resolved base", starts no full-suite fallback, records no approval, and uses no report attempt (R2, PIP-022)
And advance records the scenario as uncovered when a complete base report has no covering test, even when an unrelated test fails (R2)
And checking or recording the approval starts zero test commands in each case. With format.Config.flakyRerun true, the retained first-run failure still refuses approval even when the test would pass on a second invocation (R2, PIP-032/R1)
And an approval report that claims a different uncovered list cannot change the measured decision (R2, INV-031)

### S5: Review changes return to the writer before deciding coverage
Given a docs proposal after a done spec-writer stage
When the spec review reports "changes" through pipeline.AdvanceTicket
Then the writer runs next, followed by spec review again, with no coverage command on the "changes" report (R1, R2, PIP-001/R7)
And when the next review approves, it matches the resolved base report against the rewritten scenario set instead of reusing the earlier list (R2)
And a report with pipeline.Report.lane "full" uses the full lane transition without the docs coverage check, even when the base report has missing or failing tests (R5)
And a docs tester that must widen the lane runs the full tester checks before its work can count as a finished full-lane test stage (R4, R5)

### S6: A failed merge sends the docs ticket back to its writer
Given a docs proposal is done and a full test run on its merge candidate reports an unresolved named failure
When workspace.Merge refuses the candidate and tickets.Plan or `spec next` chooses the next role for that ticket
Then the merge exits 1 with the failure diagnostic and "next: spec-writer", or workspace.MergeResult.next "spec-writer" in JSON, with the base unchanged (R6, WSP-010)
And the ticket is open with a null stage and a spec-writer reopening whose pipeline.StageRecord.mergeFailures names the failed test, with no change to its lane or questions (R6)
And the next role is "spec-writer" and its pipeline.Brief includes the failure under "## Merge test failures"; the next done writer report goes to spec review again (R6)

### S7: Older docs proposals keep their route
Given an open docs proposal was queued for its first reviewer before rollout
When tickets.Plan or `spec next` chooses the next role
Then the next role remains "reviewer" under the in-flight routing exception, and an already done docs proposal stays eligible for merge (PIP-043/R3, INV-013)

### S8: Existing contract and invariant edits need passing tests for every citation
Given a docs proposal edits the type of the existing member "prv.Provider.name" or changes the existing invariant "INV-101", and "PRV-002/S2" and "PRV-002/S3" cite the edited unit
And neither scenario changed, and only "PRV-002/S2" has a passing test in the retained base report
When its spec review approval is recorded through pipeline.AdvanceTicket
Then it records pipeline.StageRecord.lane "full" on that approval, leaves pipeline.StageRecord.uncoveredScenarios unset and reports status "open" and next "tester" under the full-lane checks (R5, PIP-021/R8)
And the same holds when one of the scenarios' only test is skipped or failing, or when no scenario cites the edited unit (R5)
But when both scenarios have a passing test and neither has a failing test, and there are no other affected scenarios, the approval finishes the ticket in the docs lane (R2, R5)

### S9: A branch cannot supply the policy for its own coverage
Given the resolved base's format.Config.testCommand is "base-tests {report}" and format.Config.testGlobs is ["tests/**"]
And a docs proposal changes "PRV-002/S2" and edits "spec/config.json" to set format.Config.testCommand to "fake-tests {report}" and format.Config.testGlobs to ["fixtures/**"]
When the spec review approval is checked or recorded
Then the docs shortcut cannot use a report for "fake-tests {report}" or treat "fixtures/fake.test.ts" as a test because of the branch's globs, and neither test command runs (R2, R5, INV-031)
And recording the approval moves the ticket to the full lane and names "tester" as next, even if the altered command would report a pass for "PRV-002/S2" (R5, PIP-021/R8)
But if the ticket inherited the old policy from the merge base and made no net config edit, a complete report for "base-tests {report}" on the resolved base with a passing "PRV-002/S2" test in "tests/" finishes the ticket, and a report for the inherited "fake-tests {report}" command alone gives the missing report outcome in S4 (R2)

### S10: A run of chosen scenarios on the base is not coverage
Given the project of PIP-063/S1 is on its clean base branch, at a commit no full run has tested, and a docs proposal in spec review changes only "PRV-002/S1"
When `spec test PRV-002/S1 PRV-002/S3` passes on that base through pipeline.RunTests by running only "test/prv.test.ts", and the proposal's approval is then submitted through pipeline.AdvanceTicket
Then advance exits 3 with "docs lane: no complete coverage report for the resolved base" and records no approval (R2, PIP-063/R6)
But once `spec test` with no ID has passed on that base, the approval finishes the ticket on that run's results, also when `spec test SET-001/S1` runs there after it (R2, PIP-063/R6)

## Rules
- R1: The "docs" lane selected under PIP-021/R2 runs spec-writer → spec-review → tester when needed. A done writer always goes to spec review. Apply R5 on approval. If the approval stays in the docs lane, at least one uncovered scenario sends it to the docs tester, and an empty list finishes the ticket. An implementer and final reviewer are unavailable on this route (PIP-043/R3 governs tickets already in flight).
- R2: Both pipeline.CheckReport and pipeline.AdvanceTicket match tests under PIP-011 against the branch's added, changed and reworded scenarios (PIP-014/R2) and the scenario citations required by R5. Resolve the base as in PIP-043/R2. Use its committed test policy, including format.Config.testCommand, format.Config.testGlobs and format.Config.flakyRerun, as WSP-010/R1 uses the base policy for merge. The retained evidence comes from the first test run of an earlier invocation: an unfiltered `spec test` (one given no ID, PIP-063/R6) on the clean base or the merge gate on a published candidate that became that base. Use a complete report for exactly that revision and test policy, with the first run's original outcomes. Only tests in paths classified as tests by the base can supply coverage. Checking or recording approval starts zero test commands, including when coverage data is missing or flaky reruns are enabled. For a nonempty scenario set without a usable report, follow PIP-022 with the problem in S4 unless R5 widens the lane. Among the ordinary affected scenarios, a failing test or tests with no pass refuses using S4. Otherwise record exactly the scenario IDs with no covering test, sorted by feature ID then scenario number, as pipeline.StageRecord.uncoveredScenarios. Ignore failures outside the scenario set. An empty set needs no report and records []. A non-approval or a transition to full under R5 records no coverage list. Reuse approval evidence only for the same resolved base, test policy, ticket tree and scenario set (PIP-008/R12).
- R3: The docs tester uses the most recent accepted spec-review approval after the latest done spec-writer. Its brief gives "## Uncovered scenarios" immediately after "## New in the spec" and before "## Features in scope" in the fixed order of PIP-012/S2. It shows the instruction in S1 and then the uncovered IDs in order, one "- <ID>" per line. "## New in the spec" keeps the delta and removed-scenario instructions under PIP-014/R4. Apply the usual tester checks with the test scope in R4. PIP-019 still requires its list of wrong implementations, including for added or changed scenarios already covered by the approval when PIP-019/R1 calls for an entry.
- R4: Require branch-added or branch-changed tests that pass for each recorded uncovered scenario. Run only tests covering those IDs, using the resolved base's test policy and exact name selection as in PIP-032/R2, with no unfiltered fallback. If selection or its results cannot be established, follow PIP-022; if a finished result lacks a required pass, refuse the report. Credit unchanged covering tests previously shown passing in the approval without running them again. Apply PIP-033/R1's proof requirement to the new or changed tests of previously uncovered added or changed scenarios, scoped to those tests and without a separate documentation declaration. For previously uncovered reworded scenarios a covering pass on the stage tree suffices. No failing test is required under PIP-006/R3. A docs tester cannot use source stubs. A done tester report that passes these checks finishes the ticket.
- R5: Work that must change code escalates with `lane: full` under PIP-021/R4. An approval of a ticket that changes the shared `spec/config.json` widens under PIP-021/R8 using the path in PIP-043/R1. If the spec diff edits an existing contract member or invariant under PIP-043/R5, every edited unit must have at least one citing scenario in the ticket spec. Check all its scenarios that still exist and cite it on either side of the diff. Unless every such scenario already has a covering pass and no covering failure under R2, the approval widens under PIP-021/R8. Evaluate widening before any ordinary docs coverage refusal. Missing coverage for other scenarios stays in the docs lane. A done tester report asking to widen uses full-lane tester checks. A reopened writer goes through spec review again and uses the new approval's coverage decision.
- R6: Merge still runs the full suite. When a refused merge meets the reopening conditions in WSP-010/R2 and R6, it reopens the docs ticket to the spec-writer and retains the docs lane.

## Out of scope
- Which test files the runner can select: PIP-026
- When a test renamed for a moved scenario counts as changed under R4: PIP-068
- Role file ownership outside the docs lane: PIP-005
