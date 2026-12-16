---
id: TKT-011
title: Plan parallel work with spec plan
module: tickets
status: active
provides: [tickets.Plan]
decisions: [ADR-002]
questions:
  - id: Q1
    kind: preference
    text: "A ticket that conflicts with a ticket stuck on a person is listed under Needs a person and also keeps its wave under Start now or Later (S19). Keep listing it twice, or list it only under Needs a person?"
    default: keep it as it is
    cites: [TKT-011/S19]
    answer: 'Changed in review (2026-10-29): it is listed only under "Needs a person" and takes no wave (R7, S19).'
    raised_by: null
---
## Intent
Tickets run in parallel in their own worktrees unless an explicit dependency or an overlap holds back the next stage. A proposal overlaps another ticket when its shared scope reaches the other's work or when their edits intersect. Sharing a file does not itself make an overlap; any textual conflict still follows the ordinary merge conflict path (WSP-006/S7). Until a proposal's spec stage is recorded, its footprint starts from what `touches` and `depends_on` name (R9): a guess through every contract its features read would make nearly every pair of tickets look related, since a few members are read almost everywhere. Once its spec stage is recorded, its Git spec diff supplies its edits, not the ticket's list of changed IDs. Scenario and rule numbers are what parallel proposals must not share: proposals with verified disjoint numbered changes in a shared feature may run together, but a proposal whose numbered changes there are unknown still reserves the feature; a spec stage that adds to a feature outside its touches is refused a number another running ticket's recorded spec stage already took there (PIP-007/R10); and once one branch has merged, `spec lint --ci` on the later branch names each number both took (L035, LNT-018), and `spec merge` lands no merged spec with lint errors (WSP-006). `spec plan` says which tickets can start now, in which wave each other one follows and after which tickets, and which need a person. It also suggests tickets that could be combined into one, as advice that changes no wave. A ticket that has done work and is held waits in its own wave, and a ticket that has done none and conflicts with it never jumps ahead of it, so the work already done is not lost to a hand merge.

## Behaviour
### S1: The whole plan
Given the store holds the chat-mini fixture's tickets, none started, none done
When the developer runs `spec plan` through tickets.Plan
Then cli.CommandResult.stdout is exactly (R1, R7, R11):
```text
# Plan · spec@3f8f2372

## Running (0)
None

## Start now, in parallel (6)
- BUG-301 bug · next tester · Fallback moves on to a third provider
- PROP-202 proposal · next spec-writer · List enabled providers in the model picker
- PROP-205 proposal · next spec-writer · Add a copy-message action
- TASK-101 task · next implementer · Extract provider selection into its own module
- TASK-102 task · next implementer · Record which provider produced each message
- TASK-103 task · next implementer · Simplify the fallback code

## Later (1)
- PROP-201 proposal · wave 2, next spec-writer · Add a "gemini" fake provider
<six after lines>

## Could run together (2)
<two group lines>

## Needs a person (2)
- BUG-302: schema BUG-302: a bug must name the scenario it violates; without one the behaviour is unspecified: add the violated scenario IDs to violates, or turn the ticket into a proposal
- PROP-206: question PROP-206#Q1: Do renamed providers keep their usage history?

```
And PROP-201's after lines other than the one for PROP-202, in order, are "  after BUG-301: BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)", "  after PROP-205: PROP-205 works on CNV-001, which PROP-201 reaches (observes settings.ApiKey (whole) (uses providers.ProviderId) ← providers.ProviderId)", "  after TASK-101: TASK-101 works on PRV-001, which PROP-201 reaches (emits providers.RateLimited (whole) (uses providers.ProviderId) ← providers.ProviderId)", "  after TASK-102: TASK-102 works on CNV-002, which PROP-201 reaches (writes conversation.Message.meta (uses providers.ProviderId) ← providers.ProviderId)" and "  after TASK-103: TASK-103 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)" (R2, R3, R5)
And the second after line is "  after PROP-202: PROP-202 works on SET-001, which PROP-201 reaches (reads providers.ProviderConfig (whole) (uses providers.ProviderId) ← providers.ProviderId)" (R2, R3, R9)
And "PROP-202" and "PROP-205" fit wave 1 because the proposal that reaches their work is already in wave 2 (R5)
And no after line in the plan holds "may reach" (R9)
And the two group lines are the two that S26 names (R11)
And cli.CommandResult.exitCode is 0
### S2: A proposal reaches what another ticket works on
Given "PROP-201" touches the type "providers.ProviderId", which types a member of the event "providers.FallbackTriggered" that the feature "PRV-002" emits
And "BUG-301" violates "PRV-002/S3" and has tester next
When the developer runs `spec plan PROP-201 BUG-301` through tickets.Plan
Then "BUG-301" is in tickets.PlanResult.later with tickets.PlanEntry.wave 2 and one tickets.PlanEntry.after: id "PROP-201", reason "BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)" (R2, R5)

