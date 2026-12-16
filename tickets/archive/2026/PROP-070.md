---
id: PROP-070
type: proposal
title: Every commit the pipeline makes on a ticket branch carries Spec-Ticket, so verify-history accepts a merged ticket
status: done
stage: null
touches: [PIP-008, PIP-002, INS-016]
violates: []
depends_on: []
changed: [INS-016, INS-016/R12, INS-016/S9, PIP-002, PIP-002/R6, PIP-002/S23, PIP-008, PIP-008/R1, PIP-008/S1, PIP-008/S4, PIP-008/S5, WSP-004, WSP-004/R2, WSP-004/S6]
questions: []
---
Found landing PROP-061, the first ticket merged through `spec next` / `ticket advance` / `spec merge` with S3 enforcement on main (a C1 pair: S3 x the pipeline's own commits). After `spec merge PROP-061`, `spec verify-history` reports its stage commits as offenders: "invalid side commit: side commit must carry exactly Spec-Ticket: PROP-061 and cite the same ticket PROP-061" (6e151c6 implementer, 0201786 reviewer). `ticket advance` commits the stage with `plan.commitMessage` and no trailer (src/cli/report.ts, src/core/advance.ts), and neither do the stage-start sync merge ("<ID>: sync with <base>", src/cli/tickets.ts) nor the ticket store's own commits on the ticket branch (`ticket answer`, a blocked stage's record). S3's tests built side commits with the trailer by hand, so no test merged a real pipeline ticket and verified history. Every commit spec makes on a ticket branch must carry exactly `Spec-Ticket: <ID>`; a test runs a ticket through start, advance (done and blocked), answer and a sync, merges it with `spec merge`, and checks that `spec verify-history` is clean. Also look at why only two of PROP-061's eight trailer-less side commits were flagged: the check should treat every governed side commit the same.
