---
id: PIP-001
title: Run each ticket type's stages in order
module: pipeline
status: active
decisions: [ADR-076, ADR-081, ADR-090, ADR-093]
retired: [S10, S16, S17, S18, S19, S26, S27, S28, S29, S30, S31, S32, S33, S36, S37, S38, R6, R10, R11]
invariants: [INV-004]
---
## Intent
Each ticket type and lane defines its stage order. A proposal's spec goes through spec review before test or code work. Behaviour changes are test first. The final reviewer runs when PIP-043 requires it. A blocked or reopened stage can resume, and a review that asks for changes is answered by one fix stage (PIP-061), subject to the round limit.

## Behaviour
### S1: A proposal reviews its spec before tests and reviews risky code
Given a ticket "PROP-201" whose tickets.Ticket.type is "proposal" and whose code change is risky under PIP-043
When its tickets.Ticket.history grows one done pipeline.StageRecord at a time through pipeline.AdvanceTicket, the "spec-review" one with pipeline.StageRecord.verdict "approve"
Then pipeline.Advanced.next is "spec-review" after "spec-writer", "tester" after "spec-review", "implementer" after "tester", "reviewer" after "implementer" (R1, INV-004)
And the first stage pipeline.StartStage accepts on an empty history is "spec-writer"

### S2: A risky bug fix runs tester, implementer, reviewer
Given a ticket "BUG-301" whose tickets.Ticket.type is "bug", whose history is empty and whose accepted code fix changes a path in format.Config.reviewRiskGlobs
When pipeline.StartStage is asked for each next stage in turn
Then the stages run in the order "tester", "implementer", "reviewer" (R1, INV-004)

### S3: A task runs implementer, reviewer
Given a ticket "TASK-101" whose tickets.Ticket.type is "task" and whose history is empty
When pipeline.StartStage is asked for "tester"
Then it fails with pipeline.StageRefused and the message "tester is not a stage of a task: implementer → reviewer" (R1)

### S4: Approve finishes the ticket
Given a task whose history is one done "implementer" pipeline.StageRecord with pipeline.StageRecord.reviewRequired true
When the reviewer's stage is recorded through pipeline.AdvanceTicket with pipeline.Report.verdict "approve"
Then pipeline.Advanced.status is "done" and pipeline.Advanced.next is null

### S5: A blocked stage resumes itself
Given a task whose last pipeline.StageRecord has role "implementer" and pipeline.StageRecord.result "blocked", and whose blocker questions have been answered
When the next stage is asked for through pipeline.StartStage
Then the next stage is "implementer" again, so starting "reviewer" fails with pipeline.StageRefused and the message "the next stage of TASK-101 is implementer, not reviewer" (R2)

### S6: Changes go back to the implementer, then straight to review
Given a proposal whose history is done "spec-writer", "tester", "implementer", then "reviewer" with pipeline.StageRecord.verdict "changes"
When the reviewer's stage is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer"
And once that implementer stage is done, pipeline.Advanced.next is "reviewer", not "tester" (R3)

### S7: A second round of changes is allowed
Given a proposal whose history is "spec-writer", "tester", "implementer", "reviewer" changes, "implementer", and whose reviewer stage is running again
When that reviewer's verdict "changes", its second, is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer" (R3)

### S8: A third round of changes blocks the ticket on a person
Given a task whose history is "implementer", "reviewer" changes, "implementer", "reviewer" changes, "implementer"
When a third "reviewer" stage with verdict "changes" and one pipeline.ReviewFinding is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "blocked" and pipeline.Advanced.next is null
And the last tickets.Question added has tickets.Question.kind "blocker", tickets.Question.raised_by "overseer" and tickets.Question.text "the reviewer asked for changes 3 times; a person must decide. How should TASK-101 proceed?" (R3)
And its tickets.Question.cites is [] (R13)

### S9: A ticket past its last stage cannot start again
Given a task whose history ends with a "reviewer" stage that approved
When pipeline.StartStage is asked for "reviewer"
Then it fails with pipeline.StageRefused and the message "TASK-101 has finished its pipeline"

