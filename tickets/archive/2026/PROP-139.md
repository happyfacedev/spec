---
id: PROP-139
type: proposal
title: ticket close retires a ticket whose stage is running, and can name the decision or commit that resolved it
status: done
stage: null
touches: [CLI-001, INS-015, INS-021, INV-012, pipeline.NoStageRunning, pipeline.RecordFailed, tickets.BackRefused, tickets.CloseRefused, tickets.CloseResult, tickets.CommitRefused, tickets.GateBlocker, tickets.KeptStash, tickets.Ticket, tickets.TicketClose, tickets.TicketStatus, TKT-001, TKT-002, TKT-006, TKT-012, TKT-013, WSP-002]
violates: []
depends_on: []
changed: [CLI-001, CLI-001/S1, INS-015, INS-015/R6, INS-015/S9, INS-015/S11, INS-020, INS-021, INS-021/R1, INS-021/R2, INS-021/S1, INS-021/S2, INS-021/S3, INV-012, PIP-002, PIP-008, PIP-022, PIP-022/S2, PIP-025, TKT-001, TKT-001/R12, TKT-001/S27, TKT-001/S28, TKT-002, TKT-002/R1, TKT-002/S14, TKT-005, TKT-006, TKT-006/R4, TKT-006/S21, TKT-012, TKT-012/R4, TKT-012/R9, TKT-012/R10, TKT-012/R11, TKT-012/R12, TKT-012/R13, TKT-012/S13, TKT-012/S14, TKT-012/S16, TKT-013, TKT-013/R1, TKT-013/R2, TKT-013/R3, TKT-013/R4, TKT-013/R5, TKT-013/R6, TKT-013/R7, TKT-013/S1, TKT-013/S2, TKT-013/S3, TKT-013/S4, TKT-013/S5, TKT-013/S6, TKT-013/S7, TKT-013/S8, TKT-013/S9, TKT-013/S10, TKT-013/S11, TKT-013/S12, TKT-013/S13, TKT-013/S14, TKT-013/S15, WSP-002, WSP-002/R2, WSP-002/S8, WSP-004, WSP-010, pipeline.NoStageRunning, pipeline.RecordFailed, tickets.BackRefused, tickets.CloseRefused, tickets.CloseResult, tickets.CloseResult.absorbedInto, tickets.CloseResult.resolvedBy, tickets.CloseResult.stashes, tickets.CloseResult.warning, tickets.CommitRefused, tickets.GateBlocker, tickets.GateBlocker.id, tickets.KeptStash, tickets.KeptStash.name, tickets.Ticket, tickets.Ticket.absorbed_into, tickets.Ticket.resolved_by, tickets.TicketClose, tickets.TicketClose.resolvedBy, tickets.TicketClose.supersededBy, tickets.TicketStatus]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-139 proceed?
    default: null
    cites: []
    answer: "One more spec-writer round, then spec review. Owner decision: a close is REFUSED whenever anything holds the ticket's start lock (advance, start, restart, removal), with the existing 'already ... run the close again' style message; it never waits. Only spec worktree remove waits for the start lock, bounded by its existing 15-minute limit (WSP-002/R2), after which it is refused with 'TICKET is busy (start lock held); run spec worktree remove again'. Say this in TKT-013/R6, WSP-002/R2 and TKT-012/R13, and make TKT-013/S7's remove case match. Nothing else."
    raised_by: overseer
---
Field report from running the astro project through spec (notes items 16, 16b). The owner is away; decisions are written here.

1. `ticket close --superseded-by` refuses a ticket whose stage is running, and a stage started by `spec next` counts as running even when no agent ever ran it. Closing one as superseded needed a fake blocked report first. What I want: `ticket close <ID> --superseded-by <ID>` also closes an in-progress ticket. It first stashes the worktree's uncommitted work exactly as the third refusal does (named `spec: <ID> closed`), clears the running stage, then closes. The output names the stash so the work can be recovered. Its worktree and branch are kept (INV-012: closing deletes no work).

2. A ticket whose goal was done by a bypass commit cannot be closed against that ADR or commit; it has to go through no-op stages. What I want: `ticket close <ID> --resolved-by <ADR-ID | commit>` closes a ticket against an existing decision unit or a commit reachable from the base branch. Exactly one of `--superseded-by` and `--resolved-by` is required. The ticket records `resolved_by` the way it records `superseded_by` today, and queue, plan and verify-history treat it as closed.

Must still hold: closing deletes no work; a ticket closed while a subagent is still running is the person's call, and the output warns "a subagent may still be running <role> in <worktree>"; closing a done or merged ticket is refused as today.
