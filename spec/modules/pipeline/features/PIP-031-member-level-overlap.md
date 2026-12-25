---
id: PIP-031
title: Compare overlaps at member, scenario and rule level
module: pipeline
status: active
decisions: [ADR-081]
invariants: [INV-022]
---
## Intent
Compare the spec units that tickets declare or edit. Whole-unit edits cover their contained units. Direct overlap can hold a stage; graph reach is used by `spec impact`.

## Behaviour
### S1: Sibling members do not hold up a start
Given "PROP-901" declared the whole contract "options.Settings" in tickets.Ticket.touches, its recorded spec stage changed only "options.Settings.limit" in that contract, and it is running its tester in a separate worktree with usable first-start evidence
And "TASK-901" touches only "OPT-002", which uses only the sibling member "options.Settings.timeout", and is otherwise ready for implementer
When the session runs `spec plan --format json PROP-901 TASK-901` through tickets.Plan while "PROP-901" is still running
Then "TASK-901" is in tickets.PlanResult.now with no tickets.PlanEntry.after item for "PROP-901", and the no-ID wave from `spec next` lists "TASK-901" as startable (R1, R2, TKT-011/R2)
And `spec ticket start TASK-901 implementer` through pipeline.StartStage succeeds, or, from the same initial state, `spec next TASK-901 --format json` returns cli.Next.action "delegate" and starts the implementer without changing the running tester (PIP-002/R2)
And an equivalent Claude Code stage request starts and delegates that same stage from the same initial state (INS-020/R1)

### S2: A feature's use of the changed member does not hold up a start
Given the running proposal in S1, and "TASK-902" is otherwise ready and touches only "OPT-003", whose only scenario "OPT-003/S1" reads "options.Settings.limit"; the tickets have no dependency or shared edited path
When the session runs `spec plan --format json PROP-901 TASK-902` through tickets.Plan while "PROP-901" is running
Then "TASK-902" is in tickets.PlanResult.now with no tickets.PlanEntry.after entry for "PROP-901", and the no-ID wave from `spec next` lists "TASK-902" as startable (R2, TKT-011/R2)
And from the same initial state for each request, `spec ticket start TASK-902 implementer` through pipeline.StartStage succeeds, `spec next TASK-902 --format json` starts the implementer and returns cli.Next.action "delegate", and the equivalent Claude Code stage request starts and delegates that stage (PIP-002/R2, INS-020/R1)
And the same plan and start results hold for a feature that reads "options.Settings" as a whole, or if "PROP-901" edits the contract's own text instead of the member (R2)
But when "TASK-902" also explicitly names "options.Settings.limit" in touches, the plan holds it after "PROP-901" with reason "both change options.Settings.limit"; the direct start fails with pipeline.StageRefused and exit 1, and next returns cli.Next.action "waiting", exit 1 and cli.Next.reason.kind "overlap", both naming "PROP-901" and the same reason (R2, PIP-002/R2, CLI-009/R1)

### S3: Numbered scope does not turn a contract cite into a direct overlap
Given the running proposal in S1, and "OPT-003/S1" reads "options.Settings.limit" and shows "OPT-003/R1", while "OPT-003/S2" reads only "options.Settings.timeout" and shows "OPT-003/R2"
And the otherwise ready proposal "PROP-902" touches "OPT-003"; after its recorded spec stage, its branch's spec diff edits only "OPT-003/S2" and "OPT-003/R2", not the rest of the feature, even though tickets.Ticket.changed lists "OPT-003/S1"
When the session runs `spec plan --format json PROP-901 PROP-902` through tickets.Plan or requests the next file-changing stage of "PROP-902" with `spec next PROP-902` from the same initial state
Then the plan lists "PROP-902" in tickets.PlanResult.now with no after entry for "PROP-901", and the single-ticket request starts its stage (R1, R3, TKT-011/R2, PIP-002/R2)
And the same result holds if the branch's spec diff edits "OPT-003/S1" or "OPT-003/R1" instead, if it inserts a new use of the changed member into "OPT-003/S2" or "OPT-003/R2", or if "PROP-902" has no recorded spec stage and only names "OPT-003" (R1, R3, INV-022)

