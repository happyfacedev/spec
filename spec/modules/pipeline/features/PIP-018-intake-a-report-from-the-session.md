---
id: PIP-018
title: Intake a delegated stage report from the main session
module: pipeline
status: active
decisions: [ADR-066, ADR-083]
observes: [pipeline.Stats, pipeline.RunningStageStats.attempts]
---

## Intent
The main session can pass a subagent's final message directly to `spec ticket advance`, without a SubagentStop hook. Report extraction, ticket and role binding, checks, recording, and bounded refusals stay the same.

## Behaviour
### S1: A valid final message is checked and recorded
Given "TASK-101" has its "implementer" stage running in a ticket worktree
And a valid implementer report names "TASK-101"
When the main session runs the primary checkout's `spec ticket advance TASK-101 --report-file report.md`
Then it resolves the ticket worktree, checks the report there, records its transcript when supplied, and commits the stage on ticket/TASK-101 (R1)
And the same command run from TASK-101's worktree advances that branch

### S2: A report cannot advance another ticket or role
Given "TASK-101" has its "implementer" stage running
When `spec ticket advance TASK-101 --report-file report.md` reads a report for "TASK-103" or a different role
Then it refuses the report without saving it for the named ticket (R2)

### S3: Refused reports return problems for the same subagent
Given "TASK-101" has started its first "implementer" run in its own linked worktree with empty tickets.Ticket.history
When the first or second report intake fails checks
Then it exits 1, prints the problems and its attempt number of 3, and leaves the stage running (R3)
And with `--format json` it returns the problems and attempt number in JSON
And the worktree's own Git directory, not the shared Git directory, holds "spec/reports/TASK-101.implementer.refusals" with "0 1" after the first refusal or "0 2" after the second, followed by one LF (R8)

### S4: The third refusal blocks on the problems
Given "TASK-101" has its "implementer" stage running and two report intakes were refused
When the third report intake fails checks
Then it keeps that message, blocks the ticket, and adds a blocker question listing the problems (R3)
And a refused report handed back through the finish hook, which records through this intake, is kept at the third refusal too, never the fourth (R3, R9)

### S5: A report can come from stdin
Given "TASK-101" has its "implementer" stage running
When `spec ticket advance TASK-101 --report -` reads the final message from stdin
Then it checks and records that message just like `--report-file` (R1)

### S6: Without report intake the stored report path is unchanged
Given "TASK-101" has its "implementer" stage running and a valid report is stored by a finish hook
When `spec ticket advance TASK-101` runs without either report option
Then it advances from the stored report as it does today (R4)

### S7: A new run resets only that stage's refusal budget
Given "TASK-101"'s first implementer report was refused once, and a non-conflicting ticket running in another worktree has a pending refusal
And its implementer stage finishes and the reviewer stage then sends the ticket back to the implementer, so its history holds two entries
When "spec ticket start TASK-101 implementer" begins that new stage
Then the new run has "2 0" followed by LF in "spec/reports/TASK-101.implementer.refusals" in its checkout's Git directory by the time the ticket shows the new stage running (R5, R8)
And the other ticket's pending count is unchanged and the next refused implementer report for "TASK-101" is attempt 1 of 3 (R5)

### S8: Starting the running role again keeps its refusal count
Given "TASK-101"'s first implementer report was refused once, its first implementer stage is still running, and its pending file holds "0 1" followed by LF
When "spec ticket start TASK-101 implementer" is run again
Then the pending file still holds the same tag and count for the same run, and the next refused implementer report is attempt 2 of 3 (R6, R8)

### S9: The recorded stage keeps how many of its reports were refused
Given "TASK-101" has its "implementer" stage running and two of its report intakes were refused
When a third, valid report is recorded through pipeline.AdvanceTicket with `--report-file`
Then tickets.Ticket.history ends with a pipeline.StageRecord with result "done" and pipeline.StageRecord.refusals 2 (R7)
And when the third intake is refused too, the blocked pipeline.StageRecord it records has pipeline.StageRecord.refusals 3 (R3, R7)
But a stage whose first report was recorded has no pipeline.StageRecord.refusals key, and a stage started anew after a refusal counts from 0 (R5, R7)

