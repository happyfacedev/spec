---
id: PIP-030
title: Scope stage lint to the spec and the running ticket
module: pipeline
status: active
observes: [pipeline.StageRecord.refusals]
retired: [S4]
---
## Intent
The built-in lint step holds a stage to the spec and its own ticket file. A failed tickets command also prevents the stage from passing. Errors in other tickets' files are reported without failing that lint step.

## Behaviour
### S1: Another ticket's error does not hold a stage
Given "TASK-101" is in its reviewer stage with an otherwise valid done report
And while the reviewer stage is running, "TASK-102" gains the unknown dependency of LNT-014/S11 in its own worktree, while the spec and "TASK-101" stay free of lint errors
And "TASK-102" also has an unknown field as in LNT-014/S3
When the caller names "TASK-101" in pipeline.CheckReport or, in a separate run, in pipeline.AdvanceTicket
Then stderr includes "warning: TASK-102: depends_on TASK-404, which is not a ticket (another ticket; not this stage's problem)" (R1)
And the existing warning for the unknown field does not get that suffix (R1)
And the check gives "report ok" and exit code 0; with `--format json`, stdout remains a pipeline.ReportCheck with pipeline.ReportCheck.ok true and no problems
And advance records the stage without adding a refusal to pipeline.StageRecord.refusals

### S2: The stage still answers for its spec and its own ticket
Given the report of S1, an approval, and its foreign ticket error
And the committed spec has a lint error and "TASK-101" has a lint error for depending on a missing ticket
When the caller names "TASK-101" in pipeline.CheckReport or pipeline.AdvanceTicket
Then the refusal lists both the spec error and the dependency error for "TASK-101", and no done stage is recorded (R1)
And if the file declaring "TASK-101" is misnamed, its name error is also in the refusal; if the tickets come from the tracker, its dependency error is still in the refusal (R1, LNT-014/S5, LNT-014/S15)
And the foreign ticket error is still a warning as in S1 and is not included among the errors in the refusal

### S3: A broken file need not declare its ticket ID
Given the valid reviewer report for "TASK-101" of S1 and "tickets/TASK-102.md" with no frontmatter, as in LNT-014/S4, whose body mentions "TASK-101"
When the report is checked through pipeline.CheckReport
Then stderr includes "warning: tickets/TASK-102.md: ticket has no YAML frontmatter (another ticket; not this stage's problem)" and the report passes (R1)

### S5: A failed tickets command prevents a stage from passing
Given the tracker ticket "TASK-101" has a running reviewer stage with an otherwise valid done report
And the tickets command fails to list tickets as in LNT-014/S13
When the caller submits that report through pipeline.CheckReport for "TASK-101"
Then stderr starts with "Unknown TASK-101." and the exit code is 2 (R1, PIP-004/S17)
And the failed command does not get an "(another ticket; not this stage's problem)" warning (R1)

### S6: A ticket file named for the stage need not declare its ID
Given "TASK-101" is in its reviewer stage with a valid done report that approves, and the store reads that stage from "tickets/old-ticket.md", a misnamed file declaring "TASK-101" as in LNT-014/S5
And "tickets/TASK-101.md" has no frontmatter as in LNT-014/S4, and "TASK-102" has the dependency error of S1
When the caller names "TASK-101" in pipeline.CheckReport
Then the refusal includes the "L020" error "ticket has no YAML frontmatter" for "tickets/TASK-101.md" (R1, PIP-004/R4)
And the error for "TASK-102" is downgraded as in S1 (R1)

### S8: A review that asks for changes is recorded while a check is red
Given "PROP-201" is in its "reviewer" stage and, in a separate run, in its "spec-review" stage, with a clean tree
And a committed feature file is over its size budget, an error of rule L011, and an all-stage check command would exit 1
When a done report with verdict "changes" and one valid finding is recorded through pipeline.AdvanceTicket
Then the exit code is 0, the new pipeline.StageRecord has verdict "changes" and the finding, no check command starts, an "intent" entry included, and pipeline.Advanced.next is "implementer" after the reviewer and "spec-writer" after the spec review (PIP-004/R4, PIP-006/R13, PIP-036/R9)
And the review of a merge stage is recorded the same way (PIP-060/R5)
But with verdict "approve" the report is refused with the lint error and the command's failure, and nothing is recorded (PIP-004/R4, PIP-006/R13)
And the done report of the stage that follows is refused while either is still red (PIP-004/R4, PIP-006/R13)
And a "changes" report with a finding that names no class, or with an uncommitted "src/a.ts", is refused as before (PIP-004/R8, PIP-004/R15, PIP-007/S21)

### S7: A configured lint command still refuses on another ticket's error
Given "TASK-101" is in its implementer stage with a valid done report and passing tests
And format.Config.checkCommands runs standalone `spec lint` and the only lint error is the dependency error for "TASK-102" from S1
When the caller names "TASK-101" in pipeline.CheckReport
Then that lint command reports the error and exits 1 (R1, LNT-001/R1)
And the implementer's report is refused for the check command's failure (PIP-006/R7)

## Rules
- R1: This scope applies only to the lint step run by `spec check-report` and `spec ticket advance` themselves. A ticket file is the stage's own if it is named for the command's `<TICKET>` argument (`<tickets dir>/<TICKET>.md`, or the tracker's copy for that ID) or if it declares that ID. Neither the report's ticket nor IDs mentioned in a finding's text set the scope. Only errors from another ticket's file are downgraded. Each is written to stderr as "warning: <ticket>: <message> (another ticket; not this stage's problem)", using the file path in place of <ticket> when the finding has no ticket ID. A downgraded error does not refuse the report or cost an attempt. Existing warnings keep their normal handling without that line. A failed tickets command still refuses. A `spec lint` or `spec lint --ci` invoked by format.Config.checkCommands is standalone lint, with its usual findings and exit status (LNT-001/R1, PIP-006/R7).

## Out of scope
- Standalone lint and CI: LNT-001 and LNT-003
- Merge candidate lint: any error still refuses the merge (WSP-011/R2).
