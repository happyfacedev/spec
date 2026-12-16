---
id: PROP-035
type: proposal
title: ticket new saves a title of 81 to 120 characters
status: done
stage: null
touches: [TKT-005]
violates: []
depends_on: []
changed: [TKT-005/R7, TKT-005/S1, TKT-005/S2, TKT-005/S3, TKT-005/S4, TKT-005/S5, TKT-005/S6, TKT-005/S7, TKT-005/S8, TKT-005/S9, TKT-005/S10, TKT-005/S11, TKT-005/S12, TKT-005/S13, TKT-005/S14, TKT-005/S15, TKT-005/S16, TKT-005/S17, TKT-005/S18, TKT-005/S19, TKT-005/S20]
questions: []
---
Bug found while filing the self-hosting tickets (I18). tickets.NewTicket.title allows 1 to 120 characters, and TKT-005/R6 refuses only titles over 120. But spec ticket new folds any title over 80 characters onto a second line (the YAML writer's default line width), which is invalid YAML, so it refuses the ticket with "invalid YAML: Implicit keys need to be on a single line". A title of 81 to 120 characters must be saved on one line and the ticket created. No scenario covers it yet, so this is a proposal, not a bug.
