---
id: PROP-345
type: proposal
title: The test run contracts have a file of their own
status: done
stage: null
touches: [PIP-009, PIP-026, PIP-039, PIP-063, pipeline.RunTests, pipeline.TestRunSettings, pipeline.TestRunTurn, pipeline.TestStatus, pipeline.TestFailureKind, pipeline.TestCase, pipeline.TestRun]
violates: []
lane: docs
depends_on: []
changed: []
questions: []
---
`spec/modules/pipeline/contracts.md` has 593 lines; the limit is 600. PROP-335 adds 16, so the merged file fails lint (L011) although nothing conflicts, and its merge stage may not edit the file. Any later ticket that adds a pipeline contract meets the same wall.

Move the groups pipeline.RunTests to pipeline.TestRun, one block of 143 lines, word for word into `spec/modules/pipeline/contracts/test-runs.md`, as `contracts/stats.md` holds those of `spec stats`. No text, ID or behaviour changes.
