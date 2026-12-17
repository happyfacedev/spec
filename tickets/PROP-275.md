---
id: PROP-275
type: proposal
title: A model intent edit runs the intent guard at the stage and in CI, not only at final review
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
D15/I91: PROP-270 edited a TypeScript model invariant; stage checks run only protocol models (D6), so the unapproved weakening was found only by the final reviewer, and CI compares intent only against the previous commit (an archive tip vs its first parent misses the ticket merge). Specify: when *.invariants.ts, approvals or model manifests change, the stage check runs the intent guard alone (no Quint) against the stage base and refuses an unapproved weakening; CI compares intent against the previously pushed SHA.
