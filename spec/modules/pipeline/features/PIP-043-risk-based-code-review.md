---
id: PIP-043
title: Run the final reviewer for risky code changes
module: pipeline
status: active
decisions: [ADR-081, ADR-090]
invariants: [INV-031]
---
## Intent
Spec review checks every spec change. The final reviewer checks code changes to sensitive paths, changes that span features, and code delivered with an edit to an existing contract member or invariant. It also reads every test an implementer repaired (PIP-061), since only a reader can tell a repair from a weakened test.
On low-risk tickets no one judges the quality of the tester's list of wrong implementations. PIP-019 still checks that the required entries are present, and the final reviewer judges their quality on risky tickets.

## Behaviour
### S1: Low-risk code goes to merge
Given "PROP-201" has spec review approval and a done tester stage, and its ticket branch changes code only in "src/provider.ts" for one feature
And no path matches format.Config.reviewRiskGlobs and no existing contract member or invariant changed
When its done implementer report is accepted through pipeline.AdvanceTicket
Then the record has pipeline.StageRecord.reviewRequired false, pipeline.Advanced.status is "done", and pipeline.Advanced.next is null (R1, R3)
And a subsequent pipeline.StartStage for "reviewer" exits 1 with "PROP-201 is done" (R3, PIP-002/S6)
And workspace.Merge still applies its normal merge checks (R3)

### S2: A configured gate path requires review
Given the configured base's spec/config.json sets format.Config.reviewRiskGlobs to ["src/gate/**"]
And the ticket branch deletes "src/gate/check.ts" and adds "src/check.ts" in its place in code paths
When its done implementer report is accepted through pipeline.AdvanceTicket
Then pipeline.StageRecord.reviewRequired is true, pipeline.Advanced.status is "open", and pipeline.Advanced.next is "reviewer" (R1, R2, R3)
But when the base key is absent or [], with no other risk criterion, the same code change is done and has no next stage (R2)
And a changed symlink path "src/other/check.ts" pointing into "src/gate/" or a path "src/Gate/check.ts" does not match "src/gate/**" (R2)

### S3: Two directly affected features require review
Given a proposal's branch changes code outside format.Config.reviewRiskGlobs and edits two scenarios in "PRV-001" and one in "PRV-002"
When its done implementer report is accepted through pipeline.AdvanceTicket
Then the next stage is "reviewer" even if its tickets.Ticket.touches names only "PRV-001" (R1, R4)
But if the three scenarios are all in "PRV-001", and "PRV-002" is in scope only through a shared contract, it is done with no next stage, absent another risk criterion (R1, R4)
And a bug with code changes and tickets.Ticket.violates naming "PRV-001/S1" and "PRV-002/S1" also goes to "reviewer" even though it edits no spec file (R1, R4)

### S4: An edit to one existing contract member or invariant is enough
Given a ticket's code changes affect a single feature and match no configured risk path
When its done implementer report is accepted through pipeline.AdvanceTicket for each case
Then the next stage is "reviewer" if the spec diff changes the type or description of an existing contract member, removes that member, edits an existing invariant or removes that invariant (R1, R5)
But adding only a new contract member and a new invariant, or only adding a use of an unchanged member or invariant, leaves the ticket done with no next stage (R1, R5)

### S5: A review already in progress keeps its round
Given a pipeline.StageRecord.reviewRequired true led to a reviewer and the reviewer recorded "changes"
When the next implementer's accepted report through pipeline.AdvanceTicket removes the only originally risky change
Then the record still has pipeline.StageRecord.reviewRequired true and the reviewer runs again; the earlier completed round still counts (R3, PIP-001/R3)
And a reviewer that has already started or asked for changes under an earlier version also continues under the existing review loop (R3)

### S6: The other entry points use the same recorded decision
Given a bug's implementer hands tests back to the tester (PIP-008/R13)
When the tester's report is recorded through pipeline.AdvanceTicket with pipeline.StageRecord.passed true
Then the tester's record carries pipeline.StageRecord.reviewRequired true and the next stage is "reviewer" when the combined ticket change is risky, or false and status "done" with next null when it is low-risk (R1, R3)
And for the true case, tickets.Plan and `spec next` select "reviewer" even if the configured list subsequently changes (R3, INV-031)
And the same decision applies to a "build" implementer's accepted report and after an implementer reopened by a refused merge (R3)

