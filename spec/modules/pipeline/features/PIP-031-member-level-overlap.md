---
id: PIP-031
title: Compare overlaps at member, scenario and rule level
module: pipeline
status: active
invariants: [INV-022]
---
## Intent
A change to one contract member does not make every user of the contract wait. When tickets identify the numbered parts of a feature they work on, touching the same feature or file does not by itself make them overlap. A ticket still waits when the parts intersect or when the evidence is too broad to separate the work.

## Behaviour
### S1: Sibling members do not hold up a start
Given "PROP-901" declared the whole contract "options.Settings" in tickets.Ticket.touches, its recorded spec stage changed only "options.Settings.limit" in that contract, and it is running its tester in a separate worktree with usable first-start evidence
And "TASK-901" touches only "OPT-002", which uses only the sibling member "options.Settings.timeout", and is otherwise ready for implementer
When the session runs `spec plan --format json PROP-901 TASK-901` through tickets.Plan while "PROP-901" is still running
Then "TASK-901" is in tickets.PlanResult.now with no tickets.PlanEntry.after item for "PROP-901", and the no-ID wave from `spec next` lists "TASK-901" as startable (R1, R2, TKT-011/R2)
And `spec ticket start TASK-901 implementer` through pipeline.StartStage succeeds, or, from the same initial state, `spec next TASK-901 --format json` returns cli.Next.action "delegate" and starts the implementer without changing the running tester (PIP-002/R2)
And an equivalent Claude Code stage request starts and delegates that same stage from the same initial state (INS-020/R1)

### S2: A use of the changed member still holds up a start
Given the running proposal in S1, and "TASK-902" is otherwise ready and touches only "OPT-003", whose only scenario "OPT-003/S1" reads "options.Settings.limit"
When the session runs `spec plan --format json PROP-901 TASK-902` through tickets.Plan while "PROP-901" is running
Then "TASK-902" is in tickets.PlanResult.later after "PROP-901", and the tickets.PlanEntry.after reason contains "reads options.Settings.limit" (R2, R3, TKT-011/R2)
And `spec next TASK-902 --format json` returns cli.Next.action "waiting" with cli.Next.reason.kind "overlap" naming "PROP-901", and cli.Next.blockers contains the same member read; the no-ID startable wave omits "TASK-902" (PIP-002/R2)
And `spec ticket start TASK-902 implementer` through pipeline.StartStage fails with pipeline.StageRefused naming "PROP-901" and the same member read; the equivalent Claude Code stage request also denies delegation and names "PROP-901" (PIP-002/R2, INS-020/R3)
But a feature that reads "options.Settings" as a whole also waits for the member change, and its overlap reason names "options.Settings.limit" (R2)
And if "PROP-901" removes "options.Settings.limit" instead of editing it, its user still waits and the reason names the removed member (R2)
And if "PROP-901" changed the contract's own text or removed the contract, the sibling user in S1 waits too (R2)

### S3: Known numbered scope narrows overlap, but unknown scope still waits
Given the running proposal in S1, and "OPT-003/S1" reads "options.Settings.limit" and shows "OPT-003/R1", while "OPT-003/S2" reads only "options.Settings.timeout" and shows "OPT-003/R2"
And the otherwise ready proposal "PROP-902" touches "OPT-003"; after its recorded spec stage, its branch's spec diff edits only "OPT-003/S2" and "OPT-003/R2", not the rest of the feature, even though tickets.Ticket.changed lists "OPT-003/S1"
When the session runs `spec plan --format json PROP-901 PROP-902` through tickets.Plan or requests the next file-changing stage of "PROP-902" with `spec next PROP-902` from the same initial state
Then the plan lists "PROP-902" in tickets.PlanResult.now with no after entry for "PROP-901", and the single-ticket request starts its stage (R1, R3, TKT-011/R2, PIP-002/R2)
But if the branch's spec diff edits "OPT-003/S1" instead and tickets.Ticket.changed lists only "OPT-003/S2", the plan holds "PROP-902" after "PROP-901", and the single-ticket request waits with cli.Next.reason.kind "overlap" (R1, R3, INV-022)
And the same hold applies if "PROP-902" instead edits "OPT-003/R1" and adds "OPT-003/S3", which shows that rule but does not itself read the contract (R3)
And if "OPT-003/R2" itself names "options.Settings.limit", the plan and next also hold "PROP-902" for editing that rule, even though its showing scenario "OPT-003/S2" still reads only the sibling (R3)
And if "PROP-902" has not recorded a spec stage and names only "OPT-003", it still waits because its whole feature is in scope and is reached (R1, R3)

