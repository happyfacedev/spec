---
id: PROP-346
type: proposal
title: A merge stage may mend tests the base broke, and its review finishes no ticket with open work
status: done
stage: null
touches: [PIP-060]
violates: []
lane: build
depends_on: []
changed: [PIP-001/R4, PIP-001/S39, PIP-004/R5, PIP-004/R6, PIP-004/S18, PIP-004/S20, PIP-005/R1, PIP-005/S5, PIP-060, PIP-060/R2, PIP-060/R3, PIP-060/R5, PIP-060/R6, PIP-060/S12, PIP-060/S17, PIP-060/S25, PIP-060/S26, PIP-060/S27, PIP-061/S7, pipeline.ReviewFinding.spec, pipeline.ReviewFinding.tests, pipeline.TestEdit.reason]
questions: []
---
Seen in Clustr on 28 and 29 December in seven tickets (PROP-341, 349, 372, 373, 380, 391, 398): each stood still until a person or an overseer found a way around. Approved by Alex on 29 December.

Wanted:
1. The base renames a helper or adds a parameter, and a test of the ticket no longer compiles or fails, although that test file does not conflict. PIP-060/R2 forbids the merge stage to touch it, and R4 refuses the report as the tests must pass. A merge stage may change such a test when its report lists it under `testEdits` with the reason, as an ordinary implementer stage may after a finding. The review that follows sees these edits marked as such. Editing spec text in a merge stage stays limited as it is.
2. An approved merge review makes the ticket `done` when no ordinary stage was left (R5), also when the review names findings that are still open. A merge review can approve the join and list findings for the ticket's own work: the ticket then goes on with the stage those findings ask for, instead of becoming `done`.
3. A blocked merge stage keeps its work so that it can go on: R7's stash holds only files that conflicted or that the stage changed. The next merge stage's brief says exactly how to take them back, or the tool applies them when the base has not moved.

Keep it lean. Protected paths stay refused, and no check of what the reviewer must see gets weaker.
