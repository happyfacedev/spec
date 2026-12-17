---
id: PROP-255
type: proposal
title: Plan and admission fail closed on unreadable path evidence, with the PROP-244 final-review follow-ups
status: done
stage: null
touches: [TKT-011, PIP-002, PIP-031]
violates: []
depends_on: []
changed: [INV-022, PIP-002/R2, PIP-002/S15, PIP-031/R1, PIP-031/S6, PIP-031/S15, PIP-031/S16, PIP-045, PIP-045/R1, PIP-045/S1, PIP-045/S2, PIP-045/S3, PIP-045/S4, TKT-011/R2, TKT-011/R3, TKT-011/S28]
questions: []
---
F1 unreadable path evidence in plan and admission fails closed or warns (and the spec says so); F2 delete the dead `footprint()` wrapper; F3 tests for unit-and-path double match, a done-unmerged path overlap, and F1; F4 measure plan cost with 100+ tickets (git per branch). Update the PROP-244 ticket text (F6 stale). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
