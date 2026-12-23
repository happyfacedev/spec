---
id: PROP-322
type: proposal
title: Naming a screen, or a unit the spec stage left alone, holds nobody back
status: done
stage: null
touches: [TKT-011/R2, PIP-031/R1]
violates: []
depends_on: []
changed: [CLI-009/S2, PIP-027/S1, PIP-027/S2, PIP-027/S3, PIP-027/S7, PIP-027/S8, PIP-027/S12, PIP-027/S14, PIP-027/S15, PIP-027/S17, PIP-027/S19, PIP-031/R1, PIP-031/S24, PIP-031/S25, TKT-011/R2, TKT-011/S10, TKT-011/S11, TKT-011/S17, TKT-011/S27]
questions: []
---
Alex approved this on 2026-12-23, from a review of how Clustr's queue serializes. One ticket in review (PROP-068) held back 11 others with "both name UI-001", and its branch never edited UI-001.

Wanted:

1. A screen (`UI-`) conflicts only when both tickets have actually edited it on their branches. Naming a screen in `touches`, on one side or both, holds nobody back, and neither does one ticket naming a screen that another has edited.
2. Once a proposal's spec stage is recorded and its committed spec diff is readable, its direct-overlap scope is what that diff changed. Units it declared up front in `touches` but did not edit stop counting, for every kind of unit (contract, member, invariant, decision, screen, feature). Today PIP-031/R1 says a readable diff "does not erase any declared work"; that is the sentence to reverse.

Unchanged: before the spec stage is recorded, declared contracts, invariants and decisions still hold; bugs and tasks keep their declared work; an unreadable diff keeps the conservative whole-unit fallback (INV-022); two branches that both edited one unit still conflict; explicit dependencies and shared code or test paths are untouched.

Code: `src/core/plan.ts`, `directFootprint` and `specConflict`. It should be a few lines. Keep the spec delta equally small: amend the rules and existing scenarios that say otherwise, and add a scenario only for what none shows. Merge order (PIP-027) already compares actual edits only and does not change here.