### S7: Test-only work finishes without a final reviewer
Given a tests-lane proposal that completes through its tester, or a full-lane task whose accepted implementer report changes only tests
When the last report is recorded through pipeline.AdvanceTicket
Then pipeline.Advanced.status is "done" and pipeline.Advanced.next is null, even when tests cover two features (R1, R3)

### S8: Review policy and diff use one comparison
Given an implementer report is being recorded on a ticket whose only change is "src/gate/check.ts" and whose resolved base risk list is empty
When the configured base tip moves after the CLI resolves it, adding "src/gate/**" to format.Config.reviewRiskGlobs
Then the first advance ends with status "done" and no next role using the original tip's policy, and a fresh advance of an equivalent stage resolves the new tip and names "reviewer" as next (R2, INV-031)
But when the base or ticket comparison cannot be read, or the base config or its format.Config.reviewRiskGlobs cannot be read or is invalid, pipeline.CheckReport exits 1 with pipeline.ReportCheck.ok false and a problem starting "final review: cannot determine ticket changes: " (R2, INV-031)
And when the committed base config is unavailable, the check starts no test command (R2, PIP-046/R3)
And for the same report with no other problem, pipeline.AdvanceTicket exits 3 with pipeline.CheckCouldNotRun and the same problem, uses no report attempt, keeps the stage running, and records no done stage or merge eligibility (R2, PIP-022/R1)

### S9: Work in flight keeps its route at rollout
Given a ticket already started a stage before rollout
When tickets.Plan or `spec next` reads its history, or pipeline.AdvanceTicket records its next stage
Then a low-risk full-lane implementation, passed tester hand-off, successful tests-lane tester or done build stage that previously led to final review still leads there (R3)
And a docs proposal already queued for its first reviewer still goes there, and one with reviewer changes and an implementer due still goes to its implementer (R3)
And a history already done stays eligible for merge (R3)
And a legacy docs or tests proposal with no recorded stage-start routing base still takes its legacy route if its first history entry alone claims a pipeline.StageRecord.routingBase (R3, PIP-046/R1, INV-031)
But a proposal filed before rollout with no stage started uses the new routing, including in the build lane (R3)

### S10: A ticket cannot reclassify its own paths or config edit
Given the base tip's "spec/config.json" lists ["src/gate/**"] in format.Config.reviewRiskGlobs and classifies "src/gate/check.ts" as code
And a full-lane proposal changes "src/gate/check.ts" and changes "spec/config.json" to clear format.Config.reviewRiskGlobs and list "src/gate/**" under format.Config.specGlobs or format.Config.testGlobs
When its otherwise valid implementer report is recorded through pipeline.AdvanceTicket
Then pipeline.StageRecord.reviewRequired is true and the next role is "reviewer" (R1, R2)
And review is also required if the branch inherited the same exclusions from the merge base, its only net edit is "src/gate/check.ts", and the base tip removed those exclusions after the split (R1, R2)
And if the sole edit is to "spec/config.json", the next role is still "reviewer", even with an empty base risk list (R1)
But when the base classifies a changed path as a test, spec, generated or ticket path, and that path is the only change and is outside "spec/config.json", a matching base risk glob alone does not require the reviewer (R1, R2)

### S11: Model tooling edits require final review
Given the configured base uses this project's model path policy (FMT-002/S32)
And a full-lane task touches one feature and changes just one of "models/run.ts", "models/guard.ts", "models/workspace/check.ts" or "models/completeness/surface.ts"
When a done implementer report is accepted through pipeline.AdvanceTicket
Then pipeline.StageRecord.reviewRequired is true and the next role is "reviewer" for each change (R1, R2, R3)
But when the only edit is to "models/workspace/turns.gate.json" or "models/pipeline/stage_order.faults.ts", pipeline.StageRecord.reviewRequired is false and the ticket is done (R1, R3)

