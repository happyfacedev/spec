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
questions:
  - id: Q1
    kind: blocker
    text: 'PIP-052/S2 (tests/cli/reserve.test.ts, concurrent reserve) fails in this environment on main as well as on the ticket branch; reserve does not use src/cli/spec-delta.ts. The PROP-309 code change is done and PIP-008/S8 passes; the full-suite check cannot pass until PIP-052/S2 is fixed or confirmed environmental. Its changes are kept in git stash "PROP-309 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-052/S2, PIP-008/S8]
    answer: "Resolved: PIP-052/S2 was a macOS-only fixture bug (temp folder /var vs /private/var), fixed by TASK-029, merged on main. Rerun the full-suite check."
    raised_by: implementer
---
Found while running spec on the Clustr project (spec fffed1534d20). A spec-writer correctly edited a module page (spec/modules/sessions/_module.md: its summary, Owns and Non-goals) as part of a proposal. Recording the stage then failed with `updating PROP-002 would break its schema: changed[15]: "sessions" is not a valid unit ID`, so the stage can never be recorded. PIP-008/R3 records every unit the stage edits, and a module is a unit, but TKT-001/R6 allows only feature, scenario, rule, contract, invariant, decision and screen IDs in a ticket. Wanted: a done spec-writer stage that edits a module page is recorded; the module's own ID is not added to tickets.Ticket.changed (a module page is prose with no scenarios, tests or mutations), and nothing else about R3 changes. Lean fix preferred over widening the ticket ID schema.
