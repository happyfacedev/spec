---
id: PIP-047
title: Measure the brief each recorded stage started with
module: pipeline
status: active
writes: [tickets.Ticket.history]
invariants: [INV-017]
---
## Intent
Find the largest stage briefs and see how often a ticket or role starts over budget. Each recorded stage keeps the brief size and budget from its start, so later edits to the spec or budgets do not change the measurement.

## Behaviour
### S1: Record the size and budget of the task that started the stage
Given a ready implementer stage with a checkout budget small enough to cut optional context and still warn on the required text
When the main session starts it with `spec next TASK-101 --format json` and later records it through pipeline.AdvanceTicket
Then the new entry in tickets.Ticket.history has pipeline.StageRecord.brief equal to the token count and budget in the warning of the brief in cli.Next.task, measured after cuts and before the warning, and its tokens exceed its budget (R1, R2)
And if the first advance has no report and, while the stage is still running, `spec next TASK-101` returns the waiting entry, the shared start record still holds the original pair and a valid report later records it (R2, INV-017)
And after successful recording, the shared start record no longer holds the pair and its start time is unchanged (R2)

### S2: Measure the reviewer brief with the warning's counting rules
Given a ready reviewer stage with no selected model, whose brief fits its selected base tip's "brief.reviewer" budget even with the rendered omitted-file listing, and whose review diff also contains an inline patch large enough to put it over if counted
And the checkout's own "brief.reviewer" budget differs from the base's
When the main session starts it among the entries of `spec next --start --format json`, the base tip later sets a third budget while the reviewer runs, and the main session records the stage through pipeline.AdvanceTicket
Then the new entry in tickets.Ticket.history has a pipeline.StageRecord.brief with pipeline.BriefMeasure.budget equal to the reviewer budget selected at the start and pipeline.BriefMeasure.tokens equal to the post-cut brief's character count including the rendered omitted-file listing and excluding the inline patch and the rest of the Diff section, rounded up once after division by four (R1, R2)

### S3: A replacement run gets its own measurement
Given a stage started with `spec next` and its delegate has stopped without a recorded report
When the main session runs `spec next TASK-101 --restart` and the replacement task uses a different budget
Then the next recording through pipeline.AdvanceTicket appends to tickets.Ticket.history one entry with pipeline.StageRecord.brief from the replacement task and none for the abandoned run (R2)
And if an in-progress Git operation makes the restart wait, the original start record still holds its original pair (R2, CLI-007/R10)
And when the stage is started directly through pipeline.StartStage with `spec ticket start TASK-101 implementer`, or started by an older pin with no measurement, the appended history entry has no brief measurement, even if a `spec next` preview preceded the start and a standalone pipeline.Brief is requested before recording (R2)
And if the shared stage start record offers a well-formed brief measurement for another role, another history entry count or no entry count, or offers a pair with a missing, fractional, zero, negative or numeric-string value, an otherwise recordable report still creates its tickets.Ticket.history entry without pipeline.StageRecord.brief (R2, R3, INV-017)

### S4: Show the largest measured stages and count those that started over budget
Given "TASK-101" whose tickets.Ticket.history contains in order: a done implementer with pipeline.StageRecord.brief tokens 900 and budget 700, a reopened implementer with 3000 and 1, a blocked implementer with 1100 and 1200, a done implementer with 900 and 900, and a done reviewer with no measurement
And "BUG-302" whose first history entry is a done tester with tokens 900 and budget 800, whose second is a blocked implementer with 600 and 100, and whose resumed implementer has a remembered pair of 4000 and 1
And "BUG-302"'s first history entry is a day later than "TASK-101"'s
When the developer runs `spec stats TASK-101 BUG-302` through pipeline.Stats, in text and with `--format json`, while the resumed implementer's report check is paused before recording
Then the text "briefs:" section's table has columns "ticket", "entry", "role", "tokens" and "budget", and the rows, in order, read "TASK-101 3 implementer 1100 1200", "BUG-302 1 tester 900 800", "TASK-101 1 implementer 900 700", "TASK-101 4 implementer 900 900" and "BUG-302 2 implementer 600 100", with spaces for alignment (R4, R5)
And the table is followed by "over budget by ticket: BUG-302 2/2, TASK-101 1/3" and "over budget by role: tester 1/1, implementer 2/4" (R5)
And JSON parses to an object whose pipeline.StatsResult.briefs has exactly the same ordered rows in `stages`, each with the five table columns as keys, and has `overByTicket` equal to {"BUG-302": 2, "TASK-101": 1} and `overByRole` equal to {"tester": 1, "implementer": 2} (R4, R5)
And naming only "TASK-101" keeps its three brief rows and yields `overByTicket` {"TASK-101": 1} and `overByRole` {"implementer": 1} (R4, R5)
And with `--since` set to the day of "BUG-302"'s first record, only its two brief rows remain and JSON gives `overByTicket` {"BUG-302": 2} and `overByRole` {"tester": 1, "implementer": 1} (R4, R5)
And once that resumed implementer report is recorded, stats shows its 4000-token row once at the top and the over-budget counts for "BUG-302" and "implementer" each increase by one (R4, R5)

