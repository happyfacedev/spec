---
id: ADR-088
title: "Accept the recorded changed scope and the configurable hand-off limit"
status: accepted
---
## Decision
Accept the edits to the stage-order model's changed-units, report-eligibility and hand-off predicates under PIP-008/R3, PIP-008/R13 and FMT-002/R20. The digests come from `npm run --silent models -- --guard main --intent-only`.

approves: c9dc2f6ec3625265cc4ada9019c275b7cddfa56012ad37ce9900a026cff85e0f
approves: 6a2ddb19dac9bf83c3eb5c8e525dd0b83b8c5d587b613e37f77a6da99d220e04
approves: 3230a5be5e39bd38b961b5b87d478608c6cee99f8507a1fa6f09a82a2b728dfc

## Consequences
- A done spec-writer stage sets tickets.Ticket.changed from the branch's spec diff, so a unit the branch no longer edits drops out and the tester owes no coverage for it (PIP-008/R3, S8). Other roles still add to it.
- The implementer's tests-only hand-off limit comes from format.Config.maxHandoffs in the base config, default 4 (PIP-008/R13, S28); the next hand-off beyond it needs a person.

## Context
- PROP-166: a narrowed spec stage left the tester owing coverage for every unit an earlier round had touched until someone edited the ticket by hand. PROP-157: two hand-offs were too few for normal TDD rounds.

## Alternatives
- Keep accumulating changed units; narrowed scopes keep needing hand edits.
- Keep the hard-coded limit of 2; more tickets stop for a person after routine test fixes.