### S4: Independent member additions do not hold up work
Given "PROP-901" and "PROP-903" have recorded spec stages that add "options.Settings.limit" and "options.Settings.timeout" respectively to the same existing contract without changing its own text, and neither member is in the base spec
And both name "options.Settings" in tickets.Ticket.touches, have approved spec reviews and are otherwise ready for tester in separate clean worktrees with usable first-start evidence and no dependency
And the feature that writes "options.Settings" as a whole is in both tickets' scope only through that contract; neither ticket edits any of its scenarios or rules
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then tickets.PlanResult.now holds both with no after entry for either (R1, R2, TKT-011/R2)
And while "PROP-901" runs tester, `spec ticket start PROP-903 tester` through pipeline.StartStage succeeds; from the same initial state, `spec next PROP-903 --format json` starts the tester and returns cli.Next.action "delegate" (PIP-002/R2)
And if "PROP-903" independently adds a different member with the ID "options.Settings.limit" instead, the same plan and starts succeed; neither branch changes the other, and the shared new ID is handled when one of the branches syncs after the other lands (R2, TKT-011/R3, PIP-035/R1)
And a ticket that works on a feature that reads the whole contract waits for the addition, with a reason naming the added member, while a ticket that works on a feature that only reads an existing sibling does not (R2)

### S5: Two proposals in one feature compare their numbered edits
Given "PROP-901" and "PROP-903" touch "OPT-003", both have recorded spec stages and are ready for tester in separate clean worktrees with usable first-start evidence, and no dependency or other change holds either back
And the first proposal's recorded changes there add "OPT-003/S3" and edit "OPT-003/R1", which that scenario shows, and the second's edit "OPT-003/S2" and add "OPT-003/R3", which that scenario shows
When the session lists them in that order with `spec plan --format json` through tickets.Plan
Then both are in tickets.PlanResult.now and neither has an after entry for the other (R1, R3, TKT-011/R3)
And while "PROP-901" runs tester, `spec next PROP-903 --format json` starts the tester and returns cli.Next.action "delegate" (PIP-002/R2)
And if the second proposal independently adds its own "OPT-003/S3" instead of editing "OPT-003/S2", the plan and the next request still admit both (R1, R3, TKT-011/R3)
And if the second proposal instead has no recorded stage and only names "OPT-003", its spec-writer can start (R1, TKT-011/R3)
But if the second proposal edits the existing "OPT-003/R1" instead of adding "OPT-003/R3", it waits after the first with the shared rule ID in the plan reason; while the first runs tester, the same next request returns cli.Next.reason.kind "overlap" naming "PROP-901" without starting the second (R3, TKT-011/R3, PIP-002/R2)

### S6: A missing base cannot prove member scope
Given the tickets in S1, except "PROP-901" declares only "options.Settings.limit" in tickets.Ticket.touches and the configured base branch is missing
And "TASK-901" still works on "OPT-002", which uses only the sibling "options.Settings.timeout"
When the session runs `spec plan --format json PROP-901 TASK-901` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.later after "PROP-901", because the reach is that of "options.Settings" as a whole (R1, R2)
And the same plan wait holds if the base exists but Git cannot read the spec diff for "PROP-901" (R1)
And in that unreadable-diff case, if "PROP-903" has a readable recorded diff editing the contract's own text, it waits after "PROP-901" with the reason "both change options.Settings", not "both name options.Settings" (R1, TKT-011/R2)
And with an unreadable diff for "PROP-902" in S3, the numbered scope falls back to all of "OPT-003" and the plan holds "PROP-902" after "PROP-901" (R1, R3)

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
Then "TASK-904" is in tickets.PlanResult.now with no after entry for "PROP-901"; "OPT-004" is reached, but its unrelated scenario is not (R1, R3, PIP-008/R7)
But when the task names "OPT-004/S1" instead, it waits after "PROP-901" (R3)
And if a reached feature has a whole-contract link but no scenario cites that link, a task on any of its scenarios waits (R3)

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

