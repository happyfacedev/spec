---
id: PROP-095
type: proposal
title: "Wording follow-ups from batch 5 reviews: plan order, dirty-target message, report colon recovery"
status: done
stage: null
touches: [TKT-011, TKT-012, PIP-003]
violates: []
depends_on: []
changed: [PIP-003/R7, PIP-003/S21, TKT-011/R5, TKT-011/S1, TKT-012/R9, TKT-012/S13, TKT-012/S15]
questions: []
---
Three follow-up findings from batch 5 reviews (docs/SELF-HOSTING.md), filed together because each is small. (1) TKT-011/S1 says a ticket is placed after those 'asked before it by ID'; the plan actually backfills first-fit. Make the text say what the code does. (2) TKT-012/S13's message for a dirty target points at `spec ticket answer`, which does not commit on the base branch, so following it does not clear the condition. Point at a step that does. (3) PIP-003/R7's colon recovery rewrites the summary line before any YAML parse; it should parse the report as YAML first and recover only when that fails, keeping inline comments intact. Where behaviour already matches the intended text, change only the text; where it does not (3, maybe 2), add or change the scenario so a test fails first.