### S10: An explicit restart starts a fresh refusal budget
Given "TASK-101" of S8, and the main session has confirmed no subagent is still running it
When the main session successfully runs "spec next TASK-101 --restart" (CLI-007/R10, CLI-007/R11)
Then the "implementer" stage starts a fresh run without adding to tickets.Ticket.history, and the pending file is replaced with "0 0" followed by LF: the tag is written for the fresh run using the unchanged history length (R5, R6, R8)
And the main session runs "spec stats TASK-101" through pipeline.Stats and sees "implementer 0/3" in "running" and no pending refusals in the row or totals; with "--format json", pipeline.RunningStageStats.attempts is 0 (PIP-020/R3, PIP-020/R10)
And the next refused report is attempt 1 of 3 (R3, R6)

### S11: Intake keeps the legacy refusal count format across an upgrade
Given "TASK-101" is still in its first "implementer" run with empty tickets.Ticket.history and its report was refused once before upgrading spec, leaving "1" followed by LF in "spec/reports/TASK-101.implementer.refusals" in the worktree's Git directory (R8)
When report intake refuses the next report for that same run after the upgrade
Then the stage stays running, the refusal is attempt 2 of 3, and the file contains only "2" followed by LF (R3, R8)
And the main session runs "spec stats TASK-101" through pipeline.Stats and sees "implementer 2/3" in "running" and two refusals in the row and totals; with "--format json", pipeline.RunningStageStats.attempts is 2 (PIP-020/R3, PIP-020/R5, PIP-020/R10)

## Rules
- R7: The pipeline.StageRecord a stage ends with keeps, as pipeline.StageRecord.refusals, the refusal count R3 holds for that stage when it is recorded, the refusal that blocks it included; with none, the key is left out.
- R1: `--report-file <path>` reads a final message from the project root; `--report -` reads it from stdin. A valid report is saved with its optional transcript, logged, then advanced.
- R2: Intake binds to the requested ticket's running role; a different ticket or role is refused and never saved for the named ticket.
- R3: Refusals use the hook's report-check logic, return problems and attempts 1 through 3 to the main session; the third refused message is kept and the ticket blocks on a question listing the problems.
- R4: With no report option, advance preserves its stored-report and stdin behavior.
- R5: Refusal counts are isolated by ticket, role and run. Starting a new run, including a successful explicit restart (R6), establishes a tagged count of zero before the ticket can show that run as running; a failed or interrupted start cannot expose a new run with the old run's count.
- R6: Re-entering an already-running stage without an explicit restart, as when `spec ticket start` names the running role again, keeps the same run and its refusal count. A successful `spec next <ID> --restart` starts a fresh run of the same stage and resets the budget under R5 (CLI-007/R10, CLI-007/R11).

- R8: The pending count is "spec/reports/<TICKET>.<role>.refusals", relative to the Git directory of the checkout that runs the stage, not the shared Git directory of a linked worktree (see [git worktree, DETAILS](https://git-scm.com/docs/git-worktree#_details): `git rev-parse --git-dir` names the linked worktree's own directory, and `git rev-parse --git-common-dir` names the shared directory). Its text is "<entries> <n>" followed by one LF (U+000A): <entries> is the number of tickets.Ticket.history entries of all kinds before the run, in ASCII decimal with no sign or leading zero (except "0"), then one ASCII space, then one digit from "0" to "3" for the refusals intake has counted. For `spec stats`, a tagged count belongs to the running stage only if its ticket and role match and <entries> equals the length of the live history. Earlier versions wrote a single digit from "1" to "3" followed by one LF, without a history length. For a run already using that legacy format, report intake writes the updated count in the same single-digit-plus-LF format until the run ends. Upgrading or re-entering the same run does not reset its budget; a successful explicit restart replaces the prior count with the fresh run's tagged zero (R5, R6). Stats can use that older count only if the history has no done or blocked record for the running role; otherwise the count cannot be attributed to this run (PIP-020/R10). The validation in PIP-020/R10 does not change how report intake reads a malformed count file or one that does not match the current run.
- R9: Every way a report reaches this intake counts its refusals as R3 does, the finish hook (INS-020/R7) included: the third refused message is kept and blocks the ticket, and no path keeps a message at the fourth.

## Out of scope
- A check that could not run because the test run gave no results: it is not a refusal and is not counted (PIP-022)
- Extracting or checking a report block: PIP-003 and PIP-004
- Starting a stage: PIP-002
