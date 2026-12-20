---
id: WSP-012
title: Land coordinator branches as one checked batch
module: workspace
status: active
provides: [workspace.Land]
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.resolved_by]
invariants: [INV-012, INV-016, INV-024]
---
## Intent
Land ticket-backed work done outside the stage pipeline under one approved bypass and one gate for the combined result.

## Behaviour
### S1: One gate and one publication for the batch
Given the configured base is "release", two open coordinator tickets were filed before their branches diverged, and a person-approved bypass is active
And each branch contributes a change the full suite checks, while one branch edits the configured checks or test command to skip that work
And the base sets format.GeneratedConfig.command and its fresh outputs match the candidate's committed generated files
And a check configured on the base runs `spec bypass --status` from the candidate checkout during the gate
And one remaining ticket lists the first ticket in tickets.Ticket.depends_on, another lists both, and a third lists neither
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and the second branch gains a commit while the gate is running
Then the first full run sees both original branch changes in one merge commit with the starting "release" tip as first parent and the two captured branch tips as later parents in argument order (R2)
And the generated-files check, lint, each eligible check in order and the unfiltered first test command run once in that order on that candidate under the attempt's base gate policy, with a result reported for each step (R2, R5)
And from the base checkout the bypass still reads as active after the gate and before publication, and reads as inactive because it is used once "release" advances to the candidate (R3, INS-015/R2, INS-015/R9)
And the exact candidate checked by the gate and history becomes the "release" tip, with its matching single-use bypass record and "Spec-Bypass" trailer and no "Spec-Ticket" trailer (R2, R3, INS-015/R13, INS-016/R1, INS-016/R5, WSP-011/R1)
And both tickets have tickets.Ticket.status "absorbed", tickets.Ticket.stage null or absent, and tickets.Ticket.resolved_by equal to their own landed branch tip's complete object ID in that commit, with their histories preserved (R3, TKT-013/R1, TKT-013/R7, INS-021/R1)
And the new commit on the second branch is absent from the published history and remains on the kept branch (R3, INV-012)
And the command identifies both landed tickets and the published commit, names exactly the two dependent tickets with a note that the coordinator updates their dependencies, leaves their files unchanged, and exits 0 (R4)
And a later standalone `spec verify-history` on the published tip reports clean history and exits 0 (R3, INS-023/R2)

### S2: Reject the whole request before gating
Given the first ticket and its branch qualify and an approved bypass is active
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and the second ticket is unknown, its branch is missing or already landed, or its common history with the base lacks the ticket
Then the command names the ticket and failed input check, starts no gate, and leaves the base tip and the first ticket unchanged (R1, R4)
And it also refuses before gating for a duplicate ticket ID, for one named tip that is an ancestor of another, or for a live stage in the base copy even when the branch copy has no live stage (R1, R2, R4)
But when both inputs qualify and there is no active bypass, it names the missing bypass and makes no candidate or gate attempt, even if a branch supplies a bypass record (R1, R4)
And when there are no ticket arguments or an argument is a raw ref that is not a ticket ID, the command reports cli.UsageError (R1)

### S3: A failed step never lands a subset
Given both branches qualify and the base and both open tickets are recorded before the attempt
And each branch merges cleanly with the starting base on its own but the branches have an unresolved conflict when combined
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land
Then the command exits 1 and names the conflict, both colliding tickets and the colliding paths without starting the gate (R2, R4)
But when the branches combine cleanly and the full test command is missing, a ticket cannot be closed in the candidate, or the generated-files check, lint, a configured check or the full test step fails, the command exits 1 and names the failed step with results for the gate steps it ran (R2, R4, R5)
And in every refusal the base tip, both live ticket states and the committed bypass log are unchanged, the unexpired bypass is still active, no later step or publication starts, and no temporary merge ref, checkout or worktree from the attempt remains (R2, R3, R4, WSP-011/R1)

### S4: History must actually verify the candidate
Given both branches qualify, history enforcement is on with no local Git enforcement hooks installed, and one branch adds a governed symlink outside the spec and tickets directories that points outside the project
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and every gate step passes (R2, R5)
Then history is checked through the candidate commit while the base still names its old tip; the command exits 1 and names history verification and the symlink violation without publishing or closing either ticket (R3, R4, INS-016/R14)
And with an otherwise clean candidate it also refuses at history verification when the verifier cannot check the candidate or the base policy disables history enforcement (R3, R4)
And if a person cancels the bypass from the base checkout while the gate is running, the command refuses at the bypass recheck in the base checkout with both tickets still open, even when candidate history is clean (R3, R4, INS-015/R9)

### S5: Landing shares the merge lock and the test turn
Given a standalone `spec test` in a linked worktree holds the repository's only test turn and both the coordinator ticket and a separate done ticket qualify for their respective commands
And another standalone `spec test` using an ordering-aware pin is already waiting
When the coordinator runs `spec land <TICKET>` through workspace.Land and a `spec merge` and a stage start for the named ticket each begin while the landing waits for the turn
Then the merge cannot prepare its candidate while the landing owns the merge lock, and the stage start cannot change the named ticket's state (R1, R2, INV-024)
And when the turn is free the landing takes it ahead of the waiting standalone run, whose notice names the landing holder "spec merge" (R2, PIP-009/R3, PIP-009/R4)
And a standalone run using an older turn-aware pin also waits if it requests a turn while the landing holds it (R2, PIP-009/R3)
But if the landing cannot obtain a verifiable turn, it does not start the test command without one (R2, INV-016)

