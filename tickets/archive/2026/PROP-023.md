---
id: PROP-023
type: proposal
title: worktree add runs a failed setup again
status: done
stage: null
touches: [WSP-001]
violates: []
depends_on: []
changed: [WSP-001, WSP-001/R2, WSP-001/R4, WSP-001/R5, WSP-001/S1, WSP-001/S2, WSP-001/S3, WSP-001/S4, WSP-001/S5, WSP-001/S6, WSP-001/S7, WSP-001/S8, WSP-001/S9, WSP-001/S10, WSP-001/S11, WSP-001/S12, WSP-001/S13, WSP-001/S14, WSP-001/S16, WSP-001/S17, WSP-001/S18, workspace.AddWorktree, workspace.SetupFailed]
questions:
  - id: Q1
    kind: blocker
    text: "Code for all findings is done; the reviewer's regression tests (marker binding and removal cleanup, move and recreation identity, /var vs /private/var and symlink aliases, setup-state reset after recreation, monotonic records) are the tester's. Its changes are kept in git stash \"PROP-023 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - WSP-001/R2
      - WSP-001/R5
      - WSP-001/S16
    answer: "Agreed: code is done; the tester writes the reviewer's regression tests."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: the reviewer asked for changes 3 times; a person must decide. How should PROP-023 proceed?
    default: null
    cites: []
    answer: "One more round. Both races are real and share one fix: hold a per-ticket lock (src/io/lock.ts, as the start lock does) across the whole add, setup and state transition, and re-read the retry state after taking it. The tester adds deterministic concurrent-failure and concurrent-success tests. After this round, any further finding goes to a follow-up ticket, not another round."
    raised_by: overseer
  - id: Q3
    kind: blocker
    text: "Per-ticket lock added; deterministic concurrent-failure and concurrent-success tests are the tester's. Its changes are kept in git stash \"PROP-023 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites:
      - WSP-001/R2
      - WSP-001/R4
      - WSP-001/S16
    answer: "Agreed: the lock is in; the tester adds the deterministic concurrent tests."
    raised_by: implementer
---
Review 2026-10-29, WSP-001#Q1: when worktreeSetup failed for a ticket's worktree, the next "spec worktree add" for it runs worktreeSetup again instead of answering "already at".
