---
id: PIP-035
title: Renumber colliding spec additions on sync
module: pipeline
status: active
writes: [tickets.Ticket.changed, tickets.Ticket.touches, tickets.Ticket.history]
invariants: [INV-001, INV-002, INV-003]
---
## Intent
A ticket branch can add spec units independently of other branches. Sharing a feature or independently taking the same supported ID does not on its own hold back a ticket or refuse a stage report: the numbered rules in TKT-011/R3 and PIP-007/R10 govern those additions. Screen collisions still follow PIP-007/R11. Reservation prevents collisions between cooperating writers (PIP-052). At sync, give the ticket's colliding additions distinct IDs without changing the base's units, and keep its spec, tests and recorded evidence in agreement. Advance checks the renumbered stage and report (R4), and merge gates the candidate with the replacement IDs (R5). Edits to different units of one spec file are no clash, so sync merges them itself (R8).

## Behaviour
### S1: A stage starts after the branch's new numbers are reassigned
Given two proposals branched from a base containing "ALP-001/S1", "ALP-001/S4" and "ALP-001/R1"; each added "ALP-001/S2", "ALP-001/S3" and "ALP-001/R2" for different behaviour, and both recorded their spec stages
And the first proposal has landed and retired "ALP-001/S4", while the second proposal independently took "ALP-001/S5" and its ready reviewer has tests whose titles and text cite the colliding scenarios
When the session starts that reviewer through pipeline.StartStage or, from the same state, with `spec next <ID>` or the equivalent Claude Code stage request
Then the landed definitions keep their IDs, and the second proposal's two colliding scenarios take the next free scenario numbers in their original branch order, skipping the retired and already-taken numbers; its rule takes the next free rule number (R1, INV-001)
And the second proposal's spec citations, including local rule cites, and the test titles and text now cite the replacement IDs, without changing unrelated IDs, assertions or behaviour (R2)
And one CLI renumber commit with subject "<ID>: renumber IDs colliding with <base>" follows the sync commit on the second proposal's branch, with one "Renumbered: OLD -> NEW" trailer per pair; the ordinary sync checks apply and the reviewer starts on the synced result (PIP-002/R6, R3)
But if the base tip was already in the ticket branch or the branch was behind but no independently added IDs collided, no renumbering commit is made (R1)

### S2: A sync renames the branch's new feature and decision files
Given the ticket branch and the base each independently added a different feature "ALP-004", member "alpha.Widget.limit" of an existing contract, invariant "INV-901" and decision "ADR-901" since they parted
And there are branch references to those units in the spec, tests, this ticket file and a stage report tracked in the repository's worktrees directory
And an uncommitted stage report and another ticket's branch also mention the same IDs
When the session syncs and starts the next stage through pipeline.StartStage
Then only the branch's four additions receive new IDs in their respective scopes, with a numeric suffix on the new member name; citations of the new feature's numbered units follow its new feature ID (R1, R2, INV-001)
And the feature and decision files start with their replacement IDs, and the same CLI renumber commit holds the rebuilt "spec/index.md" listing both features under their distinct IDs (R2, R3)
And the branch's definitions and uniquely attributable references in every listed tracked file agree on the new IDs; the uncommitted report, the base and the other ticket's branch are unchanged (R2, R3, TKT-002/R1)

### S3: An unsafe renumbering takes the ordinary sync refusal path
Given the clean ticket branch in S1 can merge the base without a Git conflict, but citations in the committed "tests/first.test.ts" and "tests/second.test.ts" cannot be attributed unambiguously to the branch's or the base's addition
When the session starts the stage through pipeline.StartStage, or instead with `spec next <ID> --format json`
Then the refusal names the ambiguous ID, no renumbering is committed, and the clean sync merge is dropped so the branch and worktree return to their pre-sync state (R2, R3, PIP-002/R6)
And the direct start fails with pipeline.StageRefused and blocks the ticket with a blocker question naming the ID (R2, PIP-002/R6)
And the `spec next` request instead gives cli.Next.reason.kind "sync-conflict" and cli.Next.reason.paths listing exactly "tests/first.test.ts" and "tests/second.test.ts", without delegating, changing the ticket's status or stage, or adding a blocker question (R2, PIP-002/R6, CLI-009/R1)

