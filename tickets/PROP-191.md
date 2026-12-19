---
id: PROP-191
type: proposal
title: Every path that stashes a ticket's work first waits on a stopped Git operation
status: open
stage: null
touches: [CLI-009, CLI-007, PIP-008, TKT-012]
violates: []
depends_on: [PROP-149]
changed: [CLI-009/R1, CLI-009/S20, PIP-008/R9, PIP-008/S21, PIP-025, TKT-012/R9, TKT-012/S20, TKT-013, pipeline.RecordFailed]
questions: []
---
Follow-up to PROP-149. Restart already waits on a stopped Git operation before setting aside the stage's work. Closing a running ticket (INV-012) and recording a stage whose work would be set aside (PIP-008/R9) can still disturb a stopped operation.

Every path that stashes a ticket's work first checks the ticket's worktree. While Git has a stopped operation there, refuse, name the operation and worktree, and show how to continue or abort it. Keep the worktree, index, stash and running stage intact, including after the resolution is staged.
