---
id: WSP-012
title: Land coordinator branches as one checked batch
module: workspace
status: active
provides: [workspace.Land]
writes: [tickets.Ticket.status, tickets.Ticket.stage, tickets.Ticket.resolved_by]
invariants: [INV-016, INV-024]
---
## Intent
Land ticket-backed work done outside the stage pipeline under one approved bypass and one gate for the combined result.

## Behaviour
### S1: One gate and one publication for the batch
Given the configured base is "release", two open coordinator tickets were filed before their branches diverged, and a person-approved bypass is active
And each branch contributes a change the full suite checks, while one branch edits the configured checks or test command to skip that work
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land
Then the first full run sees both branch changes in one merge commit whose first parent is the starting "release" tip and whose other parents are the two branch tips (R2)
And lint, each check and the unfiltered first test command run once on that candidate under the attempt's base gate policy; the command reports the result of each (R2)
And the exact candidate checked by the gate and history becomes the "release" tip, with the matching single-use bypass record and trailer in the merge commit; the bypass is no longer active (R3)
And both tickets have tickets.Ticket.status "absorbed", tickets.Ticket.stage null or absent, and tickets.Ticket.resolved_by equal to their own landed branch tip's complete object ID in that commit, with their histories preserved (R3)
And the command identifies both tickets and the published commit and exits 0 (R4)

### S2: Reject the whole request before gating
Given the first ticket and its branch qualify and an approved bypass is active
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and the second ticket is unknown, its branch is missing or already landed, or its common history with the base lacks the ticket
Then the command names the ticket and failed input check, starts no gate, and leaves the base tip and the first ticket unchanged (R1, R4)
But when both inputs qualify and there is no active bypass, it names the missing bypass and makes no candidate or gate attempt, even if a branch supplies a bypass record (R1, R4)
And when there are no ticket arguments or an argument is a raw ref that is not a ticket ID, the command reports cli.UsageError (R1)

### S3: A failed step never lands a subset
Given both branches qualify and the base and both open tickets are recorded before the attempt
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and the landing lacks a configured full test command, the combined candidate has an unresolved conflict or cannot close one of the tickets, or the gate fails lint, a configured check or the full test step
Then the command exits 1 and names the failed step, with results for the gate steps it ran (R2, R4)
And the base tip, both live ticket states and the committed bypass log are unchanged; the unexpired bypass remains active, and no later step or publication starts (R3, R4)

### S4: History must actually verify the candidate
Given both branches qualify and their changes would produce a history violation on the otherwise clean base
When the coordinator runs `spec land <FIRST> <SECOND>` through workspace.Land and lint, every check and the full test gate pass
Then history is checked through the candidate commit while the base still names its old tip; the command exits 1 and names history verification and the violation without publishing or closing either ticket (R3, R4)
And it also refuses at history verification when the verifier cannot check the candidate or history enforcement in the base policy is disabled (R3, R4)
And if the bypass is canceled while the gate is running, the command refuses at the bypass recheck with both tickets still open, even when candidate history is clean (R3, R4)

### S5: Landing shares the merge lock and the test turn
Given a standalone `spec test` in a linked worktree holds the repository's only test turn and both the coordinator ticket and a separate done ticket qualify for their respective commands
When the coordinator runs `spec land <TICKET>` through workspace.Land from the base checkout and a second invocation of `spec merge` starts while the landing waits for the turn
Then the landing has not started the test command or moved the base; the other merge cannot begin its candidate gate while the landing owns the merge lock (R2, INV-016, INV-024)
And a stage start for the named ticket cannot change its state while the landing holds that ticket's start lock (R1)
And when the turn is free the landing takes it, gates and verifies its candidate, and publishes before the second merge prepares its candidate on the new base (R2, R3)
And a standalone `spec test` from another worktree using a pin with test-turn support waits while the landing holds the turn (R2, PIP-009/R3)
But if the landing cannot obtain a verifiable turn, it does not start the test command without one (R2, INV-016)

## Rules
- R1: Validate the entire list before gating. Missing arguments and arguments that are not ticket IDs are usage errors. Each distinct ID must name a closable ticket in the repository's committed base ticket files and its existing workspace.Worktree.branch. The branch and base must share history that already contains the ticket. An unavailable ticket or branch, duplicate ID, already-landed branch, or live stage refuses the batch. Use TKT-012/R9 and R14 for close eligibility and ticket storage. Hold each named ticket's start lock as in TKT-012/R13 through the publication decision. Use the existing active bypass from the base checkout under INS-015/R2, R8 and R9; without one, refuse and direct the caller to `spec bypass`.
- R2: Use WSP-011/R1, R2, R4, R5 and R8 for candidate preparation, gate and coordination. The batch supplies one candidate for all named branch tips and uses the bypass and closure in R3 in place of ordinary ticket completion. A missing full test command refuses the batch (WSP-007/S17). Keep the existing merge test-turn admission and record format (PIP-009/R3, PIP-039/R1); wait for access under PIP-009/R4 if a turn cannot be obtained. Report each gate step's outcome, with its diagnostic on failure. A failed gate does not reopen any ticket.
- R3: Apply the resolved close transition of TKT-012/R10 and TKT-013/R5 for every named ticket in the candidate itself, using that ticket's incoming tip as its resolution. Append the active bypass record in the same commit, with its matching trailer as in INS-015/R7, preserving earlier records. Before publishing, require a clean, enabled `spec verify-history` result for that exact candidate under the attempt's base history policy (INS-023/R1 and R2), and recheck that the bypass is still active. Use WSP-011/R3 for publication, including on a moved base, when a fresh candidate also needs fresh history verification. Only publication consumes the bypass. There is no separate ticket-close commit or afterMerge step.
- R4: A refusal exits 1, names the failing step and leaves the batch unpublished and its tickets unclosed. A successful publication exits 0 and identifies the commit and all closed tickets. An indeterminate publication follows the recovery outcome of WSP-011/R3.

## Out of scope
- Remote publication, CI, choosing which tickets to batch, and partial landing.
