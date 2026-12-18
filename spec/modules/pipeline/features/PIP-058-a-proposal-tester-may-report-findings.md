---
id: PIP-058
title: A proposal's tester may report findings about unchanged scenarios
module: pipeline
status: active
---

## Intent
A tester who finds an unchanged scenario's test failing outside the proposal's intent says so in its done report, as an advisory finding that the reviewer can read; it is never a verdict and never test evidence.

## Behaviour
### S1: A proposal tester's finding is not a review verdict
Given a done tester on "PROP-201" with usable results and the required coverage and test-first evidence, and a finding that cites an unchanged scenario and explains how its test failed outside the proposal's intent
When the report with just that unmarked finding and no verdict is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R1)
But setting verdict "approve", marking the finding spec or tests true, or sending it without a scenario cite is refused (PIP-004/R3, PIP-004/R6, R1)
And a done proposal tester report with an accepted unchanged-scenario finding keeps it whole in its own pipeline.StageRecord.findings and records no review verdict; the tester's next stage is unchanged (R1, PIP-008/R10)

### S2: An unchanged scenario's failing test is reported separately
Given "PROP-201" changes "OPT-003/S1" but not "OPT-003/S2", and "PROP-202" has its own separate change to another feature
When `spec next PROP-201` prepares the first proposal's tester task
Then the task still asks for a test for both scenarios, and tells the tester to report a failing test of the unchanged "OPT-003/S2" under findings, citing the scenario, describing the failure and saying it is outside this proposal's intent (PIP-006/R1, R1)
And checking and recording the done report with that finding and otherwise sufficient test evidence keeps the finding with "PROP-201", not "PROP-202"; the reviewer brief shows it in the tester's history record (R1, PIP-008/R10, PIP-012/R13)
But if the only failure is the unchanged scenario's test and the change to "OPT-003/S1" still requires a red test, the finding does not make the report pass (PIP-006/R3, R1)
And omitting the unchanged scenario's test still fails the inventory check (PIP-006/R1, R1)

## Rules
- R1: Only the reviewer and spec review set a non-null verdict. Findings in other roles' reports are allowed only on a done tester report for a proposal. On a proposal, the tester's task says to report each observed failing test for an unchanged in-scope scenario, describing the failure and saying it is outside the proposal's intent. Each tester finding cites at least one current scenario ID, may omit class, and carries neither pipeline.ReviewFinding.spec nor pipeline.ReviewFinding.tests true. A tester finding without a scenario cite gives "a tester finding must cite a scenario". Findings are observations, not test evidence; the usual required test and stage checks still decide acceptance.

## Out of scope
- Which tests a tester must write and what test evidence a done tester report needs (PIP-006)
- What a reviewer's verdict, findings and classes must hold (PIP-004)
