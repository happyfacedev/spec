---
id: PROP-218
type: proposal
title: Test the untested scenarios of GRF-011, GRF-004, GRF-009, GRF-012
status: done
stage: null
lane: tests
touches: [GRF-011, GRF-004, GRF-009, GRF-012]
violates: []
depends_on: []
changed: [GRF-004/S1, GRF-004/S2, GRF-004/S3, GRF-004/S4, GRF-004/S5, GRF-004/S6, GRF-004/S7, GRF-004/S8, GRF-009/S1, GRF-009/S2, GRF-009/S3, GRF-009/S4, GRF-009/S5, GRF-009/S6, GRF-009/S7, GRF-011/S1, GRF-011/S2, GRF-011/S3, GRF-011/S4, GRF-011/S5, GRF-011/S6, GRF-011/S7, GRF-011/S8, GRF-012/S1, GRF-012/S2, GRF-012/S3, GRF-012/S4, GRF-012/S5]
questions: []
---
spec gaps lists 28 scenarios of GRF-011, GRF-004, GRF-009, GRF-012 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: GRF-004/S1, GRF-004/S2, GRF-004/S3, GRF-004/S4, GRF-004/S5, GRF-004/S6, GRF-004/S7, GRF-004/S8, GRF-009/S1, GRF-009/S2, GRF-009/S3, GRF-009/S4, GRF-009/S5, GRF-009/S6, GRF-009/S7, GRF-011/S1, GRF-011/S2, GRF-011/S3, GRF-011/S4, GRF-011/S5, GRF-011/S6, GRF-011/S7, GRF-011/S8, GRF-012/S1, GRF-012/S2, GRF-012/S3, GRF-012/S4, GRF-012/S5. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
