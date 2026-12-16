---
id: PROP-083
type: proposal
title: A spec round that only answers review findings gets a spec review of those units alone
status: done
stage: null
touches: [PIP-001, PIP-012]
violates: []
depends_on: [PROP-076]
changed: [INV-009, PIP-012, PIP-012/R11, PIP-012/R15, PIP-012/S28, PIP-012/S29]
questions:
  - id: Q1
    kind: blocker
    text: "PIP-012/S29 is listed under the spec-writer's documents (the build before this ticket always gave the full delta), but the implementer's narrowing code now breaks S29 for hand-edited approve history, which the reviewer's C4 finding asks tests for. The two new S29 tests must fail until the code is fixed, which the documents exemption forbids. The spec-writer should list documents again without PIP-012/S29. Its changes are kept in git stash \"PROP-083 tester: blocked\"; the next tester stage gets them back."
    default: null
    cites: [PIP-012/S29]
    answer: "Yes: the spec-writer lists documents again without PIP-012/S29; no spec text changes."
    raised_by: tester
---
Measured on this repo (SELF-HOSTING P43). After the spec-review stage landed, a code-review finding marked `spec` sends a ticket through spec-writer, a full spec review, tester, implementer and reviewer, even when the spec fix is one line. PROP-060: a one-line TKT-001/S18 text fix. PROP-078: a one-line INS-014/S6 hint. Each cost a full spec-review stage whose brief carried the ticket's whole spec delta, roughly 100-260 KB. Change: when a spec-writer round follows review findings, and the units it changes are exactly those findings' cited units (or units in their features), the spec review that follows gets a brief with only those findings and the diff of that round. Its prompt says to judge only that change. A round that changes other units gets the full spec review as today. If the round changes no scenario a test covers, the tester stage after it may report done with no new tests.