### S4: The stage uses the renumbered work without claiming its edits
Given the stage-start collision in S1, but the next stage is tester, and the ticket's changed list, touches and an earlier history entry cite the branch's colliding scenario
When the session starts the tester through pipeline.StartStage, then the tester edits only its own tests and submits a report through pipeline.AdvanceTicket
Then the start's CLI renumber commit uses the replacement ID in tickets.Ticket.changed, tickets.Ticket.touches and the appropriate pipeline.StageRecord.documents in tickets.Ticket.history without changing the earlier record's role, timing or result (R2, R3)
And the stage's path check sees only the tester's edits, not the committed renumbering, and advance records its normal stage commit after all checks pass, without renumbering or adding any "Renumbered:" trailer (R3, R4, PIP-005/S4, PIP-008/R1)
But if the base gains a colliding ID while the tester is running, advance still does not sync or renumber; the next sync handles the collision (R4)

### S5: An admission refusal undoes both commits from the start
Given a clean ticket branch can sync and renumber its collision with the base, and another ticket, which started later, also edits an existing rule that this ticket edits
When the start has synced and committed the renumbering and the overlapping ticket is recorded done in another worktree before this start checks admission
Then the overlap refuses the start and the ticket branch and working files return to their state before the sync, so neither the sync commit nor the renumber commit stays on that branch (R3, PIP-002/R6)
And the other ticket's branch and state are unchanged (R3)

### S6: A second merge uses the numbers the first actually landed
Given two done proposals whose branches independently added the same scenario and feature IDs since they parted from the base, with both adding at the same place in one existing feature and neither having any other overlap or explicit dependency
When the second merge is requested while the first is checking its candidate through workspace.Merge, and the first lands
Then the second prepares its candidate against that landed result and commits its own replacement IDs on its ticket branch, without changing the first branch or requiring an overlap-order wait (WSP-006/R7, R5, PIP-027/R1)
And the candidate keeps both sets of additions, including the ones inserted at the same place, with distinct IDs; the renamed feature file and rebuilt "spec/index.md" are in the renumber commit used to prepare the candidate (R2, R3, R5)
And the second lands only if that candidate passes the ordinary merge gate, including lint and the full test suite (R5, INV-002)
But when an unrelated textual conflict remains after a safe renumbering, the normal refusal in WSP-006/S7 still applies (R5)

### S7: A merge cannot publish an ambiguous collision
Given a candidate would need to renumber two additions of the done ticket, and a tracked citation of one cannot be attributed to either side
When the session attempts to land it through workspace.Merge
Then the merge refuses with workspace.MergeResult.ok false and its diagnostic names the ambiguous ID and requires a manual sync (R2, R5)
And any clean sync merge from the attempt is dropped from the ticket branch, no replacement is committed, no other ticket branch is changed and the base remains on its original commit (WSP-006/R1, R2, R5, INV-002)

### S8: The spec-writer sees taken and free IDs
Given the passed proposal scopes "ALP-001" and the contract "alpha.Widget", and the base has "ALP-001/S1", "ALP-001/R1", retired "ALP-001/S4" and "ALP-001/R3", and "alpha.Widget.limit2"
And the current branch has "ALP-003", and the committed unmerged spec of "PROP-092" adds "ALP-001/S3", "ALP-001/R2", "alpha.Widget.limit" and "ALP-002"
When the session requests the proposal's spec-writer brief through pipeline.Brief with enough budget
Then the entire "## IDs in flight" group is (R1, R6):
```text
## IDs in flight

- ALP-001 scenarios: ALP-001/S3 (PROP-092); next free: ALP-001/S5
- ALP-001 rules: ALP-001/R2 (PROP-092); next free: ALP-001/R4
- alpha.Widget members: alpha.Widget.limit (PROP-092); next free: alpha.Widget.limit3
- ALP features: ALP-002 (PROP-092); next free: ALP-004
```
And if another in-flight ticket reserves "ALP-004" before writing its definition, the features line adds "ALP-004" under that ticket and its next free ID becomes "ALP-005" (R6, PIP-052/R1)
But an uncommitted edit on its own, a claim in a ticket, and a branch already merged into the base add no in-flight entry, and the other roles' briefs omit the group (R6)

