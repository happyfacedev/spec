---
id: PROP-221
type: proposal
title: Test the untested scenarios of TKT-009, TKT-003, TKT-008, CLI-004
status: open
stage: null
lane: tests
touches: [TKT-009, TKT-003, TKT-008, CLI-004]
violates: []
depends_on: []
changed: [CLI-004/S1, CLI-004/S2, CLI-004/S3, CLI-004/S4, CLI-004/S5, CLI-004/S6, CLI-004/S7, CLI-004/S8, CLI-004/S9, TKT-003/S1, TKT-003/S2, TKT-003/S3, TKT-003/S4, TKT-003/S9, TKT-008/S3, TKT-008/S8, TKT-009/S1, TKT-009/S2, TKT-009/S3, TKT-009/S4, TKT-009/S5, TKT-009/S6, TKT-009/S7, TKT-009/S8, TKT-009/S9]
questions: []
---
spec gaps lists 25 scenarios of TKT-009, TKT-003, TKT-008, CLI-004 without a test: the behaviour is specified, but no test names them, so a change could pass unnoticed: CLI-004/S1, CLI-004/S2, CLI-004/S3, CLI-004/S4, CLI-004/S5, CLI-004/S6, CLI-004/S7, CLI-004/S8, CLI-004/S9, TKT-003/S1, TKT-003/S2, TKT-003/S3, TKT-003/S4, TKT-003/S9, TKT-008/S3, TKT-008/S8, TKT-009/S1, TKT-009/S2, TKT-009/S3, TKT-009/S4, TKT-009/S5, TKT-009/S6, TKT-009/S7, TKT-009/S8, TKT-009/S9. Add one test per scenario, named with its scenario ID, that checks exactly what the scenario's Then lines say. Change no rule or scenario text and no code; if a scenario and the code disagree, report it rather than editing either.