### S3: Two proposals sharing a feature or a new invariant ID
Given "PROP-201" and "PROP-202" touch only the feature "SET-001" and neither has recorded its spec-writer stage; in a separate case, both instead have recorded spec stages that independently add different invariants under "INV-901", both have approved spec reviews and are ready for tester, and neither reaches the other's work or has an explicit dependency
When the developer runs `spec plan PROP-202 PROP-201` through tickets.Plan in each case
Then tickets.PlanResult.now holds both in wave 1 with no tickets.PlanEntry.after entries, and the no-ID wave from `spec next` offers both next stages without starting either (R3, R9, CLI-007/R3)

### S4: Bugs and tasks share features freely
Given "BUG-301" violates "PRV-002/S3", and "TASK-103" touches "PRV-002"
When the developer runs `spec plan BUG-301 TASK-103` through tickets.Plan
Then tickets.PlanResult.now holds both, and tickets.PlanResult.later is empty (R4)

### S5: A proposal that changes no shared unit reaches nothing
Given "PROP-205" touches only features, and its spec-writer stage is recorded
And "BUG-301" works on a feature "PROP-205" does not touch
When the developer runs `spec plan PROP-205 BUG-301` through tickets.Plan
Then tickets.PlanResult.now holds both (R2)

### S6: Two tickets name the same shared unit
Given the proposal "PROP-946" touches only the invariant "INV-001", and the task "TASK-946" touches "INV-001" and "PRV-001", which the change to "INV-001" does not reach
When the developer runs `spec plan PROP-946 TASK-946` through tickets.Plan
Then "TASK-946" waits after "PROP-946" with the reason "both name INV-001"; naming the invariant supplies overlap scope, not a recorded edit (R2, R9)

### S19: A ticket in conflict with one that waits for a person
Given "BUG-950" violates "PRV-002/S3" and depends on "PROP-206", which has an open blocker question
And "PROP-201" reaches "PRV-002" and has spec-writer next, and "TASK-961" depends on "PROP-201"
When the developer runs `spec plan` through tickets.Plan
Then tickets.PlanResult.blocked holds id "BUG-950", reason "waits for PROP-206, which needs a person" (R7)
And tickets.PlanResult.blocked holds id "PROP-201", reason "waits for BUG-950, which waits for a person" (R7)
And tickets.PlanResult.blocked holds id "TASK-961", reason "waits for PROP-201, which waits for a person" (R7)
And "PROP-201" and "TASK-961" are in neither tickets.PlanResult.now nor tickets.PlanResult.later, so each is listed once, under "Needs a person" (R7)
And no tickets.PlanEntry.after in the plan names "PROP-201", "TASK-961" or "BUG-950" (R7)

### S7: depends_on always orders two tickets
Given "TASK-901" depends on "TASK-902", and they touch unrelated features
When the developer runs `spec plan TASK-901 TASK-902` through tickets.Plan
Then "TASK-902" is in tickets.PlanResult.now, and "TASK-901" is in tickets.PlanResult.later with wave 2, after "TASK-902" with the reason "TASK-901 depends on TASK-902" (R6)

### S8: The order asked decides who goes first
Given "PROP-201" and "BUG-301" conflict
When the developer runs `spec plan PROP-201 BUG-301` through tickets.Plan
Then tickets.PlanResult.now holds only "PROP-201", and tickets.PlanResult.later holds only "BUG-301" (R5)

