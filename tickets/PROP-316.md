---
id: PROP-316
type: proposal
title: Reset the spec-review round limit after approval
status: absorbed
resolved_by: a309c9beb1124557f375fc9782a567d57f4cb4b0
stage: null
touches: [PIP-001/R7, PIP-001/R13]
violates: []
depends_on: []
changed: []
questions: []
---
`src/core/pipeline.ts` counts done spec-review `changes` verdicts across the entire history. A spec reopened after an approval can therefore hit the limit on its first new findings even though the previous review cycle ended.

Count only done spec-review `changes` verdicts after the latest done spec-review `approve`, or from the beginning if there has been no approval. Blocked reviews and other roles do not count. Keep the existing per-cycle limit and human round extensions, with approvals starting a fresh cycle. The blocker reports the count for the current cycle.
