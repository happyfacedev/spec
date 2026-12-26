---
id: PROP-301
type: proposal
title: One full-suite run can merge several done tickets
status: open
stage: null
touches: [WSP-010, WSP-011, PIP-039]
violates: []
depends_on: []
changed: [ADR-081, INV-002, WSP-006, WSP-006/R3, WSP-006/S10, WSP-013, WSP-013/R1, WSP-013/R2, WSP-013/R3, WSP-013/R4, WSP-013/R5, WSP-013/S1, WSP-013/S2, WSP-013/S3, WSP-013/S4, WSP-013/S5, WSP-013/S6, WSP-013/S7, WSP-013/S17, WSP-013/S18, WSP-013/S19, WSP-013/S20, WSP-013/S21, WSP-013/S22, WSP-013/S23, WSP-013/S24, WSP-013/S25, WSP-013/S26, WSP-013/S27, WSP-013/S28, WSP-013/S29, workspace.Merge, workspace.MergeResult.commit]
questions: []
---
From process review 2026-12-20-3 section 6 item 5. Merge suites are now the largest user of the single test turn (9 suites, 120 min since 10:37Z; 12.4 min each at best). `spec merge A B C` builds one candidate with all named done tickets, runs the full suite once, and lands them in order; on failure it falls back to merging one at a time (or bisects). Must hold: each ticket's own merge commit and history evidence (INS-016), the merge-order model, D14 CI rules. Expected: about 45 min of turn for three merge trains instead of 100-150 for eight single merges.
