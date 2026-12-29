---
id: PIP-061
title: Fix a review round in one stage
module: pipeline
status: active
decisions: [ADR-090]
invariants: [INV-003, INV-004, INV-009]
---
## Intent
One implementer stage, the fix stage (PIP-001/R3), answers a reviewer's "changes" in code, tests and the cited spec text, and the next review reads that fix (PIP-016/R7). In any stage, an implementer repairs a wrong test itself and lists the repair, so the reviewer can rule on it.

## Behaviour
### S1: One fix stage changes code, a test and the cited spec text
Given "PROP-201" in the full lane added "PRV-002/S4", and its reviewer asked for changes with one finding with pipeline.ReviewFinding.spec true citing "PRV-002/R1" and one with pipeline.ReviewFinding.tests true citing "PRV-002/S4"
And its fix stage changed "src/fallback.ts", the text of "PRV-002/R1" and the test of "PRV-002/S4" in "tests/fallback.test.ts", and that test fails on its assertion on the code before the ticket's first implementer stage
When its done report, with pipeline.Report.testEdits [{path: "tests/fallback.test.ts", scenario: "PRV-002/S4"}], is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "reviewer", and the stage's one commit holds the three changes (R1, R2, INV-003)
And the new pipeline.StageRecord.testEdits is the report's list (R3)
And the next stage is the same when the stage also changed the steps of "PRV-002/S3", which an unmarked finding cites and the reviewer's brief listed as documented by the tester (R1, PIP-001/R5)

### S2: Any other spec change goes to the spec-writer
Given the fix stage of S1 also added "PRV-002/S5"
When its done report is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "spec-writer", the commit holds all of the stage's changes, and tickets.Ticket.history ends with the done "implementer" record, then a "spec-writer" record with result "reopened" (R1, INV-009)
And the same holds when the stage instead edited "PRV-002/R2", which no spec finding cites, "spec/config.json" or a file only format.Config.specGlobs names (R1)
And it holds when the stage instead removed "PRV-002/S4" and its test, and lists the test file with "PRV-002/S4": the entry is accepted, and no proof run is made (R1, R2, R3)
And it holds for "PRV-002/R2" even when the report lists it under changed, or the stage added it to the finding in the ticket's file (R1)
And it holds when the stage ends as a hand-off: "spec-writer" is next, not "tester" (R1)
And after that hand-off and its route, the next implementer stage's done report is checked as in S4 for "PRV-002/S4"; if that stage hands off instead, a passing tester stage leads to the implementer again (R2, PIP-008/R14)
But when the fix stage is a merge stage that answers a review of its merge, its report with the added "PRV-002/S5" is refused, and no "spec-writer" record is added (R1, PIP-060/S28)

### S3: Without a spec finding the spec stays closed
Given a fix stage of "PROP-201" whose findings are not spec findings, or of "BUG-301", with "spec/modules/providers/contracts.md" uncommitted
When its done report is checked through pipeline.CheckReport
Then the only problem is "the implementer never changes spec files; revert spec/modules/providers/contracts.md" (R1, INV-003)
But in the build lane, a fix stage whose only spec change is the exact text the approving spec review gave for "PRV-001/R2" is accepted, and the reviewer runs next (R1, PIP-072/R2)

### S4: A test written for a tests finding must fail without the implementation
Given the fix stage of S1, but its changed test of "PRV-002/S4" passes on the code before the ticket's first implementer stage
When its done report is checked through pipeline.CheckReport
Then the only problem is "no test of PRV-002/S4 added or changed since the review fails on the code before the implementation; write one that fails there on what it asserts, or hand the test to the tester" (R2, INV-004)
And the problem is the same when another test of "PRV-002/S4", which no stage changed since the review, fails there on its assertion (R2)
And it is the same for "SET-001/S4" on "BUG-301", which violates that scenario and changes no spec, when the finding cites it and its new test passes there; with format.Config.scenarioTestCommand set, that proof runs only the files holding the scenario's tests (R2, PIP-041/R7)
But when in a separate run a hand-off committed the failing test, a tester stage followed and the next fix stage changes only the code, or nothing, that test serves its proof run and the report is accepted (R2)
But a failure there whose pipeline.TestCase.firstErrorLine holds "SPEC-STUB", from the tester's stub, is accepted (R2)
And no proof run is made when the tests finding cites only "PRV-001/S1", which the ticket neither changes nor violates (R2)

### S5: An implementer repairs a wrong test in its first stage
Given "PROP-201" is in its first "implementer" stage, and "src/fallback.ts" and a test of "PRV-002/S4" in "tests/fallback.test.ts" that contradicted its scenario are uncommitted
When its done report lists that file with "PRV-002/S4" in pipeline.Report.testEdits and is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true, and no proof run is made (R2, R3)
But an entry with "PRV-002/S99" gives the problem "testEdits names PRV-002/S99, which is not in the spec", and an entry in a tester's report gives "only the implementer lists testEdits" (R3)

