---
id: PROP-287
type: proposal
title: Merge priority on the test turn is bounded, so a waiting stage recording is not starved
status: done
stage: null
touches: [PIP-009, PIP-039]
violates: []
depends_on: []
changed: [INV-016, PIP-039, PIP-039/R1, PIP-039/R3, PIP-039/S20, PIP-039/S21, PIP-039/S22, pipeline.TestRunTurn]
questions: []
---
I137 (2026-12-19): merges take the test turn before waiting stage recordings. With back-to-back merges and 12-15 minute full-suite stages, PROP-283's and PROP-183's tester recordings each waited over 2 hours and were killed by the caller's time limit. This is the parked PROP-230 follow-up 'bound or state merge priority (starvation)'; its trigger occurred. Specify a bound: e.g. a stage request that has waited longer than one merge test run (or N merges) is served before the next merge. Keep merge-first otherwise. Update models/workspace/turns.qnt accordingly (a liveness witness: a waiting stage is eventually served while merges keep arriving).