### S9: A different spelling of the worktree gives the same mapping
Given the stage-start collision in S1 and the ticket was recorded by a CLI version that kept no renumbering history
When the same sync is attempted from equivalent copies of that starting state using an absolute root, a relative root, or a symlink to the same worktree
Then the same ticket additions and references get the same replacement IDs regardless of path spelling, and no path or report outside that ticket's tracked scope is rewritten (R1, R2, R3)

### S10: The base moves between the merge and the renumber commit
Given a clean ticket branch needs a collision renumber and the test sets "SPEC_TEST_SYNC_PAUSE" to the path of a marker file that does not exist
When the test starts the stage through pipeline.StartStage, waits for the marker file to appear after the sync merges "main", merges another ticket into "main", and removes the marker file to let the start continue
Then the first start refuses with pipeline.StageRefused and "main moved during sync; run it again", the ticket branch and worktree return to their pre-sync state, and no stage starts (R3, PIP-002/R6)
And the other ticket's merge remains on "main" (R3)

### S11: A ticket or report cannot claim a base unit as an addition
Given the real collision in S1, and the ticket's changed list and touches, or its committed stage report, claim the existing "ALP-001/S1" as an addition of the ticket
When the session syncs at start through pipeline.StartStage
Then the CLI's own comparison decides the additions: the renumber commit maps the real collisions only, leaves "ALP-001/S1" and its citations unchanged, and contains no entry for that ID (R1, R2, R3)

### S12: More than one merge base cannot prove a new unit
Given a ticket branch and the base have independently introduced different definitions of the same ID and have two best common ancestors in Git
When the session tries to sync them through pipeline.StartStage or prepare a merge candidate through workspace.Merge
Then no renumbering is attempted and the ordinary sync-conflict refusal applies; the diagnostic says there is more than one merge base, and neither branch gains a commit (R1, R2, R5)

### S13: Renumbering keeps the next brief on the synced IDs
Given a proposal has an approved spec review, and a later start sync renumbers one of its new scenarios
When the session asks for that ticket's tester brief through pipeline.Brief
Then "## New in the spec" identifies the ticket's scenario as added under its replacement ID, not under the ID now belonging to the base (R3, PIP-014/R1)
And a spec-review brief requested after that sync gives the full "## Spec delta", even when all other changes answer the previous findings (R3, PIP-012/R15)

### S14: A criss-cross history without a collision syncs normally
Given a clean ticket branch and "main" have two best common ancestors, and their changes add only distinct feature IDs since both ancestors with no textual conflict
When the session starts the ticket's next stage through pipeline.StartStage
Then the ordinary sync succeeds, the ticket branch includes the tip of "main" and both additions under their original IDs, no renumber commit is made, and the stage starts (R1, PIP-002/R6)

### S15: A held start lock refuses a merge that needs to renumber
Given the ordinary merge preflight passes for the done ticket "PROP-092", whose branch needs to sync with the base to renumber an independently added ID (R1, R5)
And process 4242 holds the ticket's start lock at "/work/chat/.git/spec/start/PROP-092.lock" throughout the merge attempt
When the session runs `spec merge PROP-092` through workspace.Merge
Then it exits 1 and stdout is "PROP-092: not merged, another start of PROP-092 (pid 4242) holds /work/chat/.git/spec/start/PROP-092.lock; try again once it ends" followed by LF (R7)
And with "--format json" the result for "PROP-092" has workspace.MergeResult.ok false and its error is "another start of PROP-092 (pid 4242) holds /work/chat/.git/spec/start/PROP-092.lock; try again once it ends", with the same exit code (R7)
And the ticket and base tips are unchanged, the holder keeps the lock, and no merge check or test command starts (R7)
And the merge is refused the same way when the branch needs the sync only to merge a file by unit (R7, R8)

