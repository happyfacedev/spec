---
id: PIP-007
title: Keep a spec stage from losing IDs, leaving rules unshown or skipping a case
module: pipeline
status: active
decisions: [ADR-051, ADR-058]
invariants: [INV-001, INV-003, INV-006]
---
## Intent
A proposal's spec stage may add and change units, but never loses an ID, never changes a rule without the scenarios that show it, and never finishes without saying how it covered each item of the case checklist. A done spec-writer report gives one pipeline.ChecklistItem for each of C1 to C6 and C8: the scenarios, invariant or question that cover it, each an ID that exists, or na with the reason it does not apply; a C8 item cites no question that is still open, because an external fact nobody verified holds the ticket (INV-006). The CLI checks only that each item is there, says why, and cites what exists; whether the cover is enough is the reviewer's to judge. `check-report` compares the spec in the working tree with the spec at the merge base of HEAD and the resolved base revision (PIP-046/R1), unit by unit, and refuses a done spec-writer stage that deleted a unit, took a number off `retired:`, brought a removed unit back, or changed a rule, an invariant or a screen while none of the scenarios showing it changed. It also refuses a scenario or rule number that another running ticket's recorded spec stage already took on its own branch, since a spec stage may add to features beyond its ticket's touches, where `spec plan` could not keep the two apart. The same refusal covers every new top-level numbered unit (an invariant, a decision, a feature or a screen), and its message names the number to take instead, so two tickets that each add "the next invariant" are told apart in the stage that adds it, not at the next stage's footprint check. The same comparison tells the tester which scenarios must start red, and the later briefs what is new. The spec review that follows judges the cover; its own report is held to a verdict and to findings that cite what exists, and it changes no file.

## Behaviour
### S1: A removed scenario is retired
Given the base spec has "SET-001/S3", and the branch deleted it without adding S3 to `retired:` of "SET-001"
When the spec-writer's done report for a proposal is checked through pipeline.CheckReport
Then a problem is "SET-001/S3 was removed; add S3 to retired in SET-001, so its number is never reused" (R1, INV-001)

### S2: Any other removed unit stays as a tombstone
Given the base spec has the feature "CNV-009", and the branch deleted its file
When the spec-writer's done report is checked through pipeline.CheckReport
Then a problem is "CNV-009 was removed; keep it as a tombstone with status: removed instead" (R1, INV-001)
And the scenarios of that deleted feature give no problem of their own, nor does a member whose contract was deleted with it

### S3: A retired number stays retired
Given the base spec lists S9 in `retired:` of "PRV-001", and the branch took it off
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "PRV-001/S9 was taken off retired; a retired number stays retired" (R2, INV-001)

### S4: A removed unit never comes back
Given the base spec has "INV-001" with status removed, and the branch set it to active
When the spec-writer's done report is checked through pipeline.CheckReport
Then a problem is "INV-001 was removed and is active again; a removed ID is never reused, so give the new unit a new ID" (R2, INV-001)

### S5: A changed rule needs a changed scenario
Given the branch changed rule "ALP-001/R1", which only "ALP-001/S1" cites, and left "ALP-001/S1" as it was
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "ALP-001/R1 changed, but no scenario that shows it did (ALP-001/S1); change them to show the new rule, or add one" (R3)

### S6: A changed invariant needs a changed scenario
Given the branch changed "INV-001", shown only by "ALP-001/S1", and left that scenario as it was
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "INV-001 changed, but no scenario that shows it did (ALP-001/S1); change them to show the new invariant, or add one" (R3)

### S7: A screen whose states or copy changed needs a changed scenario
Given the branch changed the `## States` of "UI-001", cited only by "ALP-001/S1", and left that scenario as it was
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "UI-001 changed, but no scenario that shows it did (ALP-001/S1); change them to show the new screen, or add one" (R3)
But a change to the screen's `## Layout` alone is a rewording and gives no problem (R4)

### S8: A new scenario title over the same steps is a rewording
Given the branch renamed "ALP-001/S1" from "Widget made" to "A widget is made" and kept its steps
When the tester's done report is checked through pipeline.CheckReport
Then "ALP-001/S1" is not among the scenarios that must start red (R4)

### S9: A rule nothing shows may change alone
Given the branch changed a rule that no scenario cites
When the spec-writer's done report is checked through pipeline.CheckReport
Then that rule gives no problem (R3)

