---
id: PROP-274
type: proposal
title: Check a tester's documents claims before any test run and name the cause of a refusal
status: open
stage: null
touches: [PIP-033, PIP-006]
violates: []
depends_on: []
changed: []
questions: []
---
D16/I76/I80: a documents claim refused after a full test run cost about 9 minutes per attempt (PROP-253 twice, PROP-255 once). The coordinator's prototype _stage-tasks/proof-precheck.ts classifies each claimed test without running tests (qualified, unchanged, unmatched, ambiguous duplicate title, uncertain base file). Specify a cheap pre-check that runs before the stage's test run, refuses early with the cause and the uncertain base file it names, and re-validates against the same inputs at record time.
