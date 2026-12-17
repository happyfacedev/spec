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
And their branches contain recorded stages with usable start evidence, disjoint spec scope and no dependencies
And both committed an edit to the eligible code path "src/app.ts", but Git cannot list the committed paths for "TASK-901" since its merge base
When the session runs `spec plan TASK-902` through tickets.Plan in text or with `--format json`, or requests the no-ID wave from `spec next`
Then the plan exits 0 and lists "TASK-902" only under Needs a person or in tickets.PlanResult.blocked, with the reason "TASK-901: committed branch edits are unavailable", and the wave does not offer "TASK-902" (R1, TKT-011/R8, CLI-007/R3)
When the session attempts `spec ticket start TASK-902 implementer` through pipeline.StartStage, `spec next TASK-902 --format json`, or an equivalent Claude Code stage request, each from that initial state
Then the direct start exits 1 with pipeline.StageRefused and the diagnostic "TASK-901: committed branch edits are unavailable" on stderr, next exits 1 with cli.Next.action "error" and the same text in cli.Next.blockers, and the equivalent stage request denies delegation with that diagnostic (R1, CLI-009/R1, INS-020/R1)
And in every attempt the requested stage remains unstarted, with tickets.Ticket.status "open" and tickets.Ticket.stage null (R1, INV-022)
And if Git fails for "TASK-902" instead, the same responses name "TASK-902" as the ticket whose edits are unavailable (R1)
And if Git cannot determine a merge base for "TASK-901", the same responses name "TASK-901" (R1)
But when both committed path lists are readable in the same initial state, the plan places "TASK-902" in Later after "TASK-901" for "both change src/app.ts", and the named next returns cli.Next.reason.kind "overlap" (R1, TKT-011/R2)

### S2: Unreadable committed paths prevent a plan from putting work in the same wave
Given the branches and scope in S1, but both tickets are idle with implementer next and "TASK-901" has priority in the plan
When the session runs `spec plan TASK-901 TASK-902 --format json` through tickets.Plan
Then "TASK-902" is in tickets.PlanResult.blocked with reason "TASK-901: committed branch edits are unavailable", and is absent from tickets.PlanResult.now and tickets.PlanResult.later (R1, TKT-011/R5)
But if "TASK-901" is instead an unstarted ticket with no branch, and "TASK-902" has readable path evidence, both are in tickets.PlanResult.now with no tickets.PlanEntry.after entry between them (R1)

## Rules
- R1: Use Git's committed path lists and the base branch's path policy (PIP-027/R2, INV-022). A ticket confirmed to have no branch has no committed paths. If a branch's tip or merge base cannot be resolved, Git cannot list its edits, or multiple merge bases yield different eligible path lists, the path evidence is unavailable. When an overlap decision needs that evidence, report "<ID>: committed branch edits are unavailable" for the ticket whose evidence is missing. In the plan, list the ticket whose stage cannot be evaluated only under Needs a person (S1, S2, TKT-011/R8). At admission, refuse the file-changing stage without starting it (PIP-002/R2); a named next reports an error (CLI-009/R1). Reviews still skip the admission overlap check. Merge-order decisions that need unavailable committed edits follow PIP-027/R3.

## Out of scope
- Which spec units count as direct work (PIP-031).