### S11: A reopened stage runs next, and the pipeline continues from it
Given a risky proposal "PROP-206" under PIP-043 whose history is done "spec-writer", done "tester", "implementer" blocked, then a pipeline.StageRecord with role "tester" and result "reopened"
When pipeline.StartStage is asked for "implementer"
Then it fails with pipeline.StageRefused and the message "the next stage of PROP-206 is tester, not implementer" (R4)
And once "tester" is done, pipeline.Advanced.next is "implementer", and once that is done, "reviewer" (R1, R4)

### S12: A reopened stage after a round of changes
Given a task whose history is "implementer", "reviewer" changes, "implementer", then a pipeline.StageRecord with role "implementer" and result "reopened"
When the implementer's stage is done and recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "reviewer", and the reviewer's earlier "changes" still count toward the limit of R3 (R3, R4)
And if merge added the reopening as WSP-010 says, completing the implementer still sends it to the reviewer (R4)

### S13: One fix stage takes findings of every kind
Given a proposal "PROP-201" whose history is done "spec-writer", "tester", "implementer"
And its reviewer stage reports verdict "changes" with three pipeline.ReviewFinding, one with pipeline.ReviewFinding.spec true, one with pipeline.ReviewFinding.tests true and one with neither mark
When it is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer" and pipeline.Advanced.status is "open" (R3)
And pipeline.StartStage refuses "spec-writer" with the message "the next stage of PROP-201 is implementer, not spec-writer" (R3)
And the new pipeline.StageRecord.findings holds the three findings (R5)
And a finding with pipeline.ReviewFinding.tests true sends a bug and a task to "implementer" too (R3)
And when that reviewer stage was the review of a merge stage, the "implementer" stage that follows is the merge stage again and a fix stage for these findings, as PIP-060/S28 shows (R3, PIP-060/R10)

### S14: A fix that adds to the spec goes on from the spec-writer
Given the proposal of S13, whose fix stage added the scenario "PRV-001/S5" (PIP-061/S2)
When that stage and each one after it is recorded through pipeline.AdvanceTicket, the spec review approving
Then pipeline.Advanced.next is "spec-writer" after the fix stage, then "spec-review", "tester", "implementer" and "reviewer" (R4, R5, R7)
And the reviewer's earlier "changes" count toward the limit of R3 (R3)

### S15: A round recorded by an earlier version
Given "BUG-301" whose history is done "tester", "implementer", then "reviewer" with verdict "changes" and a pipeline.ReviewFinding with pipeline.ReviewFinding.spec true, recorded by an earlier version
When the developer runs `spec plan BUG-301` through tickets.Plan
Then the next stage shown is "implementer", and "reviewer" once that is done (R3)
And when the earlier version had already recorded a done "tester" after that review, the next stage shown is "implementer" too, and it is a fix stage (R3)

### S20: A spec review that asks for changes sends the proposal back to the spec-writer
Given a full-lane proposal "PROP-201" whose history is done "spec-writer"
And its "spec-review" stage reports verdict "changes" with one pipeline.ReviewFinding citing "PRV-001/S4"
When it is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "spec-writer" and pipeline.Advanced.status is "open" (R7)
And the new pipeline.StageRecord has role "spec-review", verdict "changes" and pipeline.StageRecord.findings holding that finding (R7)
And pipeline.StartStage refuses "tester" with the message "the next stage of PROP-201 is spec-writer, not tester"
And once that spec-writer stage is done, pipeline.Advanced.next is "spec-review" again, and after its "approve", "tester" (R1, R7)

### S21: A third round of spec review changes blocks the proposal on a person
Given a proposal "PROP-201" whose history is "spec-writer", "spec-review" changes, "spec-writer", "spec-review" changes, "spec-writer"
When a third "spec-review" stage with verdict "changes" and one pipeline.ReviewFinding is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "blocked" and pipeline.Advanced.next is null
And the last tickets.Question added has tickets.Question.kind "blocker", tickets.Question.raised_by "overseer" and tickets.Question.text "the spec-review asked for changes 3 times; a person must decide. How should PROP-201 proceed?" (R7)
And its tickets.Question.cites is [] (R13)
But a second "changes" from the spec review only sends the proposal back to the spec-writer (R7)

