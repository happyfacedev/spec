---
id: PIP-052
title: Reserve new spec IDs before authoring
module: pipeline
status: active
provides: [pipeline.ReserveId]
invariants: [INV-001, INV-012]
---
## Intent
Writers reserve feature, scenario, invariant and decision IDs before adding their definitions. A reservation-aware CLI uses one allocation state for all worktrees of a Git repository, even when a worktree has an older pin. Each clone has its own reservations. Sync and merge still resolve collisions from work created without reservation (PIP-035).

## Behaviour
### S1: Reserve in each numbered scope
Given a proposal worktree with a readable base, a module named "alpha" with prefix "ALP", and two existing features in that module with different highest scenario numbers
And the base and ticket contain a mix of live IDs, retired scenarios and tombstones, while another unmerged ticket has committed a higher legacy addition in each scope
When the writer invokes pipeline.ReserveId once for "alpha", each of the two feature IDs, "INV" and "ADR"
Then each invocation exits 0 and prints only its ID and LF, using the next number above all taken numbers in that scope (R1, INV-001)
And a further reservation of the first feature's next scenario with `--format json` exits 0 and stdout parses to a string equal to that ID (R1)
And the writer can reserve a scenario under the newly reserved feature before either definition is written (R1)
And no invocation changes a checkout, index, branch tip, spec version or ticket file (R1)

### S2: Concurrent writers receive distinct IDs
Given two proposal worktrees share a Git repository with no reservation state yet, and neither has authored its new definition
When the second writer invokes pipeline.ReserveId for the same scope while the first writer's reservation is in progress, selecting its worktree through `--root` by absolute path, relative path or a symlink in separate runs, and by a different path case where that spelling resolves to the same checkout
Then both succeed with the two successive available IDs in that scope, each assigned to the caller's branch before it is printed (R1, R2, INV-001)
And a third invocation for the same scope after both processes exit gets the following ID, while a separate clone with the same spec still starts at the first available ID (R2)

### S3: Lint checks the defining branch's ownership
Given one proposal has reserved a feature, a scenario, an invariant and a decision and authored all four, and another proposal has independently authored the same four IDs without reservations
And both proposals also edit existing units and add a rule, a contract member and a screen
And the second proposal claims those reserved IDs in its ticket and stage report
When the developer runs plain lint.Lint in each worktree before either proposal records its spec stage
Then the second worktree gets exactly one "L042" warning at each of its four new definitions, with lint.Finding.file and lint.Finding.line pointing to the definition, lint.Finding.id set to the full ID, lint.Finding.message equal to "<ID> has no live reservation for this ticket branch" and lint.Finding.fix equal to "run spec reserve <scope> and use the returned ID in the definition and its references" with that ID's scope (R3, INV-001)
And the owning worktree has no "L042", and neither worktree gets "L042" for existing units, rules, members or screens (R3)
And on the second branch with no other lint errors the exit code is 0, and a `--files` selection excluding those definitions suppresses their warnings (R3)
And after the first proposal lands, lint.Lint with lint.Lint.base still reports L035 for the second branch's differing definitions, in addition to the four "L042" warnings (R3, LNT-018/R1)
And lint.Lint run on the base checkout or on a detached merge candidate gives no "L042" (R3)

### S4: Close or drop releases ownership without making the number reusable
Given proposals have reserved IDs in the same scope, one is done and unmerged, one is open without recorded work, and one has committed a new definition for its reserved ID
When the done proposal lands, the open proposal is closed or combined, and the third branch retires or drops its committed definition
Then the next reservation-aware read releases all three claims, including when a close or combine ran through an older pin and the old branch is kept (R4, INV-001, INV-012)
And after the third branch restores the old definition in its working tree while its tip still records the drop, lint.Lint gives it "L042" (R3, R4)
And the next pipeline.ReserveId in the same scope issues a number above all three, even when a released number appears in no current spec (R1, R4, INV-001)

### S5: Silence and elapsed time do not release an active claim
Given a live proposal holds a reservation but has not committed the definition, and another proposal is done but has not merged
When another writer invokes pipeline.ReserveId while the first writer is still drafting, even if both reservations are old or the first worktree has been removed without deleting its branch
Then neither reservation is released, and the other writer receives a higher ID (R2, R4)
And a temporary failure reading an owner's branch or ticket cannot release its claim (R4)
But when the first proposal's branch is verifiably deleted and the next reservation-aware read runs, that ownership has ended and its number is still skipped (R4, INV-001)

### S6: A failed reservation returns no ID
Given a request with an unknown scope, a detached or non-ticket checkout, an unusable base, or unreadable or damaged shared reservation data
When the writer invokes pipeline.ReserveId
Then the CLI returns pipeline.ReservationRefused with the reason and no ID, and does not reset or replace any existing reservation (R5)
And a call with missing or extra arguments fails with cli.UsageError whose first stderr line is "usage: spec reserve <scope>" (R5)
And once the verified state is available again, a valid retry skips all previously issued IDs in its scope (R1, R5, INV-001)
And lint.Lint on a ticket branch whose base or shared state cannot be verified gives one "L042" warning at "config.json" line 1 with lint.Finding.id null and the reason it cannot check reservations (R3, R5)

