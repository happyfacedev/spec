---
id: PROP-262
type: proposal
title: Agents run scoped tests through spec test, which takes the test turn, honours testLoad and accepts several IDs
status: absorbed
resolved_by: ADR-085
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
(I37, I41): agents run `spec test <id…>`, which takes the slot and honours `testLoad`, and accepts several IDs or refuses extra ones clearly. Load hit 12.4 on 12 cores with only scoped runs. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
