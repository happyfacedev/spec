---
id: PIP-038
title: Refuse a spec-writer report whose changed list or neighbour answer the stage contradicts
module: pipeline
status: active
---

## Intent
The spec review sends a proposal back about twice before it approves. Mining the findings of the last 60 proposals (models/ROUNDS.md) found two claims of a spec-writer's report that the CLI can check itself, because the spec stage's own edits and `spec impact` already say the answer: a `changed` list that names units the branch never edits, and a C1 neighbours answer of na while `spec impact` reaches features. Both are refused before any project command starts, so the spec review does not spend a round on them.

## Behaviour
### S1: A changed list names a unit the branch leaves alone
Given the "PROP-201" of PIP-007/S11 is in its "spec-writer" stage, its branch changed only "ALP-001/S1" against the merge base, and the spec has the feature "BET-001"
And the done report's pipeline.Report.changed lists "ALP-001/S1" and "BET-001", and its checklist is complete
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "changed lists 1 unit the branch does not edit: BET-001; remove it from changed, or make the change" (R1)

### S2: A unit the branch edits, or holds an edit of, is accepted
Given the "PROP-201" of S1, whose branch changed "ALP-001/R1" and "ALP-001/S1" and the member "alpha.Widget.size" of the contract "alpha.Widget"
And the done report's pipeline.Report.changed lists "ALP-001", "ALP-001/R1", "alpha.Widget" and "alpha.Widget.size"
When the spec-writer's done report is checked through pipeline.CheckReport
Then no problem names changed (R1)

### S3: Many unedited units are named briefly
Given the "PROP-201" of S1, whose done report's pipeline.Report.changed lists 14 existing features that the branch does not edit
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "changed lists 14 units the branch does not edit: " followed by the first 12 IDs in ID order, " and 2 more", and "; remove them from changed, or make the change" (R1)

### S4: A removed unit and a name that is no unit give no problem here
Given the "PROP-201" of S1, whose branch removed the scenario "ALP-001/S2" and whose done report's pipeline.Report.changed lists "ALP-001/S2" and "NOPE-001/S1", which names no unit
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "changed lists NOPE-001/S1, which does not exist", which PIP-003 gives, and none says the branch does not edit a unit (R1)

### S5: A neighbours answer of na, with features that spec impact reaches
Given the "PROP-201" of S1, whose branch changed "ALP-001/S1" and "ALP-001/R1", and `spec impact PROP-201` reaches the feature "BET-001", which the branch does not change
And the done report's checklist gives C1 outcome na with a reason
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "checklist C1 is na, but spec impact reaches 1 feature (BET-001); cite the scenarios that show it still holds, or change it too" (R2)

### S6: Citing scenarios, or reaching no feature, is accepted
Given the "PROP-201" of S5
When the done report gives C1 outcome scenarios citing "BET-001/S1", or `spec impact PROP-201` reaches no feature and C1 is na
Then the spec-writer's done report gives no problem about C1 (R2)

### S7: An unbacked changed entry or a contradicted C1 answer stops the stage before commands
Given the "PROP-201" of S1 with the impact of S5, a changed implementer-owned path, and a configured all-stage check command and test command
When check-report with "--format json" or ticket advance with "--report -" checks a done report that lists "BET-001" as changed, gives C1 na, or does both
Then each invocation exits 1 before any configured command starts, and the refusal lists the applicable report problems and the path problem (R3, PIP-037/R1)
And the JSON check-report result classifies the changed-list and C1 problems as structural and the path problem as work (R3, PIP-037/R1)
And ticket advance counts one refusal attempt (R3, PIP-018/R3)

### S8: Only a done report with a known comparison is checked
Given a done spec-writer report whose branch could not be compared with the merge base, and a blocked one
When each is checked through pipeline.CheckReport
Then none gives the problems of S1 or S5 (R3)

## Rules
- R1: A done spec-writer report of a proposal lists as `changed` only units its branch edits against the merge base with the base branch. A unit is edited when it is added, changed, reworded or removed; a feature holds its scenarios and rules, so one edit of them backs the feature, and a contract and its members back one another. A listed ID that names no unit is PIP-003's problem. One problem names the unbacked units in ID order, at most 12, then the count of the rest.
- R2: A done spec-writer report of a proposal gives C1 as na only when `spec impact` for its ticket reaches no feature in either ring, counting the ticket's `changed` and the branch's edits as its changes, not the report's own `changed` list, and leaving out the features the branch changes. One problem names the count and the first 5 features.
- R3: The problems in R1 and R2 have class `structural` according to pipeline.Problem.kind and cause a refusal before any project command starts (PIP-037/R1). Ticket advance counts one refusal attempt (PIP-018/R3). They are checked only for a done spec-writer report of a proposal whose branch could be compared with the merge base.

## Out of scope
- Whether the scenarios a C1 item cites show that each neighbour still holds, which is the spec review (PIP-017); reviewers enforce it for some stages only, so it is not a check
- How `changed` reaches the ticket and the briefs (PIP-008/R3, PIP-014)
