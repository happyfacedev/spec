---
id: PROP-294
type: proposal
title: Recorded spec-writer scope keeps a deprecated writer out of the gate's way
status: done
stage: null
touches: [PIP-008, TKT-008]
violates: []
depends_on: []
changed: [TKT-008, TKT-008/R5, TKT-008/S6, TKT-008/S14, TKT-008/S20]
questions: []
---
From process review 2026-12-20-2 (GPT 6.3 Astra), section 3 item 1. After PROP-166 (merge d85e6958), recording a spec-writer stage adds only ACTIVE providers to the ticket's changed list (src/cli/report.ts:1327-1331, PIP-008/R7), while scope (src/core/scope.ts:51-56) excludes only REMOVED providers, so the gate (src/core/gate.ts:151-158) still demands a deprecated writer as a scope gap, contrary to TKT-008/R5, and the next stage can be stranded. Give one changed member both an active and a deprecated writer: recording should add the active one only and the gate must report no scope gap afterwards. Use one shared 'active provider' predicate in report and scope while preserving direct work on deprecated units. Can leave spec next stuck (D20).