### S12: A test an implementer repaired always gets a review
Given the low-risk "PROP-201" of S1, whose implementer also changed one test in "tests/fallback.test.ts"
When its done report, with pipeline.Report.testEdits [{path: "tests/fallback.test.ts", scenario: "PRV-002/S4"}], is accepted through pipeline.AdvanceTicket
Then pipeline.StageRecord.reviewRequired is true and pipeline.Advanced.next is "reviewer" (R1, R3, INV-031)
And the same holds on a bug whose implementer changed only that test file, and when a hand-off recorded the list and the tester's stage then passes (R1, R3)
But once a reviewer has approved, a later low-risk implementer stage that a refused merge reopened and that lists no test edit is done with no next stage (R1)

### S13: A machinery task is always reviewed
Given the base has an empty format.Config.reviewRiskGlobs and lists ".spec/bin/**" as generated, and "TASK-900" names ".spec/bin" and "AGENTS.md" in tickets.Ticket.touches
When its done implementer report is accepted through pipeline.AdvanceTicket, once with only ".spec/bin/spec.cjs" changed and once with only "AGENTS.md" changed
Then each time pipeline.StageRecord.reviewRequired is true and pipeline.Advanced.next is "reviewer" (R1, R3)
But a task that touches a unit and changes only ".spec/bin/spec.cjs" is done with no next stage, as before (R1)

## Rules
- R1: At the final review decision, a task that names machinery (PIP-005/R10) requires review whatever it changed. On every other ticket, an added, edited or removed `spec/config.json` requires review even if there is no code change. So does a pipeline.StageRecord.testEdits recorded since the last done reviewer stage, the accepted report's included. Otherwise require review when the ticket changes code and at least one of these is true. Its code paths match format.Config.reviewRiskGlobs (R2), it changes two or more distinct features (R4), or it edits an existing contract member or invariant (R5). Determine changes from the net ticket diff against the merge base with the resolved base tip, including the accepted stage's changes, deletions and each side of a move. Code includes paths the implementer may own under PIP-005/R7, excluding ticket files, test paths (even on a task or build), spec paths and generated paths under the base policy in R2. A docs-lane approval uses PIP-044.
- R2: Use the same resolved base tip as the other stage checks (PIP-046/R1). Use that tip both to find the merge base and to read the committed path policy in `spec/config.json`. It supplies format.Config.reviewRiskGlobs, format.Config.testGlobs, format.Config.specGlobs, format.Config.generated and its legacy globs, format.Config.codeGlobs, format.Config.protectedGlobs, format.Config.tickets and the roots used to interpret those paths. Use the project-relative, case-sensitive Git path matching of PIP-016/R3. An omitted or empty risk list matches no paths; the project lists the paths that implement its gate and pipeline. An unreadable comparison or an unreadable or invalid base policy, including malformed risk globs, follows S8 and PIP-022 with "final review: cannot determine ticket changes: <reason>". The defaults for the review diff in INV-025 do not supply a stage authorization.
- R3: On the accepted done implementer stage, or on an accepted done tester hand-off with pipeline.StageRecord.passed true, record the result as pipeline.StageRecord.reviewRequired. True leaves the ticket open with next "reviewer". False ends the pipeline with status "done", next null and no reviewer record, so it can proceed to merge under the usual gate. Only the CLI records the decision, and consumers use it. A running, blocked or reopened reviewer, or one already required to revisit findings, keeps the PIP-001 review loop and its limit. Tickets with a stage already started at rollout keep their previous routing until done, across all lanes (S9). Use the authority in PIP-046/R1 to distinguish a recorded routing base from a legacy ticket. The first history entry's routing base alone cannot select the shorter route.
- R4: Count distinct feature IDs from new, edited or removed feature units, including edits to their rules and scenarios, and from directly declared feature, rule or scenario IDs in tickets.Ticket.touches and tickets.Ticket.violates. A scenario and a rule count under their owning feature. Exclude features brought into scope only by links, reach or expansion of tickets.Ticket.changed.
- R5: An existing member or invariant has its ID in the merge-base spec. An edit changes or removes that unit's own definition, including removal of its parent contract. A new member or invariant, an edit to a different unit that cites it, or a move that preserves its ID and definition does not qualify.

## Out of scope
- The review brief and review findings: PIP-016 and PIP-001
