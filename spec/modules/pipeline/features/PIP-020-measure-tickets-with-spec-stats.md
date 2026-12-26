---
id: PIP-020
title: Measure each ticket's stages with spec stats
module: pipeline
status: active
decisions: [ADR-081]
provides: [pipeline.Stats]
invariants: [INV-015, INV-017, INV-021]
---
## Intent
Lead time and daily merge counts show how quickly the pipeline delivers work. `spec stats` reads each ticket's history and questions and shows where it churned: how many stages ran against the fewest its type needs, how often a stage blocked, was reopened or had its report refused, how many questions a person answered, each review's verdicts in order, and the findings per class. It includes refusals of a running stage and shows how many of its attempts the stage has used. A clean proposal takes 5 stages, 4 in the build lane, or 3 in another light lane; a churned one takes many more, and the columns say why. Totals give the mean rounds each review took to approve and the share approved in one round. Each ticket shows the time its stages took, and each role, including tester and implementer, shows its stages, their total and median time and their total cost. Stage time includes any wait for a test-run turn (PIP-009). A stage whose record has no duration or no cost adds none, and the "timed" and "costed" counts say how many stages a sum is from. Stats changes nothing.

## Behaviour
### S1: One row per ticket, then the totals
Given "PROP-201" whose tickets.Ticket.history holds, in order: done "spec-writer"; "spec-review" verdict "changes" with findings of class "C1" and "C4"; done "spec-writer"; "spec-review" verdict "approve"; done "tester"; "implementer" blocked; a "tester" entry with result "reopened"; done "tester"; done "implementer" with pipeline.StageRecord.refusals 1; "reviewer" verdict "changes" with one finding of class "C1"; done "implementer"; "reviewer" verdict "approve"
And "PROP-201" has two tickets.Question with an answer and one without
And "BUG-301" whose history is done "tester", done "implementer", "reviewer" verdict "approve" with no findings, and which has no questions, and neither ticket has a running stage
When the developer runs "spec stats" through pipeline.Stats
Then stdout is a table with the columns "ticket", "stages", "time", "timed", "lead time", "blocked", "reopened", "refused", "answered", "spec review", "review", "findings", "flaky" and "running", aligned, and one row per ticket in ID order (R1, R2, R8, R10, R11, R12)
And the "BUG-301" row reads "BUG-301", "3/3", "-", "0/3", "-", "0", "0", "0", "0", "-", "approve", "-", "0", "-": none of its records holds a pipeline.StageRecord.duration_s (R2, R3, R8, R10, R12)
And the "PROP-201" row reads "PROP-201", "11/5", "-", "0/11", "-", "1", "1", "1", "2", "changes, approve", "changes, approve", "C1 2, C4 1", "0", "-" (R2, R3, R4, R8, R10, R12)
And then the lines "total: 2 tickets, 14 stages for a minimum of 8, 1 blocked, 1 reopened, 1 refused, 2 answered", "spec review: 2.0 rounds to approve, 0% approved in one round (1 ticket)", "review: 1.5 rounds to approve, 50% approved in one round (2 tickets)" and "findings: C1 2, C4 1" (R5)
And then, after a blank line, the role table with rows "spec-writer" with 2 stages, "spec-review" with 2, "tester" with 3, "implementer" with 4 and "reviewer" with 3, in that order, each with "-" for time, median and cost and "0/<stages>" for timed and costed (R7)
And the exit code is 0, and no file changes

### S2: JSON output
Given the tickets of S1
When the developer runs "spec stats PROP-201 --format json" through pipeline.Stats
Then stdout parses to a pipeline.StatsResult whose pipeline.StatsResult.tickets contains one pipeline.TicketStats equal to {"id": "PROP-201", "type": "proposal", "stages": 11, "minimum": 5, "rounds": {"spec-writer": 2, "spec-review": 2, "tester": 2, "implementer": 3, "reviewer": 2}, "blocked": 1, "reopened": 1, "refusals": 1, "answered": 2, "specReview": ["changes", "approve"], "review": ["changes", "approve"], "findings": {"C1": 2, "C4": 1}, "duration_s": null, "timed": 0, "lead_time_s": null, "flaky": 0, "running": null} (R2, R3, R4, R8, R10, R11, R12)
And pipeline.StatsResult.roles holds one pipeline.RoleStats per role that ran, in the order of R7, the "implementer" one {"role": "implementer", "stages": 3, "duration_s": null, "median_s": null, "timed": 0, "cost_usd": null, "costed": 0} (R7)
And pipeline.StatsResult.totals has pipeline.StatsTotals.refusals 1, pipeline.StatsTotals.specReview {"approved": 1, "meanRounds": 2, "firstRound": 0} and pipeline.StatsTotals.review {"approved": 1, "meanRounds": 2, "firstRound": 0} (R5)
And with no ticket approved by a review, its pipeline.RoundStats is {"approved": 0, "meanRounds": null, "firstRound": null}, and the text line reads "review: no ticket approved yet" (R5)

