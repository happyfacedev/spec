---
id: PROP-231
type: proposal
title: spec's own stages run only the tests their change reaches, through stageTestCommand
status: absorbed
absorbed_into: PROP-247
stage: null
touches: [PIP-026, FMT-002]
violates: []
depends_on: []
changed: []
questions: []
---
Set this project's format.Config.stageTestCommand so that stage runs select the tests their changed files reach, while every merge keeps running the whole suite. PIP-026 already supports it; spec itself leaves it unset, so every implementer and reviewer check runs all 3,000+ tests (5–10 minutes) and queues for the single test turn. Use vitest's import-graph selection, for example `npx vitest related {files} --run --reporter=json --outputFile="{report}"` (check the placeholders against PIP-026/R2 and the scenarios). PIP-026/R4 still has the tester run the full command, and merges are unchanged, so nothing that reaches main is checked less. State the setting and why in the config documentation, and measure stage run times before and after on two tickets.