### S10: Only a proposal is compared
Given a bug or a task in any stage, or a proposal outside its spec-writer and tester stages
When its done report is checked through pipeline.CheckReport
Then none of the removal, retired and changed-rule checks (R1 to R4) runs

### S11: A complete checklist is accepted
Given "PROP-201" is in its "spec-writer" stage, its branch added "PRV-001/S4", the spec has "INV-002", and the ticket's question "PROP-201#Q1" of kind "external" has an answer
And the done report's pipeline.Report.checklist holds C1 scenarios with ids ["PRV-001/S4"], C4 invariant with ids ["INV-002"], C8 question with ids ["PROP-201#Q1"], and C2, C3, C5 and C6 each na with a reason
When the spec-writer's done report is checked through pipeline.CheckReport
Then no problem names the checklist (R5, R6, R7)

### S12: Every item is reported once
Given the "PROP-201" of S11, whose done report's pipeline.Report.checklist has no entry for C3
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "the checklist has no entry for C3 (concurrency and ordering); add one: scenarios, invariant or question with the IDs that cover it, or na with the reason it does not apply" (R5)
And a report with no checklist at all gives that problem for each of C1, C2, C3, C4, C5, C6 and C8, in that order, with the labels "neighbours", "environment axes", "concurrency and ordering", "trust boundaries", "fail closed", "preserved behaviour" and "external facts" (R5)
And a checklist with two entries for C1 gives the problem "the checklist has 2 entries for C1; give one" (R5)

### S13: Not applicable needs a reason
Given the "PROP-201" of S11, whose C2 entry has outcome na and no reason
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "checklist C2 is na without a reason; say why it does not apply" (R6)
And a reason of only spaces gives the same problem (R6)

### S14: Any other outcome cites what covers it
Given the "PROP-201" of S11, whose C1 entry has outcome scenarios and ids []
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "checklist C1 is scenarios but cites no ID; cite what covers it" (R6)
And a C4 entry with outcome invariant and ids ["PRV-001/S4"] gives "checklist C4 cites PRV-001/S4, which is not an invariant" (R6)
And a C1 entry with outcome scenarios and ids ["INV-002"] gives "checklist C1 cites INV-002, which is not a scenario" (R6)
And a C8 entry with outcome question and ids ["PRV-001/S4"] gives "checklist C8 cites PRV-001/S4, which is not a question" (R6)

### S15: A cited ID must exist
Given the "PROP-201" of S11, whose C1 entry cites "PRV-001/S9" and whose C8 entry cites "PROP-201#Q7", while the spec has no "PRV-001/S9" and the ticket has no question Q7
When the spec-writer's done report is checked through pipeline.CheckReport
Then the problems are "checklist C1 cites PRV-001/S9, which does not exist" and "checklist C8 cites PROP-201#Q7, which does not exist" (R6)
But if the merge-base spec already lists "PRV-001/S9" as retired and the report lists it under pipeline.Report.changed, the same C1 problem is reported (R6, R12)

### S16: An unverified external fact holds the stage
Given the "PROP-201" of S11, but "PROP-201#Q1" has no answer yet
When the spec-writer's done report is checked through pipeline.CheckReport
Then the only problem is "checklist C8 cites PROP-201#Q1, which is still open; an external fact nobody verified holds the ticket: report blocked with a blocker marked external: true" (R7, INV-006)
And once "PROP-201#Q1" has an answer, the same report is accepted (R7)
And a C8 entry that cites the open question "PROP-201#Q2" of kind "blocker", or the open question "PROP-201#Q3" of kind "preference" with a default, is refused the same way: "checklist C8 cites PROP-201#Q2, which is still open; an external fact nobody verified holds the ticket: report blocked with a blocker marked external: true", and likewise for "PROP-201#Q3" (R7)
But a C2 entry with outcome question that cites an open preference with a default gives no problem (R6, R7)

### S17: A blocked spec-writer stage needs no checklist
Given "PROP-201" is in its "spec-writer" stage and its report is blocked with one pipeline.Blocker whose pipeline.Blocker.external is true, and holds no checklist
When it is checked through pipeline.CheckReport
Then pipeline.ReportCheck.ok is true (R8)
And with a checklist that has only a C1 entry, citing "PRV-001/S9", which does not exist, it is still accepted (R8)

### S18: Other stages are never asked for a checklist
Given a done tester report on "PROP-201", a done implementer report on "TASK-101" and a done tester report on "BUG-301", none of them holding a checklist
When each is checked through pipeline.CheckReport
Then no problem names the checklist (R8)

