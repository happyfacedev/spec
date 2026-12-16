---
id: PROP-210
type: proposal
title: spec next reports a busy start lock held by worktree remove or ticket close as busy, not running
status: done
stage: null
touches: [CLI-009, cli.NextReason.kind, WSP-002, TKT-012]
violates: []
depends_on: []
changed: [CLI-009/R1, CLI-009/S22, PIP-027/S5, TKT-012/R13, TKT-012/S14, WSP-002/R2, WSP-002/S8, cli.NextReason, cli.NextReason.kind, cli.NextReason.tickets]
questions: []
---
From models/FINDINGS.md C2. CLI-009/R1 and PIP-002/R7 say a busy per-ticket start lock gives a "running" wait. But the lock (spec/start/<ID>.lock) is also held by `spec worktree remove` (WSP-002/R2) and `spec ticket close` (TKT-012/R13). With the ticket open and nothing starting, `spec next <ID>` then says "running" although nothing runs, and a Claude Code request is told not to delegate a stage that does not exist.

What I want: when the lock's holder is a `spec worktree remove` or `spec ticket close`, `spec next <ID>` returns waiting with a new reason kind "busy" (cli.NextReason.tickets names the ticket) and the diagnostic "<ID> is busy: spec worktree remove (pid <n>) holds <path>; try again once it ends" (or "spec ticket close"). Remove and close record their command in the lock when they take it. A lock held by a start, restart, advance, merge or by a holder that recorded no command stays "running" exactly as today.

Must still hold: the busy answer exits 1 like any wait, starts nothing, changes no state, and never waits for the lock; start races still answer "running" (CLI-009/S6); remove and close keep their own refusals unchanged.

Test seams: hold the start lock from a test process the way remove and close do, then run `spec next`.
