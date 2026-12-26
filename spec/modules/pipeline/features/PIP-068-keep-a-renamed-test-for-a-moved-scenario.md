---
id: PIP-068
title: Keep a renamed test for a moved scenario
module: pipeline
status: active
invariants: [INV-004, INV-015]
---
## Intent
A docs proposal can move a scenario to another feature, as `spec split` does. Its test already passed on the base under the old ID, so the docs tester only renames it. No body change or duplicate test is needed to finish the ticket.

## Behaviour
### S1: Renaming the test is enough for a moved scenario
Given docs proposal "PROP-210" moved "PRV-002/S2" to "PRV-004/S1" with the same steps, recording `moved: {S2: PRV-004/S1}` in "PRV-002", and its approval recorded pipeline.StageRecord.uncoveredScenarios ["PRV-004/S1"]
And the complete base report has "PRV-002/S2 Fallback disabled" passing
And the tester changes only that test's title, to "PRV-004/S1 Fallback disabled", and it passes on the stage tree and the proof tree
When the otherwise valid done report is checked through pipeline.CheckReport and recorded through pipeline.AdvanceTicket
Then pipeline.ReportCheck.ok is true and pipeline.Advanced.status is "done" (R1, PIP-044/R4)

### S2: A renamed test can sit in a feature group and another file
Given the proposal of S1, but the base test is the Dart test "S2 Fallback disabled" in the group "PRV-002", reported as "PRV-002 S2 Fallback disabled"
And the tester moves it with the same body to another test file, as "S1 Fallback disabled" in the group "PRV-004"
When the otherwise valid done report is checked through pipeline.CheckReport with that test passing on both trees
Then pipeline.ReportCheck.ok is true (R1, PIP-011/R2)

### S3: A title that changes beyond the ID is judged as before
Given the proposal of S1, but the tester's new title is "PRV-004/S1 Reply stops"
When the otherwise valid done report is checked through pipeline.CheckReport
Then the only problem is "docs lane: PRV-004/S1 needs a passing test that the branch added or changed" (R1, PIP-044/R4)

### S4: A rename without a recorded move is refused
Given the renamed test of S1, but the branch retired "PRV-002/S2" and added "PRV-004/S1" with the same steps and no `moved:` entry
When the otherwise valid done report is checked through pipeline.CheckReport
Then the only problem is the one of S3 (R1)

### S5: A scenario whose steps changed needs a changed test
Given the renamed test of S1, but the branch also changed what a step of "PRV-004/S1" says
When the otherwise valid done report is checked through pipeline.CheckReport
Then the only problem is the one of S3 (R2, INV-004)

### S6: Rewritten citations leave the steps the same
Given the renamed test of S1, and the branch moved rule "PRV-002/R2" to "PRV-004/R1" in the same split, so the moved step that cited "(R2)" cites "(R1)"
When the otherwise valid done report is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R2)
But if "(R2)" became "(R1)" while `moved:` maps "PRV-002/R2" to "PRV-004/R2", the only problem is the one of S3 (R2)

### S7: A test that did not pass on the base is refused
Given the renamed test of S1, passing on the stage tree and the proof tree, but the complete base report has "PRV-002/S2 Fallback disabled" skipped, or failing
When the otherwise valid done report is checked through pipeline.CheckReport
Then in each case the only problem is the one of S3 (R1)

### S8: A renamed test that no longer passes is refused
Given the renamed test of S1, but it is skipped on the stage tree
When the otherwise valid done report is checked through pipeline.CheckReport
Then the only problem is the one of S3 (R1, PIP-044/R4)

### S9: A copy beside the old test is not a rename
Given the proposal of S1, but the tester keeps "PRV-002/S2 Fallback disabled" and adds a copy of it titled "PRV-004/S1 Fallback disabled"
When the otherwise valid done report is checked through pipeline.CheckReport
Then the only problem is the one of S3 (R1)

### S10: An uncertain old test is refused
Given the renamed test of S1, but the merge base holds a second test titled "PRV-002/S2 Fallback disabled" with another body, which the tester deletes, or the file of the old test cannot be read for the comparison
When the otherwise valid done report is checked through pipeline.CheckReport
Then in each case the only problem is the one of S3 (R1)

### S11: A missing base report leaves the stage running
Given the renamed test of S1, but no complete report for the resolved base is kept when the tester finishes
When the otherwise valid done report is submitted through pipeline.AdvanceTicket
Then it fails with pipeline.CheckCouldNotRun, exits 3 with "docs lane: no complete coverage report for the resolved base", records nothing and uses no report attempt (R3, INV-015)
But when the tester also changed what the test asserts, the report is accepted without a base report (R3, PIP-044/R4)

## Rules
- R1: For the docs tester's check, a test the branch only renamed counts as the added or changed test PIP-044/R4 requires, when all of this holds. The branch moved a scenario of the merge base to the uncovered ID, and the old feature's `moved:` entry names that ID (FMT-004/R5). The test's reported name is the old one with only the old ID replaced by the new, in the same form (PIP-011/R1, PIP-011/R2). The merge base has exactly one definition with the old name, the stage tree has none, and that definition is unchanged under PIP-033/R1 and PIP-033/R2, in whatever file. The base report of PIP-044/R2 has the old name passing and not failing. The rest of PIP-044/R4 still applies, including the passes on both trees. If a condition does not hold or the source leaves it uncertain, judge the test without this rule.
- R2: R1 applies only when the moved scenario has the steps it had at the merge base. Compare them with each scenario or rule ID, short or full, read as the unit it names, and each unit the branch moved read as its new ID.
- R3: Read the base report only for a test that meets every other condition of R1. If there is no usable one, the check could not run (PIP-022/R1), with the problem of PIP-044/S4.

## Out of scope
- Moves the merge base already records
- Documentation claims in the full and build lanes, where a moved scenario counts as added and its renamed test can already prove it (PIP-014/R9, PIP-033/R1)
- The wrong implementation the tester names for the new ID (PIP-019/S8)
- Renaming the tests: the tester does it, no command does