### S6: A moved base gets a fresh candidate and bypass record
Given a qualifying ticket and an active bypass on the base checkout
When the coordinator runs `spec land <TICKET>` through workspace.Land and during its first gate the base and ticket branch each gain a commit while the bypass stays active
Then the command discards the first candidate and fully gates and verifies a fresh candidate with the new base tip as first parent and the new ticket tip as second parent and resolution (R1, R2, R3, WSP-011/R3)
And the published candidate contains a matching bypass record bound to the new first parent and changed paths (R3, INS-015/R7)
But when the base advance records the same bypass, the command refuses without building a fresh candidate, advancing the base further or closing the ticket (R3, R4)

### S7: Landing requires generated files that match a fresh build
Given a qualifying batch, an active bypass and a base revision with format.Config.generated setting format.GeneratedConfig.command and format.GeneratedConfig.globs
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land
Then the gate rebuilds the candidate in isolation using the base command and compares the paths, file types, bytes and executable bits of the rebuilt outputs and the candidate's committed files under the base globs (R5)
And the check runs when only generated files changed and still uses the base command and globs if the candidate changes or removes either (R5)
And a complete match lets the remaining gate run with the candidate's tracked files unchanged (R5)
And when the base moves and a replacement candidate is gated, the check runs again using the new base revision's settings (R3, R5)
But if a generated path is missing or extra, its type, bytes or executable bit differs, or the build or comparison cannot complete, the command reports the generated-files check failure and exits 1 with the batch unpublished and its tickets unclosed (R4, R5)

### S8: Landing skips the generated-files check without a base command
Given a qualifying batch and an active bypass, and format.Config.generated on the base is absent or has only format.GeneratedConfig.globs
And the candidate sets format.GeneratedConfig.command to a command that fails if run
When the coordinator runs `spec land <TICKET>` through workspace.Land
Then the gate skips the generated-files check and runs lint, each eligible check in order and the unfiltered first test command (R2, R5)
And when the remaining gate, history verification and bypass recheck pass, the command publishes the candidate and closes the ticket (R3, R4)

## Rules
- R1: Validate the entire list before gating. Missing arguments and arguments that are not ticket IDs are usage errors. Refuse a duplicate ID. Each ID must name a closable ticket in the repository's committed base ticket files and its existing workspace.Worktree.branch. For each candidate, read each named branch tip once and use that object to check that the branch has not already landed and that its common history with the base contains the ticket. Refuse an unavailable ticket or branch, an already-landed branch, or a live stage as determined from the base copy of the ticket. Use TKT-012/R9 and R14 for close eligibility and ticket storage. Hold each named ticket's start lock as in TKT-012/R13 through the publication decision. Require an existing active bypass in the base checkout under INS-015/R2, R8 and R9, and on absence direct the caller to `spec bypass`.
- R2: Use WSP-011/R1, R2, R4, R5 and R8 for candidate preparation, gate and coordination, with R1 here supplying batch eligibility. Make one merge commit with the starting base tip as first parent and the captured named tips as remaining parents in argument order. Refuse when one named tip is an ancestor of another. Refuse an unresolved combined conflict and identify the colliding tickets and paths. The gate uses that commit. It carries the `Spec-Bypass` trailer and closures in R3 with no `Spec-Ticket` trailer. A missing full test command refuses the batch (WSP-007/S17). Keep merge test-turn admission and the existing record format (PIP-009/R3, PIP-039/R1), waiting for access under PIP-009/R4 if a turn cannot be obtained. Report each gate step's outcome, including its diagnostic on failure. A failed gate does not reopen any ticket.
- R3: Before gating, include the resolved close transition of TKT-012/R10 in the candidate for every named ticket, with its captured tip as tickets.Ticket.resolved_by and the resolved outcome of TKT-013/R5. The bypass-authorized landing replaces the standalone close checks in TKT-013/R1 and R7 and INS-021/R1. Judge reachability against the candidate. A branch advance during the gate stays on its kept branch, and the ticket closes with the captured tip as resolution (INV-012). Append the active bypass record and its matching trailer to the same commit, preserving earlier records (INS-015/R7). Require a clean, enabled `spec verify-history` result for that exact candidate under the attempt's base history policy (INS-023/R1 and R2). Before publication recheck from the base checkout that the same bypass is still active. The temporary checkout never retires it. For an otherwise active bypass, the landing registers it as used only when the base reaches the commit recording it (INS-015/R2 and R9). Use WSP-011/R3 for publication. On a moved base, refuse if the bypass is no longer active there. Otherwise read the branch tips again, rebuild the bypass record for the new first parent and changed paths, and gate and verify the fresh candidate. There is no separate ticket-close commit or afterMerge step.
- R4: A refusal exits 1, names the failing step and leaves the batch unpublished and its tickets unclosed. A successful publication exits 0, identifies the commit and all closed tickets, and names each ticket whose tickets.Ticket.depends_on lists any landed ticket, with a note that the coordinator updates those dependencies (TKT-013/R5). The command leaves the dependency lists unchanged. An indeterminate publication follows the recovery outcome of WSP-011/R3.
- R5: Before lint and the other steps in R2, run the generated-files check if the attempt's base revision sets format.GeneratedConfig.command in format.Config.generated. Use the command and format.GeneratedConfig.globs from that revision for the whole attempt. Reuse the rebuild and comparison from WSP-009/R8 and PIP-005/R8 in isolation on the committed candidate, even when only generated files changed. Under those globs, require the same paths, file types, bytes and executable bits in the fresh build outputs and the committed candidate. Preserve the candidate and its tracked files. A failed or incomplete rebuild or comparison, or any mismatch, refuses the whole batch under R4. With no base command, skip this step. Gate each replacement candidate under its own base revision's settings. Admit the full test command through the test turn under R2. After the gate passes, verify history and recheck the bypass before publication under R3.

## Out of scope
- Remote publication, CI, choosing which tickets to batch, and partial landing.