### S3: Which tickets are measured
Given "PROP-201" and "BUG-301" of S1, whose first history entries were recorded on "2026-10-20" and "2026-10-30", "TASK-101" with an empty history, and "PROP-202" whose "tester" stage is running after a done "spec-writer" recorded on "2026-10-31" and an approving "spec-review", and that tester run has a pending count of zero
When the developer runs "spec stats" through pipeline.Stats
Then the rows are "BUG-301", "PROP-201" and "PROP-202", and not "TASK-101" (R1)
And "PROP-202" shows "tester 0/3" in "running" but "2/5" in "stages": the running stage counts as a stage only once recorded (R2, R10)
And "spec stats --since 2026-10-30" shows only "BUG-301" and "PROP-202"
And "spec stats TASK-101" shows the row "TASK-101", "0/2", "-", "0/0" in its first cells and "-" in "running", then the totals lines, and stdout ends with the line "findings: none": with no stage there is no role table and no blank line after the totals; with "--format json" pipeline.StatsResult.roles is [] (R1, R7, R9, R10)
And when no ticket is left, stdout is "no tickets with a recorded stage" and the exit code is 0, and with "--format json" pipeline.StatsResult.tickets is [] and pipeline.StatsResult.roles is [] (R1, R7)

### S4: A history recorded by an earlier version
Given "PROP-205" whose history, recorded before the spec review and finding classes existed, is done "spec-writer", done "tester", done "implementer", then "reviewer" verdict "changes" with one finding that has no class, done "implementer" and "reviewer" verdict "approve"
When the developer runs "spec stats PROP-205" through pipeline.Stats
Then its row reads "PROP-205", "6/4", "-", "0/6", "-", "0", "0", "0", "0", "-", "changes, approve", "unclassified 1", "0", "-": none of its records holds a duration, a refusal count or flaky names, and no stage is running (R3, R4, R8, R10, R11, R12)
And a finding whose class is "C10", as a hand-edited history may hold, is counted as "unclassified" too (R4)

### S5: A wrong command line
Given any spec
When the developer runs "spec stats PROP-999" through pipeline.Stats, where no ticket has that ID
Then it fails with tickets.UnknownTicket: stderr starts "Unknown PROP-999." and the exit code is 2 (R6)
And "spec stats --since yesterday" fails with cli.UsageError: stderr starts "--since is a date as YYYY-MM-DD, not yesterday" and the exit code is 2 (R6)
And "spec stats --since 2026-02-30" fails the same way, as no such day exists (R6)

### S6: A review that ran again after approving counts every round
Given "PROP-203" whose spec-review verdicts are "approve", "changes", "approve", because a reviewer finding marked spec sent it back through the spec-writer and spec review after its first approval (PIP-001/S14), and whose reviewer verdicts are "changes", "approve"
And "PROP-204" whose spec-review verdicts are "approve", "changes", now back with the spec-writer, and which has no reviewer verdict
When the developer runs "spec stats PROP-203 PROP-204 --format json" through pipeline.Stats
Then pipeline.StatsTotals.specReview is {"approved": 1, "meanRounds": 3, "firstRound": 0}: "PROP-203" took 3 rounds and not 1, and "PROP-204", whose latest verdict is "changes", is not approved (R5)
And pipeline.StatsTotals.review is {"approved": 1, "meanRounds": 2, "firstRound": 0} (R5)
And in text the lines read "spec review: 3.0 rounds to approve, 0% approved in one round (1 ticket)" and "review: 2.0 rounds to approve, 0% approved in one round (1 ticket)" (R5)