### S13: A new use of a member is not reached by its addition
Given the earlier-started proposal "PROP-901" declares the whole contract "options.Settings", and its recorded unmerged spec diff only adds "options.Settings.limit", which does not exist in the base spec
And "PROP-903" touches "OPT-002", whose only scenario reads the sibling "options.Settings.timeout" in the base; its recorded spec diff adds a read of "options.Settings.limit" to that scenario, without defining the member or using "options.Settings" as a whole
When the session runs `spec plan --format json PROP-901 PROP-903` through tickets.Plan
Then the plan has no overlap after entry between them based on the new use (R2)
And `spec lint` on the second branch reports L004 for the missing member; this check does not depend on an overlap wait (LNT-008/R2)
And if "PROP-903" is nevertheless marked done while the member addition remains unmerged, `spec merge PROP-903` through workspace.Merge refuses it with workspace.MergedLintFails and leaves the base unchanged (WSP-006/S4)

### S14: Adding an invariant sentence does not hold a citer
Given "PROP-901" has a recorded spec-writer stage whose only edit to the existing invariant "INV-901" is to insert a complete sentence between two unchanged sentences, with a showing scenario on its own branch outside "OPT-003"
And "PROP-901" is running tester while "PROP-902" is ready for its first spec-writer stage in another clean worktree, touches only "OPT-003", and "OPT-003/S1" cites "INV-901" but no other change reaches that feature
When the session runs `spec plan --format json PROP-901 PROP-902` through tickets.Plan and, independently, requests `spec next PROP-902 --format json`
Then "PROP-902" is in tickets.PlanResult.now with no after entry for "PROP-901", and cli.Next.action is "delegate" (R4, TKT-011/R2)
And the same holds when the only change to "INV-901" is a line wrap within a sentence (R4)
But if the recorded diff instead replaces or removes the existing sentence "The plan lists each ticket once.", the plan lists "PROP-902" in tickets.PlanResult.later after "PROP-901" with a reason containing "INV-901" and that base sentence, and next waits with cli.Next.reason.kind "overlap" and the same reason (R4, R3)
And that wait also holds when only a rule cited by "OPT-003/S1" names the invariant, or when the feature lists it but none of its scenarios or rules cites it (R4, GRF-010/R1)

### S15: Invariant scope falls back when sentences cannot prove it
Given the proposals in S14, with "PROP-901" declaring "INV-901", and tickets.Ticket.changed claiming only a sentence addition
When the session runs the same plan with the recorded spec diff unreadable, or with a readable diff that changes the invariant's Applies to list instead of its prose
Then the plan holds "PROP-902" after "PROP-901" and names "INV-901" as a whole; the report's claim does not prove that the edits only add sentences (R1, R4, INV-022)

### S16: Direct invariant overlap uses the changed sentences
Given two proposals both declare "INV-901", have recorded spec stages and are ready for tester, and their recorded edits affect two different existing sentences of its prose without any other overlap
When the session runs `spec plan --format json` through tickets.Plan with both proposals
Then both are in tickets.PlanResult.now with no overlap after entry between them (R4)
But if both proposals edit the same existing sentence, the plan holds the second after the first and names "INV-901" and that base sentence (R4)

