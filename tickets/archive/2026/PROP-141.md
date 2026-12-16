---
id: PROP-141
type: proposal
title: A spec-review or reviewer stage starts while its ticket waits on an overlap with a running ticket
status: done
stage: null
touches: [PIP-002, TKT-011]
violates: []
depends_on: []
changed: [CLI-007, CLI-007/R5, CLI-007/S5, CLI-009, CLI-009/R1, CLI-009/S2, CLI-009/S6, INS-020/S6, INV-017, PIP-001, PIP-002, PIP-002/R2, PIP-002/R4, PIP-002/R5, PIP-002/R6, PIP-002/R7, PIP-002/S18, PIP-002/S22, PIP-002/S23, PIP-002/S26, PIP-002/S32, PIP-021, PIP-027, PIP-027/R1, PIP-027/S1, PIP-027/S2, PIP-027/S3, PIP-027/S4, PIP-027/S5, PIP-027/S6, PIP-027/S7, PIP-027/S8, PIP-027/S9, PIP-027/S10, PIP-027/S11, PIP-027/S12, PIP-027/S13, PIP-027/S14, PIP-027/S15, PIP-027/S16, PIP-027/S17, TKT-011, TKT-011/R1, TKT-011/R2, TKT-011/R3, TKT-011/R5, TKT-011/R7, TKT-011/R8, TKT-011/S2, TKT-011/S10, TKT-011/S11, TKT-011/S17, TKT-011/S19, TKT-011/S21, TKT-011/S23, TKT-011/S27, TKT-011/S28, TKT-012, TKT-013/S9, WSP-007, WSP-007/R5, WSP-007/S28, WSP-009, cli.NextReason, pipeline.StageRefused, tickets.Plan, tickets.Plan.tickets, tickets.PlanEntry, tickets.PlanEntry.wave, tickets.PlanResult, tickets.PlanResult.later]
questions: []
---
Field report from running the astro project through spec (notes items 11, 27). The owner is away; decisions are written here.

A ticket that edits an invariant serializes against every ticket touching any feature that cites it. A one-pointer invariant edit blocked another ticket's reviewer stage, and that ticket's follow-ups, until it fully merged. It cost several hours in one day. The spec-review and reviewer stages change no file, so they cannot conflict with another ticket's edits.

What I want: the overlap wait (PIP-002/R2) applies only to stages that may change files (spec-writer, tester, implementer) and to merge order. A spec-review or reviewer stage starts even while a conflicting ticket is running, and `spec plan` and `spec next` (wave mode) list such a stage as startable. Merge order is unchanged: a ticket that would have waited on another still merges after it (or `spec merge` refuses it with "merge <other> first", as today if that exists, otherwise add that rule). If, after a read-only stage, the next stage changes files and still conflicts, that next stage waits as today.

Must still hold: no two file-changing stages of conflicting tickets run at once; dependencies (`depends_on`) still hold for every stage, read-only ones included; a reviewer still reviews the ticket branch as it is, and the branch is still synced with the base before each stage starts. PIP-002 is at 240 of 250 lines and TKT-011 at 250: put new scenarios in a new feature.