### S22: The spec review and the reviewer count their rounds apart
Given a proposal "PROP-201" whose history is "spec-writer", "spec-review" changes, "spec-writer", "spec-review" changes, "spec-writer", "spec-review" approve, "tester", "implementer"
When a "reviewer" stage with verdict "changes" and one pipeline.ReviewFinding with pipeline.ReviewFinding.spec true is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer", since the reviewer has asked for changes once (R3, R7)
And when a scenario its fix stage adds then sends it to the spec-writer, the spec review that follows may ask for changes twice more, and only a third "changes" blocks the proposal, since its approval started its count anew (R5, R7)

### S23: A proposal recorded before the spec review existed
Given a proposal "PROP-205" whose history, recorded by an earlier version, is one done "spec-writer" stage and no "spec-review" stage
When pipeline.StartStage is asked for "tester"
Then it fails with pipeline.StageRefused and the message "the next stage of PROP-205 is spec-review, not tester" (R1)
But a proposal whose history already holds a done "tester" stage after its "spec-writer" goes on to "implementer", and no spec review is asked for (R1)

### S24: Bugs and tasks have no spec review
Given a bug "BUG-301" and a task "TASK-101", each with an empty history, and each will change risky code under PIP-043 without editing the spec
When pipeline.StartStage is asked for "spec-review" on each
Then it fails with pipeline.StageRefused and the messages "spec-review is not a stage of a bug: tester → implementer → reviewer" and "spec-review is not a stage of a task: implementer → reviewer" (R1)
And their stages run as before: "tester", "implementer", "reviewer" for the bug and "implementer", "reviewer" for the task (R1)
And a task that names "spec/config.json" as machinery runs "implementer", which edits it, then "reviewer" (R7, PIP-005/R10, PIP-043/R1)

### S25: A hand-off runs the tester, then the reviewer when the tests pass
Given a risky proposal "PROP-201" under PIP-043 whose history is done "spec-writer", "spec-review" approve, done "tester", then an "implementer" pipeline.StageRecord with result "blocked" and pipeline.StageRecord.blockers holding one pipeline.Blocker with pipeline.Blocker.tests true
When pipeline.StartStage is asked for "implementer"
Then it fails with pipeline.StageRefused and the message "the next stage of PROP-201 is tester, not implementer" (R2, R8)
And once that tester's stage is recorded through pipeline.AdvanceTicket with pipeline.StageRecord.passed true, pipeline.Advanced.next is "reviewer"; with pipeline.StageRecord.passed false it is "implementer", and once that is done, "reviewer" (R8)
And a bug "BUG-301" whose history is done "tester", then such an "implementer" record, goes to "tester" the same way (R8)
But an "implementer" record with result "blocked" and no pipeline.StageRecord.blockers, as every earlier version recorded, is followed by "implementer", as in S5 (R2)
And a done "tester" record with no pipeline.StageRecord.passed is followed by "implementer" (R1)

### S34: A proposal with no lane takes the same route as the full lane
Given two proposals, "PROP-213" with no tickets.Ticket.lane key and "PROP-214" with tickets.Ticket.lane "full", each with an empty history and each changing risky code under PIP-043
When their stages are recorded one at a time through pipeline.AdvanceTicket, the spec review approving
Then each runs "spec-writer", "spec-review", "tester", "implementer", "reviewer" in that order (R1, R9)

