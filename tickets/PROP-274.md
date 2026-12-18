---
id: PROP-274
type: proposal
title: Check a tester's documents claims before any test run and name the cause of a refusal
status: open
stage: null
touches: [PIP-033, PIP-006]
violates: []
depends_on: []
changed: [PIP-033/R1, PIP-033/S4, PIP-033/S6, PIP-033/S19, PIP-033/S21, PIP-033/S22, PIP-033/S23, PIP-037/R1, PIP-037/S4, PIP-048, PIP-048/R1, PIP-048/R2, PIP-048/R3, PIP-048/S1, PIP-048/S2, PIP-048/S3, PIP-048/S4, PIP-048/S5]
questions: []
---
D16/I76/I80: a documents claim refused after a full test run cost about 9 minutes per attempt (PROP-253 twice, PROP-255 once). The coordinator's prototype _stage-tasks/proof-precheck.ts classifies each claimed test without running tests (qualified, unchanged, unmatched, ambiguous duplicate title, uncertain base file). Specify a cheap pre-check that runs before the stage's test run, refuses early with the cause and the uncertain base file it names, and re-validates against the same inputs at record time.