### S9: Independent tickets start together
Given "BUG-301", "PROP-205" and "TASK-103" conflict with none of each other, since the spec-writer stage of "PROP-205" is recorded
When the developer runs `spec plan BUG-301 PROP-205 TASK-103` through tickets.Plan
Then the ids in tickets.PlanResult.now are "BUG-301", "PROP-205", "TASK-103" (R5)

### S10: A running ticket holds its place
Given "PROP-201" is in progress at stage tester, and "PROP-205" has finished spec review and is ready for tester
When the developer runs `spec plan BUG-301 PROP-205` through tickets.Plan
Then tickets.PlanResult.running holds "PROP-201" with tickets.PlanEntry.stage "tester" and wave 1 (R1)
And tickets.PlanResult.now is empty
And tickets.PlanResult.later holds "BUG-301" and "PROP-205", each in wave 2 after "PROP-201" (R5)

### S11: First fit
Given "BUG-301" is in progress, "PROP-201" conflicts with it and with "PROP-205" and "TASK-103", and those two conflict with nothing else, "PROP-201" and "PROP-205" being ready for tester and their branches merged into the base branch, so neither is in flight
When the developer runs `spec plan PROP-201 PROP-205 TASK-103` through tickets.Plan
Then the ids in tickets.PlanResult.now are "PROP-205", "TASK-103" (R5)
And "PROP-201" is in tickets.PlanResult.later after "BUG-301", "PROP-205" and "TASK-103" (R5)

### S12: A dependency outside the plan
Given "TASK-901" depends on "BUG-301", which is done with branch "ticket/BUG-301" not merged
When the developer runs `spec plan TASK-901` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.later with wave 2 and after id "BUG-301", reason "BUG-301 is done; merge ticket/BUG-301 first" (R6)

### S13: A dependency that is open but not in the plan
Given "TASK-901" depends on "BUG-301", which is open, and the plan asks only for "TASK-901"
When the developer runs `spec plan TASK-901` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.later with wave 2 and after id "BUG-301", reason "TASK-901 depends on BUG-301, which is not in this plan (open)" (R6)

### S14: A dependency that needs a person
Given "TASK-901" depends on "PROP-206", which has an open blocker question
When the developer runs `spec plan` through tickets.Plan
Then tickets.PlanResult.blocked holds id "TASK-901", reason "waits for PROP-206, which needs a person" (R7)

### S15: A ticket that is not in the store
Given the store has no "PROP-999"
When the developer runs `spec plan PROP-999` through tickets.Plan
Then tickets.PlanResult.blocked holds id "PROP-999", reason "PROP-999 is not a ticket"
And cli.CommandResult.exitCode is 0

### S16: An argument that is not a ticket ID
Given the spec has a feature "PRV-001"
When the developer runs `spec plan PRV-001` through tickets.Plan
Then the command fails with tickets.UnknownTicket, and cli.CommandResult.stderr starts "Unknown PRV-001."
And cli.CommandResult.exitCode is 2

### S17: A done ticket without a merge hold takes no wave
Given "TASK-101" is done and has no merge-order hold or first-start evidence error; in a separate case, use the two unmerged tickets in PIP-027/S19
When the developer runs `spec plan` through tickets.Plan, in text and with `--format json`
Then "TASK-101" is in none of tickets.PlanResult.running, tickets.PlanResult.now, tickets.PlanResult.later and tickets.PlanResult.blocked; in the separate case "PROP-193" likewise takes no wave, "PROP-148" lists it as a merge wait in tickets.PlanEntry.after, and tickets.PlanResult.mergeNotes says why "PROP-193" may merge first (R1, R8, R9)

### S18: The JSON result
Given the chat-mini fixture's tickets
When the developer runs `spec plan --format json` through tickets.Plan
Then cli.CommandResult.stdout is a tickets.PlanResult, and its entry for "PROP-201" in tickets.PlanResult.later has tickets.PlanEntry.type "proposal", tickets.PlanEntry.stage "spec-writer", tickets.PlanEntry.wave 2, and the tickets.PlanEntry.after items from S1 in that order, including id "PROP-202" with reason "PROP-202 works on SET-001, which PROP-201 reaches (reads providers.ProviderConfig (whole) (uses providers.ProviderId) ← providers.ProviderId)" (R2, R3, R5)
And tickets.PlanResult.now holds "PROP-202" and "PROP-205" with tickets.PlanEntry.wave 1 and no tickets.PlanEntry.after items (R5, R9)