### S4: Independent member additions do not hold up work
Given "PROP-901" and "PROP-903" have recorded spec stages that add "options.Settings.limit" and "options.Settings.timeout" respectively to the same existing contract without changing its own text, and neither member is in the base spec
And both name "options.Settings" in tickets.Ticket.touches, have approved spec reviews and are otherwise ready for tester in separate clean worktrees with usable first-start evidence and no dependency
And the feature that writes "options.Settings" as a whole is in both tickets' scope only through that contract; neither ticket edits any of its scenarios or rules
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then tickets.PlanResult.now holds both with no after entry for either (R1, R2, TKT-011/R2)
And while "PROP-901" runs tester, `spec ticket start PROP-903 tester` through pipeline.StartStage succeeds; from the same initial state, `spec next PROP-903 --format json` starts the tester and returns cli.Next.action "delegate" (PIP-002/R2)
And if "PROP-903" independently adds a different member with the ID "options.Settings.limit" instead, the same plan and starts succeed; neither branch changes the other, and the shared new ID is handled when one of the branches syncs after the other lands (R2, TKT-011/R3, PIP-035/R1)
And a ticket that works only on a feature is startable whether that feature reads the whole contract or an existing sibling (R2)

### S5: Two proposals in one feature compare their numbered edits
Given "PROP-901" and "PROP-903" touch "OPT-003", both have recorded spec stages and are ready for tester in separate clean worktrees with usable first-start evidence, and no dependency or other change holds either back
And the first proposal's recorded changes there add "OPT-003/S3" and edit "OPT-003/R1", which that scenario shows, and the second's edit "OPT-003/S2" and add "OPT-003/R3", which that scenario shows
When the session lists them in that order with `spec plan --format json` through tickets.Plan
Then both are in tickets.PlanResult.now and neither has an after entry for the other (R1, R3, TKT-011/R3)
And while "PROP-901" runs tester, `spec next PROP-903 --format json` starts the tester and returns cli.Next.action "delegate" (PIP-002/R2)
And if the second proposal independently adds its own "OPT-003/S3" instead of editing "OPT-003/S2", the plan and the next request still admit both (R1, R3, TKT-011/R3)
And if the second proposal instead has no recorded stage and only names "OPT-003", its spec-writer can start (R1, TKT-011/R3)
But if the second proposal edits the existing "OPT-003/R1" instead of adding "OPT-003/R3", it waits after the first with the shared rule ID in the plan reason; while the first runs tester, the same next request returns cli.Next.reason.kind "overlap" naming "PROP-901" without starting the second (R3, TKT-011/R3, PIP-002/R2)

### S6: Unreadable recorded spec scope falls back to whole units
Given the tickets in S1, except "PROP-901" declares only "options.Settings.limit" in tickets.Ticket.touches and "TASK-901" has a branch
And the configured base exists and both branches have readable committed path lists with no shared eligible paths, but the committed spec contents needed to read the recorded spec diff for "PROP-901" are unreadable or malformed
When the session runs `spec plan PROP-901 TASK-901 --format json` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.now with no tickets.PlanEntry.after entry for "PROP-901" (R1, R2)
And if an otherwise ready "PROP-903" instead has a readable recorded spec diff editing the text of the whole "options.Settings" contract and no shared eligible path, the plan holds it after "PROP-901" with reason "both change options.Settings" (R1, TKT-011/R2)
And in S3, if the committed spec contents needed to read the recorded diff for "PROP-902" are unreadable while its committed paths remain readable, the plan still lists "PROP-902" in tickets.PlanResult.now (R1, R3)
But if "PROP-901" also edits only "OPT-003/S1" within "OPT-003" in that case, the plan holds "PROP-902" after "PROP-901" with reason "both change OPT-003" (R1, R3, TKT-011/R2)

### S7: Disjoint numbers do not separate feature-wide edits
Given "PROP-901" and "PROP-903" have recorded spec stages and are ready for tester in separate clean worktrees with usable first-start evidence and no dependency
And their branch diffs add different scenarios to "SET-001" and each adds a different existing invariant to that feature's frontmatter
When the session runs `spec plan --format json` through tickets.Plan with both proposals in that order
Then the second waits after the first because both edit "SET-001" as a whole, not because their scenario numbers collide (R1, TKT-011/R2)
And while "PROP-901" runs tester, `spec next PROP-903 --format json` returns cli.Next.reason.kind "overlap" naming "PROP-901" without starting "PROP-903" (PIP-002/R2)

### S8: A writer added to scope is not an edit to its unrelated scenario
Given "PROP-901" is running as in S1 and tickets.Ticket.changed includes "OPT-004" only because it writes "options.Settings.limit"
And "OPT-004/S1" checks that write, "OPT-004/S2" does not use "options.Settings", and the proposal's spec diff edits neither scenario nor the feature's own text
And the otherwise ready task "TASK-904" touches only "OPT-004/S2"
When the session runs `spec plan --format json PROP-901 TASK-904` through tickets.Plan
Then "TASK-904" is in tickets.PlanResult.now with no after entry for "PROP-901", because "PROP-901" does not work on "OPT-004" (R1, R3, PIP-008/R7)
And the same result holds when the task names "OPT-004/S1" instead or the feature has a whole-contract link without a scenario that cites it (R3)

