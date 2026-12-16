---
id: PROP-215
type: proposal
title: Test the untested scenarios of LNT-012, LNT-007, LNT-001
status: open
stage: null
lane: tests
touches: [LNT-012, LNT-007, LNT-001]
violates: []
depends_on: []
changed: [LNT-001/S5, LNT-007/S1, LNT-007/S2, LNT-007/S3, LNT-007/S4, LNT-007/S5, LNT-007/S6, LNT-007/S7, LNT-007/S8, LNT-012/S1, LNT-012/S2, LNT-012/S3, LNT-012/S5, LNT-012/S6, LNT-012/S7, LNT-012/S8, LNT-012/S9, LNT-012/S10]
questions: []
---
spec gaps lists 18 scenarios of LNT-012, LNT-007, LNT-001 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: LNT-001/S5, LNT-007/S1, LNT-007/S2, LNT-007/S3, LNT-007/S4, LNT-007/S5, LNT-007/S6, LNT-007/S7, LNT-007/S8, LNT-012/S1, LNT-012/S2, LNT-012/S3, LNT-012/S5, LNT-012/S6, LNT-012/S7, LNT-012/S8, LNT-012/S9, LNT-012/S10. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
