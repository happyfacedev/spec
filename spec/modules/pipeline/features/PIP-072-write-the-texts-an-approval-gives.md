---
id: PIP-072
title: Write the spec texts an approving spec review gives
module: pipeline
status: active
invariants: [INV-003]
---
## Intent
A spec review that approves may still want a sentence of the spec to read differently. It gives the unit and the exact new text, and the stage that follows may write that text and nothing else into the spec. So a small correction needs no round of "changes", and the code review sees which texts came this way.

## Behaviour
### S1: The build stage writes a given text
Given "PROP-215" in the build lane, whose spec review approved with one pipeline.ReviewFinding that cites "PRV-001/R2", which reads "- R2: One fallback per reply. No chains.", says "Follow-up: say it in one sentence" and has as pipeline.ReviewFinding.newText the whole rule "- R2: At most one fallback per reply, so no chains."
And its "implementer" stage changed that rule to exactly this text, besides its code and tests
When its otherwise valid done report is recorded through pipeline.AdvanceTicket
Then it is accepted, the stage's one commit holds the rule's new text, and pipeline.Advanced.next is what PIP-043 decides, not "spec-review" (R2, INV-003, PIP-001/R7)
And the same report is accepted when the stage left the rule as it was (R2)
And when a later fix stage of that ticket then writes the text, that does not send it to the spec-writer (R2, PIP-061/R1)

### S2: Any other spec change stays refused
Given the approval of S1, and an "implementer" stage that wrote "PRV-001/R2" with one word more than the given text, or wrote it exactly and also changed "PRV-001/S1"
When its done report is checked through pipeline.CheckReport
Then a problem is "the implementer never changes spec files; revert spec/modules/providers/features/PRV-001-stream.md" (R2, INV-003)
And it is the same when the stage first wrote its own text into the finding in the ticket's file (R2)
And when format.Config.protectedGlobs names that feature file, even the exact text is refused with "protected files may not change: revert spec/modules/providers/features/PRV-001-stream.md" (R2, INV-003)
And a merge stage that writes the exact text into that file, which did not conflict, is refused the same way (R2, PIP-060/R2)
And when a later spec review has asked for changes or approved without that text, the text allows nothing any more (R2)

### S3: Where the lane has a tester, the tester writes it
Given a full-lane proposal "PROP-201" with the approval of S1
When its "tester" stage writes the given text and its otherwise valid done report is checked through pipeline.CheckReport
Then no problem names the spec file (R2, INV-003)
But the same edit in its "implementer" stage is refused as in S2 (R2)
And when the given text changes the steps of a scenario, that scenario needs its failing test like one the spec-writer changed (R2, PIP-006/R3)
And in the docs lane the tester may write a rule's text or that of a scenario in pipeline.StageRecord.uncoveredScenarios, while a text for any other unit is refused as in PIP-005/S4 (R2, PIP-044/R4)

### S4: A text is given whole, for one unit, on an approval
Given "PROP-201" is in its "spec-review" stage with a clean tree
When a done report is checked through pipeline.CheckReport whose finding has pipeline.ReviewFinding.newText and the verdict is "changes", or the finding cites two units, or the text for "PRV-001/R2" starts with "- R3:", or a second finding gives a text for the same unit
Then the only problem is "newText needs verdict approve, one cited unit no other finding gives a text for, and that unit's whole text" (R1)
And a reviewer's finding with pipeline.ReviewFinding.newText gives the same problem (R1)
And a report in which several findings break the rule, such as the two that give a text for one unit, still has that problem once (R1)
But with verdict "approve" and the finding of S1, pipeline.ReportCheck.ok is true, and pipeline.StageRecord.findings keeps the text (R1)

### S5: The briefs show the texts, and the reviewer sees which were written
Given the approval of S1
When pipeline.Brief runs for the "implementer" stage of "PROP-215", and for its "reviewer" once the rule was changed to the given text
Then the implementer's "## Spec review findings" holds "- PRV-001/R2: Follow-up: say it in one sentence", then the given text in a fence it cannot close, and says that exactly this text may be written into the spec and nothing else (R3)
And its path guidance does not say that every spec change is refused (R3, PIP-017/R21)
And the reviewer's group holds the same line and text, with "(written as given)" after the cite, or "(not written)" when the unit's text at HEAD is not the given one (R3)
And a finding of that approval without a text is in neither brief, and stays in the ticket's history (R3)
And this version's spec-review prompt says to give a follow-up that only needs other words in one unit as newText, the implementer's and the tester's prompts say that a text their brief gives may be written into the spec, and the reviewer's says to judge the written ones with the diff, and that a text not written is by itself no reason for "changes" (R3)

### S6: A text lapses once its unit has changed
Given the approval of S1, after which "main" changed "PRV-001/R2" and the sync of a stage start, or a merge stage, brought that change to the branch of "PROP-215"
When its "implementer" stage writes the given text over the rule and its done report is checked through pipeline.CheckReport
Then a problem is "the implementer never changes spec files; revert spec/modules/providers/features/PRV-001-stream.md" (R2, INV-003)
And its brief held neither the text nor the finding, and its path guidance did not name "PRV-001/R2" (R3)
And it is refused the same way when a fix stage has corrected the rule since the approval, or when a sync renumbered the ticket's rule and "PRV-001/R2" is now a rule of "main" (R2, PIP-035/R1)
But when "main" changed only other units of that file, the text is accepted as in S1 (R2)

## Rules
- R1: Only a done spec-review "approve" may give a pipeline.ReviewFinding.newText. Its finding cites exactly one unit, a scenario, rule, invariant, contract or contract member that is in the spec, and no other finding of the report gives a text for that unit. The text is the unit's whole own text as the spec file is to hold it, starting with the unit's own heading or rule number and holding no other unit. A report that breaks this gives the problem of S4 once, however many of its findings do.
- R2: While that approval is the ticket's latest done spec-review stage, the stages that write the ticket's tests may replace the unit's own text with the given one: the tester where the lane has one, the build stage in the build lane, its fix stages included. A text counts only while the unit with the cited ID reads, in the commit the stage's changes are compared with, as it did in the commit that recorded the approval; once a sync, a merge stage or another stage has changed that, the text has lapsed. In the docs lane the approval credited the tests of the other scenarios (PIP-044/R2), so there only a rule or an uncovered scenario may be written. A stage's spec change is allowed when, blank space around a unit aside, it only puts given texts in place. In a fix stage such a change is left out before PIP-061/R1 judges the rest. Any other spec change is refused as PIP-005 says, protected files stay closed, and a merge stage gets nothing from this rule (PIP-060/R2). spec decides this from the stage's changes and those two commits in Git, and from the findings as committed before the stage. If any of them cannot be read, the check could not run (PIP-022/R1). A written text is held to lint, test first and the final review decision like any spec change of the branch. No stage must write one: when none does, the text lapsed, or the approval finished the ticket, the finding stays in the history.
- R3: A stage's brief holds each finding whose text R2 lets that stage write in "## Spec review findings", where PIP-012/S2 places the group, and its path guidance names their units. An ordinary reviewer's brief holds every such finding of the latest done spec-review stage, an approval, marked as in S5. The CLI compares the texts itself; no report says which were written. The texts are data, as ticket text is (PIP-012/R3). This version's prompts say what S5 says.

## Out of scope
- A unit to add or remove, and a text the review cannot give exactly: a "changes" of the spec review
- Text changes that answer a code review: PIP-061