### S7: A proposal in a light lane
Given "PROP-210" whose history predates PIP-044 and holds a done "spec-writer" with pipeline.StageRecord.lane "docs", "spec-review" verdict "approve" and "reviewer" verdict "approve"
And "PROP-211" whose history is a done "spec-writer" with pipeline.StageRecord.lane "tests", a done "tester" and "reviewer" verdict "approve"
And "PROP-212" whose history is a done "spec-writer" with pipeline.StageRecord.lane "docs", then a done "spec-writer" with pipeline.StageRecord.lane "full" after a spec review's "changes", and nothing after
When the developer runs "spec stats PROP-210 PROP-211 PROP-212 --format json" through pipeline.Stats
Then pipeline.TicketStats.minimum is 3 for "PROP-210" and for "PROP-211", and 5 for "PROP-212" (R2)
And in text the rows of "PROP-210" and "PROP-211" show "3/3" (R2)
And for "PROP-215", whose history is a done "spec-writer" with pipeline.StageRecord.lane "build", "spec-review" verdict "approve", a done "implementer" and "reviewer" verdict "approve", pipeline.TicketStats.minimum is 4 and the row shows "4/4"; with pipeline.StageRecord.lane "full" on its "implementer" record the minimum is 5 (R2)

### S8: Time per ticket, and stages, time and cost per role
Given "PROP-220" whose history is, in order: done "spec-writer" with pipeline.StageRecord.duration_s 600, pipeline.StageRecord.model "claude-opus-5-5" and pipeline.StageRecord.cost_usd 1.25; "spec-review" verdict "approve" with duration_s 300; done "tester" with duration_s 1800 and cost_usd 0.5; blocked "implementer" with duration_s 1000; done "implementer" with duration_s 2001; "reviewer" verdict "approve" with duration_s 400
And "TASK-120" whose history is a done "implementer" recorded by an earlier version, with no duration_s, then "reviewer" verdict "approve" with duration_s 3600 and cost_usd 0.25
When the developer runs "spec stats PROP-220 TASK-120" through pipeline.Stats
Then the "PROP-220" row's time and timed cells are "1:41:41" and "6/6", and the "TASK-120" row's are "1:00:00" and "1/2" (R8)
And the role table after the totals has the columns "role", "stages", "time", "median", "timed", "cost" and "costed", and its rows read: "spec-writer", "1", "0:10:00", "0:10:00", "1/1", "$1.25", "1/1"; "spec-review", "1", "0:05:00", "0:05:00", "1/1", "-", "0/1"; "tester", "1", "0:30:00", "0:30:00", "1/1", "$0.50", "1/1"; "implementer", "3", "0:50:01", "0:25:00", "2/3", "-", "0/3"; "reviewer", "2", "1:06:40", "0:33:20", "2/2", "$0.25", "1/2" (R7)
And the "implementer" median is that of 1000 and 2001 alone, rounded down, and its time leaves out the stage with no duration_s, which its timed "2/3" shows: nothing is estimated (R7)
And with "--format json", pipeline.TicketStats.duration_s and pipeline.TicketStats.timed are 6101 and 6 for "PROP-220" and 3600 and 1 for "TASK-120", and pipeline.StatsResult.roles ends with {"role": "implementer", "stages": 3, "duration_s": 3001, "median_s": 1500, "timed": 2, "cost_usd": null, "costed": 0} and {"role": "reviewer", "stages": 2, "duration_s": 4000, "median_s": 2000, "timed": 2, "cost_usd": 0.25, "costed": 1} (R7, R8)
And "spec stats TASK-120" has a role table of only "implementer", "1", "-", "-", "0/1", "-", "0/1" and "reviewer", "1", "1:00:00", "1:00:00", "1/1", "$0.25", "1/1": the roles are counted over the tickets measured (R1, R7)

### S9: Waiting time is in the time, and cost is rounded only in text
Given "PROP-230" whose history is, in order: done "spec-writer" with pipeline.StageRecord.duration_s 300 and pipeline.StageRecord.cost_usd 0.1; "spec-review" verdict "changes" with duration_s 60; done "spec-writer" with duration_s 240 and cost_usd 0.2; "spec-review" verdict "approve" with duration_s 60; done "tester" with duration_s 2400 and cost_usd 0.125, whose recording waited 15 minutes for a test-run turn (PIP-025/S6)
When the developer runs "spec stats PROP-230" through pipeline.Stats
Then the "PROP-230" row's time and timed cells are "0:51:00" and "5/5": the tester's 2400 seconds count whole, the wait included and not subtracted (R8)
And the role rows read: "spec-writer", "2", "0:09:00", "0:04:30", "2/2", "$0.30", "2/2"; "spec-review", "2", "0:02:00", "0:01:00", "2/2", "-", "0/2"; "tester", "1", "0:40:00", "0:40:00", "1/1", "$0.13", "1/1": a cost exactly halfway between two cents is rounded up (R7, R9)
And with "--format json", the "spec-writer" pipeline.RoleStats.cost_usd is 0.30000000000000004, the unrounded sum of 0.1 then 0.2, and the "tester" one is 0.125 (R9)
And for "PROP-232", whose history is a done "spec-writer" with cost_usd 1.005, a done "tester" with cost_usd 2.675 and a done "implementer" with cost_usd 0.004999, "spec stats PROP-232" shows the costs "$1.01", "$2.68" and "$0.00" in those role rows: the rounding reads the sum's shortest decimal text, as JSON writes it, not the nearest binary value (R9)

