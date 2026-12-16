---
id: PROP-091
type: proposal
title: A close of a ticket whose status is quoted passes verify-history
status: done
stage: null
touches: [INS-015, TKT-012]
violates: []
depends_on: []
changed: [INS-015/R6, INS-015/S11, TKT-012/R10, TKT-012/S12]
questions: []
---
Found by PROP-089's reviewer as a follow-up. For a hand-authored `status: "open"` (or single-quoted), patchTicketText writes `status: absorbed` without the quotes, and verify-history's exact-transition check (INS-015/R6) rejects that command-generated close commit even though nothing else changed. Align the writer and the verifier: either the writer keeps the original quoting, or the verifier accepts a quote change on the status scalar alone. Cover a quoted status in INS-015/S11 and TKT-012/S12.
