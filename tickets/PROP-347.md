---
id: PROP-347
type: proposal
title: A review that asks for changes is recorded at once, and its rounds are counted fairly
status: done
stage: null
touches: [PIP-001/R3, PIP-001/R7, PIP-006/R13, PIP-043]
violates: []
lane: build
depends_on: []
changed: [ADR-093, INS-001, INV-003, PIP-001, PIP-001/R3, PIP-001/R7, PIP-001/R13, PIP-001/S22, PIP-001/S41, PIP-001/S42, PIP-002/R8, PIP-002/S30, PIP-003/R3, PIP-003/S23, PIP-004, PIP-004/R4, PIP-004/S14, PIP-005, PIP-005/R5, PIP-005/R7, PIP-005/S17, PIP-006, PIP-006/R13, PIP-006/S22, PIP-012/R12, PIP-012/S2, PIP-012/S23, PIP-017/R21, PIP-017/S26, PIP-030/S2, PIP-030/S6, PIP-030/S8, PIP-036/R9, PIP-036/S21, PIP-037/S5, PIP-060/R2, PIP-060/R5, PIP-060/R6, PIP-060/S12, PIP-060/S16, PIP-061/R1, PIP-061/S3, PIP-072, PIP-072/R1, PIP-072/R2, PIP-072/R3, PIP-072/S1, PIP-072/S2, PIP-072/S3, PIP-072/S4, PIP-072/S5, PIP-072/S6, format.Config.checkCommands, format.ProtocolCheckCommand.stages, format.StageCheckCommand, pipeline.ReviewFinding.newText, pipeline.StageRecord.findings]
questions: []
---
Measured in Clustr over five days: 15 of 130 code reviews with `changes` only copied spec texts that the spec review had already given, and several tickets stood still on rules that caught nothing. Approved by Alex on 29 December.

Wanted:
1. A reviewer's or spec-review's report with verdict `changes` is recorded although a check command or a size limit is red: the review changed no file, and the next stage has to mend it anyway. A verdict `approve`, and every stage that writes files, is refused as today. This covers the last sentence of PROP-338; the rest of PROP-338 stays there.
2. An approving spec review may give follow-ups, each with the unit it belongs to and the exact text. The implementer (or the tester, where the lane has one) may write exactly these texts without a review with `changes` in between; the code review sees them marked as such. Other changes to the spec stay refused.
3. Rounds of a merge stage and its review do not count toward the limit of rounds (PIP-060/R5 and R6 say so today), and the limit starts anew after an approval, for the code review as PROP-316 asks for the spec review. Do both here; PROP-316 is then closed as answered by this ticket.

Keep it lean. No finding of a review gets lost, and an approval never passes with a red check.