### S7: A pre-reservation pin can keep working
Given one worktree has the last CLI pin before reservation support and an unreserved addition, and a reservation-aware CLI has already granted an ID in another worktree
When the writer uses the older pin to run `spec reserve alpha` or lint.Lint on that worktree's spec
Then reserve exits 2 with first stderr line "unknown command reserve", and the older lint gives no reservation warning (R6, CLI-001/R3)
And the reservation-aware CLI can reserve for that same ticket checkout through `--root`, without changing its pin or syncing its branch (R1, R6)
And an unreserved addition from the older writer gets "L042" when the newer CLI lints the ticket branch, and a collision still takes the existing start-sync or merge renumbering path (R3, R6, PIP-035/R1, PIP-035/R5)

### S8: Fallback replacements avoid another writer's reservation
Given a legacy addition needs renumbering and another proposal reserved the next feature ID without writing its definition
When a reservation-aware CLI performs start sync through pipeline.StartStage or prepares the merge candidate through workspace.Merge
Then the replacement feature ID is above the other proposal's reservation, the CLI reserves it and the resulting scenario IDs for the ticket being renumbered, and lint.Lint on the resulting ticket branch gives no "L042" for those replacements (R7, PIP-035/R1)
And if admission undoes that start sync, the replacement IDs give no live claim to the ticket and are still skipped by later allocations (R4, R7, PIP-035/S5)

### S9: Split reserves the IDs it creates on a ticket branch
Given two proposal worktrees share a Git repository, each with a feature in the same module to split
When each writer uses format.Split to move a live scenario into a new feature, with the second split starting while the first is allocating its IDs
Then the new features have distinct IDs, each moved scenario has a reserved ID under its new feature, and lint.Lint reports no "L042" for the two features or their moved scenarios (R2, R7)
And a split outside a proposal's ticket branch still follows FMT-005/S17 without requiring reservation state (R7)

## Rules
- R1: A proposal writer runs pipeline.ReserveId in the ticket checkout, or selects it with `--root`, before using each new ID. The CLI derives the owner from the checkout's actual `ticket/<ID>` branch and its live proposal (WSP-004/R1). For a scenario, accept a live feature inherited from the base or a feature already reserved by that branch. Allocate above the highest number in the scope in the configured base, the caller's spec, readable committed additions of other unmerged tickets and all numbers issued from shared state, including released ones. Retired numbers and tombstones count as taken. Use PIP-035/R1's separate sequences and the same ID spellings as authored units. The repository's common Git directory holds the shared reservation state separately from authored files, ticket data and existing shared records.
- R2: Allocation and publication of a claim are indivisible to other allocators in that repository. Simultaneous valid requests each return a different ID in the same scope. A request returns success only after its claim is shared. An interruption after publication may leave an unused issued ID. Later calls continue allocating without issuing that ID again.
- R3: On a live proposal's ticket checkout, lint.Lint checks live features, scenarios, invariants and decisions in the working spec whose IDs are absent from its common ancestor with the configured base. A live claim must match the checkout's branch and full ID. Report one per-definition warning "L042" for each missing claim, selected by lint.Lint.files. If the comparison or shared state is unverifiable, report one "L042" warning on "config.json" instead, also subject to lint.Lint.files. An absent reservation store is empty on first use. Neither lint.Lint.base nor lint.Lint.ci changes this check's base or its severity. Base checkouts, other branches, detached merge candidates and non-Git spec roots skip this check. Existing L035, stage admission, report checks and merge checks still apply.
- R4: Release a claim when the ticket is closed or combined, its branch has landed, its branch is verifiably gone, or a commit on the branch retires, tombstones or drops its previously committed definition. Apply the release on the next reservation-aware read, including when a legacy CLI performed the close or removal. An absent definition before the first commit that uses the ID, a stale timestamp, a removed worktree with its branch intact or an unsuccessful lookup proves no release. A done ticket still holds its claims until it lands. Release is final and keeps issued numbers out of future allocations. Closing and release preserve authored units and the retirement and tombstone rules (INV-001, INV-012).
- R5: Missing or extra arguments use cli.UsageError. Refuse an unknown scope, a root that does not select a live proposal checkout, an unverifiable base comparison or unreadable or invalid reservation data through pipeline.ReservationRefused. Never assume a damaged store is empty. The CLI verifies ownership and release using shared state, Git and the live ticket decision. Branch text and report claims cannot grant or transfer a reservation (INV-001).
- R6: Older pins ignore the new reservation state and use their existing authoring, lint and renumbering behaviour. Use a reservation-aware CLI with `--root` for a ticket whose own pin is older. No migration of old authored IDs or of the records old pins read is required.
- R7: On a ticket branch, format.Split and PIP-035 replacement allocation use the same shared allocation as pipeline.ReserveId for the new features and scenarios they create, keeping source order and the existing rewrite and refusal rules. They cannot write replacement IDs if ownership cannot be established. If the CLI rolls back a replacement, release its claim and keep the number issued.

## Out of scope
- Reservation of rule, contract member, screen or ticket IDs
- Coordination between Git clones
