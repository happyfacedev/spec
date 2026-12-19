---
id: PROP-239
type: proposal
title: A close whose stash push makes no stash keeps the worktree's real index
status: open
stage: null
touches: [WSP-009]
violates: []
depends_on: []
changed: [WSP-009/R9, WSP-009/S16]
questions: []
---
WSP-009/R9 says a filtered close installs the worktree's filtered index copy only after Git creates the stash. The code (pushCloseStash in src/io/stash.ts) renames the lock over the real index whenever `git stash push` exits 0, before anything checks that a stash entry exists. Git exits 0 with 'No local changes to save' when the last stashable edit has gone (for example removed between the path listing and the push), so the real index loses the staged state of the kept paths and no stash holds it; stashForClose then refuses with 'no close stash was created'. Found by PROP-229's spec-writer probe and confirmed by both of its reviews and by reading the code. Want: install the filtered index only when the push created a stash entry; otherwise leave the real index as it was and refuse as today. Add a scenario for the no-stash case.
