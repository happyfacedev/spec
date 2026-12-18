---
id: PIP-058
title: A proposal's tester may report findings about unchanged scenarios
module: pipeline
status: active
writes: [pipeline.StageRecord.findings]
---

## Intent
A tester reports observed failures for unchanged in-scope scenarios as advisory findings that the reviewer can read.

## Behaviour
### S1: A done proposal tester can submit an advisory finding
Given a proposal tester with an otherwise valid done report with no verdict and a pipeline.Report.findings entry citing an unchanged in-scope scenario and describing its failing test, with no review marks or class
When the report is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R1)
But setting a verdict, setting pipeline.ReviewFinding.spec or pipeline.ReviewFinding.tests true, or giving a finding with no citation of an unchanged in-scope scenario refuses the report (R1)
And a blocked tester or a tester on a bug cannot submit that advisory finding (R1)

### S2: An unchanged scenario's failing test is reported separately
Given "PROP-201" runs in the full lane, changes "OPT-003/S1", leaves "OPT-003/S2" unchanged and still requires a red test for "OPT-003/S1"
When the tester brief is printed directly through pipeline.Brief or included in the tester task, including in a project whose installed report form still reserves findings for reviews
Then the brief requires a test for both scenarios and tells the tester to report a failing test of the unchanged "OPT-003/S2" under findings, citing the scenario, describing the failure and saying it is outside this proposal's intent (PIP-006/R1, R1)
And the task says the brief's instruction governs if the installed report form restricts findings to reviews (R1)
When the tester submits that finding and a done report with otherwise sufficient evidence through pipeline.AdvanceTicket
Then the tester's own pipeline.StageRecord.findings holds the finding as submitted, its verdict is null and the ordinary next stage is the implementer (R1)
And the reviewer brief shows that finding with the latest done tester record, without placing it in "## Review findings" (R1, PIP-012/R13)
But with only the unchanged scenario's test failing, the proposal still fails the required red-test check for "OPT-003/S1" (PIP-006/R3, R1)
And if there is no test for "OPT-003/S2", a reported finding cannot satisfy the inventory check (PIP-006/R1, R1)

## Rules
- R1: A proposal tester's brief asks for an advisory finding in the done report for each observed failing test of an unchanged in-scope scenario. Cite the scenario, describe the failure and say it is outside the proposal's intent. The task says this instruction takes precedence over an installed report form that reserves findings for reviews. The CLI accepts these findings only from a done proposal tester with a null verdict. Each finding cites at least one unchanged in-scope scenario and carries neither pipeline.ReviewFinding.spec nor pipeline.ReviewFinding.tests true. Class is optional. Apply the ordinary test inventory and test-first requirements. Keep accepted findings whole under the tester's own record and show them in the reviewer brief under PIP-012/R13. Findings have no effect on the verdict or the stage order.

## Out of scope
- Which tests a tester must write and what test evidence a done tester report needs (PIP-006)
- What a reviewer's verdict, findings and classes must hold (PIP-004)
