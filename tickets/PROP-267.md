---
id: PROP-267
type: proposal
title: spec land merges a branch with its bypass record, closes its ticket and verifies history
status: open
stage: null
touches: [WSP-006, INS-015, INS-023]
violates: []
depends_on: []
changed: [INS-015, INS-015/R2, INS-015/R9, INS-015/R13, INS-015/S14, INS-015/S18, INS-016/R1, INS-016/R5, INS-016/S1, INS-016/S5, INS-021/R1, INS-021/S1, INV-002, INV-012, PIP-009/R3, PIP-009/R4, PIP-009/S15, TKT-013/R1, TKT-013/R7, TKT-013/S4, WSP-011/R1, WSP-011/R2, WSP-011/R8, WSP-011/S1, WSP-011/S23, WSP-012, WSP-012/R1, WSP-012/R2, WSP-012/R3, WSP-012/R4, WSP-012/S1, WSP-012/S2, WSP-012/S3, WSP-012/S4, WSP-012/S5, WSP-012/S6, workspace.Land]
questions: []
---
(I1, I33, I35, I36, I52): the supported landing. It merges with the bypass record inside the merge commit, closes the ticket, runs `verify-history`, takes the gate through the test turn (`spec test`), and lands several branches as one combined candidate with one full run. It cuts a batch branch only after its ticket exists. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