### S19: The spec review sets a verdict, and changes cite what they are about
Given "PROP-201" is in its "spec-review" stage with a clean tree
When a done spec-review report is checked through pipeline.CheckReport
Then with no pipeline.Report.verdict the problem is "the spec-review sets verdict: approve or changes" (R9)
And with verdict "changes" and no pipeline.Report.findings the problem is "verdict changes needs at least one finding: { cites, text }" (R9)
And with verdict "changes" and one finding with cites ["PRV-001/S4"], which exists, and class "C1", pipeline.ReportCheck.ok is true and no problem names a checklist, verdict or finding (R8, R9)
And with verdict "approve" and one finding of class "C6" whose text starts "Follow-up:", pipeline.ReportCheck.ok is true (R9)

### S20: A spec review's finding cites IDs that exist, and carries no mark
Given "PROP-201" is in its "spec-review" stage with a clean tree, and its done report has verdict "changes"
When a report whose one finding has cites [] is checked through pipeline.CheckReport
Then the problem is "each spec-review finding cites at least one ID" (R9)
And a finding citing "PRV-001/S9", which does not exist, gives "spec-review finding cites PRV-001/S9, which does not exist" (R9)
And a finding with pipeline.ReviewFinding.spec true or pipeline.ReviewFinding.tests true gives "spec-review findings take no spec or tests mark: every one goes back to the spec-writer" (R9)

### S22: A shared new scenario or rule ID does not refuse a report
Given "PROP-077" has a recorded unmerged spec stage adding a scenario and a rule in a feature, and the spec-writer of "PROP-063" independently adds different units under the same IDs in that feature
When the otherwise valid done report for "PROP-063" is checked through pipeline.CheckReport
Then the report passes without a collision problem or a renumbering commit; neither branch changes (R10)
But if the other branch lands before the report check, the check still neither refuses nor renumbers just for that collision; the next start sync or merge candidate handles it (R10, PIP-035/R1)

### S23: A shared new invariant number does not refuse a report
Given "PROP-092" has an unmerged recorded spec stage, and its spec and the running spec-writer's tree of "PROP-094" independently add different invariants under the same ID
When the otherwise valid done report for "PROP-094" is checked through pipeline.CheckReport
Then the report passes without a collision problem, and neither branch changes (R10)
And the same holds for independent additions of a decision, a feature or a contract member (R10)

### S24: A screen number another running spec stage took is still refused
Given "PROP-092" has a recorded spec-writer stage not merged into "main", and its branch added the screen "UI-004"
And "PROP-094" adds a different screen using "UI-004", and "UI-004" is the highest screen number used on either branch or the base
When the spec-writer's done report for "PROP-094" is checked through pipeline.CheckReport
Then the problem is "UI-004 is also new on ticket/PROP-092, whose spec stage is recorded; take UI-005, or wait for PROP-092 to merge" (R11)
And a module or a contract both branches added is not numbered, so this check names no number for it (R11)
But once "PROP-092" is merged into the base, this check no longer reports that collision; standalone lint against the base reports L035 (R11, LNT-018/R1)

### S25: The suggested screen number is free on every branch compared
Given "PROP-092" and "PROP-095" each have a recorded spec-writer stage not merged into "main", "PROP-092" added "UI-004", and "PROP-095" added "UI-004" and "UI-005" with other text
And "PROP-094" added "UI-004" with yet other text, and neither its branch nor "main" has a higher screen number
When the spec-writer's done report for "PROP-094" is checked through pipeline.CheckReport
Then the problem suggests the next screen number above those used on the base, in this tree and on every compared branch (R11)
And a report that takes the suggested number gives no problem about it, unless a branch compared has since added that number too (R11)

### S27: Several refused screen IDs get distinct suggestions
Given "PROP-092" has a recorded spec-writer stage not merged into "main", and its branch added "UI-004" and "UI-005", each with its own text
And "PROP-094" independently added screens under those IDs with different text
When the spec-writer's done report for "PROP-094" is checked through pipeline.CheckReport
Then the problems suggest distinct free screen numbers in order, starting with the next free screen number (R11)

### S26: A report cannot hide a screen ID it added
Given the "PROP-094" of S24, whose done report lists a changed unit "ALP-001/S1" and not "UI-004"
When the spec-writer's done report is checked through pipeline.CheckReport
Then the problem about "UI-004" is the one S24 gives, because the added units are read from the branch and not from pipeline.Report (R11)