### S10: A record with a cost, duration or model out of bounds is not measured
Given "PROP-220" of S8, and "tickets/PROP-231.md" whose history holds a done "tester" with pipeline.StageRecord.cost_usd -1, 1000000, 1e308, the text "0.42" or ".inf", with pipeline.StageRecord.duration_s 1.5 or -5, or with pipeline.StageRecord.model "" or "claude" followed by U+2028
When the developer runs "spec lint", then "spec stats --format json" through pipeline.Stats
Then lint reports an L020 error for "tickets/PROP-231.md" (TKT-001) (R9)
And "spec stats PROP-231" fails with tickets.UnknownTicket (R6, R9)
And pipeline.StatsResult.tickets holds no entry for "PROP-231", and pipeline.StatsResult.roles holds only "PROP-220"'s stages: its "tester" one is {"role": "tester", "stages": 1, "duration_s": 1800, "median_s": 1800, "timed": 1, "cost_usd": 0.5, "costed": 1} (R7, R9, INV-017)

### S11: Pending and recorded refusals add up
Given "PROP-202" of S3, except its spec-writer record has pipeline.StageRecord.refusals 1 and its running tester has had two reports refused (PIP-018/S3)
And "PROP-201" of S1, with one recorded refusal and no running stage
When the developer runs "spec stats PROP-201 PROP-202" through pipeline.Stats, in text and with "--format json"
Then "PROP-202" shows "tester 2/3" in "running" and 3 in "refused"; pipeline.TicketStats.running is {"role": "tester", "attempts": 2, "limit": 3} and pipeline.TicketStats.refusals is 3 (R3, R10)
And "PROP-201" shows "-" in "running" and 1 in "refused"; its JSON has "running" null and "refusals" 1 (R3, R10)
And the totals line includes "4 refused" and pipeline.StatsTotals.refusals is 4, the sum across the two rows (R5)
And "PROP-202" still shows "2/5" in "stages", with no "tester" in its pipeline.TicketStats.rounds; the "tester" row in the role table and in pipeline.StatsResult.roles counts only the recorded tester stages of "PROP-201" (R2, R7)
And repeating the command while the tester is still running produces the same counts and uses no attempt (INV-021)

### S12: Recording moves refusals into history without counting them twice
Given "PROP-202" of S11
When the developer runs "spec stats PROP-202" through pipeline.Stats while the tester's valid report is being checked and recorded
Then its row and totals still count 3 refusals, and the row shows either "tester 2/3" with "2/5" stages or "-" with "3/5" stages, not a mixture (R2, R3, R5, R10)
And once the report is recorded, the last pipeline.StageRecord.refusals is 2 and the row shows "-" for "running", with the same refusal count of 3 in the row and totals; in JSON, pipeline.TicketStats.running is null and both refusal counts are 3 (PIP-018/S9) (R3, R5, R10)
But if the third report is refused instead and the stage is recorded as blocked, the last pipeline.StageRecord.refusals is 3, the row shows "-" for "running" and one blocked stage, and the row and totals each show 4 refusals in text and JSON (PIP-018/S4, PIP-018/S9) (R3, R5, R10)

### S13: A running first stage is visible before the first history entry
Given "TASK-102" has an empty tickets.Ticket.history and its first "implementer" stage is running in its own ticket worktree with one refusal
And "TASK-101" is open with an empty history and no running stage
When the developer runs "spec stats" through pipeline.Stats from the primary checkout and again from "TASK-102"'s worktree
Then both runs measure "TASK-102" but not "TASK-101", and show "implementer 1/3" in "running", 1 in "refused", and "0/2" in "stages"; the role table is absent if no measured ticket has a recorded stage (R1, R2, R3, R7, R10)
And naming "TASK-102" explicitly gives the same row in text and, with "--format json", pipeline.TicketStats.running {"role": "implementer", "attempts": 1, "limit": 3} and pipeline.StatsTotals.refusals 1 (R1, R5, R10)
And adding "--since 2026-10-30", with or without the ID, leaves "TASK-102" out because it has no first history entry (R1)

