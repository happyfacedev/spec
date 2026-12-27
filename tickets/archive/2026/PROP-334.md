---
id: PROP-334
type: proposal
title: Overlap holds a stage only for a done, unmerged ticket
status: done
stage: null
touches: [PIP-002]
violates: []
depends_on: []
changed: [ADR-045, ADR-081, ADR-091, CLI-007/S3, CLI-007/S7, CLI-009/R1, CLI-009/S2, INS-020/S27, INV-017, PIP-002, PIP-002/R2, PIP-002/R9, PIP-002/S15, PIP-002/S23, PIP-002/S32, PIP-002/S33, PIP-020, PIP-027, PIP-027/S1, PIP-027/S2, PIP-027/S3, PIP-027/S7, PIP-027/S8, PIP-027/S12, PIP-027/S14, PIP-027/S17, PIP-027/S19, PIP-027/S23, PIP-027/S29, PIP-027/S30, PIP-031, PIP-031/S2, PIP-031/S5, PIP-031/S6, PIP-031/S7, PIP-031/S11, PIP-031/S12, PIP-031/S13, PIP-031/S14, PIP-031/S15, PIP-031/S17, PIP-031/S24, PIP-031/S25, PIP-035/S5, PIP-045, PIP-045/R1, PIP-045/S1, PIP-045/S2, PIP-045/S3, PIP-045/S4, PIP-045/S5, PIP-045/S6, PIP-045/S7, PIP-046/S17, PIP-052/S8, PIP-060/S24, PIP-064, PIP-064/R1, PIP-064/R2, PIP-064/R3, PIP-064/R4, PIP-064/S5, PIP-064/S6, PIP-064/S7, PIP-064/S8, TKT-011, TKT-011/R3, TKT-011/R5, TKT-011/R7, TKT-011/R8, TKT-011/S6, TKT-011/S8, TKT-011/S10, TKT-011/S19, TKT-011/S20, TKT-011/S21, TKT-011/S22, TKT-011/S23, TKT-011/S27, TKT-011/S28, cli.Next.notes, cli.NextSummary.notes, pipeline.StageRecord.waits, pipeline.Stats, pipeline.StatsResult.waits, pipeline.WaitStats, pipeline.WaitStats.duration_s, pipeline.WaitStats.reason, pipeline.WaitStats.stages, tickets.PlanEntry.notes]
questions:
  - id: Q1
    kind: blocker
    text: 'Does the owner approve three model changes this ticket needs? Digests: aadb719e442504894868b83053185001c6460549ad2fcb05bdc096f706655cb2 (inv_noTwoWriters now holds only for the variants before PROP-334); d68b02ed741660a680b77b3bd84a3bf384cb700bcf2241f57d74a751dffff930 (the unreadable running branch witness is replaced by one for a done branch); e13b2c85d1eb12be530c511722fef3a160314a960338d56919f41b1e2d4f7f35 (the start crash witness now shows that no other start is refused). The intent guard fails until an accepted ADR lists them. ADR-091 is reserved for it. Its changes are kept in git stash "PROP-334 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [PIP-002/R2, PIP-027/S8, PIP-045/S1]
    answer: "Approved by Alex (26 Dec): accept all three model changes (digests aadb719e…, d68b02ed…, e13b2c85…). Add ADR-091 and the models/approvals.json entries. Keep the defaults: a done ticket holds only follow-up stages of earlier starters; only refused starts are timed."
    raised_by: spec-writer
---
From a Fable 5.2 process review of Clustr's last two days on spec (126 tickets), accepted by Alex on 25 Dec: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/process-review-fable.md (section cited). Section 1a. A file-changing stage waits on an overlap only for a conflicting ticket that is done and unmerged ('merge <ID> first'). A conflicting ticket that is running or idle no longer refuses the start; spec plan and spec next print a note 'will merge with <ID>: both change <unit>' so the orchestrator can still choose to hold. PIP-027/R1's merge order stays. A clash shows up at the next sync and goes to the merge stage (PIP-060). Also record each refused or noted wait with its reason so spec stats can report waiting time per reason (section 'One gap worth closing'). Touches PIP-002/R2, TKT-011/R5 and R8, CLI-009. Depends on the unit-by-unit sync merge ticket filed alongside.
