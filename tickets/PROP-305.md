---
id: PROP-305
type: proposal
title: Completeness checks and history verification run as implementer and merge check commands
status: open
stage: null
touches: [PIP-036, PIP-005]
violates: []
depends_on: []
changed: []
questions: []
---
Replaces TASK-026 (a task cannot edit spec/config.json: PIP-005/R2, src/cli/report.ts:415-417; process review 2026-12-20-4 item 4). The CLI-surface, exports and code-map completeness checks (models/run.ts; about 5 s together) and verify-history only run in CI or in the orchestrator's relay, so I145/I158 (red main twice), I152 (a refused stage) and I166 (history verification broken against real history) were caught late or by hand. Specify: a `models -- --completeness` mode (implementer-owned runner code) and check-command entries in spec/config.json (spec-writer-owned) that run for the implementer stage and the merge candidate only — define that eligibility explicitly, since today's check-command strings also run for testers and protocol globs apply only at stages; a verify-history check scoped to changes in history-verification code, run with the candidate's CLI against the real base history; both run before the full tests so PROP-292's refusal applies.
