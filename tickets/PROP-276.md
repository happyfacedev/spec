---
id: PROP-276
type: proposal
title: A stage report is bound to its stage start and the revision it reviewed
status: done
stage: null
touches: [PIP-008, PIP-017, PIP-054]
violates: []
depends_on: []
changed: [INV-032, PIP-005, PIP-008, PIP-008/R5, PIP-008/S14, PIP-022, PIP-024, PIP-026, PIP-032, PIP-034, PIP-036, PIP-037, PIP-041, PIP-043, PIP-053, PIP-053/R1, PIP-053/R2, PIP-053/R3, PIP-053/R4, PIP-053/R5, PIP-053/R6, PIP-053/R7, PIP-053/S1, PIP-053/S2, PIP-053/S3, PIP-053/S4, PIP-053/S5, PIP-053/S6, PIP-053/S7, TKT-013/R6, TKT-013/S7, pipeline.CheckCouldNotRun, pipeline.StageStartRecord, pipeline.StageStartRecord.reportRun, pipeline.StageStartRecord.ticketTip]
questions: []
---
D15/I94: PROP-270's third spec review approved in chat without saving its report, and the previous round's report file was recorded as the new stage. Specify that ticket advance refuses a report written before the stage started, and that review reports name the reviewed revision (ticket tip) so an approval of an older revision is refused.
