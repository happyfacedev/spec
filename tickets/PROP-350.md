---
id: PROP-350
type: proposal
title: A fix after the review of a join may change what that review asks for
status: open
stage: null
touches: [PIP-060, PIP-061]
violates: []
depends_on: []
changed: [PIP-001/R3, PIP-001/S13, PIP-005/R1, PIP-005/S5, PIP-060/R2, PIP-060/R3, PIP-060/R10, PIP-060/S28, PIP-061/R1, PIP-061/S2, PIP-061/S7, pipeline.ReviewFinding.tests, pipeline.TestEdit.reason]
questions: []
---
Seen twice on 29 Dec in Clustr (PROP-355, PROP-389): a ticket is reopened as master conflicts, the implementer joins it, and the reviewer of the join asks for changes, some with `spec: true` or `tests: true`. The brief of the next implementer stage orders these edits, but check-report refuses them: "the implementer never changes spec files" and "a merge stage changes only the tests that conflict". The CLI counts every stage as part of the join until a reviewer approves, so a person has to commit the edits by hand.

## Behaviour

- Once a review of the join asks for changes, the next implementer stage is an ordinary fix stage: findings with `spec: true` open the spec for what they cite, and changed tests are listed under testEdits, as after any other review.
- The stage that makes the join itself keeps today's limits.

## Verification

A test with that history: the report with the spec edit and the listed test edit is accepted, and the same edits in the join's own stage are refused as today.