### S9: A sibling user can merge before the member change lands
Given the tickets in S1, but "TASK-901" is done, its branch is unmerged and the normal merge checks pass
And the earlier-started "PROP-901" still has its unmerged change to "options.Settings.limit"
When the session runs `spec merge TASK-901 --format json` through workspace.Merge
Then workspace.MergeResult.ok is true for "TASK-901", the base holds that ticket's change, and "PROP-901" remains unmerged (R2, PIP-027/R1, WSP-007/R5)
But if two proposals edit sibling members on conflicting lines of the contract and the first has landed, merging the second follows the ordinary textual conflict path: it refuses the merge without moving the base, not with an overlap-order wait (WSP-006/S7, TKT-011/R9)

### S10: Recording a member change does not add a sibling writer
Given "PROP-901" is finishing its spec-writer stage, touches only "options.Settings.limit", and edits only that member
And "OPT-004" writes that member and "OPT-005" writes only "options.Settings.timeout", and neither feature is already in scope
When the session records the stage through pipeline.AdvanceTicket, then runs `spec plan --format json PROP-901 TASK-905` through tickets.Plan for a ready task "TASK-905" that touches only "OPT-005"
Then tickets.Ticket.changed and the scope notice for "PROP-901" add "OPT-004", not "OPT-005" (PIP-008/R7)
And "TASK-905" is in tickets.PlanResult.now with no after entry for "PROP-901", even if tickets.Ticket.changed later also claims a whole-contract edit that the branch's spec diff does not contain (R1, R2)

### S11: Unrecorded sibling declarations name the same whole contract
Given "PROP-901" and "PROP-903" have not recorded their spec stages and touch only "options.Settings.limit" and only "options.Settings.timeout", respectively
And both members exist and both proposals are otherwise ready for spec-writer in separate worktrees
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then "PROP-901" is in tickets.PlanResult.now and "PROP-903" is later after it with the reason "both name options.Settings" (R1, TKT-011/R2, TKT-011/R9)
And while "PROP-901" runs its spec-writer stage, `spec next PROP-903 --format json` returns cli.Next.reason.kind "overlap" with the same reason and starts nothing (PIP-002/R2)

### S12: An unmapped module edit covers every feature in that module
Given "PROP-901" touches only "OPT-001" and its recorded spec diff edits only the "options" module's "_module.md", without editing the individual feature files
And "TASK-901" works on "OPT-002", also in "options", and "TASK-902" works only on "ORD-001" in another module
And the tasks are otherwise ready and have no dependency
When the session runs `spec plan --format json PROP-901 TASK-901 TASK-902` through tickets.Plan
Then the plan holds "TASK-901" after "PROP-901" as work on a whole edited feature, but lists "TASK-902" in tickets.PlanResult.now with no after entry for "PROP-901" (R1, TKT-011/R2)

### S13: A new use of an unmerged member still needs to pass lint
Given the earlier-started proposal "PROP-901" declares the whole contract "options.Settings", and its recorded unmerged spec diff only adds "options.Settings.limit", which does not exist in the base spec
And "PROP-903" touches "OPT-002", whose only scenario reads the sibling "options.Settings.timeout" in the base; its recorded spec diff adds a read of "options.Settings.limit" to that scenario, without defining the member or using "options.Settings" as a whole
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then the plan has no overlap after entry between them based on the new use (R2)
And `spec lint` on the second branch reports L004 for the missing member; this check does not depend on an overlap wait (LNT-008/R2)
And if "PROP-903" is nevertheless marked done while the member addition remains unmerged, `spec merge PROP-903` through workspace.Merge refuses it with workspace.MergedLintFails and leaves the base unchanged (WSP-006/S4)

### S14: A shared committed code or test path holds a stage
Given "TASK-901" and "TASK-902" are on separate branches, each with a done implementer stage and a reviewer verdict of "changes", usable first-start evidence, disjoint spec scope, and no dependencies or other blockers
And "TASK-901" is running its next implementer stage, "TASK-902" has implementer next, and both have committed different edits since their merge bases to the same line of "tests/app.test.ts", an eligible test path under PIP-027/R2
When the session runs `spec plan TASK-901 TASK-902 --format json` through tickets.Plan
Then "TASK-902" is in tickets.PlanResult.later in wave 2 with one after entry, id "TASK-901" and reason "both change tests/app.test.ts" (TKT-011/R2)
And from that same state the direct start with pipeline.StartStage exits 1 with pipeline.StageRefused and stderr naming "TASK-901" and "both change tests/app.test.ts"; `spec next TASK-902 --format json` exits 1 and yields cli.Next.action "waiting" with cli.Next.reason.kind "overlap" naming that ticket and path (PIP-002/R2, CLI-009/R1)
And replacing the shared path with an eligible code path gives the same results with that path in the reasons (TKT-011/R2)
But when the only shared committed path is excluded under PIP-027/R2, or only one branch committed an edit to the eligible path and the other merely names it in ticket prose, the plan puts "TASK-902" in wave 1 with no after entry, and the same direct start and next requests can start the implementer (TKT-011/R2, INV-022)

