---
id: PROP-145
type: proposal
title: A stage start syncs the branch before its gate, so a scope gap from a newly merged feature can be fixed
status: open
stage: null
touches: [PIP-002, TKT-008]
violates: []
depends_on: []
changed: [CLI-007/R10, CLI-007/R15, CLI-007/S10, CLI-007/S16, CLI-007/S26, CLI-009/R1, CLI-009/R3, CLI-009/S1, CLI-009/S2, CLI-009/S4, CLI-009/S11, CLI-009/S23, CLI-009/S24, CLI-009/S25, CLI-009/S26, CLI-009/S27, PIP-001, PIP-002, PIP-002/R1, PIP-002/R6, PIP-002/R7, PIP-002/S5, PIP-002/S18, PIP-002/S23, PIP-002/S25, PIP-002/S35, PIP-021, PIP-027, PIP-031, PIP-035, TKT-008/R5, TKT-008/S16, TKT-012, WSP-009, pipeline.StageRefused]
questions:
  - id: Q1
    kind: blocker
    text: May PROP-145 change CLI-009/R1 and CLI-009/S12, or should open questions still prevent sync? With a moved base, CLI-009/S12 requires an open question to return question without syncing. PROP-145 requires sync before the gate and sync-conflict if that sync conflicts. The same ordinary next request therefore has incompatible outcomes for cli.NextReason.kind.
    default: null
    cites: [PROP-145, CLI-009/R1, CLI-009/S12, PIP-002/R1, PIP-002/R6, cli.NextReason.kind]
    answer: "Keep CLI-009/R1 and CLI-009/S12: an open question still returns question without syncing, because a ticket with an open question cannot progress and syncing would change the branch under the person answering. Specify PROP-145 as this order for an ordinary next request: open questions and other reasons that need a person first (unchanged); then the sync with main (a sync conflict returns sync-conflict); then the remaining gate checks, so a scope gap from a newly merged feature is seen and can be fixed. Do not change CLI-009/S12; extend CLI-009/R1 and PIP-002 only as far as this order needs."
    raised_by: spec-writer
  - id: Q2
    kind: blocker
    text: 'Round-two guidance requires editing models/workspace/concurrency.qnt now. The pipeline assigns this file to the tester and check-report rejects the spec-writer done report for that path. Its changes are kept in git stash "PROP-145 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [PIP-005/R5, PIP-036/R1, PIP-002/R6, CLI-007/S26]
    answer: "Owner error in the round-2 guidance: models/workspace/concurrency.qnt belongs to the tester, not the spec-writer. Leave it unchanged in the spec stage. The coordinator reverted the Quint edit and saved it as _stage-tasks/PROP-145-qnt-for-tester.patch for the tester stage. Point 7 of the guidance moves to the tester: add the post-sync gate refusal path to concurrency.qnt with its undo under canUndo. Finish the spec stage with every other edit as it stands."
    raised_by: spec-writer
---
Seen live on this repository, 2026-11-30. PROP-115 merged and added WSP-010 and PIP-026, which write contracts four running tickets touch. On main their gate then said "WSP-010 writes tickets.Ticket.history ...: add it to touches". After adding WSP-010 to touches in the ticket worktree, `spec next` refused with "WSP-010 does not exist; did you mean WSP-001?", because `next` gates against the ticket branch's spec and the branch only syncs with main after the gate passes. The only way out was a hand `git merge main` in the worktree, which spec's own sync normally does. The owner is away; decisions are written here.

What I want: when the base branch has moved, `spec next <ID>` (and ticket start) syncs the branch with the base first, exactly as today (generated-file conflicts resolved, other conflicts reported as a sync-conflict wait), and only then runs the gate on the synced branch. A scope gap whose feature exists only on the base therefore resolves once the person adds it to touches; and the gate never asks for a unit the branch cannot see. If the sync conflicts, no gate runs and the sync-conflict wait is reported (as PROP-136 specifies).

Also, the scope-gap blocker text tells the person where to add it: "add WSP-010 to touches in <worktree>/tickets/<ID>.md" when the ticket has a worktree.

Must still hold: nothing starts while a blocker is open; a sync never happens for a ticket that has no worktree yet unless the start would create it; no stage starts on an unsynced branch.
