---
id: PROP-330
type: proposal
title: A scenario moved by spec split is not a changed scenario for later stages
status: done
stage: null
touches: [PIP-014, PIP-019]
violates: []
lane: build
depends_on: []
changed: [PIP-014/R9, PIP-014/S16, PIP-019/S8]
questions: []
---
After `spec split`, the source feature's `retired:` and `moved:` give each moved scenario and rule a tombstone in the index (`movedUnits` in src/core/units.ts) with no text. `specDelta` in src/core/delta.ts compares text, so every moved ID counts as changed. The tester check then asks for a mutation and a test under the old ID, which no longer exists, and the briefs list the old ID as changed. No ticket that uses `spec split` can pass its tester or implementer stage.

Expected: a scenario or rule the branch moved counts as removed, never as added or changed, everywhere the delta is read. The unit under its new ID is the added one, and it is what gets a mutation and a test. An ID both added and moved on the same branch is in neither list.

Found by Clustr PROP-143, which split WSP-006 into WSP-018.
