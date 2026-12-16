---
id: PROP-029
type: proposal
title: compile-roles writes the allowed commands into each agent
status: done
stage: null
touches: [INS-006]
violates: []
depends_on: []
changed: [INS-006/R3, INS-006/S1, INS-006/S2, INS-006/S3, INS-006/S4, INS-006/S5, INS-006/S6, INS-006/S7, INS-006/S8, INS-006/S9, INS-006/S10, INS-006/S11, INS-006/S12, INS-006/S13, INS-006/S14, INS-006/S15, INS-006/S16, INS-006/S17, INS-006/S18]
questions: []
---
Self-hosting finding I13. compile-roles reads the Bash(...) entries of config dispatchCommand and writes them into every stage agent's instructions as the commands it may run, with spec written as its full bundled path, and a line that a refused command is refused on its own. Then a model never guesses a command form that is not allowed, and never concludes Bash is off. lint --ci (L021) treats the agents as stale when dispatchCommand changes.
