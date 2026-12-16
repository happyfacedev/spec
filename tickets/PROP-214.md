---
id: PROP-214
type: proposal
title: Test the untested scenarios of LNT-005, LNT-009
status: open
stage: null
lane: tests
touches: [LNT-005, LNT-009]
violates: []
depends_on: []
changed: [LNT-005/S1, LNT-005/S2, LNT-005/S3, LNT-005/S4, LNT-005/S5, LNT-005/S6, LNT-005/S7, LNT-005/S8, LNT-005/S9, LNT-005/S10, LNT-005/S11, LNT-005/S12, LNT-009/S1, LNT-009/S2, LNT-009/S3, LNT-009/S4, LNT-009/S5, LNT-009/S6, LNT-009/S7, LNT-009/S8, LNT-009/S9, LNT-009/S10]
questions: []
---
spec gaps lists 22 scenarios of LNT-005, LNT-009 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: LNT-005/S1, LNT-005/S2, LNT-005/S3, LNT-005/S4, LNT-005/S5, LNT-005/S6, LNT-005/S7, LNT-005/S8, LNT-005/S9, LNT-005/S10, LNT-005/S11, LNT-005/S12, LNT-009/S1, LNT-009/S2, LNT-009/S3, LNT-009/S4, LNT-009/S5, LNT-009/S6, LNT-009/S7, LNT-009/S8, LNT-009/S9, LNT-009/S10. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
