---
id: PROP-258
type: proposal
title: New feature, scenario, invariant and ADR IDs are reserved so parallel writers never pick the same number
status: open
stage: null
touches: [PIP-035, FMT-001, TKT-001]
violates: []
depends_on: []
changed: [CLI-001/S1, FMT-005, INV-001, LNT-001, LNT-002/R1, LNT-002/S2, PIP-035, PIP-035/R1, PIP-035/R6, PIP-035/S8, PIP-052, PIP-052/R1, PIP-052/R2, PIP-052/R3, PIP-052/R4, PIP-052/R5, PIP-052/R6, PIP-052/R7, PIP-052/S1, PIP-052/S2, PIP-052/S3, PIP-052/S4, PIP-052/S5, PIP-052/S6, PIP-052/S7, PIP-052/S8, PIP-052/S9, format.Split, lint.Lint, lint.Lint.files, lint.RuleCode, pipeline.ReservationRefused, pipeline.ReserveId, pipeline.ReserveId.scope]
questions: []
---
(I20, I30): `spec reserve <module>` (a ref on the base) or a provisional `PIP-NEW-<ticket>` assigned at landing, for features, scenarios, INV numbers and ADRs. Today the coordinator renumbers by hand (PIP-039 was taken four times). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
