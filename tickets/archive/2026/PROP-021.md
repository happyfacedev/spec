---
id: PROP-021
type: proposal
title: ticket new names its JSON file and never picks a taken ID
status: done
stage: null
touches: [TKT-005]
violates: []
depends_on: []
changed: [TKT-005, TKT-005/R1, TKT-005/R10, TKT-005/S3, TKT-005/S13, TKT-005/S23, TKT-005/S24, TKT-005/S25, TKT-005/S26, tickets.NotJson]
questions:
  - id: Q1
    kind: blocker
    text: 'BigInt fix done; the tester adds the regression test for a broken TASK-9007199254740992.md (next is TASK-9007199254740993). Its changes are kept in git stash "PROP-021 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - TKT-005/R1
    answer: "Agreed: the tester adds the regression test."
    raised_by: implementer
---
Review 2026-10-29. TKT-005#Q1: when the JSON comes from a file and does not parse, the message names that file instead of stdin. TKT-005#Q2 (bug found in drafting): the next free ID also counts the IDs of ticket files that do not parse, so saving never fails on a taken ID.
