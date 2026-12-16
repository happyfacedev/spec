---
id: PROP-162
type: proposal
title: History verification refuses a ticket-only commit that marks a ticket absorbed without an exact close
status: absorbed
absorbed_into: PROP-139
stage: null
touches: [INS-016, INS-015, TKT-012]
violates: []
depends_on: []
changed: []
questions: []
---
Found by PROP-139's code review (2026-12-04). On main, verify-history accepts any single-parent commit with a Spec-Ticket trailer that changes only tickets/<ID>.md, whatever that file now says (src/cli/enforcement.ts around 1441-1466). Such a commit can mark a ticket `status: absorbed` with `absorbed_into` (and, after PROP-139, `resolved_by`) without the exact close transition that `spec ticket close` makes, so a forged or hand-edited closure passes history verification. The owner is away; decisions are written here.

What I want: verify-history refuses a ticket-only Spec-Ticket commit whose change turns a ticket's status into absorbed (or adds or changes absorbed_into or resolved_by) unless the commit is exactly the close transition spec makes (the same exact one-file shape and trailer `spec ticket close` produces), naming the commit and the ticket. Every other ticket-only Spec-Ticket commit is accepted as today.

Must still hold: genuine closes made by `spec ticket close` and `spec ticket combine` pass; existing history on main that was made by the CLI passes (add a scenario that the repository's own history still verifies).