### S20: An open ticket with an unmerged stage holds its place
Given "PROP-201" is open, and its branch "ticket/PROP-201" holds a recorded spec-writer stage not merged into the base branch
And "PROP-201" and "PROP-202" both touch the feature "SET-001"; the recorded diff of "PROP-201" changes its intent, and "PROP-202" has not recorded its spec-writer stage
When the developer runs `spec plan PROP-202 PROP-201` through tickets.Plan
Then "PROP-201" is in tickets.PlanResult.now, and "PROP-202" is in tickets.PlanResult.later with wave 2 after "PROP-201" because "PROP-201" edits the whole feature, although "PROP-202" was asked first (R2, R5, R8)

### S21: A blocked ticket with an unmerged stage holds its place until it is merged
Given "PROP-201" is blocked, and its branch holds a recorded stage not merged into the base branch
And "BUG-301" has tester next and works on "PRV-002", which "PROP-201" reaches
When the developer runs `spec plan BUG-301` through tickets.Plan
Then "BUG-301" is in tickets.PlanResult.later with wave 2 and one tickets.PlanEntry.after with id "PROP-201" (R8)
But once "ticket/PROP-201" is merged into the base branch, "BUG-301" is in tickets.PlanResult.now (R8)

### S22: Before its spec stage, a proposal's footprint is what it touches
Given the proposal "PROP-950" touches only "CNV-003", which reads "conversation.Message.content", and "CNV-001", which writes it, and has no recorded spec-writer stage
And the task "TASK-950" touches all of "CNV-001", and the proposal "PROP-951", with no recorded stage or numbered scope, touches only the whole feature "CNV-002", which reads "conversation.Message.content"
When the developer runs `spec plan PROP-950 TASK-950 PROP-951` through tickets.Plan
Then the ids in tickets.PlanResult.now are "PROP-950", "PROP-951", "TASK-950", in wave and then ID order, and tickets.PlanResult.later is empty; naming "CNV-001" does not make it an edit for either ticket (R2, R9)
But once the spec-writer stage of "PROP-950" is recorded and its branch's spec diff edits "conversation.Message.content" but nothing in "CNV-003", with no scope gap, "TASK-950" and "PROP-951" are in tickets.PlanResult.later after "PROP-950": the member reaches their features and neither ticket has narrower numbered scope. TASK-950's reason starts "TASK-950 works on CNV-001, which PROP-950 reaches (" and PROP-951's starts "PROP-951 works on CNV-002, which PROP-950 reaches (" (R2, R9)
And when planned together, the proposal "PROP-952", with no recorded stage and only "CNV-003" in scope, waits after "PROP-950" only once the recorded member edit reaches "CNV-003", not because both tickets name that feature (R2, R3, R9)
And a bug on "CNV-003" and "TASK-950" start together, before and after any stage (R4)

### S23: A ticket that waits for a person while in flight
Given "PROP-201" is blocked on its unanswered blocker question "PROP-201#Q1", "Which providers?", and its branch "ticket/PROP-201" holds a recorded spec-writer stage not merged into the base branch
And the recorded spec diff of "PROP-201" edits "providers.ProviderId", and "BUG-301" has tester next and works on "PRV-002", which that edit reaches
When the developer runs `spec plan PROP-201 BUG-301 --format json` through tickets.Plan
Then tickets.PlanResult.blocked holds id "PROP-201", reason "question PROP-201#Q1: Which providers?" (R7)
And "PROP-201" is in neither tickets.PlanResult.now nor tickets.PlanResult.later (R7)
And tickets.PlanResult.now is empty, and "BUG-301" is in tickets.PlanResult.later with wave 2 and one tickets.PlanEntry.after: id "PROP-201", reason "BUG-301 works on PRV-002, which PROP-201 reaches (emits providers.FallbackTriggered (whole) (uses providers.ProviderId) ← providers.ProviderId)" (R7, R8)