### S14: An unknown pending count is distinct from zero
Given "PROP-202" of S3, except that its spec-writer record has one refusal and its tester run has no pending count file "spec/reports/PROP-202.tester.refusals" in its checkout's Git directory instead of a count of zero (PIP-018/R8)
And a draft report or ticket body claims the tester has had two refusals, or a valid pending count is present only for another ticket or role
When the developer runs "spec stats PROP-202" through pipeline.Stats in text and with "--format json"
Then it shows "tester ?/3" and counts only the recorded refusal in the row and totals; in JSON, pipeline.TicketStats.running is {"role": "tester", "attempts": null, "limit": 3} (R3, R5, R10, INV-021)
And it reports the same if that file cannot be read, or contains a malformed line such as "2 -1", "2 1.5", "2 NaN", "2 1e0" or "2 4", each followed by LF (R10, PIP-018/R8, INV-021)
And if intake has counted one refusal for this run and the next check gives no results as in PIP-022/S1, the cell still shows "tester 1/3" and only that one pending refusal is added (R3, R10, INV-015, INV-021)
And without a running stage, any leftover pending count is ignored: the row still has just the recorded refusal, with "-" in text and null in JSON for "running" (R3, R10, INV-021)

### S15: A running first stage uses the proposal's light lane
Given "PROP-210", "PROP-211" and "PROP-215" have empty histories, are running their first "spec-writer" stage, and have tickets.Ticket.lane "docs", "tests" and "build" respectively
When the developer runs "spec stats" through pipeline.Stats in text and with "--format json"
Then the rows show "0/3", "0/3" and "0/4" respectively, and their pipeline.TicketStats.minimum values are 3, 3 and 4 (R1, R2, PIP-021/R2)

### S16: Starting a later run cannot count the previous run's pending refusals
Given "TASK-101" is between runs after a done "implementer" with pipeline.StageRecord.refusals 2 and a "reviewer" with verdict "changes"
And "spec/reports/TASK-101.implementer.refusals" in its checkout's Git directory still holds "0 2" followed by LF from the finished run (PIP-018/R8)
When the developer runs "spec stats TASK-101" through pipeline.Stats while a new implementer run of that ticket is starting
Then the row and totals show exactly two refusals, and "running" shows either "-" before the new run is visible or "implementer 0/3" when it is visible, never "implementer 2/3" (R3, R5, R10, PIP-018/R5, INV-021)
And if the start is interrupted before the new count is established, the new run is not visible and only the two recorded refusals count (R3, R10, PIP-018/R5, INV-021)
And once the new run is visible, "spec stats TASK-101 --format json" shows pipeline.RunningStageStats.attempts 0; if the previous run's file is put back instead, text shows "implementer ?/3" and JSON shows attempts null, and both still count only the two recorded refusals (R3, R5, R10, PIP-018/R8, INV-021)

### S17: An older count is used only when it cannot belong to a recorded run
Given "PROP-202" of S3, except that it was upgraded while its first tester run was active and "spec/reports/PROP-202.tester.refusals" in its checkout's Git directory contains only the older count "2" followed by LF (PIP-018/R8)
When the developer runs "spec stats PROP-202" through pipeline.Stats in text and with "--format json"
Then it shows "tester 2/3" and counts both pending refusals in the row and totals, with pipeline.RunningStageStats.attempts 2 (R3, R5, R10)
But if this is a later tester run and its previous tester stage recorded two refusals, the legacy count could be left over: it shows "tester ?/3" and attempts null, and the row and totals still count those two recorded refusals only (R3, R5, R10, INV-021)
And if the older version left no count file, it also shows "tester ?/3" and attempts null (R10, INV-021)

### S18: Flaky tests are counted from recorded history
Given "TASK-101" has one accepted stage with pipeline.StageRecord.flakyTests ["opens a draft", "saves a draft"] and a later one with ["opens a draft"]
And "TASK-102" has one accepted stage with pipeline.StageRecord.flakyTests ["opens a draft", "renames a draft"], its merge printed a flaky notice for "lists drafts" under WSP-006/R5, and "BUG-301" has only older records with no flaky names
When "spec stats" runs through pipeline.Stats
Then the "flaky" cells count three for "TASK-101", two for "TASK-102" and zero for "BUG-301" (R11)
And the "flaky tests:" section counts "opens a draft" three times, then "renames a draft" and "saves a draft" once each in that order, without "lists drafts" (R11)
And with "--format json", pipeline.TicketStats.flaky gives the same per-ticket counts and pipeline.StatsResult.flakyTests gives the same counts by name (R11)
And a ticket argument or "--since" limits both counts to the measured tickets, and when they have no names the text section is absent and pipeline.StatsResult.flakyTests is empty (R1, R11)
And a recorded name with a carriage return, ESC, DEL or U+009B is displayed as one line in text with those characters escaped, while JSON counts the exact name (R11)
And an unrecorded stage check does not change any count (R11)
And when an older or edited ticket has a malformed flakyTests value such as a string instead of a list, stats ignores that value, still counts the ticket and its other valid records, and spec lint raises no error for the value (R11)