### S35: A light lane leaves out only the stages it skips
Given a proposal "PROP-215" whose first pipeline.StageRecord has pipeline.StageRecord.lane "build", and whose history is done "spec-writer", "spec-review" approve, done "implementer", then "reviewer" with verdict "changes" and one pipeline.ReviewFinding marked neither spec nor tests
When the reviewer's stage is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.next is "implementer", and once that stage is done, "reviewer" (R3, R9)
And a third such "changes" blocks it on a person, as in S8 (R3, R9)
And a blocked "implementer" stage with no pipeline.StageRecord.lane is followed by "implementer" again, while a blocked or done one with pipeline.StageRecord.lane "full" is followed by "tester" (R2, R9, PIP-021/R10)

### S39: Where no tester stage is due, or a merge reopens the implementer, it runs as before
Given "TASK-101" whose history is done "implementer", then "reviewer" with verdict "changes" and no mark
And "PROP-215" in the build lane (PIP-021/R9) whose history is done "spec-writer", "spec-review" approve, "implementer", then such a "reviewer"
When pipeline.StartStage is asked for "implementer" on each
Then it accepts "implementer" on each (R12, PIP-021/R8, R9)
And it accepts it on "TASK-103", which had finished before the merge review of PIP-060/S26 approved with an open finding (R4)
But on a risky proposal "PROP-210" already widened to "full" from "build", with a refused merge, an "implementer" "reopened" entry and no done tester stage, the next stage is "implementer", as WSP-010/R2 says (R4, R12)
And once that implementer is done and a later "reviewer" says "changes" with no mark, pipeline.Advanced.next is "tester" (R12)

### S40: Only a finished review is a round
Given a task whose history is done "implementer", then three "reviewer" stages that reported blocked, each question answered, then a done "reviewer" with verdict "changes"
When pipeline.StartStage is asked for "implementer"
Then it accepts it, and does not ask for a person's decision: the three blocked stages count no round (R3)
And a proposal whose history holds three "spec-review" records with result "blocked", each with pipeline.StageRecord.verdict "changes" as an older version recorded them, then a done "spec-review" with verdict "changes", goes to "spec-writer" (R7)
And a third done "changes" after those still blocks the ticket on a person, as in S8 and S21 (R3, R7)

### S41: A merge stage and its review leave the order as it was
Given a proposal "PROP-201" whose history is done "spec-writer", "spec-review" approve, then an "implementer" "reopened" entry whose pipeline.StageRecord.conflicts names a spec file and a done "implementer" that resolved it
When pipeline.StartStage is asked for "tester"
Then it fails with pipeline.StageRefused and the message "the next stage of PROP-201 is reviewer, not tester" (R4, PIP-060/R5)
And once that reviewer says "changes", pipeline.Advanced.next is "implementer", though no tester stage has finished (R3, R12)
And once a later reviewer approves, pipeline.Advanced.next is "tester", not "spec-review", and neither that "changes" nor that approval alters the count of R3 (R3, R4, R7, PIP-060/R5)

### S42: An approval starts the count of rounds anew
Given a task "TASK-101" whose reviewer asked for changes twice and then approved, and which a refused merge then reopened (WSP-010/R2)
When its implementer stage is done and its next "reviewer" stage with verdict "changes" is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "open" and pipeline.Advanced.next is "implementer", though it is the third "changes" in the history (R3)
And the third "changes" after that approval blocks the ticket with the question of S8, which says "3 times", not 5 (R3, R13)
But a blocked "reviewer" stage between two "changes" starts no new count (R3)