### S15: A direct spec unit match takes precedence over a shared path
Given "PROP-901" is running implementer after its recorded spec stage changed the whole contract "providers.ProviderId" and has committed an edit to the eligible code path "src/app.ts"
And "TASK-902" declares work on "providers.ProviderId" and has implementer next after an implementer stage that committed an edit to "src/app.ts" and a reviewer verdict of "changes"
And there is usable first-start evidence for both tickets with no other holds
When the session runs `spec plan PROP-901 TASK-902 --format json` through tickets.Plan
Then "TASK-902" is in tickets.PlanResult.later in wave 2 with exactly one tickets.PlanEntry.after entry, for "PROP-901" with reason "both change providers.ProviderId" (R2, TKT-011/R2)
And a direct start through pipeline.StartStage exits 1 with pipeline.StageRefused and the same overlap reason, and `spec next TASK-902 --format json` exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap" and the same overlap reason in cli.Next.blockers (PIP-002/R2, TKT-011/R2)

### S16: A shared path holds a stage until the done ticket merges
Given the earlier-started "TASK-901" has implementer next after a recorded stage and the later-started "TASK-902" has recorded its final stage and is done but unmerged
And they have disjoint spec scope, no dependencies or other holds, usable first-start evidence, and committed different edits to the same line of the eligible code path "src/app.ts"
When the session runs `spec plan TASK-901 TASK-902` through tickets.Plan in text or with `--format json`
Then "TASK-901" is in tickets.PlanResult.later in wave 2 with a sole tickets.PlanEntry.after entry naming "TASK-902" and reason "TASK-902 is done; merge ticket/TASK-902 first" (TKT-011/R8, TKT-011/R9)
And "TASK-902" takes no wave, and neither output gives a merge note for the pair (PIP-027/R1, TKT-011/R9)
And a direct start of "TASK-901" through pipeline.StartStage exits 1 with pipeline.StageRefused and that same done-ticket wait diagnostic, and `spec next TASK-901 --format json` exits 1 with cli.Next.action "waiting", cli.Next.reason.kind "overlap", cli.Next.reason.tickets ["TASK-902"] and the done-ticket wait diagnostic in cli.Next.blockers (PIP-002/R2)

### S17: Recorded scope is compared with the configured remote-tracking base
Given the two ready proposals in S4 with independent additions to "options.Settings" and no shared eligible paths
And format.Config.baseBranch is "origin/main" and both ticket branches forked from "refs/remotes/origin/main", which changed the contract's own text since the earlier commit at local "main"
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then both proposals are in tickets.PlanResult.now with no tickets.PlanEntry.after entry between them (R1, R2, PIP-045/R2)
And while "PROP-901" runs tester, a direct start through pipeline.StartStage and, from the same initial state, a named `spec next PROP-903 --format json` both start the second tester, with cli.Next.action "delegate" for next (R1, PIP-002/R2)
And configuring "refs/remotes/origin/main" yields the same plan and starts (R1, PIP-045/R2)
But when format.Config.baseBranch names "main" instead, the plan holds the second proposal after the first with reason "both change options.Settings" (R1, TKT-011/R2)

### S24: A unit the recorded diff left alone holds nobody back
Given "PROP-946" and "TASK-946" both name "INV-001" in touches, with no dependency or other direct overlap
And "PROP-946" has recorded its spec stage, has tester next, and its readable spec diff edits only "INV-002"
When the session runs `spec plan PROP-946 TASK-946` through tickets.Plan
Then both are in tickets.PlanResult.now with wave 1 and no tickets.PlanEntry.after entries (R1, TKT-011/R9)
And the same holds when the unit "PROP-946" names but did not change is a contract, member, decision, feature, scenario or rule, and for each kind also when the other ticket is a proposal whose recorded diff edits that unit (R1)
And the first result also holds when "PROP-946" ran its spec-writer again after that done record, the new record is blocked, and its question is answered so spec-writer is next (R1)
But while "PROP-946" has no recorded spec stage, or when its recorded spec diff is unreadable, "TASK-946" waits after it with the reason "both name INV-001" (R1, TKT-011/R2)
And "TASK-946" waits with that same reason when the only spec-writer record of "PROP-946" is blocked, its question is answered so spec-writer is next again, and its committed spec diff is readable and empty (R1, PIP-008/R9)

