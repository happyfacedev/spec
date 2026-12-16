---
id: PROP-099
type: proposal
title: "Light-lane wording follow-ups: stats minimum contract, brief recovery paths, first-stage lane sampling"
status: done
stage: null
touches: [PIP-020, PIP-012, PIP-021]
violates: []
depends_on: []
changed: [PIP-012/S30, PIP-021/R2, PIP-021/S8, pipeline.TicketStats, pipeline.TicketStats.minimum]
questions: []
---
Follow-ups from PROP-092's spec review and review (approved). (1) pipeline.TicketStats.minimum's description in spec/modules/pipeline/contracts.md still documents only the old 5/3/2 and legacy 4 calculation; add minimum 3 while a proposal is in a light lane and 5 once it has left it (PIP-020/R2, S7 already say so). (2) The light-lane brief rule (PIP-012/S30, src/core/brief.ts) says the implementer never runs and that asking for lane full runs every stage; unmarked reviewer findings can run an implementer while still light (PIP-021/S7), and widening resumes from the recorded role (PIP-021/R3). Qualify the spec wording and the brief text and its exact-text tests. (3) PIP-021/R2 and S8: say plainly that an edit to the ticket's lane before the first stage is recorded is the lane that first record keeps (the build already does this and tests/cli/ticket-lanes.test.ts covers it).
