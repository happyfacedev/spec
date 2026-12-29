---
id: PROP-347
type: proposal
title: A review that asks for changes is recorded at once, and its rounds are counted fairly
status: open
stage: null
touches: [PIP-001/R3, PIP-001/R7, PIP-006/R13, PIP-043]
violates: []
lane: build
depends_on: []
changed: []
questions: []
---
Measured in Clustr over five days: 15 of 130 code reviews with `changes` only copied spec texts that the spec review had already given, and several tickets stood still on rules that caught nothing. Approved by Alex on 29 December.

Wanted:
1. A reviewer's or spec-review's report with verdict `changes` is recorded although a check command or a size limit is red: the review changed no file, and the next stage has to mend it anyway. A verdict `approve`, and every stage that writes files, is refused as today. This covers the last sentence of PROP-338; the rest of PROP-338 stays there.
2. An approving spec review may give follow-ups, each with the unit it belongs to and the exact text. The implementer (or the tester, where the lane has one) may write exactly these texts without a review with `changes` in between; the code review sees them marked as such. Other changes to the spec stay refused.
3. Rounds of a merge stage and its review do not count toward the limit of rounds (PIP-060/R5 and R6 say so today), and the limit starts anew after an approval, for the code review as PROP-316 asks for the spec review. Do both here; PROP-316 is then closed as answered by this ticket.

Keep it lean. No finding of a review gets lost, and an approval never passes with a red check.
