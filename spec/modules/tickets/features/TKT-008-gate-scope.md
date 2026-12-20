---
id: TKT-008
title: The gate checks the units a ticket names
module: tickets
status: active
invariants: [INV-022]
---
## Intent
A ticket may start only when everything it names exists and may be worked on, a person has confirmed what it builds on, and its scope holds every active feature that produces a contract it changes. Each refusal names the unit and, where it can, the fix: the ID it probably meant, or the unit that replaced a removed one.

## Behaviour
### S1: An ID that does not exist, with a suggestion
Given the spec has the feature "PRV-001" and no "PRV-009"
And "TASK-901" touches "PRV-009"
When the developer runs `spec gate TASK-901` through tickets.Gate
Then tickets.GateResult.blockers is exactly one tickets.GateBlocker: kind "unresolved", id "PRV-009", text "PRV-009 does not exist; did you mean PRV-001?" (R1)

### S2: An ID that does not exist, with nothing close
Given no unit ID is within the suggestion distance of "zzz.Nothing"
And "TASK-931" touches "zzz.Nothing"
When the developer runs `spec gate TASK-931` through tickets.Gate
Then tickets.GateResult.blockers holds kind "unresolved", id "zzz.Nothing", text "zzz.Nothing does not exist" (R1)

### S3: A scenario in violates that does not exist
Given the spec has no scenario "CNV-003/S9"
And "BUG-303" violates "CNV-003/S9"
When the developer runs `spec gate BUG-303` through tickets.Gate
Then tickets.GateResult.blockers holds kind "unresolved" and id "CNV-003/S9" (R1)

### S4: A removed unit points to its replacement
Given the screen "UI-001" has status removed and superseded_by "UI-002"
And "TASK-902" touches "UI-001"
When the developer runs `spec gate TASK-902` through tickets.Gate
Then tickets.GateResult.blockers is exactly one tickets.GateBlocker: kind "removed", id "UI-001", text "UI-001 is removed; use UI-002" (R2)

### S5: A removed unit with no replacement
Given the feature "PRV-003" has status removed and no superseded_by
And "TASK-932" touches "PRV-003"
When the developer runs `spec gate TASK-932` through tickets.Gate
Then tickets.GateResult.blockers holds kind "removed", id "PRV-003", text "PRV-003 is removed" (R2)

### S6: A deprecated unit may be worked on
Given the screen "UI-001" has status deprecated
And "TASK-902" touches "UI-001"
When the developer runs `spec gate TASK-902` through tickets.Gate
Then tickets.GateResult.blockers is empty (R2)

### S7: A unit in a removed module
Given the module "providers" has status removed while its feature "PRV-001" is still active
And "TASK-933" touches "PRV-001" and "PRV-001/S1"
When the developer runs `spec gate TASK-933` through tickets.Gate
Then tickets.GateResult.blockers holds exactly one tickets.GateBlocker of kind "removed" with id "providers", and its text is "PRV-001 is in module providers, which is removed" (R3)

### S8: A draft in scope
Given the feature "CNV-003" is a draft
And "TASK-934" touches "CNV-003/S1"
When the developer runs `spec gate TASK-934` through tickets.Gate
Then tickets.GateResult.blockers holds kind "draft", id "CNV-003", text "CNV-003 is a draft, not yet confirmed" (R4)

### S9: A draft member names its contract
Given the contract "conversation.Message" is a draft
And "TASK-935" touches "conversation.Message.usage"
When the developer runs `spec gate TASK-935` through tickets.Gate
Then tickets.GateResult.blockers holds kind "draft" with id "conversation.Message" (R4)

### S10: A draft a feature in scope uses
Given "TASK-936" touches the confirmed feature "CNV-001", whose steps read the drafted contract "conversation.Message"
When the developer runs `spec gate TASK-936` through tickets.Gate
Then tickets.GateResult.blockers holds kind "draft" with id "conversation.Message" (R4)

