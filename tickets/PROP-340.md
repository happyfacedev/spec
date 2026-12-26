---
id: PROP-340
type: proposal
title: A stage check's proof run takes only the files that hold the scenarios it proves
status: done
stage: null
touches: [PIP-006, PIP-041]
violates: []
depends_on: []
changed: [PIP-024/S1, PIP-024/S12, PIP-041/R7, PIP-041/S8]
questions: []
---
From the Clustr bottleneck review (~/dev/happyface/clustr-notes/bottleneck-review.md §2.1). In src/cli/report.ts around lines 413-420, when the stage ran a selected (not full) set, `staged` is set and proofOf skips proofFiles(), so the proof on the code before the build re-runs the whole stage selection (67-69 Flutter files, 236-250 s on Clustr's PROP-239 and PROP-240) instead of the 1-2 files that hold the scenarios needing proof; after a full stage run it already narrows to proofFiles(). Make the proof run take proofFiles() in both cases (still falling back to the selection where no file can be named). Measured cost on Clustr: about 4 minutes per tester or build-lane stage.
