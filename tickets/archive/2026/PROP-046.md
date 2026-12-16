---
id: PROP-046
type: proposal
title: Ticket files written by a newer spec stay valid for an older branch
status: done
stage: null
touches: [TKT-001]
violates: []
depends_on: []
changed: [LNT-014, LNT-014/R4, LNT-014/R5, LNT-014/S3, LNT-014/S16, LNT-014/S17, PIP-002, PIP-008, TKT-001, TKT-001/R6, TKT-001/R9, TKT-001/R10, TKT-001/R11, TKT-001/S9, TKT-001/S11, TKT-001/S16, TKT-001/S17, TKT-001/S18, TKT-001/S19, TKT-001/S20, TKT-001/S21, TKT-001/S22, TKT-001/S23, TKT-001/S24, TKT-001/S25, TKT-001/S26, TKT-005, TKT-006, WSP-004, WSP-005, pipeline.StageRecord, tickets.Question, tickets.Ticket]
questions:
  - id: Q1
    kind: blocker
    text: 'All three findings fixed in code; the tester adds the regression tests (raw key order for flow and nested records, both assumption alternatives with an invalid known key, numeric-looking unknown keys). Its changes are kept in git stash "PROP-046 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - TKT-001/R9
      - TKT-001/R10
      - LNT-014/R4
    answer: "Agreed: the tester adds the regression tests."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "tests/cli/ticket-unknown-keys-order.test.ts lines 66 and 78 use inOrder with the needle 'cites: []', whose first occurrence is Q1's cites in questions (offset 211), before the history finding. The saved file keeps 'future: z', 'cites: []', 'text: t' in raw order, so the tests contradict TKT-001/R10 and need a needle that is unique to the finding. Its changes are kept in git stash \"PROP-046 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - TKT-001/R10
      - TKT-001/S19
    answer: "Right: the two tests' needle must be unique to the finding. Back to the tester."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: 'The implementer stage ended with an invalid report: tests fail (exit 1): WSP-001/S3 The worktrees folder set in the config. Its changes are kept in git stash "PROP-046 implementer: blocked"; the next implementer stage gets them back. Answer to resume.'
    default: null
    cites: []
    answer: The failure was WSP-001/S3, a test that collided with other suites in a shared temp folder; fixed on main (2a6e5ef). Restarting the stage syncs it in. Resume.
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: The findings arise only from YAML anchors, aliases and non-string keys in ticket files; the spec should forbid them in tickets (lint error with a fix) rather than the code supporting them
    default: null
    cites:
      - TKT-001/R9
      - TKT-001/R10
    answer: "Decided (overseer): ticket files may not use YAML anchors, aliases or non-string keys (numeric, boolean or null). Lint reports each as an L020 error with a fix (write the value out; quote the key), and the gate refuses such a ticket. ticket new and the CLI's own writes never produce them. This removes all five review findings at the root; unknown string keys stay kept and ignored as R9 and R10 say."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: the reviewer asked for changes 3 times; a person must decide. How should PROP-046 proceed?
    default: null
    cites: []
    answer: One more round. The only finding is the reported line of an anchor that stands on its own line (it points at the value's line); use the anchor token's source position, and the tester adds multiline scalar, collection and root-flow anchor location regressions. Anything further goes to a follow-up ticket, not another round.
    raised_by: overseer
  - id: Q6
    kind: blocker
    text: "Anchor findings now use the anchor token's line; the tester adds multiline scalar, collection and root-flow anchor location tests. Its changes are kept in git stash \"PROP-046 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - TKT-001/R11
      - LNT-014/R5
    answer: "Agreed: the tester adds the anchor location regressions."
    raised_by: implementer
---
Self-hosting finding P26. Every tree reads every ticket's live state (WSP-004). When main gains a new field in the ticket format (PROP-040 added findings to history records), a ticket branch that predates it reads other tickets' history entries carrying the field and lint reports L020 errors on tickets it never touched; its reviewer could not finish until the branch was synced with main. A field the reader does not know, inside a ticket's history records (and anywhere else the format can grow), is kept and ignored, not an error; lint may warn once that the ticket was written by a newer spec. Known fields keep their checks.