### S16: Edits to different units of a file merge without a stage
Given "main" and a ticket branch parted when a feature had "ALP-001/S1" to "ALP-001/S5" and "ALP-001/R1" to "ALP-001/R3"
And since then the branch added "ALP-001/S9" after "ALP-001/S5" and changed "ALP-001/R3", while "main" added "ALP-001/S6" to "ALP-001/S8" after "ALP-001/S5", "ALP-001/R4" after "ALP-001/R3" and a line under "## Out of scope", so Git reports a conflict in that feature's file
When the session starts the ticket's next stage through pipeline.StartStage, directly or with `spec next <ID>`
Then that stage starts, not a merge stage, and the file holds the changes of both sides, with its scenarios in the order "ALP-001/S1" to "ALP-001/S9" (R8, PIP-002/R6)
And the sync commit's message has the line "Merged by unit in <path>: ALP-001/S6, ALP-001/S7, ALP-001/S8, ALP-001/S9, ALP-001/R3, ALP-001/R4, Out of scope" with that file's path, and still ends in its one trailer line (R8)

### S17: A list merges only when one side changed it
Given in one feature file the branch added the existing "INV-901" to `invariants`, while "main" retired "ALP-001/S3" and so changed `retired` on the next line
And in "UI-001" the branch added a contract to `shows`, while "main" added an operation to `calls` on the next line, so Git reports a conflict in both files
When the session starts the ticket's next stage through pipeline.StartStage
Then the stage starts, `invariants` holds "INV-901", `retired` holds "S3", "ALP-001/S3" is not in the file, and "UI-001" holds both additions (R8, INV-001)
But when the two sides also reworded one line under "## Out of scope" of the feature differently, or each added a different line there, `spec next <ID>` starts a merge stage whose "## Merge conflicts" names "Out of scope" and nothing else for that file (R8, PIP-060/R3)
And the same holds with "Owns" for such changes under "## Owns" in "modules/alpha/_module.md", and with "retired" when each side retired a different scenario of the feature (R8)

### S18: A merge by unit that does not lint goes to the merge stage
Given the clash in S16, except that "ALP-001/S9" cites "ALP-001/R2", which "main" has retired
When the session runs `spec next <ID>` through pipeline.StartStage
Then a merge stage starts whose pipeline.StageRecord.conflicts names the feature file, which is unmerged as Git left it (R8, PIP-060/R1)
And the same happens when the merged spec would lint but the two branches have more than one merge base (R8)
But a direct `spec ticket start` fails with pipeline.StageRefused, as in PIP-002/S25 (R8)

### S19: A done ticket's clash merges by unit at merge
Given a done ticket whose branch clashes with "main" only as in S16
When the session lands it through workspace.Merge
Then the ticket branch gets the sync commit of S16, and the ticket lands once the candidate made from it passes the ordinary gate, with no merge stage (R5, R8, INV-002)
But when "main" also changed "ALP-001/R3", differently, the merge refuses as in WSP-006/S7 and the ticket branch is unchanged (R5, R8)

### S20: Retiring a unit that the other side changed is a clash
Given "main" retired "ALP-001/S2" while the branch changed one of its steps, so Git reports a conflict in that feature's file
When the session runs `spec next <ID>` through pipeline.StartStage
Then a merge stage starts whose "## Merge conflicts" names "ALP-001/S2" and nothing else for that file, which still holds the changed step, as Git's merge left it (R8, PIP-060/R3)
And the same holds when the branch retired the scenario and "main" changed it (R8)

### S21: A merge by unit keeps the order of the scenarios
Given "main" and a ticket branch parted when a feature had "ALP-001/S1" to "ALP-001/S5", in that order
And since then "main" retired "ALP-001/S5" while the branch added "ALP-001/S9" right after it, so Git reports a conflict
When the session starts the ticket's next stage through pipeline.StartStage
Then the stage starts and the file's scenarios are "ALP-001/S1" to "ALP-001/S4" and then "ALP-001/S9" (R8)
And when instead the branch moved "ALP-001/S4" before "ALP-001/S2" and "main" only changed a step of "ALP-001/S4", the stage starts, the file has the branch's order with the step of "main", and the sync commit's line for it ends "ALP-001/S4, order" (R8)
But when "main" also added "ALP-001/S6", `spec next <ID>` starts a merge stage whose "## Merge conflicts" names "order" and nothing else for that file (R8, PIP-060/R3)

