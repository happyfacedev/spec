---
id: PIP-045
title: Require committed path evidence for overlap decisions
module: pipeline
status: active
decisions: [ADR-082]
invariants: [INV-022]
---
## Intent
Plan and stage admission require readable committed path evidence whenever they need it to decide overlap.

## Behaviour
### S1: Unreadable committed paths hold a file-changing start
Given "TASK-901" runs implementer in a separate worktree, and "TASK-902" is otherwise ready for implementer
And both have a recorded implementer stage and a reviewer verdict of "changes", usable first-start evidence, disjoint spec scope and no dependencies
And both committed different edits to the same line of the eligible code path "src/app.ts", but Git cannot list the committed paths for "TASK-901" since its merge base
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

### S4: The configured ref determines the base for overlap
Given the tickets in PIP-031/S1, except "PROP-901" declares only "options.Settings.limit" and "TASK-901" has its own branch
And their committed path lists are readable before the configured base branch "main" is removed while the configuration still names it
When the session runs `spec plan TASK-901` through tickets.Plan in text or with `--format json`, or requests the no-ID wave from `spec next`
Then the plan exits 0 and puts "TASK-901" only under Needs a person or in tickets.PlanResult.blocked with the reason "base ref main does not exist", and the wave does not offer "TASK-901" (R1, TKT-011/R8, CLI-007/R3)
And from the same initial state, `spec ticket start TASK-901 implementer` through pipeline.StartStage exits 1 with pipeline.StageRefused and the same diagnostic on stderr, `spec next TASK-901 --format json` exits 1 with cli.Next.action "error" and the same text in a cli.Next.blockers entry, and an equivalent Claude Code stage request denies delegation with that diagnostic (R1, CLI-009/R1, INS-020/R3)
And each attempt leaves tickets.Ticket.status "open" and tickets.Ticket.stage null (INV-022)
And the same responses hold if "TASK-901" explicitly names "options.Settings" in tickets.Ticket.touches (R1)
And keeping "refs/remotes/origin/main" at the removed branch's tip still gives the missing "main" responses (R2)

Given instead the running and ready tickets in PIP-031/S14 change the same line of the eligible code path "src/app.ts" differently, both forked from the commit at "refs/remotes/origin/main", and there is no local branch "origin/main"
And the primary checkout's committed format.Config.baseBranch is "origin/main", the remote-tracking tip has readable committed policy, and the local branch "main" has already incorporated the running ticket's tip and then restored that line, so "TASK-902" can sync with it cleanly
When the session makes the plan, wave and stage requests above for "TASK-902", each from that initial state
Then the plan exits 0 and puts "TASK-902" only in Later, with the sole tickets.PlanEntry.after entry for "TASK-901" and the reason "both change src/app.ts", and the wave omits "TASK-902" (R1, R2, TKT-011/R2, CLI-007/R3)
And the direct start exits 1 with pipeline.StageRefused and that path reason on stderr, named next exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap" and the same reason in cli.Next.blockers, and the equivalent stage request denies delegation and names "TASK-901" as the ticket to wait for (PIP-002/R2, CLI-009/R1, INS-020/R3)
And using "refs/remotes/origin/main" or another full ref "refs/spec/base" pointing to the same commit in format.Config.baseBranch gives the same results (R2)
And when a tag named "origin/main" points to the local "main" tip, with no local branch named "origin/main", configuring "origin/main" still gives the shared-path wait against the remote-tracking ref (R2)
And in that tag-shadowed case the default reviewer brief from "TASK-901"'s checkout shows its patch to "src/app.ts" (R2, PIP-016/R1, PIP-046/R1)
But when a local branch named "origin/main" also points to the local "main" tip, configuring "origin/main" puts "TASK-902" only under Needs a person or in tickets.PlanResult.blocked with "base ref origin/main is ambiguous (refs/heads/origin/main, refs/remotes/origin/main); set baseBranch to the full ref", and the wave omits it (R1, R2)
And direct start exits 1 with pipeline.StageRefused and the same reason on stderr, named next exits 1 with cli.Next.action "error" and the reason in cli.Next.blockers, and the equivalent stage request denies delegation with that reason, leaving the stage unstarted (R1, R2, CLI-009/R1, INS-020/R3, INV-022)
And with both matching refs present, configuring "refs/remotes/origin/main" still gives the shared-path wait, while configuring "refs/heads/origin/main" or plain "main" makes the plan and wave offer "TASK-902" and each stage request start its implementer, without a base warning (R2, PIP-002/R2, CLI-007/R3, INS-020/R1)
But when the remote-tracking ref instead incorporates the running ticket's tip and then restores that line, local "main" lacks that tip, no local branch is named "origin/main" and the configured base is "origin/main", the plan and wave offer "TASK-902" and each stage request starts its implementer from that state (R1, R2, PIP-002/R2, CLI-007/R3, INS-020/R1)
And when the remote-tracking ref is removed while local "main" still exists and no local branch is named "origin/main", configuring "origin/main" gives the missing-base responses above for "TASK-902" with "base ref origin/main does not exist" (R1, R2)

