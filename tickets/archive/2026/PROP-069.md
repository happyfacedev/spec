---
id: PROP-069
type: proposal
title: ticket combine rewrites a moved question's cite of its own ticket to the ticket it moves into
status: done
stage: null
touches: [TKT-012]
violates: []
depends_on: [PROP-061]
changed: [TKT-012/R7, TKT-012/S8]
questions: []
---
Follow-up from PROP-061's review (a C1 pair: PROP-061 lets a ticket's question cite only its own ticket, TKT-001/R6; PROP-038 moves open questions from FROM into INTO, TKT-012/R2). A never-started ticket whose open question cites its own ID (hand-written) cannot be combined: src/core/ticket-combine.ts copies the question into INTO with the cite unchanged, and the schema then rejects it as a foreign-ticket citation. When a question moves, a cite of its FROM's ID becomes INTO's ID; test it through `spec ticket combine` and a reparse of INTO.
