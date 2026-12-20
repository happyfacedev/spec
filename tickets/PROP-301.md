---
id: PROP-301
type: proposal
title: One full-suite run can merge several done tickets
status: open
stage: null
touches: [WSP-010, WSP-011, PIP-039]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-3 section 6 item 5. Merge suites are now the largest user of the single test turn (9 suites, 120 min since 10:37Z; 12.4 min each at best). `spec merge A B C` builds one candidate with all named done tickets, runs the full suite once, and lands them in order; on failure it falls back to merging one at a time (or bisects). Must hold: each ticket's own merge commit and history evidence (INS-016), the merge-order model, D14 CI rules. Expected: about 45 min of turn for three merge trains instead of 100-150 for eight single merges.
