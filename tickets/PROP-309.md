---
id: PROP-309
type: proposal
title: A spec-writer's edit to a module page is not recorded in changed
status: open
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [PIP-008/R3, PIP-008/S8]
questions: []
---
Found while running spec on the Clustr project (spec fffed1534d20). A spec-writer correctly edited a module page (spec/modules/sessions/_module.md: its summary, Owns and Non-goals) as part of a proposal. Recording the stage then failed with `updating PROP-002 would break its schema: changed[15]: "sessions" is not a valid unit ID`, so the stage can never be recorded. PIP-008/R3 records every unit the stage edits, and a module is a unit, but TKT-001/R6 allows only feature, scenario, rule, contract, invariant, decision and screen IDs in a ticket. Wanted: a done spec-writer stage that edits a module page is recorded; the module's own ID is not added to tickets.Ticket.changed (a module page is prose with no scenarios, tests or mutations), and nothing else about R3 changes. Lean fix preferred over widening the ticket ID schema.