### S19: A completed short route measures only the stages it needed
Given "PROP-220" finished on a docs approval with pipeline.StageRecord.uncoveredScenarios [], "PROP-221" finished at the tester in the tests lane, and "TASK-120" finished at an implementer with pipeline.StageRecord.reviewRequired false
When the developer runs `spec stats` through pipeline.Stats
Then the stages cells are "2/2", "2/2" and "1/1", respectively, and their pipeline.TicketStats.minimum values are 2, 2 and 1 (R2)

### S20: Lead time spans the first stage start to completion merge creation
Given "PROP-201" was filed on the 15th, has its first pipeline.StageRecord.at at "2026-12-17T00:10:00.500Z" with pipeline.StageRecord.duration_s 1200 and a measured brief, and has just one other timed stage of 600 seconds
And on the base's first-parent history its oldest two-parent commit with a single well-formed "Spec-Ticket: PROP-201" footer trailer has committer time "2026-12-18T00:10:00Z", author time "2026-12-17T23:59:00Z", and lands after its gate at "2026-12-18T00:20:00Z". In separate runs that footer has the ticket trailer alone, with `Signed-off-by: Alice` in the same paragraph, and with `Signed-off-by: Alice` in its own final paragraph.
And earlier two-parent commits on that history with committer times on the 17th name "PROP-201" only in the subject or have two "Spec-Ticket" footer trailers
And commits with the valid trailer and committer times on the 17th include a one-parent ancestor on that history and a two-parent ancestor reachable from the base only through a second parent, and a qualifying descendant has committer time "2026-12-17T23:58:00Z"
And "TASK-101" first records on the 17th and has a qualifying merge with committer time "2026-12-18T01:59:59+02:00", and "TASK-102" first records on the 16th and has one with committer time "2026-12-18T00:21:00Z"
When the developer runs `spec stats` through pipeline.Stats in text and with `--format json`
Then "PROP-201" shows "24:19:59" for "lead time" and "0:30:00" for "time", and pipeline.TicketStats.lead_time_s is 87599 (R8, R12)
And one blank line follows the brief table and its totals before "merges per day:", which has "2026-12-17 1" followed by "2026-12-18 2", and pipeline.StatsResult.mergesByDay equals {"2026-12-17": 1, "2026-12-18": 2} (R13)
And `spec stats --since 2026-12-17` still measures "PROP-201" with that lead time, leaves out "TASK-102" and reports one merge on each of the 17th and 18th in both formats (R1, R12, R13)
And `spec stats PROP-201 TASK-102 --since 2026-12-17` reports only the one merge on the 18th in both formats (R1, R13)

### S21: Stats reports only the timing evidence it has
Given "TASK-101" has a qualifying completion merge with committer time "2026-12-18T00:10:00Z" and a first stage record without duration, followed by a timed stage
And "TASK-102" is done, its first stage has a usable timestamp and duration, and its candidate is still testing and is outside the base's first-parent history
When the developer runs `spec stats` through pipeline.Stats in text and with `--format json` while that merge is testing
Then both rows show "-" for "lead time" and pipeline.TicketStats.lead_time_s is null for each (R12)
And the only daily count is one on "2026-12-18" in text and JSON (R13)
And selecting "TASK-102" alone omits the text "merges per day:" section and gives pipeline.StatsResult.mergesByDay equal to {} (R1, R13)
And if "TASK-101" instead has a first stage duration of 60 seconds and a pipeline.StageRecord.at that cannot be read as an instant or is "2026-12-18T00:11:00.500Z", its lead time still shows "-" and null and its merge still counts on the 18th (R12, R13)

### S22: Tester and implementer medians use the selected recorded stages
Given "PROP-201" has a first recorded spec-writer stage on the 17th followed by two recorded tester stages of 40 and 81 seconds and two recorded implementer stages of 100 seconds and no duration
And "PROP-202" first recorded on the 16th and has a tester duration of 900 and an implementer duration of 900
And "PROP-203" first recorded on the 17th and has a tester duration of 800, and "PROP-204" has a spec-writer record from the 17th and a running implementer stage
When the developer runs `spec stats PROP-201 PROP-202 PROP-204 --since 2026-12-17` through pipeline.Stats in text and with `--format json`
Then the "tester" median is "0:01:00" with "2/2" timed and the "implementer" median is "0:01:40" with "1/2" timed, and their pipeline.RoleStats.median_s values are 60 and 100 (R1, R7)
And the measured ticket rows are "PROP-201" and "PROP-204" in both formats (R1)

