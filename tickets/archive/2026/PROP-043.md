---
id: PROP-043
type: proposal
title: Impact covers an invariant cited both directly and through a rule; stale answers and decisions are brought up to date
status: done
stage: null
touches: [GRF-010]
violates: []
depends_on: []
changed: [GRF-010, GRF-010/S11]
questions:
  - id: Q1
    kind: blocker
    text: "GRF-010/S11 documents behaviour the code already has. Its test passes on current code, so no test can fail first, and INV-004 needs at least one failing test on a proposal's tester stage. Its changes are kept in git stash \"PROP-043 tester: blocked\"; the next tester stage gets them back."
    default: null
    cites:
      - GRF-010/S11
      - INV-004
    answer: "PROP-048 has merged: a spec-writer report may list documents. Back to the spec-writer, which lists GRF-010/S11 under documents; the S11 test is already committed (7677a07)."
    raised_by: tester
---
Follow-ups from PROP-010's review.

1. GRF-010/R1 makes impact on an invariant reach the scenarios that cite it and those that cite a rule citing it. No scenario shows a feature where both happen; add one, so the union is pinned.
2. GRF-010/Q1's question and answer still describe the behaviour before PROP-010 ("counts only scenarios that cite it directly", "until it lands, the spec states today's behaviour"); bring the answer up to date.
3. DECISIONS.md X97 says impact on an invariant reaches only the citing scenarios; X116 supersedes it. Mark X97 as superseded by X116.
