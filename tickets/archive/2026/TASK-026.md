---
id: TASK-026
type: task
title: Completeness checks and history verification run as stage and merge check commands
status: absorbed
absorbed_into: PROP-305
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-3 section 6 item 2. The CLI-surface, exports and code-map completeness checks (models/run.ts; surface 3.2 s, exports 1.2 s, code map 0.2 s) and verify-history only run in CI or in the orchestrator's relay scripts, so I145/I158 (red main twice, 6.9 h), I152 (746 s refused stage) and I166 (history verification broken against real history) were each caught late or by hand. Add an `npm run --silent models -- --completeness` mode and list it in spec/config.json checkCommands for the implementer stage and the merge; add `.spec/bin/spec verify-history --base "$SPEC_CHECK_BASE"` as a check command scoped to changes under src/cli/enforcement.ts and src/core/commit-trailers.ts. With PROP-292 merged, a failing check refuses before the full run.