### S25: A screen holds a ticket back only when both branches edited it
Given "PROP-947", "PROP-948" and "TASK-947" all name the screen "UI-001" in touches, with no dependency or other direct overlap
When the session runs `spec plan PROP-947 PROP-948 TASK-947` through tickets.Plan before any of them starts, and again once both proposals have recorded their spec stages and have tester next but only the diff of "PROP-947" edits "UI-001"
Then each time all three are in tickets.PlanResult.now with wave 1 and no tickets.PlanEntry.after entries (TKT-011/R2)
And the same holds when the recorded diffs of both proposals edit separate parts of "UI-001" that merge without a conflict in its file (TKT-011/R2, PIP-027/R4)
But when both recorded diffs change the same line of "UI-001" differently, or the diff of "PROP-948" is unreadable, "PROP-948" is in tickets.PlanResult.later after "PROP-947" with the reason "both change UI-001", and "TASK-947" stays in wave 1 (R1, TKT-011/R2, PIP-027/R4)

## Rules
- R1: Compare a proposal's scope in this order. (1) After its spec-writer stage is recorded, read the committed spec diff of its ticket branch against its merge base with the configured base resolved under PIP-045/R2, as in PIP-014/R1. Do this for each recorded proposal being compared, regardless of tickets.Ticket.changed. Before that stage, a member named in `touches` declares work on its whole contract for direct overlap (TKT-011/R2, TKT-011/R9). The stage counts as recorded here once the history holds a spec-writer record with result "done". A blocked record, including one for a refused report (PIP-008/R4), neither ends declared scope nor undoes an earlier done record. (2) Map the diff to added, edited or removed contract members, scenarios, rules and other spec units. A change outside a contract's member sections to the contract's own text, or removal of the contract, edits it as a whole. Any change in a feature file outside its numbered units edits the whole feature, including changes to its title, intent, frontmatter or other unnumbered text. An edited spec file in a module that cannot be mapped to an individual unit, such as the module's `_module.md`, counts as a whole-feature edit to every feature in that module. (3) Narrow a contract to members only if the diff confirms that its edits are confined to them; narrow a feature's work to numbered units only if the diff confirms its work there is confined to those units. A readable diff is the proposal's whole direct-overlap scope: a unit of any kind that `touches` or `violates` names but the diff did not change no longer counts. Exclude features in scope only through reach, including PIP-008/R7 additions, from direct overlap. For a bug or task that works only on named scenarios or rules, compare those IDs as declared work, not spec edits. (4) If the configured base cannot be used, follow PIP-045/R1. With a usable base, if the recorded spec diff is unavailable or unreadable, count contract or member scope as a whole-contract edit and use the whole feature for feature, scenario or rule scope. Count a named screen as edited, and keep named invariants and decisions as declared work. Declared IDs and IDs in tickets.Ticket.changed can identify which contracts, features and screens to include in this fallback, but never prove narrower scope or an empty edit list (INV-022). Required committed code and test path evidence still follows PIP-045/R1. Before a spec stage is recorded use declared work; unknown numbers alone do not hold back a start (TKT-011/R3, TKT-011/R9).
- R2: Compare contract work by its directly declared or edited units (R1). A whole contract in scope intersects each of its members, including a member added by the other ticket that is absent from the base spec. Distinct members are disjoint. When a whole-contract edit or declaration intersects a member, name that member in the reason (TKT-011/R2). Reading, writing or otherwise citing a contract or member in a feature, scenario or rule does not put the contract or member in the ticket's direct scope. Two tickets that independently add the same new member ID follow TKT-011/R3. A step that names a member missing from the spec being checked still fails lint with L004 (LNT-008/R2), and the merge gate does not publish that unresolved cite (WSP-006/S4).
- R3: Compare features using the recorded edits and declared work under R1. A whole-feature edit overlaps work on the feature or any of its numbered units. Proposals that edit or retire the same numbered ID overlap; name the shared ID (TKT-011/R3). Disjoint numbered edits and two independent additions with the same new ID do not establish overlap. A contract cite in a numbered unit never creates an overlap through reach, including a cite newly added on one branch.

## Out of scope
- The reach reported by `spec impact` (GRF-008)
- Which stages wait and in which order (PIP-002/R2, PIP-027, TKT-011/R5)
