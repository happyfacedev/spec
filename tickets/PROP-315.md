---
id: PROP-315
type: proposal
title: Let ticket new set a lane and suggest docs for documented work
status: open
stage: null
touches: [TKT-005, PIP-044]
violates: []
depends_on: []
changed: [INV-013, TKT-005, TKT-005/R2, TKT-005/R5, TKT-005/R6, TKT-005/S13, TKT-005/S24, TKT-005/S32, TKT-005/S33, tickets.NewTicket.lane, tickets.Ticket.lane, tickets.TicketNewResult.lane]
questions: []
---
`spec ticket new` rejects `lane` in its JSON input at `src/core/ticket-new.ts:12`, even though the ticket format already supports a docs lane. Accept the existing lane values subject to the same ticket-type constraints as the ticket format. Show the selected lane in the dry run and preserve it in the filed ticket. Omitted lane keeps its current default.

Suggest `docs` when the available evidence says every changed scenario documents existing behaviour. When the evidence only becomes available after filing, surface the suggestion when that evidence is available. The suggestion leaves the lane choice explicit and the existing docs-lane proof and coverage checks apply.

Clustr's process review reported the need during spec-only work. Archived PROP-260 also mentioned a creation-time lane field, alongside a task tests lane. This ticket covers the creation field for lanes that already exist and the docs suggestion.
