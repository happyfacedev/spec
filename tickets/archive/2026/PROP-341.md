---
id: PROP-341
type: proposal
title: Stage test selection follows the units the branch changed, not every feature that cites a touched screen
status: done
stage: null
touches: [PIP-041]
violates: []
depends_on: []
changed: [PIP-026/S21, PIP-041/R3, PIP-041/R5, PIP-041/S1, PIP-041/S34, PIP-069, PIP-069/R1, PIP-069/S4, PIP-069/S5, PIP-069/S6]
questions: []
---
From the Clustr bottleneck review (~/dev/happyface/clustr-notes/bottleneck-review.md §2.1). stage-selection.ts scenarioFiles calls computeImpact on ticket.data.touches, so a ticket that lists a much-cited screen (Clustr's UI-001 is cited by 38 features) selects 265-281 scenarios across 67-70 of 92 test files on every check, even when the branch never edits that screen (Clustr PROP-244 listed UI-001, created UI-005 instead, and still ran 70 files / 400 tests / 251 s). Select from the units the branch's spec diff actually changed (plus the scenarios it claims), and from touches only for units it changed. maxSelectedShare (0.8) then rarely matters. Measured cost on Clustr: 3.5-4.2 minutes per check on UI tickets.
