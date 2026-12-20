---
id: TASK-027
type: task
title: CI uses six balanced test shards
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-3 sections 4 and 7: TASK-024's four shards are uneven (8 to 19.7 min on PR #2), so the slowest shard sets CI wall time at 16-20 min. Move to six shards (one line in .github/workflows/ci.yml) or balance by recorded file time; expected about 6 min less per run. Also make the nightly (Node 24/20) visible: a failing nightly should open or update an issue rather than silently turning a run red that the merge relay excludes.