### S23: Stats succeeds without usable merge history
Given a measured ticket has a first stage with a usable timestamp and duration
And in separate runs the repository is a shallow clone with a qualifying merge still visible above the shallow boundary, its configured base cannot be resolved, rewritten history has dropped the qualifying merge from the base's first-parent history, or the ticket store has no Git repository
When the developer runs `spec stats` through pipeline.Stats in text and with `--format json` in each case
Then each invocation exits 0, the ticket's "lead time" cell shows "-", and pipeline.TicketStats.lead_time_s is null (R12, R13)
And text omits "merges per day:" and pipeline.StatsResult.mergesByDay equals {} (R13)

## Rules
- R11: The "flaky" column counts only the entries of pipeline.StageRecord.flakyTests in each measured ticket's stage records, with zero for missing lists. JSON gives that count as pipeline.TicketStats.flaky. Ignore a malformed flakyTests list without raising a lint error or excluding the ticket from stats. Count a name again when it recurs in another recorded check, not when advance reuses the check that produced the same record. After the other tables and totals, print a "flaky tests:" section only if any names were counted, one "<count> <test name>" line per exact name, most frequent first, then by name in ascending code point order on a tie. Escape C0 (U+0000 to U+001F), DEL (U+007F) and C1 (U+0080 to U+009F) in names on those lines as in PIP-032/R5. JSON instead holds the counts by name in pipeline.StatsResult.flakyTests. Neither live test results nor pending reports contribute.
- R1: Without ticket IDs, every ticket with at least one history entry or a running stage is measured; with IDs, those tickets, even with an empty history. `--since <date>` then keeps only tickets whose first history entry was recorded on or after that UTC day; a ticket with an empty history is left out, even if a stage is running. Rows are in ID order.
- R2: Stages are the history entries whose result is done or blocked; the table shows them as "<stages>/<minimum>". Before a final-stage decision the minimum uses the possible review: 5 for a full proposal (4 if its tester finished but its history predates spec review), 3 for a bug, 2 for a task, 3 for a docs or tests proposal, and 4 for a build proposal. Read the lane from tickets.Ticket.lane before any stage is recorded and from history afterward (PIP-021/R2, R3). Subtract one when the latest final-review decision is pipeline.StageRecord.reviewRequired false. A finished docs proposal with pipeline.StageRecord.uncoveredScenarios [] and a tests proposal ending at its tester each have minimum 2. A docs proposal with a tester has minimum 3.
- R3: Blocked counts entries whose result is blocked; reopened counts "reopened" entries; refused sums pipeline.StageRecord.refusals and adds only the usable pending count of the running stage (R10). Once that stage is recorded, only its history entry contributes: each refusal counts once. A successful `spec next <ID> --restart` discards the abandoned run's pending refusals, so stats counts only refusals from recorded stages and the current run (PIP-018/S10). Answered counts the ticket's questions with an answer. Each review's cell is its verdicts in order, joined by ", ", or "-" when it has none.
- R4: The findings cell counts the findings of both reviews per class, as "<class> <count>" joined by ", ", in class order (C1 to C9, other, then unclassified), or "-" when there are none. A finding with no class, or one outside pipeline.FindingClass, is "unclassified".
- R5: The totals sum the measured rows, including their pending refusals. The totals lines follow the table: "total: <n> tickets, <stages> stages for a minimum of <minimum>, <blocked> blocked, <reopened> reopened, <refused> refused, <answered> answered"; then, for the spec review and for the reviewer, "<mean> rounds to approve, <share>% approved in one round (<n> ticket|tickets)" over the tickets that review approved, the mean with one decimal and the share a whole percent, or "no ticket approved yet"; then "findings: " with the summed counts as in R4, or "none". Each is read from a review's whole verdict sequence: a ticket is approved by that review when its latest verdict is "approve"; its rounds are all its verdicts; it is approved in one round when it has exactly one verdict and that is "approve". A ticket whose latest verdict is "changes" counts in none of the three.
- R6: An ID no ticket has is refused with tickets.UnknownTicket, and a `--since` that is not a real day written YYYY-MM-DD with cli.UsageError, each with exit 2, before anything is printed on stdout.
- R7: When at least one ticket measured has a stage, the totals lines are followed by a blank line and a table of roles with the columns "role", "stages", "time", "median", "timed", "cost" and "costed", aligned, one row per role with at least one stage among the tickets measured, in the order "spec-writer", "spec-review", "tester", "implementer", "reviewer". Stages counts the role's stages as R2 does. Time is the sum of their pipeline.StageRecord.duration_s, and median the median of those durations (the middle one, or for an even count the mean of the two middle ones rounded down to a whole second), each over the stages that hold one, or "-" when none does; timed is "<stages with a duration>/<stages>". Cost is the sum of their pipeline.StageRecord.cost_usd, over the stages that hold one, as R9 writes it, or "-" when none does; costed is "<stages with a cost>/<stages>". A stage with no recorded duration or cost adds nothing: nothing is estimated. A duration is written "<hours>:<mm>:<ss>", the hours not padded. JSON holds each row as a pipeline.RoleStats in pipeline.StatsResult.roles.
- R8: Each ticket's row has a "time" cell and a "timed" cell after its stages cell: the sum of pipeline.StageRecord.duration_s over its stages that hold one, written as in R7, or "-" when none does, and "<stages with a duration>/<stages>"; pipeline.TicketStats.duration_s holds the sum in seconds, or null, and pipeline.TicketStats.timed the count. A duration is elapsed time from the stage's start to its recording (PIP-008/R8): a wait for a test-run turn is in it, never subtracted.
- R9: Only values a ticket file may hold are measured: a record's duration_s is a whole number, 0 or more, its cost_usd a finite number, 0 or more and below 1000000, and its model 1 to 100 printable ASCII characters (PIP-025/R3); a ticket file that holds anything else there fails lint with an L020 error (TKT-001) and is not measured at all; `spec queue` still lists it as a file that does not parse, as for any other schema error (TKT-010/S7). A cost is written "$<amount>" with two decimals: the sum's shortest decimal text, the one JSON writes for it, rounded to cents, a third decimal of 5 or more rounding up. JSON holds the unrounded sum, added in ticket ID order and then history order; with each cost below 1000000 the sum stays finite. A ticket measured with no stage leaves the role table out, its blank line too.