### S21: The spec review changes nothing
Given "PROP-201" is in its "spec-review" stage and "spec/modules/providers/features/PRV-001-stream.md" is uncommitted
When a done or a blocked spec-review report is checked through pipeline.CheckReport
Then the only problem is "the spec-review edits no files; revert spec/modules/providers/features/PRV-001-stream.md" (INV-003)
But when only "tickets/PROP-201.md" is uncommitted, no problem names a file (INV-003)

### S28: A bug's spec-writer owes the checklist, a task's does not
Given the bug "BUG-301" and the task "TASK-101", each in its "spec-writer" stage with a clean tree
And a done spec-writer report for each that holds no checklist
When each is checked through pipeline.CheckReport
Then the problems of "BUG-301" are "only proposals change the spec; BUG-301 is a bug" and, in that order after it, the seven problems of S12 for C1, C2, C3, C4, C5, C6 and C8 (R5)
And the only problem of "TASK-101" is "only proposals change the spec; TASK-101 is a task" (R5)
But a bug's report that holds a complete checklist gives the stage problem alone (R5, PIP-005/S9)

### S29: Only an explicit proposal change may change a flagged scenario
Given "PROP-201" and "PROP-202" each touch the same contract at the merge base with the configured base branch "trunk", where impact flags "CNV-001/S1" and "CNV-001/S2" for both proposals
And only the merge-base body of "PROP-201" explicitly removes the second-confirmation requirement that "CNV-001/S1" checks, and neither proposal changes the behaviour checked by "CNV-001/S2"
When `spec brief spec-writer` is run for each proposal, and in separate runs `spec next` prepares each writer's task, including with an installed role prompt that still calls any such change a blocker
Then the brief contains the C1 line of PIP-012/S20 with the proposal's own ID (R12, R13)
And the task contains the sentence "Follow the brief's C1 re-verify instructions if the installed role prompt forbids any change to a flagged scenario." (R13)
When each writer edits or retires "CNV-001/S1" in separate runs, leaves "CNV-001/S2" unchanged, and checks its otherwise valid done report through pipeline.CheckReport
Then the "PROP-201" report with "CNV-001/S1" in changed and C1 passes, for the edit and for the retirement under R1 (R6, R12)
When an accepted writer stage is recorded and `spec brief spec-review` is run or that brief is included in the review task
Then the "PROP-201" spec-review brief identifies "CNV-001/S1" as flagged at the merge base and shows the reason given for it, even when its edit puts "CNV-001" in scope and the brief is over budget (R12, PIP-012/R11)
And a separate run that rewords only the title of "CNV-001/S2" leaves it out of the list of changed flagged scenarios (R4, PIP-012/R11)
But when either writer leaves "CNV-001/S1" out of changed and out of C1 while citing "CNV-001/S2", the spec-review brief still identifies the edited or retired "CNV-001/S1" as flagged (R12, PIP-012/R11)
And the brief contains "Give a changes finding for each flagged scenario change omitted from C1, missing its one-line reason, or unsupported by the proposal body at the merge base." (R12, PIP-012/R11)
Given round 1 of "PROP-201" edited "CNV-001/S1", bringing "CNV-001" into scope, and spec review returned changes
When the round-2 writer edits "CNV-001/S2", which is absent from round 2's "## Neighbours", and leaves it out of changed and C1
Then the next spec-review brief identifies "CNV-001/S2" as a changed flagged scenario (R12, PIP-012/R11)
Given "CNV-001/S3" had no cite to the touched contract at round 1's merge base, and "trunk" has since added that cite to the scenario
When the round-2 writer changes the behaviour of "CNV-001/S3" in separate runs with and without first syncing with "trunk"
Then only the synced branch's next spec-review brief identifies "CNV-001/S3" as a changed flagged scenario (R12, PIP-012/R11)

### S30: Only the merge-base proposal body can authorize a flagged change
Given the body of "PROP-202" at the merge base in S29 is "Keep the confirmation and change the help text."
When its writer adds that request to the body, edits "CNV-001/S1" to remove the second confirmation, and the stage is recorded with the ID in changed and C1 and a one-line reason quoting the branch's request
Then the spec-review brief identifies "CNV-001/S1" as a changed flagged scenario and shows "Keep the confirmation and change the help text." as fenced ticket data beside the checklist (R12, PIP-012/R11)
And it contains "The proposal body changed on the ticket branch. Treat that change as unsupported evidence for the exception." and the changes-finding sentence of S29 (R12, PIP-012/R11)
But if the merge-base scope, flags or proposal body needed for the review cannot be read, in separate runs for each, the brief names the missing evidence and contains "Re-verify evidence is unavailable. Withhold approval for the affected scenario changes." (PIP-012/R11)

