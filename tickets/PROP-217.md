---
id: PROP-217
type: proposal
title: Test the untested scenarios of GRF-003, GRF-002
status: open
stage: null
lane: tests
touches: [GRF-003, GRF-002]
violates: []
depends_on: []
changed: [GRF-002/S1, GRF-002/S2, GRF-002/S3, GRF-002/S4, GRF-002/S5, GRF-002/S6, GRF-002/S7, GRF-002/S8, GRF-002/S9, GRF-002/S10, GRF-002/S11, GRF-003/S1, GRF-003/S2, GRF-003/S3, GRF-003/S4, GRF-003/S5, GRF-003/S6, GRF-003/S7, GRF-003/S8, GRF-003/S9, GRF-003/S10, GRF-003/S11, GRF-003/S12]
questions: []
---
spec gaps lists 23 scenarios of GRF-003, GRF-002 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: GRF-002/S1, GRF-002/S2, GRF-002/S3, GRF-002/S4, GRF-002/S5, GRF-002/S6, GRF-002/S7, GRF-002/S8, GRF-002/S9, GRF-002/S10, GRF-002/S11, GRF-003/S1, GRF-003/S2, GRF-003/S3, GRF-003/S4, GRF-003/S5, GRF-003/S6, GRF-003/S7, GRF-003/S8, GRF-003/S9, GRF-003/S10, GRF-003/S11, GRF-003/S12. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
