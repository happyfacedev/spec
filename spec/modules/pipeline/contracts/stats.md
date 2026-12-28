# pipeline contracts: spec stats

### pipeline.Stats
Kind: operation · Status: active
`spec stats [<TICKET>...] [--since <date>]`: how many stages each ticket took against the fewest its type needs, how often they blocked, were reopened or had a report refused (pending or recorded), the role and used attempts of any running stage, how many questions a person answered, the verdicts of each review in order and the findings per class, with totals; counts of flaky tests recorded by stage checks, by ticket and by name (PIP-020/R11); each ticket's recorded time and lead time to completion merge creation (PIP-020/R12); merges per UTC day (PIP-020/R13); waiting time per reason (PIP-064/R4); and per role, its stages, their total and median recorded time and their total recorded cost. A recorded time is elapsed time from a stage's start to its recording, waiting for a test-run turn included (PIP-020/R8). It reads tickets.Ticket.history, tickets.Ticket.questions, tickets.Ticket.status, tickets.Ticket.stage, the running stage's refusal count from report intake (PIP-018) and the configured base's first-parent history (PIP-020/R13). It changes nothing. Exits 0.
Output: pipeline.StatsResult | tickets.UnknownTicket | cli.UsageError

#### pipeline.Stats.tickets
The tickets to measure. Without any, every ticket with at least one history entry or a running stage (PIP-020/R1). Type: string[]

#### pipeline.Stats.since
`--since <date>`, as YYYY-MM-DD: keep only tickets whose first history entry was recorded on or after that day (UTC); tickets with no history entry are left out. Type: date?

### pipeline.StatsResult
Kind: type · Status: active
What `spec stats --format json` prints.

#### pipeline.StatsResult.spec
The spec version, `spec@<hash>`. Type: string

#### pipeline.StatsResult.tickets
One entry per ticket measured, in ID order. Type: pipeline.TicketStats[]

#### pipeline.StatsResult.totals
Across those tickets. Type: pipeline.StatsTotals

#### pipeline.StatsResult.mergesByDay
Counts of completion merges of the measured tickets, keyed by the UTC day of their committer time as YYYY-MM-DD. Days without a counted merge have no key (PIP-020/R13). Type: map<string, int>

#### pipeline.StatsResult.flakyTests
Counts by exact flaky test name across the measured tickets, empty when none was recorded (PIP-020/R11). Type: map<string, int>

#### pipeline.StatsResult.roles
Across those tickets, one entry per role with at least one stage, in the order "spec-writer", "spec-review", "tester", "implementer", "reviewer"; [] when no ticket measured has a stage (PIP-020/R7). Type: pipeline.RoleStats[]

#### pipeline.StatsResult.briefs
Recorded brief sizes and role budgets across those tickets, with over-budget counts by ticket and role. Left out when there are no measured briefs (PIP-047/R4, R5). Type: pipeline.BriefStats?

#### pipeline.StatsResult.waits
Recorded waits across those tickets, one row per reason, longest time first. Left out when none was recorded (PIP-064/R4). Type: pipeline.WaitStats[]?

### pipeline.WaitStats
Kind: type · Status: active
One reason that stages waited for, read from pipeline.StageRecord.waits.

#### pipeline.WaitStats.reason
The wait's reason, or "noted" for starts with an overlap note. Type: string

#### pipeline.WaitStats.stages
How many recorded stages hold this reason. Type: int

#### pipeline.WaitStats.duration_s
The sum of their waits for it, in seconds. Type: int

### pipeline.BriefMeasure
Kind: type · Status: active
The two positive whole numbers measured together when a stage starts (PIP-047/R1, R3).

#### pipeline.BriefMeasure.tokens
The brief's token estimate after cuts. Type: int

#### pipeline.BriefMeasure.budget
The role's brief budget in tokens at the start. Type: int

### pipeline.BriefStats
Kind: type · Status: active
The brief breakdown of `spec stats --format json` (PIP-047/R4, R5).

#### pipeline.BriefStats.stages
One row per measured history entry, largest brief first. Type: pipeline.BriefStatsRow[]

#### pipeline.BriefStats.overByTicket
Over-budget counts keyed by ticket ID, including zero for a ticket with measured briefs that all fit. Type: map<string, int>

#### pipeline.BriefStats.overByRole
Over-budget counts keyed by role, including zero for a role with measured briefs that all fit. Type: map<pipeline.Role, int>

### pipeline.BriefStatsRow
Kind: type · Status: active
The brief measurement and position of one recorded stage.

#### pipeline.BriefStatsRow.ticket
Ticket ID. Type: string

#### pipeline.BriefStatsRow.entry
The one-based position in the ticket's full history. Type: int

#### pipeline.BriefStatsRow.role
The history entry's role. Type: pipeline.Role

#### pipeline.BriefStatsRow.tokens
The recorded tokens from pipeline.StageRecord.brief. Type: int

#### pipeline.BriefStatsRow.budget
The recorded budget from pipeline.StageRecord.brief. Type: int

### pipeline.RoleStats
Kind: type · Status: active
One role's stages across the tickets measured, read from their pipeline.StageRecord.duration_s and pipeline.StageRecord.cost_usd. Nothing is estimated: a stage with no recorded duration or cost adds nothing to that sum (PIP-020/R7).

#### pipeline.RoleStats.role
Type: pipeline.Role

#### pipeline.RoleStats.stages
The role's stages: history entries whose result is done or blocked. Type: int

#### pipeline.RoleStats.duration_s
The sum of the recorded durations, in seconds: elapsed time from each stage's start to its recording, waiting for a test-run turn included and not subtracted (PIP-009); null when none of the stages has one. Type: int | null

