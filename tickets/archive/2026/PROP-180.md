---
id: PROP-180
type: proposal
title: "Ticket bookkeeping dead ends get a way out: absorbers close, violates-less bugs refused at filing, bug spec findings"
status: done
stage: null
touches: [TKT-001, TKT-005, PIP-001]
violates: []
depends_on: []
changed: [INV-003, PIP-001, PIP-001/R5, PIP-001/S13, PIP-001/S15, PIP-001/S16, PIP-004, PIP-004/R13, PIP-004/S29, PIP-004/S30, PIP-029, PIP-029/S12, TKT-001, TKT-001/R12, TKT-001/S28, TKT-005, TKT-005/R4, TKT-005/R6, TKT-005/S8, TKT-005/S12, TKT-005/S28, TKT-005/S29, TKT-007, TKT-007/R5, TKT-007/S10, TKT-012, TKT-012/R1, TKT-012/R4, TKT-012/R9, TKT-012/R10, TKT-012/R12, TKT-012/S6, TKT-012/S7, TKT-012/S13, TKT-012/S17, TKT-012/S18, TKT-012/S19, TKT-013, TKT-013/R5, TKT-013/S8, pipeline.ReviewFinding, pipeline.ReviewFinding.spec, tickets.CloseResult, tickets.CloseResult.hadAbsorbedTickets, tickets.InvalidTicket, tickets.Ticket, tickets.Ticket.absorbed_into]
questions: []
---
Field findings from running spec on itself, 2026-12-05 and 2026-12-06. The owner is away; decisions are written here.

1. `spec ticket close <ID> --superseded-by/--resolved-by` refuses a ticket that absorbed another (BUG-007 absorbed BUG-006). The absorber then holds merge order over later tickets and the only escape was advancing its tester stage as blocked. What I want: an absorber can be closed like any other ticket; the absorbed ticket's record points at the closing ticket's replacement (or stays closed as it is).
2. `spec ticket new` accepts a bug with no `violates` scenario, but the gate then blocks it forever, and editing the ticket file on main is refused as governed, so the only fix is to refile. What I want: `ticket new` refuses a bug with empty `violates` with the same message the gate would give, before writing anything.
3. A reviewer finding marked spec: true on a bug routes to the tester (PIP-001/R5), but no bug stage may change spec (PIP-005/R2), so the loop cannot converge. What I want: check-report refuses a reviewer report on a bug (or task) that marks a finding spec: true, with the fix 'a bug cannot change spec: mark it a follow-up and file a proposal'. The reviewer prompt says the same.

Must still hold: closing a ticket with a live stage is still refused; a proposal's spec: true routing is unchanged.
