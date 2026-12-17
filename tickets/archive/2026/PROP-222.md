---
id: PROP-222
type: proposal
title: Say what a run does when its turn is freed before it starts, and in what order waiting runs get a turn
status: absorbed
absorbed_into: PROP-230
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Two behaviours of the test-run turns are not specified. (1) T1 in models/FINDINGS.md (turns.qnt): R3 says removing a record frees its turn, but not what the run that wrote it does when that happens after it took the turn and before its command starts; today it starts anyway, so with the folder removed by a person at that moment a second run can also start and two run with maxTestRuns 1. (2) Order: a run that waits keeps no place, so whichever waiter polls first after a turn frees takes it. On 2026-12-16 a `spec merge` waited over 30 minutes while tester stages on other tickets kept taking the single turn, and was stopped without running. Decide both: for (1) whether a run re-checks that its record still exists before starting its command, and for (2) whether waiting runs are served in the order they asked (and how a crashed waiter's place is dropped), then specify it so the model can check it.
