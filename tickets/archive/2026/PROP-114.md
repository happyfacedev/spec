---
id: PROP-114
type: proposal
title: Every recorded stage carries the model that ran it, and spec stats shows time and cost per role
status: done
stage: null
touches: [PIP-008, CLI-007, PIP-020]
violates: []
depends_on: []
changed: [CLI-001/S1, CLI-007/R17, CLI-007/S18, CLI-007/S19, CLI-007/S20, INV-017, PIP-008/R8, PIP-008/S18, PIP-008/S20, PIP-020/R7, PIP-020/R8, PIP-020/R9, PIP-020/S1, PIP-020/S2, PIP-020/S3, PIP-020/S4, PIP-020/S6, PIP-020/S8, PIP-020/S9, PIP-020/S10, PIP-025, PIP-025/R1, PIP-025/R2, PIP-025/R3, PIP-025/S1, PIP-025/S2, PIP-025/S3, PIP-025/S4, PIP-025/S5, PIP-025/S6, PIP-025/S7, PIP-026, PIP-026/R1, PIP-026/R2, PIP-026/S1, PIP-026/S2, PIP-026/S3, PIP-026/S4, TKT-010/S7, pipeline.AdvanceTicket, pipeline.AdvanceTicket.transcript, pipeline.RecordFailed, pipeline.RoleStats, pipeline.RoleStats.cost_usd, pipeline.RoleStats.costed, pipeline.RoleStats.duration_s, pipeline.RoleStats.median_s, pipeline.RoleStats.role, pipeline.RoleStats.stages, pipeline.RoleStats.timed, pipeline.StageRecord, pipeline.StageRecord.cost_usd, pipeline.StageRecord.duration_s, pipeline.StageRecord.model, pipeline.Stats, pipeline.StatsResult, pipeline.StatsResult.roles, pipeline.TicketStats, pipeline.TicketStats.duration_s, pipeline.TicketStats.timed]
questions:
  - id: Q1
    kind: preference
    text: "A stage that spec next prepared with no model (none configured for the role): what is recorded?"
    default: No model, as today
    cites: [CLI-007]
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: syncing ticket/PROP-114 with main conflicts in spec/core/invariants.md; a person must merge
    default: null
    cites: []
    answer: "Merged by hand on the ticket branch (1d804b8, PROP-114: sync with main): spec/core/invariants.md keeps main's INV-016 and this ticket's INV-017, each as written; nothing else conflicted."
    raised_by: spec-review
  - id: Q3
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-114 proceed?
    default: null
    cites: []
    answer: "One more spec round: fix the one step the spec review named (PIP-025/S4's refused-commit step) so a tester can build it; everything else in the spec stays as approved."
    raised_by: overseer
---
Review of 2026-11-10. None of the 114 tickets has a model or a cost_usd in any history record, though pipeline.StageRecord has both and ticket advance takes --transcript. The session-driven flow never passes a transcript, and a harness such as Astro has none to pass. So the project cannot say what a ticket costs or which model ran a stage, and the claim in docs/SELF-HOSTING.md that a cheaper model is the biggest cost lever cannot be checked. Durations are recorded: 146.5 agent-hours over 93 tickets, 77% of it in tester and implementer stages. What I want: spec next already chooses the model for the stage it prepares; remember it with the stage, and have ticket advance record it as pipeline.StageRecord.model without a transcript (a transcript's model wins when one is given). spec stats adds, per role, the number of stages, the total and median duration, and the total cost where records hold one, and per ticket its total duration. Nothing is estimated: a stage with no recorded cost has none.
