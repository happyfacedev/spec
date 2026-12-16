---
id: PROP-123
type: proposal
title: Untracked files the merge does not touch do not block spec merge
status: done
stage: null
touches: [WSP-007]
violates: []
depends_on: []
changed: [WSP-007, WSP-007/R4, WSP-007/S19, WSP-007/S20, WSP-007/S21, WSP-007/S22, WSP-007/S23, WSP-007/S24, WSP-007/S25, WSP-007/S26, WSP-007/S27, workspace.BaseBranchDirty]
questions: []
---
Seen 2026-11-04 on astro: `spec merge PROP-001` was refused with 'main has uncommitted changes: T3_CODE_ANALYSIS.md, design/options/...' although those were only untracked notes and design mockups the ticket's branch never touches; the person had to stash them for every merge. Wanted: the dirty-base refusal (WSP-007) counts modified, staged and deleted tracked files as today, but an untracked file blocks the merge only when the ticket's branch (or the sync/afterMerge output) would create a file at that same path. Untracked files elsewhere are left exactly as they are, before and after the merge, including when the merge is refused and undone. Ignored files never count.