## Rules
- R8: After a hand-off, an "implementer" record with result "blocked" that holds pipeline.StageRecord.blockers (PIP-008/R13), the tester runs. After a done tester stage whose pipeline.StageRecord.passed is true, apply PIP-043 to decide between final review and a done ticket; with it false or left out, the implementer runs next.
- R1: The full orders are proposal: spec-writer → spec-review → tester → implementer; bug: tester → implementer; task: implementer. After the accepted implementation, PIP-043 decides whether "reviewer" follows. The first stage of an empty history is the type's first stage. After a done role the order goes on from that role; a proposal whose last stage is a done spec-writer, whenever it was recorded, goes to spec review. History already beyond that stage from before spec review existed does not go back (S23). Admission diagnostics before the implementation decision show the order with "reviewer" as its possible last stage.
- R2: After a blocked stage, the same role's stage runs again, a hand-off (R8) and a build stage that gives up its lane (PIP-021/R10) aside.
- R3: After a reviewer "changes", whatever marks its findings carry, the implementer runs a fix stage (R12, PIP-061), then the reviewer again, skipping every other stage unless R5 names the spec-writer. A fix stage is an implementer stage, never a merge stage unless it answers a review of its own merge (PIP-060/R10), whose last earlier done stage, testers and build stages that gave up their lane (PIP-021/R10) aside, is a reviewer "changes". The ticket blocks on a person when the reviewer has asked for changes more than 2 times since its latest "approve", or since the ticket began when there is none, whatever the findings say. Only a done reviewer stage counts, as a round or as that approval: a blocked one judged nothing, whatever verdict an older version recorded on it. The review of a merge stage is neither (PIP-060/R5).
- R5: A proposal's finding is a spec finding if it has pipeline.ReviewFinding.spec true or cites a scenario listed as documented by the tester in the reviewer's brief (PIP-014/R6). The findings are kept in the reviewer's pipeline.StageRecord. A fix stage that changes more of the spec than the text its spec findings cite is followed by the spec-writer (PIP-061/R1), or refused when it is also a merge stage (PIP-060/R10). pipeline.AdvanceTicket refuses a new reviewer report on a bug or task if any finding has pipeline.ReviewFinding.spec true (PIP-004/R13).
- R4: A "reopened" entry as the last in the history makes its role the next stage, as a blocked stage does (R2); when that stage is done the order goes on from that role in the ticket type's pipeline. The entry is added by `spec ticket answer --back` (tickets), by a refused merge (WSP-010) or by a fix stage's record (PIP-061/R1). The one that starts a merge stage, and the stages after it until its review approves, follow PIP-060/R5 to R7 instead; then the order goes on as if they were not there, or for that approval's open findings (PIP-060/R6).
- R7: Every spec change must go through spec review before the tester or implementer may work on it. The proposal routes in R1 and PIP-021 enforce this; a bug or task that needs the spec changed uses a proposal. There are three exceptions, each read by the review that follows instead: a conflicting spec file that a merge stage resolves (PIP-060/R2, PIP-060/R5), the cited text a fix stage changes (PIP-061/R1), and the machinery a task names (PIP-005/R10, PIP-043/R1). A text the approving spec review itself gave needs no second one (PIP-072/R2). After a spec-review "approve" follow the lane's order. After "changes" the spec-writer runs, then spec review again; keep the findings in the spec review's pipeline.StageRecord. The proposal blocks on a person after more than two done "changes" rounds since the latest done spec-review "approve", counted as in R3. Spec-review and reviewer rounds count separately, and the approval of one leaves the other's count as it is.
- R9: Use the full orders in R1 unless a proposal runs a light lane under PIP-021. Resume and review loop rules apply in light lanes subject to their own allowed roles and the transitions in PIP-021 and PIP-044.
- R12: Where the ticket's pipeline has a tester stage, the implementer is never the next stage while no tester stage has finished done in its history: the tester runs instead, whichever rule would name the implementer, such as R2 and R3, and however the ticket came to run that pipeline, by a report that widens the lane or by a reopening (PIP-021/R3 to R4, R8, R10). Not held by it: a ticket whose pipeline has no tester stage, the build lane's stage (PIP-021/R9), a merge reopening with what resumes it (WSP-010/R2), and a merge stage (PIP-060/R1). A "reopened" entry as the last in the history is read as R4 says.
- R13: The question that blocks a ticket on a person at a round limit (R3, R7) cites no ID: it names neither the stage nor the unit under review, and its text says which role asked for changes and how many times in the current count.

## Out of scope
- Whether a ticket may start at all: the gate decides (tickets)
- The retired ticket-runner brief path is replaced by the main session's stage flow (CLI-007)
- Running stages of several tickets at once (workspace)
