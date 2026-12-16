---
id: PROP-038
type: proposal
title: spec ticket combine folds tickets into one; an absorbed ticket keeps its file and ID
status: done
stage: null
touches: [TKT-001, TKT-005, TKT-011]
violates: []
depends_on: []
changed: [CLI-001/S1, PIP-002, PIP-008, TKT-001/R12, TKT-001/S27, TKT-001/S28, TKT-002/R1, TKT-002/R2, TKT-002/S2, TKT-002/S13, TKT-005/R1, TKT-005/S27, TKT-006, TKT-007/R4, TKT-007/S9, TKT-007/S10, TKT-010/R6, TKT-010/S12, TKT-011/R1, TKT-011/S24, TKT-012, TKT-012/R1, TKT-012/R2, TKT-012/R3, TKT-012/R4, TKT-012/R5, TKT-012/R6, TKT-012/S1, TKT-012/S2, TKT-012/S3, TKT-012/S4, TKT-012/S5, TKT-012/S6, TKT-012/S7, WSP-004, WSP-005, tickets.AbsorbedTicket, tickets.AbsorbedTicket.added, tickets.AbsorbedTicket.id, tickets.AbsorbedTicket.questions, tickets.BlockerKind, tickets.CombineRefused, tickets.CombineResult, tickets.CombineResult.absorbed, tickets.CombineResult.gate, tickets.CombineResult.ticket, tickets.CommitRefused, tickets.MovedQuestion, tickets.MovedQuestion.from, tickets.MovedQuestion.to, tickets.NotOnBaseBranch, tickets.Ticket, tickets.Ticket.absorbed_into, tickets.TicketCombine, tickets.TicketCombine.from, tickets.TicketCombine.into, tickets.TicketStatus]
questions:
  - id: Q1
    kind: preference
    text: May a ticket be combined after a stage of it or of the ticket it goes into is recorded?
    default: "no: combine is refused once any of the tickets has a history entry"
    cites: []
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: "TKT-012/S3 test makes main checked out nowhere (git checkout -b elsewhere in the only tree) and expects stderr to start 'file tickets from main: run spec ticket combine in ', but tickets.NotOnBaseBranch says 'check out main first' when no tree has the base branch; the scenario and the contract disagree"
    default: null
    cites: [TKT-012/S3, TKT-012/R5, tickets.NotOnBaseBranch]
    answer: "The scenario is wrong: S3 will say the other branch case has main checked out in another tree, which is what that message is for."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: 'TKT-011/S24 test expects PROP-201 in tickets.PlanResult.now for the whole `spec plan` on chat-mini, but PROP-201 reaches PRV-001, PRV-002 and CNV-002 through providers.ProviderId and waits in wave 2 for BUG-301 and TASK-101..103 whether or not PROP-202 is absorbed; only `spec plan PROP-202 PROP-201` puts it in now. Its changes are kept in git stash "PROP-038 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [TKT-011/S24, TKT-011/R1, TKT-011/S1]
    answer: "The scenario is wrong: S24 will expect PROP-201 in now only for spec plan PROP-202 PROP-201, and for the whole plan only that no entry waits after PROP-202."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: "The review found combine half-saves a FROM whose live copy is in its own worktree, and leaves an absorbed_into chain when an earlier INTO becomes a FROM. R1 should refuse both: a ticket a worktree holds, and a FROM other tickets are absorbed into. Spec first, then tests; the dependency filter and one-line ID lists follow R2 and TKT-002/R2 as written."
    default: null
    cites: [TKT-012/R1, TKT-012/R5, TKT-001/R12]
    answer: "Yes: refuse both in R1; the overseer writes the spec change."
    raised_by: implementer
---
Self-hosting finding P16: combining two related tickets today means deleting one ticket file, so spec forgets the absorbed ID and why.

- New command `spec ticket combine <INTO> <FROM>...`: INTO takes over each FROM's body (under a line naming it), its touches and its open questions (renumbered after INTO's). Each FROM gets the new final status `absorbed` with `absorbed_into: <INTO>`, and its file stays. The command commits, like ticket new.
- Refused with a message when a ticket is unknown, is INTO itself, is not open, has a recorded stage, or when the types differ.
- An absorbed ticket is never planned, queued, gated or dispatched, counts as taken for the next free ID, and lint accepts it; `absorbed_into` must name an existing ticket that is not itself absorbed.
- Text and JSON output name what moved.
