---
id: PROP-016
type: proposal
title: Answering the overseer's question grants one more review round
status: done
stage: null
touches: [PIP-002]
violates: []
depends_on: []
changed: [PIP-002, PIP-002/R8, PIP-002/S8, PIP-002/S29]
questions:
  - id: Q1
    kind: blocker
    text: 'S8 test (tests/cli/ticket-start-rules.test.ts:90) expects created false but never creates ticket/TASK-101 as S4 does; a fresh start gives created true. Tester must create the branch. Its changes are kept in git stash "PROP-016 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites:
      - PIP-002/S8
      - PIP-002/S4
      - pipeline.StageStarted.created
    answer: "Right: the S8 test must create ticket/TASK-101 first, as the S4 test does, so it fails only on the round limit. Back to the tester."
    raised_by: implementer
---
Review 2026-10-29, PIP-002#Q2 (bug found in drafting: a dead end). After a third "changes" verdict, answering the overseer's question lets the ticket start the implementer again for one more review round, instead of every start being refused forever.
