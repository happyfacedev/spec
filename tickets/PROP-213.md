---
id: PROP-213
type: proposal
title: Test every scenario of LNT-016 (types outside the spec's notation)
status: in_progress
stage: spec-writer
lane: tests
touches: [LNT-016]
violates: []
depends_on: []
changed: []
questions: []
---
spec gaps lists 16 scenarios of LNT-016 without a test: the behaviour is specified, but no test names the scenarios, so a change to the L022 checks could pass unnoticed. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say (the finding's rule, severity, file, line, id, message and fix). Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
