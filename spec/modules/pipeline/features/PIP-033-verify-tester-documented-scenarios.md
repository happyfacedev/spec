---
id: PIP-033
title: Verify claims of existing behaviour
module: pipeline
status: active
invariants: [INV-004, INV-015, INV-023]
---
## Intent
A tester who finds an added or changed scenario already satisfied by the base code can finish without rerunning the spec stages. Neither a spec-writer's nor a tester's claim exempts a scenario from the failing-test requirement until the CLI verifies it (PIP-006).

## Behaviour
### S1: The tester can document existing behaviour without another spec stage
Given a proposal whose branch added one scenario and changed another, the latest done spec-writer stage lists only the added one in pipeline.StageRecord.documents, and no implementer has run
And the tester changes a test of the changed scenario, adds a test of the added scenario and a SPEC-STUB line not used by either test, and its done report lists the changed scenario in pipeline.Report.documents and names both mutations required by PIP-019/R1
When the report is checked through pipeline.CheckReport with both scenarios' tests passing on the stage tree and in the proof run
Then pipeline.ReportCheck.ok is true without another spec stage (PIP-006/R3, PIP-006/R10, R1, INV-004)
And one proof run checks both claims with the tester's test files in place and the tester's stub absent; stderr includes "tests: running the proof run on the code before the build" (R1, PIP-024/R2, PIP-024/R4)
And the tester can also list the added scenario if the writer listed neither, provided the CLI verifies both on the proof tree (PIP-006/R11, R1)
But if the branch also added an undocumented scenario whose tests all pass on the stage tree, the report is refused for lack of a failing test of that scenario (PIP-006/R3, INV-004)

### S2: Passing on the tester's tree is not evidence that the base already passed
Given the report of S1 and a passing test of its claimed scenario on the stage tree
When pipeline.CheckReport checks the report with that test, or the test of the writer's claimed scenario, failing on the proof tree, skipped there, or missing from the proof results
Then each check refuses the report with a problem naming the scenario and why its test does not prove it already passes on the base code (R1, INV-004, INV-023)
And when the proof run gives no results at all, the check could not run under PIP-022/R1 with the reason prefixed "on the code before the build: ", and nothing is recorded (R1, PIP-024/R5, INV-015)

### S3: An unchanged passing base test cannot document a changed scenario
Given a proposal whose branch changed a scenario and edited the file holding the only test that covers it by PIP-011, but left that test unchanged, and the test passes on the stage tree and the proof tree
When pipeline.CheckReport checks an otherwise valid done report before the implementer, once with the scenario listed by the latest done spec-writer and once with it listed by the tester
Then each report is refused with a problem naming the scenario and saying it needs a passing test the branch added or changed (R1, PIP-006/R10, INV-004)
But a test of the changed scenario that the branch changes or adds and that passes on both trees lets the report pass (R1)

## Rules
- R1: For the provisional claims in PIP-006/R10, the CLI verifies both roles' claims together in one proof run on the proof tree of PIP-024/R2, with its notice and test-run turn (PIP-024/R4, PIP-009/R3), and its reason when no results are available (PIP-024/R5). The build lane uses its existing proof run for the same check (PIP-024/R3). Match tests to scenarios by PIP-011. Each claimed scenario must have at least one passing test and no failing test in the proof run; for a changed scenario at least one passing test must itself be added or changed by the branch compared with the same merge base. A skip, a test unchanged in a file the branch edited, a stage-tree pass, a kept result from a different tree or a claim in a report is not that evidence (INV-004, INV-023). Other scenarios' results do not decide these claims. The proof run is not rerun under PIP-032. A failed claim is a report problem (PIP-008/R11); the ordinary tester checks still use the stage tree.

## Out of scope
- Who may declare a scenario and which tests must still fail first (PIP-006)
- Whether the tests check what the scenario says (PIP-014/S11, PIP-019)