- R10: The last column, "running", shows "<role> <n>/3" when tickets.Ticket.status is "in_progress" and tickets.Ticket.stage names the role. It uses the count for that ticket, role and run from the checkout that runs the stage (PIP-018/R8). If the count is missing, unreadable, malformed or cannot be attributed to that run, text shows "<role> ?/3", pipeline.RunningStageStats.attempts is null, and nothing is added under R3. A known zero shows "<role> 0/3" and attempts 0. With no running stage text shows "-" and pipeline.TicketStats.running is null, even if a count remains. Reading changes neither the stage nor its budget (INV-021).
- R12: Add a "lead time" column after "timed". Start at the first stage's start, using the first record's pipeline.StageRecord.at minus its pipeline.StageRecord.duration_s (INV-017). This uses the recorded run if the first stage was restarted. End at the completion merge's committer time under R13, which leaves out the merge gate and its test-turn wait. Subtract the start from the end and round down to whole seconds. Show the elapsed time as in R7 and give the seconds in pipeline.TicketStats.lead_time_s. Show "-" and null if either endpoint is unavailable or the interval is negative before rounding. A filing date or later stage cannot supply the start.
- R13: For each measured ticket, its completion merge is the oldest qualifying commit in first-parent order on the configured base. It must have two parents and a single well-formed `Spec-Ticket` footer trailer naming that ticket, read under INS-026/R1 as in INS-022/R1. Attribution under INS-026/R2 can accompany the ticket trailer. A subject match supplies no trailer. The committer time records when the candidate was created, before the merge gate and its test-turn wait (WSP-011/R1, R2, R3). Convert it to UTC and count one merge on that UTC day, even when lead time is unavailable. A shallow clone, an unresolvable base, rewritten history without the qualifying merge, or a store without Git history supplies no merge time and leaves stats exiting 0. Use the same selection as R1 for all measures. Print "merges per day:" after the brief table and its totals when present, preceded by one blank line, with one "<YYYY-MM-DD> <count>" line per day with a counted merge in ascending date order. Omit the section when no merge was counted. JSON gives the same counts in pipeline.StatsResult.mergesByDay, equal to {} when none were counted. A person with local write access can change the timing evidence and the displayed numbers. The measures are read-only and do not enter any pipeline decision.

## Out of scope
- Which brief sizes and budgets the command shows: PIP-047
- How a stage is recorded, its duration (PIP-008), its model and cost (PIP-025)
- How a refused report is counted: PIP-018
- Which class a finding has: the review that gives it (PIP-004, PIP-017)
