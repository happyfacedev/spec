---
id: PROP-320
type: proposal
title: Have spec review name the simplest wrong implementation that passes the delta
status: open
stage: null
touches: [PIP-017/R7]
violates: []
depends_on: []
changed: []
questions: []
---
Extend the spec-review role in `roles/spec-review.md` to always name the laziest wrong implementation that would pass every scenario in the delta, borrowing the review habit identified in Anthropic Rattle's skill. Check the entire delta against that candidate. If a user would plausibly hit the failure, report it as a finding and cite the relevant spec. Keep the existing proportional review bar for rare cases.

This may add review rounds. Run the existing spec-review role evals before and after the prompt change and compare missed gaps, false findings and verdicts that would trigger an extra round.