### S5: Missing or malformed measurements leave other stats usable
Given a ticket with one old history entry with a known duration and no brief measurement, and another history entry with pipeline.StageRecord.brief tokens 400 and budget 400
When the developer runs `spec stats` through pipeline.Stats in text and with `--format json` from the primary checkout and from the ticket's worktree
Then both outputs count both stages and the known duration (PIP-020/R2, PIP-020/R8)
And only the second stage appears in the brief breakdown and the ticket and that stage's role each show a known count of zero over budget out of one measured, with explicit zero counts in pipeline.StatsResult.briefs (R4, R5)
And replacing the second entry's pair with a scalar, an object missing either value, or a pair with a fractional, zero, negative or numeric-string value and rerunning stats leaves both stage counts and the known duration unchanged, and omits the text "briefs:" section and pipeline.StatsResult.briefs in JSON (R3, R4, R5, PIP-020/R2, PIP-020/R8)
And `spec lint` yields no L020 error for the measurement alone (R3)
And repeating stats leaves the ticket and its stage state as they were (INV-017)

### S6: A task delivered through a stage request is measured when it blocks
Given a ready implementer stage with the inputs of INS-020/S1 and a role brief that exceeds its checkout budget after cuts
When an allowed stage request through install.Hook starts the stage and a blocked report is recorded through pipeline.AdvanceTicket
Then the blocked entry in tickets.Ticket.history has a pipeline.StageRecord.brief with the size and budget in the warning of the brief delivered in install.AgentToolDecision.updatedInput (R1, R2)
And if the run instead blocks on its third refused report, that history entry carries the same brief measurement (R2)
And a measured implementer run that is recorded as a hand-off under PIP-008/R13 keeps its brief measurement on the hand-off entry (R2)

## Rules
- R1: The size is the post-cut token estimate used to decide whether the brief in the actual delegated task warns. Count the characters before inserting the warning, divided by four and rounded up (PIP-013/R1). Exclude the role prompt, working-folder and report instructions (PIP-017/R1), the spec review's Spec delta section, and the reviewer's Diff section except its rendered omitted-file listing as PIP-013/R3 defines it. Use the brief budget that generated that task (PIP-013/R1, R7).
- R2: Each successful start through `spec next` (named, wave or restart), including a stage request that prepares the same task (INS-020/S1), adds the `brief` pair and the entry count `entries` to the stage start record (PIP-025/R2), even without a selected model. Preserve the existing meaning of `stage`, `started` and `model`. A preview, wait or failed start does not add or replace the pair. A replacement start writes its own pair. Every history entry that records the run, including a block, hand-off or final report refusal, receives that pair only when its role and the prior history entry count match the start record. An advance that records nothing leaves the pair available. Successful recording removes the pair and leaves the start time intact. If recording fails after the history entry is written, the old entry count prevents the pair from being used again (PIP-025/R2). A direct `spec ticket start` or a start by an older pin supplies no pair, and a standalone brief does not write one.
- R3: Both `tokens` and `budget` must be positive whole numbers. Ignore the pair if either is missing or invalid. Treat missing or invalid measurements as unavailable for display and counting, without refusing a ticket, start or report or raising a lint error for the measurement alone. Do not reconstruct a pair from current config, a retained task, a report or a transcript.
- R4: Use the same tickets as the ordinary stats output (PIP-020/R1). Include one row per done or blocked history entry with a usable pair, with the ticket ID, the one-based entry position in its full history, the recorded role and the original token and budget values. Sort by tokens descending, then ticket ID ascending, then entry position ascending. A reopened entry or running stage contributes no brief row.
- R5: For each ticket and role represented by the rows, count the rows whose tokens exceed their budget. Print a blank line and "briefs:" with the rows in a table headed "ticket", "entry", "role", "tokens", "budget", after the regular role table and before any flaky test listing. The next two lines start "over budget by ticket: " and "over budget by role: ", each followed by one item per represented group separated by ", ". An item is "<ID> <over>/<measured>" in ticket ID order or "<role> <over>/<measured>" in role-table order (PIP-020/R7). JSON gives the same rows and over-budget counts in pipeline.StatsResult.briefs. When there are no rows, omit the section and the JSON member.

## Out of scope
- Brief budgets and cuts apart from how their resulting measurement is reported (PIP-013)
- Report acceptance, stage admission and stage routing (INV-017)