## Rules
- R4: For overlap only, compare a recorded invariant diff by prose sentence. Treat a run of spaces or line breaks between words as one space. When the old sentences remain in order and unchanged, inserting complete new sentences gives no reach to citers; when an existing sentence is edited or removed, the change reaches the invariant's citers under GRF-010/R1, without requiring them to cite that sentence. Use the invariant ID and the affected base sentence in the overlap reason for an edit or removal. A recorded edit confined to the prose uses sentence scope instead of the proposal's whole-invariant declaration. Direct edits in sentence scope intersect when they edit or remove the same base sentence; whole-invariant scope still matches an edit to any of its sentences. Treat a change to the heading, metadata or status, deletion of the invariant, or an unavailable or ambiguous comparison as whole-invariant scope, with the whole invariant's reach and its ID in the reason. Before a spec-writer stage is recorded, a declared invariant gives whole-invariant scope (TKT-011/R9); only the recorded diff can prove sentence scope (INV-022).
- R1: Compare a proposal's scope in this order. (1) After its spec-writer stage is recorded, read the committed spec diff of its ticket branch against its merge base with the configured base branch, as in PIP-014/R1. Do this for each recorded proposal being compared, regardless of tickets.Ticket.changed. Before that stage, a member named in `touches` names its whole contract for overlap and reach; it is not an edit (TKT-011/R2, TKT-011/R9). (2) Map the diff to added, edited or removed contract members, scenarios, rules and other spec units. A change outside a contract's member sections to the contract's own text, or removal of the contract, edits it as a whole. Any change in a feature file outside its numbered units edits the whole feature, including changes to its title, intent, frontmatter or other unnumbered text. An edited spec file in a module that cannot be mapped to an individual unit, such as the module's `_module.md`, counts as a whole-feature edit to every feature in that module. (3) Narrow a contract to members only if the diff confirms that its edits are confined to them; narrow a feature's work to numbered units only if the diff confirms its work there is confined to those units. A readable diff with no numbered change there establishes no numbered edits; it does not erase any declared work. A feature in scope only through reach, including a PIP-008/R7 addition, is not itself an edit. For a bug or task that works only on named scenarios or rules, compare those IDs as declared work, not spec edits. (4) If the recorded diff is unavailable or unreadable, including when the base branch is missing, count contract or member scope as a whole-contract edit and use the whole feature for feature, scenario or rule scope. Declared IDs and IDs in tickets.Ticket.changed can identify which contracts and features to include in this fallback, but never prove narrower scope or an empty edit list (INV-022). Before a spec stage is recorded use declared work; unknown numbers alone do not hold back a start (TKT-011/R3, TKT-011/R9).
- R2: For a contract change confined to members, each edited or removed member reaches users of the same member or of the whole contract, whether named whole in a step or in frontmatter (GRF-008/R2). An added member reaches only whole-contract users of the existing spec, not a ticket whose only use of it is new on its own branch. A step that names a member missing from the spec being checked fails lint with L004 (LNT-008/R2), and the merge gate will not publish that unresolved cite (WSP-006/S4). Two tickets that independently add the same new member ID do not conflict on that ID alone (TKT-011/R3). Editing the contract's own text or removing the contract keeps its whole-contract reach, including users of any member. A ticket that still has the whole contract in its scope matches any edit to one of its members. A conflict over a member names that member in the reason, including for a whole-contract user. Direct member conflicts name the shared ID.
- R3: When a change reaches a feature through a shared unit (TKT-011/R2), compare the reached scenarios and rules with the other ticket's numbered scope in that feature. The reached rules include rules shown by reached scenarios and rules that name the changed member, even if no scenario that shows the rule cites that member. Count a use in either the original or edited text of a numbered unit, except that a new use alone does not make an added member reach it (R2). When a contract or member reaches a feature but no scenario there is reached, it reaches every scenario there, as for an invariant in GRF-010/R1. If either the reached numbered units or the other ticket's numbered scope cannot be established, the reached feature still conflicts with work on it. Separately, proposals that edit or retire the same numbered ID conflict even if neither reaches the other through a shared unit (TKT-011/R3); name the shared ID when known. A newly added feature is not a whole-feature edit to another independently added feature with the same ID.

## Out of scope
- The reach reported by `spec impact` (GRF-008)
- Which stages wait and in which order (PIP-002/R2, PIP-027, TKT-011/R5)