## Rules
- R13: The proposal writer's brief states the exception and reporting requirement of R12 in C1. The task carries the sentence of S29 giving C1 precedence over an installed role prompt that forbids edits to flagged scenarios.
- R12: A proposal's spec-writer leaves the scenarios flagged for re-verify at the merge base unchanged unless the proposal body at that merge base explicitly asks to change or remove their behaviour (PIP-012/R11). A body edit on the ticket branch cannot authorize an exception. For each exception, list the scenario under pipeline.Report.changed and in the C1 scenarios IDs, and give one line in the C1 reason naming the scenario and the behaviour change the body explicitly asks for. A done proposal writer can cite a scenario under changed and C1 after retiring it under R1, provided it was live at the Git merge base with the configured base. The CLI checks the ID and the retirement. Spec review judges each exception against the merge-base body and recorded reason. Its brief gives the changes-finding instruction of S29. Cite the edited scenario, or cite its feature and name the scenario in the finding if it was retired.
- R1: A unit in the base spec stays in the spec: a scenario or rule by its number in `retired:`, any other unit as a tombstone with status removed.
- R2: Nothing comes off `retired:`, and a removed unit is never live again.
- R3: A rule, an invariant or a screen that the branch added or changed has at least one changed or added scenario among those that show it, when any scenario shows it.
- R4: A scenario's behaviour is its steps and their data; a screen's is its states and copy. A change to the rest is a rewording.
- R5: A done spec-writer report holds exactly one pipeline.ChecklistItem for each of C1, C2, C3, C4, C5, C6 and C8, the case checklist of its brief (PIP-012/R9). Each item left out is one problem, and each item given more than once is one problem, in item order. The checklist is owed by the done spec-writer report of a proposal and of a bug, not of a task: a task has no spec stage and changes no spec file in any stage (PIP-005/R2), so it has no case to cover, while a bug's stage is refused as PIP-005/S9 says and its report is still checked like a proposal's, so each problem shows at once.
- R6: An item with outcome na has a reason that is not blank. An item with any other outcome cites at least one ID, and each ID it cites exists and fits the outcome, with the C1 retirement exception of R12: a scenario for scenarios, an invariant for invariant, a question of the ticket or of a spec unit, written `<owner>#Q<n>`, for question. One problem per ID.
- R7: A C8 item cites no question that is still open, whatever its kind: an external fact the stage could not verify ends the stage blocked, with a blocker marked pipeline.Blocker.external (INV-006).
- R8: R5 to R7 hold a done spec-writer report only. A blocked one need not give a checklist, and one it gives is not checked; no other role's report is asked for one.
- R9: A done spec-review report sets pipeline.Report.verdict to "approve" or "changes"; "changes" needs at least one finding. Each spec-review finding, under either verdict, cites at least one ID, each ID a unit of the spec or a question of the ticket that exists, and carries neither pipeline.ReviewFinding.spec nor pipeline.ReviewFinding.tests true. A blocked spec-review report is not asked for a verdict.
- R10: Checking a report neither renumbers nor refuses an independently added scenario, rule, contract member, invariant, decision or feature solely because another branch independently added the same ID, whether or not that branch has landed. Renumbering happens at sync (PIP-035/R1), not at the report check.

- R11: A done spec-writer report is refused for a screen it independently added under the same ID as a different screen added on another in-flight ticket's branch with a recorded spec-writer stage, each checked against its own merge base with the configured base. The problem is "<ID> is also new on ticket/<ticket>, whose spec stage is recorded; take <next ID>, or wait for <ticket> to merge", one per ID, naming the lowest-numbered such ticket. The next suggested screen number is above the highest screen number on the base, in the stage's tree or on any compared branch, including tombstones. Several refused screens get distinct suggestions in ascending order of their original IDs. A branch already merged into the base is not compared by this check; standalone lint with `--base` or `--ci` reports a reused screen ID against the base as L035 (LNT-018/R1).

## Out of scope
- Lint's own checks on `retired:` and tombstones (lint)
- What counts as showing an invariant or citing a screen (format)
- Whether a checklist item's cover is enough: the spec review (PIP-017), and later the reviewer
- A checklist in another role's report (PIP-004) and the checklist's shape (PIP-003)