#### pipeline.RoleStats.median_s
The median of the recorded durations, in seconds: the middle one, or for an even count the mean of the two middle ones rounded down to a whole second; null when none of the stages has one. Type: int | null

#### pipeline.RoleStats.timed
How many of the stages have a recorded duration. Type: int

#### pipeline.RoleStats.cost_usd
The sum of the recorded costs, in US dollars, not rounded, added in ticket ID order and then history order; null when none of the stages has one. Type: number | null

#### pipeline.RoleStats.costed
How many of the stages have a recorded cost. Type: int

### pipeline.TicketStats
Kind: type · Status: active
One ticket's measures, including refusals of any stage still running.

#### pipeline.TicketStats.id
Type: string

#### pipeline.TicketStats.type
Type: tickets.TicketType

#### pipeline.TicketStats.stages
How many stages ran: history entries whose result is done or blocked. A "reopened" entry is not a stage. Type: int

#### pipeline.TicketStats.duration_s
The sum of pipeline.StageRecord.duration_s over the ticket's stages that have one, in seconds: elapsed time, waiting for a test-run turn included; null when none has (PIP-020/R8). Type: int | null

#### pipeline.TicketStats.timed
How many of the ticket's stages have a recorded duration (PIP-020/R8). Type: int

#### pipeline.TicketStats.lead_time_s
Elapsed seconds rounded down from the first stage's reconstructed start to the completion merge's committer time, or null when the interval is unavailable or negative (PIP-020/R12). The committer time marks candidate creation, so the measure excludes the merge gate and its test-turn wait. Type: int | null

#### pipeline.TicketStats.minimum
The fewest stages the ticket's type needs: 5 for a proposal, 3 for a bug, 2 for a task; 4 for a proposal whose history holds a done tester stage and no spec-review stage, as one recorded before the spec review existed. A proposal in the docs or tests lane has 3 and one in the build lane has 4, taking precedence over the legacy minimum; one that has left its light lane has 5. With no history the lane is tickets.Ticket.lane (full if left out); with history the lane is read from history (PIP-020/R2, PIP-021/R2). Type: int

#### pipeline.TicketStats.rounds
Stages run per role, keyed by role, holding only roles that ran. Type: map<string, int>

#### pipeline.TicketStats.blocked
History entries whose result is blocked, an invalid report among them. Type: int

#### pipeline.TicketStats.reopened
History entries whose result is "reopened", one per `spec ticket answer --back`. Type: int

#### pipeline.TicketStats.refusals
The sum of pipeline.StageRecord.refusals over the history, plus pipeline.RunningStageStats.attempts when a stage is running and that count is known (PIP-020/R3). Type: int

#### pipeline.TicketStats.answered
The ticket's questions that have an answer. Type: int

#### pipeline.TicketStats.specReview
The verdicts of the spec-review stages, oldest first. Type: pipeline.Verdict[]

#### pipeline.TicketStats.review
The verdicts of the reviewer stages, oldest first. Type: pipeline.Verdict[]

#### pipeline.TicketStats.findings
Findings of both reviews, counted per class: keys in class order, only those with a count, then "unclassified" for findings with no class or one outside pipeline.FindingClass. Type: map<string, int>

#### pipeline.TicketStats.flaky
Number of flaky test observations in this ticket's recorded stages, or 0 if none (PIP-020/R11). Type: int

#### pipeline.TicketStats.running
The role and refusal budget of the running stage, or null if no stage is running (PIP-020/R10). Type: pipeline.RunningStageStats | null

### pipeline.RunningStageStats
Kind: type · Status: active
The attempts used out of the report budget for a ticket's running stage (PIP-018/R3, PIP-020/R10).

#### pipeline.RunningStageStats.role
The running role from tickets.Ticket.stage. Type: pipeline.Role

#### pipeline.RunningStageStats.attempts
How many reports intake has refused so far for this stage, from 0 to 3, or null when the pending count is unknown. Zero means a known count of zero (PIP-020/R10, INV-021). Type: int | null

#### pipeline.RunningStageStats.limit
The number of attempts allowed. Type: 3

### pipeline.StatsTotals
Kind: type · Status: active
Sums and means over the tickets measured.

#### pipeline.StatsTotals.tickets
Type: int

#### pipeline.StatsTotals.stages
Type: int

#### pipeline.StatsTotals.minimum
Type: int

#### pipeline.StatsTotals.blocked
Type: int

#### pipeline.StatsTotals.reopened
Type: int

#### pipeline.StatsTotals.refusals
The sum of pipeline.TicketStats.refusals over the tickets measured. Type: int

#### pipeline.StatsTotals.answered
Type: int

#### pipeline.StatsTotals.specReview
The spec review's rounds. Type: pipeline.RoundStats

#### pipeline.StatsTotals.review
The reviewer's rounds. Type: pipeline.RoundStats

#### pipeline.StatsTotals.findings
Summed as in pipeline.TicketStats.findings. Type: map<string, int>

### pipeline.RoundStats
Kind: type · Status: active
How many rounds one review took to approve, over the tickets it approved, read from each ticket's whole verdict sequence for that review.

#### pipeline.RoundStats.approved
Tickets whose latest verdict for this review is "approve". Type: int

#### pipeline.RoundStats.meanRounds
Over those tickets, the mean count of all their verdicts for this review; null when none approved. Type: number | null

#### pipeline.RoundStats.firstRound
The share of those tickets, from 0 to 1, whose only verdict for this review is "approve"; null when none approved. Type: number | null