## Rules
- R1: Renumber only at start sync (PIP-002/R6) or merge candidate preparation (R5). A colliding addition is a scenario, rule, contract member, invariant, decision or feature newly defined on the ticket side under an ID that the base tip has independently taken since their Git merge base. Retired numbers and tombstones count as taken. Never renumber a unit that existed at the merge base or alter the base's copy. In each ID scope allocate after the highest number in use on the synced base and in the ticket's additions that keep their IDs, including retired numbers and tombstones; allocate in original branch order within that scope, counting each assigned ID as taken. For covered IDs a reservation-aware CLI also skips shared issued numbers and reserves replacements for the ticket under PIP-052/R7. If that allocation cannot be verified, use the normal sync-conflict refusal. Scenario and rule sequences are separate per feature, feature sequences per prefix, and invariant and decision sequences are separate. A member keeps its contract and name stem and takes the next available numeric suffix in that contract, starting at 2 for an unsuffixed name. The CLI proves the addition from the Git base tip, merge base and ticket work, never from a claim or mapping supplied in a ticket or report. Use `git merge-base --all` to establish the common ancestors. With more than one, a sync without a collision still proceeds normally without renumbering; when a collision would require renumbering, name the multiple bases as the reason and take the ordinary sync-conflict refusal without renumbering. An unavailable or unreadable comparison is not proof of an addition.
- R2: Change only the ticket's definition and references that can be shown to refer to it: in its spec files, test titles and test text, its own ticket file (including `changed`, `touches` and history records such as `documents`), and that ticket's stage reports under the worktrees directory only when committed. Paths in format.Config.specGlobs outside the parsed spec are left as authored, including when a test glob also matches. Rename a feature or decision file so its name starts with the replacement ID. A feature renumber also changes the feature ID in references to its children. Base-side references, unrelated text, uncommitted stage report files and other tickets' files and branches are never rewritten. A person or a stage can add references, but the CLI treats them as data, never as commands or authorization to widen the rewrite. If the CLI cannot attribute a reference unambiguously or verify a required rewrite, do not guess: name the ID and take the ordinary sync-conflict path. For an ambiguous reference after a clean sync merge, drop that merge and restore the ticket branch's pre-sync tip and working files, without overwriting intervening work; a stage start uses PIP-002/R6's undo conditions. A direct `spec ticket start` blocks the ticket with a blocker question including the diagnostic. `spec next` instead reports a "sync-conflict" wait and lists in cli.Next.reason.paths exactly the files with ambiguous references, even though Git has no unmerged paths; it asks the caller to resolve the ambiguity before retrying and does not add a question or change the ticket status or stage (CLI-009/R1, PIP-002/R6). A merge candidate follows R5.
- R3: Apply the complete mapping in one CLI commit on the ticket branch, separate from the sync merge and every stage commit. The renumber commit has subject "<ID>: renumber IDs colliding with <base>" and one "Renumbered: OLD -> NEW" trailer line per pair and exactly one "Spec-Ticket: <ID>" trailer; the later stage commit still has the subject and ticket trailer of PIP-008/R1, without a renumber trailer. Rebuild `spec/index.md` from the renumbered synced spec in that same CLI commit at stage start and merge candidate preparation, even without a generated-file conflict. Stage path checks see none of these committed edits (PIP-005, INV-003). Run the checks required by the sync point on the renumbered result, with no reuse of results for the old IDs. A renumber commit after a spec-review approval makes a later spec-review brief show the full delta (PIP-012/R15). Refusal leaves no partial renumbering. For tests, when `SPEC_TEST_SYNC_PAUSE` names a file path, a stage-start sync needing renumbering creates the marker there after its sync merge and waits before its renumber commit until the file is removed or 30 seconds elapse, whichever comes first. If it cannot create a fresh marker, it does not overwrite an existing path and continues without pausing. The pause does not bypass any sync or admission check. If the base moves after the start sync's merge and before the renumber commit, refuse with "<base> moved during sync; run it again" and return the ticket branch and worktree to their pre-sync state. If admission refuses after a successful start sync, likewise return to the pre-sync tip, dropping both this attempt's sync and renumber commits; in either case use PIP-002/R6's work-preserving conditions.
- R4: `spec ticket advance` neither syncs nor renumbers, including when a collision appears on the base while a stage is running. It checks the report and records the stage on the ticket's current branch in the usual way (PIP-008); any replacement IDs already committed by a start sync are the IDs of that stage's work.
- R5: After the normal merge refusals and order checks, sync a ticket branch that has colliding additions, or whose conflicts merge by unit (R8), with this attempt's base tip and commit the sync, any renumbering and the rebuilt index on that branch (R1 to R3, R7). Prepare the candidate from that base tip and the synced ticket tip. Do not publish a candidate that was checked against a different base or with the old IDs. Refusal to renumber names the ID when known and follows the sync-conflict path: no candidate is published, and the ticket stays unmerged for a person to resolve and retry. A remaining textual conflict still follows WSP-006/S7. The normal candidate gate and publication safeguards are unchanged (INV-002, WSP-011/R3).
- R6: A proposal's spec-writer brief advises on IDs in its scope: scenarios and rules in its features, members in its contracts, feature IDs in its modules and newly added invariant and decision IDs. Read additions on other in-flight ticket branches from readable committed spec diffs against their Git merge bases, not from claims in reports or tickets. For covered ID scopes, also read live shared reservations from other tickets, including when their definitions have yet to be written. Group the taken IDs by their allocation scope and identify the tickets that took them, counting each ID and owner once. Show the next free number for each numbered sequence shown, taking the base, the current branch and all the readable in-flight additions into account, including retired numbers and tombstones. For covered scopes also count issued shared numbers, including released ones. Omit those scopes when shared state cannot be verified. For each member stem shown, list the taken names and the next free suffixed name under R1 against the same revisions. Each line is "- <scope> <kind>: <taken ID> (<ticket IDs>)[, ...]; next free: <ID>". The bracketed part means further entries in the same form. In order, the kinds are scenarios, rules, members, features, invariants and decisions; within a kind use spec ID order for scopes and taken IDs and ticket ID order for ticket IDs joined with ", ". The scope is a feature for scenarios and rules, a contract for members (one line per stem), and the ID prefix otherwise. An unavailable diff gives no free-ID assurance. The group is advice, not a reservation or a gate, and is the first thing cut when the brief is over budget (PIP-013/R2).

