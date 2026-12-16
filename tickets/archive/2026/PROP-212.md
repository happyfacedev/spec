---
id: PROP-212
type: proposal
title: spec next reports a busy start lock held by an advance that has recorded the stage as busy, not running
status: done
stage: null
touches: [CLI-009, PIP-002, cli.NextReason.kind]
violates: []
depends_on: []
changed: [CLI-009/R1, CLI-009/S22]
questions: []
---
Finding C9 (models/FINDINGS.md). `spec ticket advance` takes the ticket's start lock, records the stage (the ticket is then open, blocked or done) and releases the lock one step later. A `spec next <ID>` arriving in that gap is told "running" for a ticket that is not running (CLI-009/S22 keeps "running" for an advance holder, like PROP-210 did for starts).

What I want: while an advance holds the lock and the ticket is already open or blocked (the stage is recorded), `spec next <ID>` answers busy, naming `spec ticket advance`, exactly as for a remove or a close (CLI-009/S22); while the ticket is still in progress the advance has not recorded the stage and the answer stays running; a done ticket keeps its done answer. Keep it small: no change to the lock's other holders, the diagnostic format, or `spec ticket start` refusals.

Must still hold: a start or a restart holder, and a holder naming no command, is still running (S6).

Test seams: a lock file naming the advance command and a pid of a live process, as the PROP-210 tests do.