### S5: A tag or revision expression cannot supply the configured base
Given the ready and running tickets with readable paths and a shared committed code edit in PIP-031/S14
And "release" is a Git tag at their common ancestor and neither a local nor a remote-tracking branch has that name
And format.Config.baseBranch names "release" or "refs/tags/release"
When the session makes the plan, wave and stage requests from S4 for "TASK-902", each from that initial state
Then the plan exits 0 and puts "TASK-902" only under Needs a person or in tickets.PlanResult.blocked with the reason "format.Config.baseBranch names a tag (<base>). Configure a branch instead", where <base> is the configured value, and the wave omits the ticket (R1, R2, CLI-007/R3)
And direct start exits 1 with pipeline.StageRefused and that diagnostic on stderr, named next exits 1 with cli.Next.action "error" and the diagnostic in cli.Next.blockers, and the equivalent stage request denies delegation with that diagnostic (R1, R2, CLI-009/R1, INS-020/R3)
And each refusal leaves tickets.Ticket.status "open" and tickets.Ticket.stage null (INV-022)
But if a local branch also named "release" points to the common ancestor, configuring "release" gives the shared-path wait in S4, and configuring "refs/tags/release" still gives the tag refusal (R2)
And configuring "main~1", which Git can otherwise resolve to a commit, gives the missing-base responses from S4 for "TASK-902" with "base ref main~1 does not exist" (R1, R2)

### S6: An unsupported Git ref check gives a version refusal
Given the running contender in S2 has readable committed paths, the configured base is usable, and "TASK-902" is otherwise ready for implementer with no ticket branch and no spec-unit overlap with that contender
And Git returns 129 for `git show-ref --exists` and runs all other Git commands normally
When the session makes the plan, wave and stage requests from S4 for "TASK-902" from the base checkout, each from that initial state
Then the plan exits 0 and puts "TASK-902" only under Needs a person or in tickets.PlanResult.blocked with the reason "Git 2.43 or later is required to check branch refs", and the wave omits the ticket (R1, R3, CLI-007/R3)
And direct start exits 1 with pipeline.StageRefused and that diagnostic on stderr, named next exits 1 with cli.Next.action "error" and the diagnostic in cli.Next.blockers, and the equivalent stage request denies delegation with that diagnostic (R1, R3, CLI-009/R1, INS-020/R3)
And each attempt leaves tickets.Ticket.status "open" and tickets.Ticket.stage null (INV-022)
And the same version refusal applies if "TASK-902" has readable eligible committed edits and it is the eligible running contender whose tip cannot be resolved and whose ref needs the existence check (R1, R3)
But with Git 2.43 or later returning 2 for the absent ticket ref, the plan and wave offer "TASK-902" and the stage requests start its implementer from the same initial ticket state (R1, R3, PIP-002/R2, CLI-007/R3, INS-020/R1)
But with Git returning 129 as above, a candidate branch whose tip cannot be resolved, and a direct spec-unit overlap as in S3, the plan and named next report the ordinary overlap wait with the unit reason from S3, the wave omits the candidate, and both direct start and the equivalent stage request deny the start for that wait (R1, R3, INS-020/R3)
And with Git returning 129 as above and the eligible running contender's tip still requiring that check, an otherwise ready proposal with spec-review next or task with reviewer next is offered by the plan and wave, and each stage request starts that review (R1, R3, PIP-027/S1, CLI-007/R3)
And with both branch tips confirmed present and readable and a shared committed code edit as in S4, the existence check is not called for those ticket refs, and the plan, wave and stage requests give the shared-path wait from S4 (R1, R3)
And when the same candidate branch is absent and the configured base is missing as in S4 or names only a tag as in S5, the plan, wave and stage requests give the corresponding base refusal for the candidate (R1, R2, R3)

