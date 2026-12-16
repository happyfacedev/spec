---
id: PROP-089
type: proposal
title: spec ticket close retires a started ticket that another one made redundant
status: done
stage: null
touches: [TKT-012]
violates: []
depends_on: []
changed: [CLI-001/S1, INS-015/R4, INS-015/R6, INS-015/S9, INS-015/S11, INV-012, PIP-002, PIP-008, TKT-002/R1, TKT-002/S13, TKT-005, TKT-006, TKT-012, TKT-012/R9, TKT-012/R10, TKT-012/R11, TKT-012/R12, TKT-012/R13, TKT-012/R14, TKT-012/S11, TKT-012/S12, TKT-012/S13, TKT-012/S14, WSP-004, WSP-004/R1, WSP-004/S8, tickets.CloseRefused, tickets.CloseResult, tickets.CloseResult.absorbedInto, tickets.CloseResult.branch, tickets.CloseResult.cleanup, tickets.CloseResult.stashes, tickets.CloseResult.ticket, tickets.CloseResult.tip, tickets.CloseResult.unmerged, tickets.CloseResult.worktree, tickets.CommitRefused, tickets.KeptStash, tickets.KeptStash.commit, tickets.KeptStash.name, tickets.KeptStash.ref, tickets.NotOnBaseBranch, tickets.Ticket, tickets.Ticket.absorbed_into, tickets.TicketClose, tickets.TicketClose.supersededBy, tickets.TicketClose.ticket, tickets.TicketStatus]
questions: []
---
Measured on this repo (SELF-HOSTING P49). PROP-073 (bring CLI-001/S1's usage text up to date) is blocked on a question, and PROP-063 did the same work and merged. `spec ticket combine` folds only never-started open tickets with no worktree, so nothing can retire PROP-073: it stays under 'Needs a person' in `spec plan` forever. Change: `spec ticket close <ID> --superseded-by <ID>` takes a ticket that is open or blocked, but not one with a stage running. It records it as absorbed into the other ticket with its history kept, removes its worktree and branch, and drops its blocked stash, saying what it removed. It commits under the ticket-filing marker the hooks accept.
