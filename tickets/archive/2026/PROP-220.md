---
id: PROP-220
type: proposal
title: Test the untested scenarios of FMT-014, FMT-013, FMT-012, FMT-007
status: done
stage: null
lane: tests
touches: [FMT-014, FMT-013, FMT-012, FMT-007]
violates: []
depends_on: []
changed: [FMT-007/S1, FMT-007/S2, FMT-007/S14, FMT-012/S1, FMT-012/S5, FMT-012/S8, FMT-013/S1, FMT-013/S2, FMT-013/S3, FMT-014/S1, FMT-014/S2, FMT-014/S3, FMT-014/S4]
questions: []
---
spec gaps lists 13 scenarios of FMT-014, FMT-013, FMT-012, FMT-007 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: FMT-007/S1, FMT-007/S2, FMT-007/S14, FMT-012/S1, FMT-012/S5, FMT-012/S8, FMT-013/S1, FMT-013/S2, FMT-013/S3, FMT-014/S1, FMT-014/S2, FMT-014/S3, FMT-014/S4. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