### S24: Absorbed tickets are left out
Given "PROP-202" is absorbed into "PROP-201", which is open, and both touch the feature "SET-001"
When the developer runs `spec plan` through tickets.Plan, and again as `spec plan PROP-202 PROP-201`
Then each time "PROP-202" is in none of tickets.PlanResult.running, tickets.PlanResult.now, tickets.PlanResult.later and tickets.PlanResult.blocked, and no tickets.PlanEntry.after names "PROP-202" (R1)
And for `spec plan PROP-202 PROP-201`, "PROP-201" is in tickets.PlanResult.now

### S25: A widely used contract neither holds a proposal back nor groups tickets
Given a spec of 40 active features, 12 of which read "out.Result.code"; among them "AAA-001" and "AAA-002", both in the module "alpha", which read or write no other contract
And the open proposals "PROP-960" and "PROP-961", with no recorded stage, touch only "AAA-001" and only "AAA-002"
When the developer runs `spec plan PROP-960 PROP-961` through tickets.Plan
Then the ids in tickets.PlanResult.now are "PROP-960", "PROP-961" (R9)
And tickets.PlanResult.together is empty (R10, R11)
But when only 9 features read "out.Result.code", or the spec has 130 active features, tickets.PlanResult.together holds one group with tickets.PlanGroup.ids "PROP-960", "PROP-961" and tickets.PlanGroup.contract "out.Result" (R10, R11)
And tickets.PlanResult.now still holds both (R9)

### S26: Tickets that could run together
Given the store holds the chat-mini fixture's tickets, none started, none done
When the developer runs `spec plan` through tickets.Plan
Then the section "## Could run together (2)" follows "Later", and its lines are "- PROP-201 + PROP-202 · proposal · module settings, contract providers.ProviderConfig · re-verify 13 scenarios · spec ticket combine PROP-201 PROP-202" and "- TASK-101 + TASK-102 + TASK-103 · task · module providers, contract conversation.Message · re-verify 4 scenarios · spec ticket combine TASK-101 TASK-102 TASK-103" (R11)
And "PROP-206", under Needs a person, is in no group although it also works on "SET-001", and "PROP-205" and "BUG-301" are in none (R11)
And every ticket keeps the wave and the after lines that S1 gives it (R11)
And with `--format json`, tickets.PlanResult.together holds the same two groups, the first with tickets.PlanGroup.ids "PROP-201", "PROP-202", tickets.PlanGroup.type "proposal", tickets.PlanGroup.module "settings", tickets.PlanGroup.contract "providers.ProviderConfig", tickets.PlanGroup.reach 13 and tickets.PlanGroup.command "spec ticket combine PROP-201 PROP-202" (R11)
But a ticket whose joining would take a group above 60 scenarios to re-verify stays out of it, and with no group the section says "None" (R11)
And two tickets whose `spec impact` re-verify lists are empty, each working on its own feature of 31 scenarios, count 62 together and are not grouped (R11)

### S27: A ticket held in flight keeps its place ahead of tickets with no recorded stage
Given "PROP-201" is open with tester next and usable first-start evidence, and its branch "ticket/PROP-201" holds recorded stages not merged into the base branch
And "BUG-301" is running its tester stage and conflicts with "PROP-201", so "PROP-201" cannot sit in wave 1
And "TASK-102" has no recorded stage, conflicts with "PROP-201" and does not conflict with "BUG-301"
When the developer runs `spec plan PROP-201 TASK-102` through tickets.Plan
Then "BUG-301" is in tickets.PlanResult.running in wave 1 (R1)
And "PROP-201" is in tickets.PlanResult.later with wave 2 and one tickets.PlanEntry.after item, id "BUG-301" (R5, R8)
And "TASK-102" is in tickets.PlanResult.later with wave 3 and one tickets.PlanEntry.after item, id "PROP-201" (R5, R8)
And tickets.PlanResult.now is empty, and no tickets.PlanEntry.after of "PROP-201" names "TASK-102" (R8)
But when "ticket/PROP-201" is merged into the base branch, "PROP-201" is no longer in flight: "TASK-102" is in tickets.PlanResult.now with wave 1, and "PROP-201" is in tickets.PlanResult.later with wave 2 after "BUG-301" and "TASK-102" (R5)

