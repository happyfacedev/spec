---
id: TASK-032
type: task
title: The slowest test files prepare their project once and copy it
status: open
stage: null
touches: [PIP-043, PIP-036, PIP-008]
violates: []
depends_on: []
changed: []
questions: []
---
Measurements: `/Users/alexpavelm/dev/happyface/clustr-notes/drafts/spec-suite-speed.md`, sections 2 and 5 (P3). Approved by Alex on 29 December.

Files such as `tests/cli/final-review-risk.test.ts` (277 s), `protocol-checks`, `scenario-selection-config`, `document-proof-matching`, `docs-approval`, `handoff` and `path-evidence` build a repository and run its stages anew for each test.

Wanted: each of these files prepares the state its tests share once, and each test works on its own copy of it. A table of cases that only checks a pure function moves to `tests/core`; at least one test through the command line stays for each scenario. No scenario loses its test, and no test may change the shared original. Leave a file alone where little is won.

Give the time of each changed file before and after, and the list of scenarios with tests before and after, which has to be the same.
