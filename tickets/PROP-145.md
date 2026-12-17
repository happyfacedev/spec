---
id: PROP-145
type: proposal
title: A stage start syncs the branch before its gate, so a scope gap from a newly merged feature can be fixed
status: blocked
stage: null
touches: [PIP-002, TKT-008]
violates: []
depends_on: []
changed: []
questions:
  - id: Q1
    kind: blocker
    text: May PROP-145 change CLI-009/R1 and CLI-009/S12, or should open questions still prevent sync? With a moved base, CLI-009/S12 requires an open question to return question without syncing. PROP-145 requires sync before the gate and sync-conflict if that sync conflicts. The same ordinary next request therefore has incompatible outcomes for cli.NextReason.kind.
    default: null
    cites: [PROP-145, CLI-009/R1, CLI-009/S12, PIP-002/R1, PIP-002/R6, cli.NextReason.kind]
    answer: null
    raised_by: spec-writer
---
Seen live on this repository, 2026-11-30. PROP-115 merged and added WSP-010 and PIP-026, which write contracts four running tickets touch. On main their gate then said "WSP-010 writes tickets.Ticket.history ...: add it to touches". After adding WSP-010 to touches in the ticket worktree, `spec next` refused with "WSP-010 does not exist; did you mean WSP-001?", because `next` gates against the ticket branch's spec and the branch only syncs with main after the gate passes. The only way out was a hand `git merge main` in the worktree, which spec's own sync normally does. The owner is away; decisions are written here.

What I want: when the base branch has moved, `spec next <ID>` (and ticket start) syncs the branch with the base first, exactly as today (generated-file conflicts resolved, other conflicts reported as a sync-conflict wait), and only then runs the gate on the synced branch. A scope gap whose feature exists only on the base therefore resolves once the person adds it to touches; and the gate never asks for a unit the branch cannot see. If the sync conflicts, no gate runs and the sync-conflict wait is reported (as PROP-136 specifies).

Also, the scope-gap blocker text tells the person where to add it: "add WSP-010 to touches in <worktree>/tickets/<ID>.md" when the ticket has a worktree.

Must still hold: nothing starts while a blocker is open; a sync never happens for a ticket that has no worktree yet unless the start would create it; no stage starts on an unsynced branch.
