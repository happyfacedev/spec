---
id: PROP-057
type: proposal
title: A failing test run with no failed assertion names the files and suite errors
status: done
stage: null
touches: [PIP-006]
violates: []
depends_on: []
changed: [PIP-006, PIP-006/R12, PIP-006/S8, PIP-006/S35, PIP-006/S36]
questions: []
---
Self-hosting finding P23. When a test file fails to load or a hook throws, the stage check says only "tests fail (exit 1): see the test output", and src/core/test-report.ts finds no failed test to name. Name the failed files and suite errors from the test report, and when the report names nothing, keep the last lines of the test output in the question, so the role knows what broke without rerunning.
