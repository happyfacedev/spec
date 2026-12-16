---
id: TASK-004
type: task
title: spec verify-history gives the same answer with far fewer git processes
status: done
stage: null
touches: [INS-016]
violates: []
depends_on: []
changed: []
questions: []
---
Review of 2026-11-10. spec verify-history on this repository took 1 min 58 s for 105 first-parent commits (36 s user, 31 s system): about 1.1 s per commit, growing with every merge, and it is the check CI is meant to run on every push. The time is process spawning: src/cli/enforcement.ts runs several git commands per commit and per side commit. What I want: the same offenders, the same output and the same exit codes, from fewer git processes: read commit metadata, parents and changed paths for the whole range in batched calls, and read each commit or tree once however many checks need it. No cache between runs: a file saying which commits were already verified would be a new input an attacker could forge, and would need a proposal. No behaviour, scenario or message changes. Report the time before and after on this repository's history; the aim is under 20 s.