### S11: A draft reached through a type
Given the confirmed feature "PRV-002" emits the confirmed event "providers.FallbackTriggered", whose member is typed by the drafted type "providers.ProviderId"
And "TASK-937" touches "PRV-002"
When the developer runs `spec gate TASK-937` through tickets.Gate
Then tickets.GateResult.blockers holds kind "draft" with id "providers.ProviderId" (R4)

### S12: A scope gap
Given the feature "SET-002" writes "settings.ApiKey", and no ticket feature is "SET-002"
And "PROP-903" touches only "settings.ApiKey"
When the developer runs `spec gate PROP-903` through tickets.Gate
Then tickets.GateResult.blockers is exactly one tickets.GateBlocker: kind "scope_gap", id "SET-002", text "SET-002 writes settings.ApiKey: add it to touches" (R5)

### S13: A member and its whole contract match
Given the feature "SET-002" writes the whole contract "settings.ApiKey"
And "PROP-938" touches "settings.ApiKey.secret" and not "SET-002"
When the developer runs `spec gate PROP-938` through tickets.Gate
Then tickets.GateResult.blockers holds kind "scope_gap" with id "SET-002" (R5)

### S14: A removed feature leaves no gap
Given the feature "SET-002" has status removed
And "PROP-903" touches only "settings.ApiKey"
When the developer runs `spec gate PROP-903` through tickets.Gate
Then tickets.GateResult.blockers holds no "scope_gap" (R5)

### S15: A moved scenario in a ticket is refused with its replacement
Given active feature "FMT-006" has "retired: [S2]" and format.Feature.moved maps "S2" to "FMT-016/S1"
And "TASK-938" touches "FMT-006/S2"
When the developer runs `spec gate TASK-938` through tickets.Gate
Then tickets.GateResult.blockers is exactly one tickets.GateBlocker: kind "removed", id "FMT-006/S2", text "FMT-006/S2 is removed; use FMT-016/S1" (R2, R6)

### S16: A scope gap names the ticket file in its worktree
Given the scope gap of S12, with the ticket checked out at workspace.Worktree.path "/work/chat trees/PROP-903" and tickets.FilesStore.dir "tickets"
When the developer runs `spec gate PROP-903` through tickets.Gate from the main checkout, in text or JSON
Then the scope_gap tickets.GateBlocker.text is "SET-002 writes settings.ApiKey: add SET-002 to touches in /work/chat trees/PROP-903/tickets/PROP-903.md" in both formats (R5)
And with tickets.FilesStore.dir "work/tickets" the blocker names "/work/chat trees/PROP-903/work/tickets/PROP-903.md" instead (R5)

### S17: A cited unit waits for its recorded introduction to land
Given the configured base is "trunk", which has "ALP-001" without "ALP-001/S7" or "ALP-001/R8"
And "PROP-901" has recorded a spec-writer stage on its unmerged branch that adds both units, which are still present at its committed branch tip, and the branch has no worktree
And "PROP-902" names "ALP-001/S7" in touches and repeats that ID in its body, "PROP-903" names "ALP-001/R8" only in its body, and both tickets are otherwise ready with no explicit dependencies
When the developer runs `spec gate --format json` through tickets.Gate for each dependent
Then each tickets.GateResult.blockers list contains exactly one tickets.GateBlocker of kind "dependency" and ID "PROP-901". Its tickets.GateBlocker.text follows R7 and names "ALP-001/S7" for "PROP-902" and "ALP-001/R8" for "PROP-903" (R7)
And both waits persist while "PROP-901" is done and unmerged, and both gates are ready when the developer reruns them after the two units land on "trunk" (R7)

### S18: An unsupported introduction cannot turn an unresolved unit into a wait
Given "PROP-902" touches "ALP-001/S7", which is absent from the configured base
When the developer runs `spec gate PROP-902 --format json` through tickets.Gate while another ticket has only reserved the ID, has written it without recording its spec stage, or claims it in tickets.Ticket.changed without a readable recorded addition
Then tickets.GateResult.blockers still contains the "unresolved" blocker for "ALP-001/S7" and contains no dependency blocker for it (R1, R7, INV-022)
And the same refusal applies if the recorded unit no longer exists at the committed branch tip (R1, R7)

