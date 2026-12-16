---
id: PROP-219
type: proposal
title: Test the untested scenarios of FMT-006, FMT-001, FMT-009, FMT-011
status: done
stage: null
lane: tests
touches: [FMT-006, FMT-001, FMT-009, FMT-011]
violates: []
depends_on: []
changed: [FMT-001/S1, FMT-001/S2, FMT-001/S3, FMT-001/S5, FMT-001/S6, FMT-001/S7, FMT-001/S8, FMT-006/S1, FMT-006/S2, FMT-006/S3, FMT-006/S5, FMT-006/S6, FMT-006/S7, FMT-006/S14, FMT-009/S1, FMT-009/S2, FMT-009/S3, FMT-009/S5, FMT-009/S7, FMT-009/S9, FMT-011/S1, FMT-011/S2, FMT-011/S4, FMT-011/S5, FMT-011/S6]
questions: []
---
spec gaps lists 25 scenarios of FMT-006, FMT-001, FMT-009, FMT-011 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: FMT-001/S1, FMT-001/S2, FMT-001/S3, FMT-001/S5, FMT-001/S6, FMT-001/S7, FMT-001/S8, FMT-006/S1, FMT-006/S2, FMT-006/S3, FMT-006/S5, FMT-006/S6, FMT-006/S7, FMT-006/S14, FMT-009/S1, FMT-009/S2, FMT-009/S3, FMT-009/S5, FMT-009/S7, FMT-009/S9, FMT-011/S1, FMT-011/S2, FMT-011/S4, FMT-011/S5, FMT-011/S6. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
