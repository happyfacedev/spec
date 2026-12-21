---
id: PROP-317
type: proposal
title: Allow imports and constructor parameters alongside a tester stub
status: open
stage: null
touches: [PIP-006/R6]
violates: []
depends_on: []
changed: []
questions: []
---
Clustr's stage checks refused import lines and constructor parameter additions in a source file that also gained a `SPEC-STUB`. PIP-006/R6 currently requires the marker in each nonblank changed hunk, which rejects supporting additions in separate hunks.

For a proposal tester, accept import lines and constructor parameters added to the same file as a newly added `SPEC-STUB`, including when the additions are in separate hunks. Keep refusing unrelated production changes, additions to a file without a new stub, stubs where the lane or type forbids them, and stubs left by the implementer. Exercise both supported additions and the refusal cases.
