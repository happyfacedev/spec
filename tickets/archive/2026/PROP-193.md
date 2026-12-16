---
id: PROP-193
type: proposal
title: spec show takes a ticket ID, and an unknown ticket subcommand names the nearest one instead of printing usage twice
status: done
stage: null
touches: [CLI-001]
violates: []
depends_on: []
changed: [ADP-005, CLI-001, CLI-001/R5, CLI-001/S1, CLI-001/S2, CLI-001/S3, CLI-001/S4, CLI-001/S5, CLI-001/S6, CLI-001/S17, CLI-002, CLI-002/R4, CLI-002/S26, CLI-002/S27, CLI-009/S21, FMT-002/S12, FMT-002/S13, FMT-005, GRF-005, GRF-005/R3, GRF-005/R4, GRF-005/S11, GRF-005/S18, GRF-005/S21, GRF-005/S22, GRF-005/S23, GRF-005/S24, GRF-005/S25, GRF-005/S26, GRF-005/S27, GRF-006, GRF-007, GRF-007/S1, GRF-007/S2, GRF-007/S3, GRF-007/S4, GRF-007/S5, GRF-007/S6, GRF-007/S7, GRF-007/S8, GRF-007/S9, GRF-007/S10, GRF-007/S11, GRF-007/S12, GRF-007/S13, GRF-007/S14, INS-002, INS-002/S1, INS-002/S2, INS-002/S4, INS-002/S5, INS-002/S6, INS-002/S7, INS-005, PIP-001/S12, PIP-002, PIP-002/S11, PIP-012, PIP-012/R13, PIP-012/S24, PIP-012/S25, PIP-012/S26, PIP-013/R2, PIP-013/S13, PIP-015, PIP-015/S3, PIP-020, PIP-034/S8, TKT-006, TKT-007, TKT-010, TKT-012, TKT-013, WSP-001, WSP-002, WSP-003, WSP-007, WSP-010/S1, WSP-010/S4, WSP-010/S5, WSP-010/S7, WSP-010/S8, WSP-010/S10, WSP-010/S12, WSP-010/S13, WSP-011, WSP-011/S3, WSP-011/S17, cli.Options, cli.Options.root, cli.UnknownTicketCommand, cli.UsageError, cli.UsageError.message, graph.Show, graph.ShownNext, graph.ShownNext.action, graph.ShownNext.blockers, graph.ShownNext.reason, graph.ShownNext.role, graph.ShownQuestion, graph.ShownQuestion.id, graph.ShownQuestion.kind, graph.ShownQuestion.text, graph.ShownStage, graph.ShownStage.result, graph.ShownStage.role, graph.ShownStage.summary, graph.ShownStage.verdict, graph.ShownTicket, graph.ShownTicket.attempts, graph.ShownTicket.changed, graph.ShownTicket.depends_on, graph.ShownTicket.history, graph.ShownTicket.id, graph.ShownTicket.mergeFailures, graph.ShownTicket.next, graph.ShownTicket.questions, graph.ShownTicket.stage, graph.ShownTicket.status, graph.ShownTicket.type, graph.ShownType, graph.ShownUnit, graph.ShownUnit.file, graph.ShownUnit.line, graph.ShownUnit.status, graph.ShownWait, graph.ShownWait.kind, graph.ShownWait.tickets]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-193 proceed?
    default: null
    cites: []
    answer: "Owner decision: one more spec-writer round. graph.ShownTicket (new in this ticket) gains mergeFailures: the full list from the latest reopened record, or absent when there is none. spec show <TICKET> prints it in full, and PIP-013/S13 and R2 point back to spec show <TICKET>. This works for tracker-backed tickets and for tickets whose branch is not checked out. Everything else is approved."
    raised_by: overseer
  - id: Q2
    kind: blocker
    text: the spec-review asked for changes 4 times; a person must decide. How should PROP-193 proceed?
    default: null
    cites: []
    answer: "Owner decision: one more spec-writer round, then approve. graph.ShownTicket.mergeFailures is defined as exactly the list the implementer brief's merge-failure group shows (WSP-010/R4), selected by the same rule, and is absent whenever that group is absent. A truncated brief points to spec show only when that group is present, so the two cannot diverge. The next spec review checks only this equivalence."
    raised_by: overseer
---
Seen while running spec on itself (2026-12-07): the orchestrator ran `spec ticket show PROP-180`, the natural guess, and got the whole ticket usage followed by the whole command usage, twice for two tickets. To see a ticket's stage and history it had to use `spec queue` or read the file. The owner is away; decisions are written here.

What I want:
1. `spec show <TICKET>` prints the ticket's type, status, stage, attempt count of the running stage, depends_on, changed list, open questions and the last three history records (role, result, verdict, one-line summary), plus what `spec next <TICKET>` would say; `--format json` gives the same fields.
2. An unknown `spec ticket` subcommand prints one line: `unknown ticket command "show"; did you mean "spec show PROP-180"?` (or the nearest ticket subcommand by edit distance), then the ticket usage once, and exits 2.

Must still hold: `spec show <unit ID>` prints exactly what it prints today; an unknown top-level command is refused with the usage before the root is looked for.