### S7: Without a readable trial merge, a shared path or screen still holds
Given the cleanly merging edits in PIP-027/S29, but Git's trial merge exits with a status other than 0 or 1, or exits 1 without listing a path
When the session makes the plan, stage and merge requests of PIP-027/S29 through tickets.Plan, pipeline.StartStage, `spec next PROP-202` and workspace.Merge, each from its own initial state
Then each gives the wait or refusal of PIP-027/S30 with "both change UI-001" (PIP-027/R4, INV-022)
And when the branches share no screen edit but both change "src/app.ts" and "src/api.ts", each names "src/api.ts", the first shared path (PIP-027/R2, PIP-027/R4)
But with a working Git, running `spec plan` for the two tickets and a third whose branch shares no eligible path or screen edit with either runs one trial merge in all, and leaves every branch, index and working tree unchanged and no new object in the repository (PIP-027/R4)

## Rules
- R1: Use Git's committed path lists and the configured base's path policy (R2, PIP-027/R2, INV-022). If the configured base cannot be used, refuse the overlap decision for the file-changing stage with the diagnostic in R2. Otherwise, for wave placement or live admission, only evaluate contenders that could hold the file-changing stage under TKT-011/R5, TKT-011/R8 and PIP-002/R2. Exclude absorbed tickets and branches already merged into the base. A confirmed absent branch or a readable list with no eligible paths makes a shared path impossible for that pair. Failures to find or resolve the branch tip, resolve its merge base or list its edits make its path evidence unavailable, as do multiple merge bases yielding different eligible lists. A Git version refusal follows R3. Require path evidence only when both sides could have eligible committed edits and no direct spec-unit overlap already holds the stage. An established unit overlap keeps the ordinary wait and reason under TKT-011/R2 and PIP-002/R2 even if the same contender or a different contender has unavailable path evidence (S3). Otherwise, if a required path list is unavailable, report "<ID>: committed branch edits are unavailable". Name the candidate itself if its list is unavailable in any required comparison, else the first contender with an unavailable list in ticket ID order (S1, S2). For a base, Git version or required path refusal, put the affected stage only under Needs a person in the plan (TKT-011/R8), and refuse admission without starting it. Named next reports an error (CLI-009/R1). Reviews skip the overlap check. Merge-order decisions that need unavailable committed edits follow PIP-027/R3.
- R2: Resolve format.Config.baseBranch by the same rules for path evidence, recorded spec scope (PIP-031/R1), ticket Git state (WSP-004/R1), merge (WSP-007/R6) and the configured comparisons listed in PIP-046/R1. Apply these rules to a recorded routing ref as well. A full `refs/...` name selects the exact ref. For a short name, look for exact matches under `refs/heads/` and `refs/remotes/`. If both match, the base is unusable, with "base ref <base> is ambiguous (refs/heads/<base>, refs/remotes/<base>); set baseBranch to the full ref". A sole branch match wins over a tag of the same name. A plain name such as "main" selects the local "main" without warning when the remote is named "origin/main". An explicit `refs/tags/` ref or a short name that matches only a tag makes the base unusable, with "format.Config.baseBranch names a tag (<base>). Configure a branch instead". A selected ref must resolve to a commit. If none qualifies or resolves to a commit, the reason is "base ref <base> does not exist". Use the configured spelling for <base>. Revision expressions and partial matches do not select a ref (S4, S5, PIP-046/S17, PIP-046/S18).
- R3: Git 2.43 added `git show-ref --exists`. For a required path comparison, classify a ticket branch ref with this check only if its tip could not be resolved. Exit 2 confirms absence, and a lookup error returns 1 and leaves path evidence unavailable. Exit 129, observed with Git 2.42.0 for the unrecognized option, refuses the decision with "Git 2.43 or later is required to check branch refs", for a candidate or a contender. Resolve the base and any decisive unit overlap first. Reviews require no path comparison (R1, S6). [Git 2.42 manual](https://git-scm.com/docs/git-show-ref/2.42.0), [Git 2.42 option parser](https://github.com/git/git/blob/v2.42.0/parse-options.c#L942-L951), [Git 2.43 manual](https://git-scm.com/docs/git-show-ref/2.43.0#Documentation/git-show-ref.txt---exists).

## Out of scope
- Which spec units count as direct work (PIP-031).
- Explicit caller-supplied diagnostic comparisons (PIP-016/R1, LNT-018/R5).
