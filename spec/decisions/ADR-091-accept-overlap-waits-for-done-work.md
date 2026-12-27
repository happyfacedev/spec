---
id: ADR-091
title: "Accept that overlap waits only for done, unmerged work"
status: accepted
---
## Decision
Accept three changes to the workspace models for PIP-002/R2 and PIP-002/R9. A running or idle conflicting ticket no longer holds a file-changing start. The owner approved them on 2026-12-26 (PROP-334/Q1). The digests come from `npm run --silent models -- --guard main --intent-only`.

approves: aadb719e442504894868b83053185001c6460549ad2fcb05bdc096f706655cb2  inv_noTwoWriters now holds only for the variants before PROP-334: two conflicting tickets may write at once, each in its own worktree
approves: d68b02ed741660a680b77b3bd84a3bf384cb700bcf2241f57d74a751dffff930  the unreadable-running-branch witness removed: one for a done branch replaces it (PIP-045/S1)
approves: e13b2c85d1eb12be530c511722fef3a160314a960338d56919f41b1e2d4f7f35  the start-crash witness that refused the operation removed: its replacement shows that no other start is refused (PIP-027/S8)

## Consequences
- A file-changing start waits on an overlap only when it follows a recorded stage and the conflicting ticket started later, is done and is not merged. Other conflicting pairs get a note (PIP-002/R2, PIP-002/R9).
- Edits that clash show at the later ticket's next sync, which goes to the merge stage (PIP-060/R1). The merge order is unchanged (PIP-027/R1).
- Missing start or path evidence refuses a start only when a done ticket could hold it (PIP-027/S8, PIP-045/R1).
- Only refused starts are timed. A start with a note counts with 0 seconds (PIP-064/R1, PIP-064/R2).

## Context
- A process review of 126 tickets proposed ending waits for running and idle tickets. The old invariant and two witnesses required those waits.

## Alternatives
- Keep holding a start for running work. Tickets then wait even when their branches would merge cleanly.
- Hold every file-changing stage for a done, unmerged ticket, whatever the start order. This adds waits the merge order does not need.