### S28: Running tickets, dependencies and other tickets in flight keep their order
Given "PROP-201" and "PROP-202" both touch the feature "SET-001", both have tester next, and the branch of each holds recorded stages not merged into the base branch, but their numbered changes in "SET-001" cannot be established
And "TASK-901" has no recorded stage, conflicts with "PROP-201" and with nothing else, and "PROP-201" depends on it
When the developer runs `spec plan PROP-202 PROP-201 TASK-901` through tickets.Plan
Then "TASK-901" is in tickets.PlanResult.now with wave 1, since "PROP-201" depends on it (R5, R6, R8)
And "PROP-202" is in tickets.PlanResult.now with wave 1, since it was asked before "PROP-201" and both are in flight (R5)
And "PROP-201" is in tickets.PlanResult.later with wave 2 after "PROP-202" with reason "both change SET-001", and after "TASK-901" with reason "PROP-201 depends on TASK-901" (R3, R5, R6)

## Rules
- R1: Running tickets are always in the plan, in wave 1, with their running stage. Of the rest, show the tickets asked for, or all tickets if none were named. Always omit absorbed tickets and omit done tickets from the waves and Needs a person unless overlap order holds their merge or cannot be determined (PIP-027/R1, R8). Show a done ticket held by merge order only under Later, in a later wave than its listed predecessors and at least wave 2, with no next stage and an after reason "merge after <ID>: both change <unit-or-path>" for each predecessor it waits on (R9).
- R2: A proposal conflicts with another ticket when their edits intersect, when a whole-feature edit meets work on any unit in that feature, or when a contract, member, invariant, decision or screen in the proposal's shared scope matches or reaches the other ticket's work (PIP-031/R2, PIP-031/R3). Only the recorded spec diff supplies actual edits; `touches` declares work. An unavailable diff counts as a whole-contract edit for the contracts in scope (PIP-031/R1). Two tickets that only name the same shared unit wait with "both name <ID>", not "both change <ID>". Naming only features gives a proposal no reach.
- R3: Two proposals that edit or retire the same scenario or rule wait, naming the ID. An unrecorded proposal does not reserve scenario or rule numbers just by naming a feature. An unreadable recorded diff still falls back to the whole feature (PIP-031/R1); when both recorded diffs fall back to the same whole feature, the reason is "both change <feature>". When scenario, rule, contract member, invariant, feature or decision IDs are proved to be independent additions on both branches (PIP-035/R1), the shared ID alone is not an edit or a reach match and does not reserve the ID before merge. Whole-feature edits, reads of existing shared units, other overlaps and explicit dependencies still count (R2, R6, PIP-031/R3).
- R4: Bugs and tasks change no spec, so they reach nothing and may share features with each other
- R5: Each ticket takes the earliest wave in which no overlap holds it back (R8), in priority order: running tickets, then dependencies before their dependents, then tickets in flight (R8), then the order asked (by ID without arguments). A ticket excludes a conflicting one only from its own wave, except that a ticket with no recorded stage never precedes a conflicting ticket in flight (R8). It lists, as after, every ticket it conflicts with in an earlier wave. When placing a spec-review or reviewer next stage, ignore overlap waits and omit their after entries (PIP-027); dependencies (R6) and the ticket's own gate still apply.
- R6: A ticket comes after every ticket it depends on; one outside the plan that has not landed puts it in wave 2 at least, with the reason
- R7: A ticket waits for a person when a person must unblock it (a gate blocker other than a dependency, or a pipeline that needs a decision), when it depends on a ticket that waits for a person, or when its next stage may change files and it conflicts with a ticket ahead of it in priority order (R5) that waits for a person through a dependency. It is listed under Needs a person with its first reason: "waits for <ID>, which needs a person" for a dependency a person must unblock, "waits for <ID>, which waits for a person" for any other. It is listed there only: it takes no wave, is in neither Start now nor Later, and is in no ticket's after list. The one exception is a ticket in flight (R8): it is still listed only under Needs a person, but it holds its place in wave 1, and a ticket with a file-changing next stage that conflicts with it waits after it
- R8: A ticket is in flight, for every conflict rule (R2, R3), while its branch holds a recorded stage not merged into the base branch, whatever its status (open, blocked or in progress); a ticket with a file-changing next stage that conflicts with it waits after it; a conflicting ticket with no recorded stage, other than one the in-flight ticket depends on, takes a wave later than the one the in-flight ticket itself sits in, even when a running ticket or a dependency holds the in-flight ticket back from wave 1; running tickets, dependencies and other tickets in flight keep the order of R5. For a running overlap, use the same admission rule as `spec next` (PIP-002/R2): a later ticket's running read-only stage adds no overlap wait or after entry for an earlier-started ticket. An earlier running read-only stage that holds back a file-changing next stage is an after entry in Later. If that is the only wait, or the only wait is for a ticket whose wave is hidden by this rule, show no wave (PIP-027/S15). When a plan entry has more than one wait, its wave is one more than the latest wave among everything it waits for, and its after list names each with its own reason. For that calculation include a blocker whose wave is hidden at the wave it would otherwise take, and count an unlisted blocker with no assigned wave as wave 1. If a cycle of remaining waits makes a latest wave impossible, show no wave and keep the after entries (PIP-027/R1). If a ticket's start or merge is refused because required first-start evidence is unavailable, list the refused ticket only under Needs a person with the same diagnostic as `spec next` (PIP-027/S14); dependencies still apply (R6). A ticket stops being in flight once its branch is merged
- R9: `spec plan`, `spec ticket start` and `spec next` use the same start-admission footprints (R2, R3, R6). `touches` and `violates` declare work, not edits; `depends_on` still orders it. Before a proposal records its spec stage, only the shared units it names give it reach, and a member named in `touches` counts as naming its whole contract (PIP-031/R1). Unspecified contracts used by its features widen nothing, and no reason says "may reach". After it records the stage, recompute its edited units and establish the scope of its work as PIP-031/R1 says. tickets.Ticket.changed never narrows either; features recorded only as reach (PIP-008/R7) are not edits. For done tickets, `spec plan`, `spec next` and `spec merge` use the merge-order decision of PIP-027/R1, not the broader admission overlap. Show retained predecessors with their shared edits (R1). If earlier and done branches overlap by admission or share an edit and the decision permits the done ticket to merge before that earlier ticket, show why. Say that the edits do not intersect, or name the wait that prevents the earlier ticket from progressing. If both apply, show the wait. The note does not say the done ticket is free of all waits. For a live start-admission wait that requires a done ticket to land, put the waiting stage in Later and name the done ticket and reason in its after list. Use R8 for placement and keep the other waits and reasons. If a skipped hold would close a wait loop, name the tickets in the loop and stop at the repeat; the note does not waive an admission wait or dependency (PIP-027/R1). Record a skipped hold in the text plan under "Merge order" and in tickets.PlanResult.mergeNotes, even if only one of the two tickets is requested; omit both outputs when there are no notes. These notes do not create waves or after entries.
- R10: A contract or member is widely used when at least 10 of the spec's active features, and more than a tenth of them, read or write it; a feature that reads or writes its whole contract counts, and for a whole contract so does one that reads or writes any of its members
- R11: "Could run together", after Later, is advice: it changes no wave and no after list. It groups tickets of one type that are in Start now or Later, open, with no recorded stage. A ticket shares a module with another when each works on a feature in it, and a contract when a feature each works on reads or writes it or one of its members, never a widely used one (R10). Taken in ID order, a ticket joins the first group of its type when it shares the group's module and contract with it and the group's reach stays at most 60; otherwise it pairs with the first earlier ticket of its type in no group with which it shares a module and a contract, naming the first module by name and the first contract by ID, when their reach is at most 60. A group's reach is the number of distinct scenarios that `spec impact` gives its tickets to re-verify, where a ticket whose re-verify list is empty counts the scenarios of the features it works on instead. Each group, by its first ID, is the line "- <ID> + <ID>... · <type> · module <module>, contract <contract> · re-verify <reach> scenarios · spec ticket combine <ID> <ID>...", IDs in ID order

## Out of scope
- Preparing and starting ticket stages: CLI (`spec next`)
- Refusing to start a ticket that conflicts with a running one: pipeline (`spec ticket start`)
- Lint of dependency cycles (TKT-009)
