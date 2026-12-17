---
id: PROP-258
type: proposal
title: New feature, scenario, invariant and ADR IDs are reserved so parallel writers never pick the same number
status: open
stage: null
touches: [PIP-035, FMT-001, TKT-001]
violates: []
depends_on: []
changed: []
questions: []
---
(I20, I30): `spec reserve <module>` (a ref on the base) or a provisional `PIP-NEW-<ticket>` assigned at landing, for features, scenarios, INV numbers and ADRs. Today the coordinator renumbers by hand (PIP-039 was taken four times). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
