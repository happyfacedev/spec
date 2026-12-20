---
id: PROP-302
type: proposal
title: Lint flags a brief group missing from PIP-012/S2's order table
status: open
stage: null
touches: [PIP-012]
violates: []
depends_on: []
changed: []
questions: []
---
From I156 and process review 2026-12-20-3 section 7: PROP-259 added brief groups (Path guidance, Merge-base comparison) without updating PIP-012/S2's exhaustive group-order table; both reviews missed it and only a merge-recovery test caught it. Add a lint rule (or generate S2's table from src/core/brief.ts GROUPS) so a '## ' brief group rendered by the code but absent from the table, or listed in the table but never rendered, is an error. Two hits today.
