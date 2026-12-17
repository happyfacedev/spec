---
id: PIP-045
title: Require committed path evidence for overlap decisions
module: pipeline
status: active
invariants: [INV-022]
---
## Intent
Plan and stage admission require readable committed path evidence whenever they need it to decide overlap.

## Behaviour
### S1: Unreadable committed paths hold a file-changing start
Given "TASK-901" runs implementer in a separate worktree, and "TASK-902" is otherwise ready for implementer
And both have a recorded implementer stage and a reviewer verdict of "changes", usable first-start evidence, disjoint spec scope and no dependencies
And both committed an edit to the eligible code path "src/app.ts", but Git cannot list the committed paths for "TASK-901" since its merge base
When the session runs `spec plan TASK-902` through tickets.Plan in text or with `--format json`, or requests the no-ID wave from `spec next`
Then the plan exits 0 and lists "TASK-902" only under Needs a person or in tickets.PlanResult.blocked, with the reason "TASK-901: committed branch edits are unavailable", and the wave does not offer "TASK-902" (R1, TKT-011/R8, CLI-007/R3)
When the session attempts `spec ticket start TASK-902 implementer` through pipeline.StartStage, `spec next TASK-902 --format json`, or an equivalent Claude Code stage request, each from that initial state
Then the direct start exits 1 with pipeline.StageRefused and the diagnostic "TASK-901: committed branch edits are unavailable" on stderr, next exits 1 with cli.Next.action "error" and the same text in cli.Next.blockers, and the equivalent stage request denies delegation with that diagnostic (R1, CLI-009/R1, INS-020/R1)
And in every attempt the requested stage remains unstarted, with tickets.Ticket.status "open" and tickets.Ticket.stage null (R1, INV-022)
And if Git fails for "TASK-902" instead, the same responses name "TASK-902" as the ticket whose edits are unavailable (R1)
And if Git cannot determine a merge base for "TASK-901", the same responses name "TASK-901" (R1)
And if Git fails to read the damaged branch ref for "TASK-901" without confirming it is absent while its running stage remains visible, the same responses name "TASK-901" (R1)
And if both "TASK-901" and another otherwise eligible running contender "TASK-903" have unavailable lists, and "TASK-903" started earlier, the same responses name "TASK-901" (R1)
But when both committed path lists are readable in the same initial state, the plan places "TASK-902" in Later after "TASK-901" for "both change src/app.ts", and the named next returns cli.Next.reason.kind "overlap" (R1, TKT-011/R2)

### S2: Unreadable committed paths prevent a plan from putting work in the same wave
Given the branches and scope in S1, but both tickets are idle with implementer next and "TASK-901" has priority in the plan
When the session runs `spec plan TASK-901 TASK-902 --format json` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.now and "TASK-902" is only in tickets.PlanResult.blocked with reason "TASK-901: committed branch edits are unavailable" (R1, TKT-011/R5)
And if both lists are unavailable, "TASK-901" stays in tickets.PlanResult.now and the reason for "TASK-902" is "TASK-902: committed branch edits are unavailable" (R1)
But if "TASK-902" is instead unstarted with its branch confirmed absent, or its readable path list has no eligible edits, both are in tickets.PlanResult.now with no tickets.PlanEntry.after entry between them (R1)
And in either of those cases, while "TASK-901" runs implementer with its path list still unavailable, the plan still lists "TASK-902" under Start now and a start through pipeline.StartStage or a named `spec next` starts its implementer from the same initial state (R1, PIP-002/R2)
And if the only unavailable branch belongs to an absorbed or merged ticket, or "TASK-902" is a proposal with spec-review next or a task with reviewer next, the plan puts "TASK-902" in tickets.PlanResult.now with no overlap after entry, and the same start requests can start the stage when its other checks pass (R1, TKT-011/R5)

### S3: A decisive unit overlap gives a wait even with unreadable paths
Given "PROP-901" runs implementer and its recorded spec stage changed the whole contract "providers.ProviderId", as in PIP-031/S15
And "TASK-902" names that contract and has implementer next, with usable first-start evidence and no other holds
And the committed path list for "PROP-901" is unavailable
When the session runs `spec plan TASK-902 --format json` through tickets.Plan
Then "TASK-902" is only in tickets.PlanResult.later with a single tickets.PlanEntry.after entry for "PROP-901" and reason "both change providers.ProviderId" (R1, TKT-011/R2)
And from that same state, a direct start through pipeline.StartStage exits 1 with pipeline.StageRefused and the unit reason on stderr, and `spec next TASK-902 --format json` exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap" and the unit reason in a cli.Next.blockers entry (R1, PIP-002/R2)
And the same plan and admission results hold if "PROP-901" has readable paths but a second running implementer on "TASK-903" has unavailable paths and disjoint spec scope from both tickets (R1)

### S4: A missing configured base holds the stage
Given the tickets in PIP-031/S1, except "PROP-901" declares only "options.Settings.limit" and "TASK-901" has its own branch
And their committed path lists are readable before the configured base branch "main" is removed while the configuration still names it
When the session runs `spec plan TASK-901` through tickets.Plan in text or with `--format json`, or requests the no-ID wave from `spec next`
Then the plan exits 0 and puts "TASK-901" only under Needs a person or in tickets.PlanResult.blocked with the reason "base ref main does not exist", and the wave does not offer "TASK-901" (R1, TKT-011/R8, CLI-007/R3)
And from the same initial state, `spec ticket start TASK-901 implementer` through pipeline.StartStage exits 1 with pipeline.StageRefused and the same diagnostic on stderr, `spec next TASK-901 --format json` exits 1 with cli.Next.action "error" and the same text in a cli.Next.blockers entry, and an equivalent Claude Code stage request denies delegation with that diagnostic (R1, PIP-002/R2, INS-020/R1)
And each attempt leaves tickets.Ticket.status "open" and tickets.Ticket.stage null (INV-022)
And the same responses hold if "TASK-901" explicitly names "options.Settings" in tickets.Ticket.touches (R1)

## Rules
- R1: Use Git's committed path lists and the base branch's path policy (PIP-027/R2, INV-022). If the configured base branch is missing, refuse the overlap decision for the file-changing stage with "base ref <base> does not exist" (S4, PIP-031/R1). Otherwise, for wave placement or live admission, only evaluate contenders that could hold the file-changing stage under TKT-011/R5, TKT-011/R8 and PIP-002/R2. Exclude absorbed tickets and branches already merged into the base. A branch is confirmed absent only when Git reports the ref does not exist. A confirmed absent branch or a readable list with no eligible paths makes a shared path impossible for that pair. Any other failure to find or resolve the branch tip, resolve its merge base or list its edits makes its path evidence unavailable, as do multiple merge bases yielding different eligible lists. Require path evidence only when both sides could have eligible committed edits and no direct spec-unit overlap already holds the stage. An established unit overlap keeps the ordinary wait and reason under TKT-011/R2 and PIP-002/R2 even if the same contender or a different contender has unavailable path evidence (S3). Otherwise, if a required path list is unavailable, report "<ID>: committed branch edits are unavailable". Name the candidate itself if its list is unavailable in any required comparison, else the first contender with an unavailable list in ticket ID order (S1, S2). For either diagnostic, put the affected stage only under Needs a person in the plan (TKT-011/R8), and refuse admission without starting it. Named next reports an error (CLI-009/R1). Reviews skip the overlap check. Merge-order decisions that need unavailable committed edits follow PIP-027/R3.

## Out of scope
- Which spec units count as direct work (PIP-031).
