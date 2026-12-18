---
id: PROP-258
type: proposal
title: New feature, scenario, invariant and ADR IDs are reserved so parallel writers never pick the same number
status: open
stage: null
touches: [PIP-035, FMT-001, TKT-001]
violates: []
depends_on: []
changed: [CLI-001/S1, FMT-005, GRF-005/S18, INV-001, LNT-001, LNT-002/R1, LNT-002/S2, PIP-035, PIP-035/R1, PIP-035/R6, PIP-035/S8, PIP-052, PIP-052/R1, PIP-052/R2, PIP-052/R3, PIP-052/R4, PIP-052/R5, PIP-052/R6, PIP-052/R7, PIP-052/S1, PIP-052/S2, PIP-052/S3, PIP-052/S4, PIP-052/S5, PIP-052/S6, PIP-052/S7, PIP-052/S8, PIP-052/S9, format.Split, lint.Lint, lint.Lint.files, lint.RuleCode, pipeline.ReservationRefused, pipeline.ReserveId, pipeline.ReserveId.scope]
questions:
  - id: Q1
    kind: blocker
    text: "PIP-052/S4 reaches tests/cli/reserve.test.ts:181, where setState rewrites the closing branch ticket with its original bytes and git commit exits 1. The legacy close committed only on the base, so the closing branch already has the requested state. Skip the redundant state commit for the closing branch so the test reaches its final lint assertion. Its changes are kept in git stash \"PROP-258 implementer: blocked\"; the next implementer stage gets them back. Not handed to the tester: on a proposal the tests are the tester's and the implementer changes code only; revert fixtures/chat-mini/spec/roles/spec-writer.md, fixtures/dart-mini/spec/roles/spec-writer.md, or report a blocker that cites the scenario whose test is wrong"
    default: null
    cites: [PIP-052/S4]
    answer: "Tester owns this: (1) S4 fixture at tests/cli/reserve.test.ts:181 — setState rewrites the closing branch ticket with identical bytes, so git commit exits 1; make the fixture skip the state commit when nothing changed (or use --allow-empty) so the test exercises reservation, not the fixture. (2) Fixtures are tester-owned: update fixtures/chat-mini/spec/roles/spec-writer.md and fixtures/dart-mini/spec/roles/spec-writer.md to mirror the shipped roles/spec-writer.md ID line (run 'spec reserve <scope>' for each new feature/scenario/invariant/decision ID; next free number for other numbered additions), if any test compares them to the template. The implementer then restores its stash (src/ and roles/ only, fixture edits already dropped) and re-runs its scenario tests."
    raised_by: implementer
---
(I20, I30): `spec reserve <module>` (a ref on the base) or a provisional `PIP-NEW-<ticket>` assigned at landing, for features, scenarios, INV numbers and ADRs. Today the coordinator renumbers by hand (PIP-039 was taken four times). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
