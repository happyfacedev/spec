---
id: PIP-064
title: Measure how long stages waited, and why
module: pipeline
status: active
writes: [tickets.Ticket.history]
invariants: [INV-017]
---
## Intent
Show which reasons cost the most waiting time. Each recorded stage keeps how long its start was refused, per reason, and whether it started with an overlap note, and `spec stats` adds them up.

## Behaviour
### S5: A refused start is recorded with its reason and time
Given "TASK-901" waits for the done, unmerged "TASK-902" as in PIP-031/S16
When the session runs `spec next TASK-901` at 10:00:00 and again at 10:05:00, "TASK-902" is merged, `spec next TASK-901` at 10:08:00 starts the implementer, and the stage is recorded through pipeline.AdvanceTicket
Then the new entry in tickets.Ticket.history has pipeline.StageRecord.waits equal to {"overlap": 480} (R1, R2)
And if the ticket also had an open blocker question from before 10:05:00 until after that request, it is {"overlap": 300, "question": 180} (R1, R2)
And running `spec plan`, `spec next` without an ID or `spec next TASK-901` for the running stage in between changes neither result (R1)
And the ticket's next stage, started at once with no note, is recorded without pipeline.StageRecord.waits (R2)

### S6: A start with an overlap note is recorded as noted
Given "PROP-202" in PIP-002/S15, whose stage starts beside the running "PROP-201"
When `spec next PROP-202` starts it with a note and the stage is recorded through pipeline.AdvanceTicket
Then the new entry in tickets.Ticket.history has pipeline.StageRecord.waits equal to {"noted": 0} (R1, R2)

### S7: Stats adds up the waits per reason
Given "TASK-101" whose tickets.Ticket.history holds a done implementer with pipeline.StageRecord.waits {"overlap": 480, "noted": 0} and a blocked reviewer with {"question": 3600}, and "BUG-301" whose history holds a done tester with {"overlap": 120} and a done implementer with none
When the developer runs `spec stats` through pipeline.Stats, in text and with `--format json`
Then the text section "waits:" is a table with the columns "reason", "stages" and "time" and the rows "question 1 1:00:00", "overlap 2 0:10:00" and "noted 1 0:00:00", with spaces for alignment (R4)
And pipeline.StatsResult.waits is [{"reason": "question", "stages": 1, "duration_s": 3600}, {"reason": "overlap", "stages": 2, "duration_s": 600}, {"reason": "noted", "stages": 1, "duration_s": 0}] (R4)
But for tickets with no recorded wait, the section and the JSON member are left out (R4)

### S8: Bad or unwritable wait data changes nothing else
Given a ticket whose only stage record has pipeline.StageRecord.waits {"overlap": -5, "question": "10", "other": 7}
When the developer runs `spec stats` through pipeline.Stats and `spec lint`
Then stats counts the stage, leaves out the "waits:" section and pipeline.StatsResult.waits, and lint gives no error for the value (R3)
And when the shared wait file cannot be read or written, `spec next` gives the same answer and exit code as without it, and the stage is recorded without pipeline.StageRecord.waits (R3, INV-017)

## Rules
- R1: When `spec next`, or an equivalent Claude Code stage request, tries to start a ticket's next stage and answers "waiting" with a reason kind other than "running" and "busy" (CLI-009/R1), the CLI remembers the kind and the time in "spec/stages/<ID>.waits" in the repository's common Git directory. The wait ends at the ticket's next such try or at the admitted start of its stage, whichever comes first, by `spec ticket start` too. A start whose entry has notes (PIP-002/R9) remembers "noted" with no time. A plan, a listing without `--start`, a restart, an error, and a request for a running or done ticket remember nothing and end no wait.
- R2: The next done or blocked history entry of the ticket holds the remembered waits as pipeline.StageRecord.waits: per reason, the sum of its waits in whole seconds, rounded down. Recording removes them, so each wait is recorded once. With nothing remembered the member is left out.
- R3: Only the reasons "question", "depends_on", "overlap", "sync-conflict", "models-unavailable" and "noted" count, each with a whole number, 0 or more. Anything else is ignored, with no lint error. Waits that cannot be read or written are lost and change no answer, start or recording. No wait decides anything (INV-017).
- R4: `spec stats` measures the same tickets as PIP-020/R1. For each reason it counts the done and blocked entries that hold it and sums their seconds, longest time first, then by reason name. Text prints a blank line, "waits:" and the table after the brief section and before "merges per day:", with times written as in PIP-020/R7. JSON holds the rows in pipeline.StatsResult.waits. With no rows both are left out.

## Out of scope
- Time that a person or session holds a stage back after reading a note, without asking `spec next` to start it
- Waits for a test turn (PIP-009) and for the merge of a done ticket (PIP-027)