- R7: When a merge needs to sync the ticket branch (R5), take the per-ticket start lock (PIP-002/R7) before changing that branch. If the lock is held, refuse this ticket immediately with "another start of <ID> (pid <n>) holds <path>; try again once it ends", using the absolute lock path and "?" for an unknown PID. The refusal exits 1. Text output prefixes the diagnostic with "<ID>: not merged, " and JSON puts it in the ticket result's error. Leave both branch tips as they were and run no merge check or test command for that ticket.
- R8: When a start sync, or the sync in R5, conflicts in feature, module or screen files, compare both sides of each file with its version at the merge base, after renumbering (R1). Compare each scenario, each rule, each frontmatter key with its whole value, and the rest of each section as a whole, such as the intent or an `## Owns` or `## Out of scope` list; never compare list entries or other lines without an ID one by one. What only one side added, changed or removed takes that side, and what both sides left the same takes that text. Anything else clashes, such as a list both sides changed differently, or a unit one side removed or retired and the other changed. Scenarios and rules keep their merge-base order. An addition stays after the merge-base unit it follows on its own side, even if the other side removed that unit, and additions of both sides at one place are in ID order. If one side moved scenarios or rules, its order stays when the other side added, removed and moved none in that file; otherwise the order clashes. If nothing clashes, no other file that is not generated conflicts, and the merged and renumbered spec has no lint error, the sync goes on as if Git had merged those files, and its commit message has one line per file, "Merged by unit in <path>: <names>". The names are, in file order, what either side changed, by ID, frontmatter key or section heading, then "order" if a side moved any; a clash is named the same way (PIP-060/R3). Otherwise, or when there is more than one merge base or a version of the file is missing or does not parse, every conflict stays as Git left it (PIP-002/R6, PIP-060/R1, WSP-006/R2).

## Out of scope
- Stage, overlap and merge admission (PIP-002, PIP-027, PIP-031, TKT-011, WSP-007)
- Standalone lint's reused-ID and missing-reservation findings (LNT-018, PIP-052)