### S19: A stage request uses the current recorded introduction
Given "PROP-901" is still writing the introduction from TKT-011/S29, and "PROP-902" is otherwise ready
When the developer runs `spec plan PROP-902` through tickets.Plan
Then "PROP-902" is in tickets.PlanResult.now with no tickets.PlanEntry.after entry for "PROP-901" (R7, TKT-011/R12)
When "PROP-901" records the spec stage on its unmerged branch and the developer runs `spec next PROP-902 --format json`
Then the entry for "PROP-902" has cli.Next.action "waiting", cli.NextReason.kind "depends_on", cli.NextReason.tickets naming "PROP-901", and cli.Next.blockers naming "ALP-001/S7". No stage starts for "PROP-902" (R7, TKT-011/R12, CLI-009/R1)
When the developer runs `spec ticket start PROP-902 spec-writer` through pipeline.StartStage
Then the start fails with pipeline.StageRefused and the R7 wait text naming "PROP-901" and "ALP-001/S7" (R7, TKT-011/R12, INV-022)
When the unit lands in the configured base and the developer reruns `spec plan PROP-902` through tickets.Plan
Then "PROP-902" is in tickets.PlanResult.now with no tickets.PlanEntry.after entry for "PROP-901" (R7, TKT-011/R12)

### S20: A deprecated writer does not block the gate after recording
Given the active feature "SET-002" and the deprecated feature "SET-003" both write "settings.ApiKey.secret"
And the spec-writer for "PROP-939" changes only "settings.ApiKey.secret", with neither writer in the ticket's touches or prior changed
When the developer records the done report through pipeline.AdvanceTicket
Then tickets.Ticket.changed includes "settings.ApiKey.secret" and "SET-002" and excludes "SET-003" (PIP-008/R7)
When the developer runs `spec gate PROP-939 --format json` through tickets.Gate
Then tickets.GateResult.blockers contains no tickets.GateBlocker of kind "scope_gap" (R5)

## Rules
- R1: Every ID in touches and violates names a unit of the spec; one that does not is refused, with the closest ID when one is near enough to be a typo
- R2: A removed unit is history and is refused, naming what superseded it when anything did; a deprecated unit is still served, so work on it may start
- R3: A unit whose module is removed is refused, once per module, whatever its own status
- R4: Work never builds on a draft: a drafted unit in scope is refused, as is any draft that a feature in scope names in its links, directly or through the types those contracts use; a scenario, rule or member is reported as its feature or contract
- R5: The gate requires every active feature that writes or emits a contract or member in touches or changed to be in scope. It uses the same provider eligibility and contract matching as spec-writer recording (PIP-008/R7). A deprecated feature creates no scope gap. A ticket may still name it directly under R2. When the ticket is a file and has a worktree, the scope-gap blocker ends with "add <feature ID> to touches in <absolute path to the ticket file in its worktree>", using its ticket folder (TKT-003/R1) regardless of the caller's checkout. Without a worktree or with a command-backed ticket, the blocker ends with "add it to touches".
- R6: A retired scenario or rule with a `moved:` entry is refused as removed, with its replacement named from that map
- R7: For a full unit ID in touches or the ticket body that is absent from the configured base, identify the introducing ticket from the verified addition in its recorded, unmerged spec stage. The unit must still be present at that ticket's committed branch tip. Reservations, ticket claims and unrecorded edits do not prove an introduction. Report one dependency blocker per introducing ticket in place of unresolved blockers for the matched units. Its ID is the introducing ticket and its text is "waits for <TICKET> to land <UNIT>" with distinct unit IDs in natural ID order, separated by ", " for more than one. The wait ends when the cited unit is present on the configured base. If the introducing ticket cannot be determined, a missing declared ID follows R1 and a citation in the body alone adds no blocker.

## Out of scope
- Questions on the units in scope (TKT-007) and explicit dependencies (TKT-009)
- What a change reaches beyond its scope: graph (`spec impact`)
