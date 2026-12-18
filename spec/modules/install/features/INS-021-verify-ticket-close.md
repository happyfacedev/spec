---
id: INS-021
title: Verify a ticket close from its committed evidence
module: install
status: active
invariants: [INV-012]
---
## Intent
The installed hooks and history verifier allow a ticket retirement, not a bypass of the rules for changing any other work.

## Behaviour
### S1: A resolution trailer proves only an exact close with prior evidence
Given enforcement is installed, "PROP-212" is open at the base tip, and "ADR-042" is already a decision there
When a person runs "spec ticket close PROP-212 --resolved-by ADR-042" through tickets.TicketClose, with an unrelated file staged
Then the pre-commit hook permits the one-ticket commit and "spec verify-history" prints a line beginning "history clean" and exits 0; the unrelated file stays staged outside the commit (R1, INS-015/R4)
But with a forged "Spec-Close: PROP-212" trailer, "spec verify-history" exits 1 and lists the commit if it does not have one parent, touches any additional path, names the wrong ticket, replaces an already final status, changes an unrelated byte, or adds both reason keys (R1, INV-012)
And for a bypass-authorized landing, history accepts a closed ticket's resolution reachable through a later parent of the landing commit even when it is absent from the first parent's history (R1, WSP-012/S1)

### S2: A close cannot manufacture its own resolution
Given a governed history commit carries "Spec-Close: PROP-212" and its ticket change has the required shape
When "spec verify-history" verifies a close that cites a decision absent from the parent, a non-commit object, or a commit not reachable from the parent
Then it exits 1 and lists that close; a decision or an object introduced into base history only after the close does not make it valid (R1, INV-012)

### S3: An exact superseded close may clear a stage on the base copy
Given the base parent contains "PROP-073" with "status: in_progress" and "stage: tester # running", and contains non-absorbed "PROP-063"
When "spec verify-history" verifies a single-parent close with trailer "Spec-Ticket: PROP-063" which changes only "tickets/PROP-073.md" to "status: absorbed" and "stage: null # running" and adds "absorbed_into: PROP-063"
Then it accepts the close (R2, INS-015/R6)
But it rejects that close if the stage is left set, if the stage key's comment is removed, or if the parent was already final (R2, INV-012)

## Rules
- R1: Accept `Spec-Close: <ID>` only on a single-parent commit touching exactly the file of the trailer's ticket, when that file makes the exact transition of TKT-012/R10 with resolved_by, not absorbed_into. The resolution must identify a decision at the parent or a commit by complete object ID reachable from the parent, including the parent itself. Neither the trailer nor later commits establish that evidence. The hook marker for a resolved close is bound to that one file (INS-015/R4); history validation does not trust the marker. A bypass-authorized landing closes the tickets in the landing commit under WSP-012/R3. That rule replaces the single-parent close and checks reachability against the candidate.
- R2: For either reason, only an open or blocked parent with stage null or absent, or an in-progress parent with a valid running role, may be closed. Only the latter changes a stage line, by replacing its value with null as in TKT-012/R10. Old superseded commits remain valid under INS-015/R6.

## Out of scope
- Deciding that the cited decision or commit actually settled the ticket.