### S6: The brief and the prompts say what a fix may change
Given the fix stage of S1 and this version's implementer and reviewer prompts
When `spec next` prepares the fix stage's task and then the reviewer's
Then "## Review findings" in the implementer's brief says that the spec text of "PRV-002/R1" may change, and that any other spec change sends the ticket back to the spec-writer (R4)
And that brief's path guidance says the same of the spec root, and does not say that the implementer never changes spec files (R4, PIP-017/R21)
And the implementer's prompt says to repair a test that contradicts its scenario, to write or strengthen the test a finding marked "tests: true" asks for, never to weaken one to make it pass, and to hand off only a test it cannot repair from the scenario or cannot prove, and its report form holds "testEdits: []" (R4)
And the reviewer's prompt says to cite, in a finding marked "spec: true", each unit whose text must change, in one marked "tests: true" the scenario whose test is missing or weak, and to judge each test the implementer changed against its scenario (R4, R5)

### S7: A merge stage that starts in place of a fix stage is not one
Given the reviewer's findings of S1, and a clash with the base in "src/one.ts" that starts a merge stage in place of the fix stage (PIP-060/R1)
When the merge stage's done report is recorded through pipeline.AdvanceTicket
Then no proof run is made, and pipeline.Advanced.next is "reviewer", whose "## Diff" is that of PIP-060/S15 (PIP-001/R3, PIP-016/R7)
And once that review approves, the next "implementer" stage is the fix stage of S1 (PIP-001/R3, PIP-060/R6)
And when the merge stage also changed "tests/other.test.ts", which did not conflict, and lists it with a scenario and a reason, the report is accepted, still with no proof run (PIP-060/R2)

### S8: A finding that asks for a test names its scenario
Given "PROP-201" is in its "reviewer" stage
When a done report with verdict "changes" and one finding with pipeline.ReviewFinding.tests true that cites only "PRV-002/R1" is checked through pipeline.CheckReport
Then the only problem is "a finding marked tests: true cites no scenario; cite the scenario whose test is missing or weak" (R5)

## Rules
- R1: On a proposal, a fix stage after a review with a spec finding (PIP-001/R5) may change the spec. When its spec changes only edit the own text of units those findings cite, the reviewer runs next. After any other spec change, such as a unit added, removed or not cited, a text given under PIP-072/R2 aside, the record, a hand-off's included, is followed by a "reopened" spec-writer entry (PIP-001/R4); a fix stage that is also a merge stage is refused for it instead (PIP-060/R10). spec decides this from the stage's commit, generated files aside, and from the findings as committed before the stage. If either cannot be read, the check could not run (PIP-022/R1). Protected files stay closed.
- R2: The first done implementer stage after a reviewer's "changes", builds that gave up their lane (PIP-021/R10) and merge stages aside, needs a proof run (PIP-024/R2 to R6) for each scenario that a finding of that review marked pipeline.ReviewFinding.tests cites and PIP-006/R2 or PIP-006/R3 would hold to test first. That stage is the done fix stage or, when a hand-off went back through the spec-writer (R1), the first done implementer stage after it. The failing test PIP-024/R3 asks for must be one added or changed since that review, by whichever stage, compared as in PIP-033/R1 against the review's commit. In the build lane the stage's own proof run serves. Elsewhere those scenarios, also on a branch that changes no spec, are the only ones PIP-024/R3 and the file selection of PIP-041/R7 apply to, the code is that of PIP-024/R2 with the tester's stubs as they were before the ticket's first implementer stage, an error whose line holds "SPEC-STUB" counts as an assertion (PIP-006/R8), and the texts say "before the implementation" for "before the build" and offer no `lane: full`. A hand-off gets no proof run, and until that stage is done the implementer always follows its tester (PIP-008/R14).
- R3: pipeline.Report.testEdits covers the test files an implementer must list under PIP-005/R1, in a done report or a hand-off (PIP-008/R13), and the stage's record keeps it. Each scenario it names is in the spec, or was when the stage started. Only an implementer's report may hold it.
- R4: The brief of a fix stage names the units whose text may change (R1), whatever the project's role prompt says. This version's prompts say what S6 says.
- R5: Each finding a reviewer's report marks pipeline.ReviewFinding.tests cites at least one scenario, so R2 has one to prove.

## Out of scope
- The order of stages and the round limit: PIP-001
- The hand-off that remains for a test only the tester can fix: PIP-008/R13, PIP-057
- Applying a patch the reviewer wrote
