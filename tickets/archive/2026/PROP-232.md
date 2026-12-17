---
id: PROP-232
type: proposal
title: spec next stops starting new tickets while too many finished tickets wait to merge
status: absorbed
resolved_by: ADR-081
stage: null
touches: [CLI-007, TKT-011]
violates: []
depends_on: []
changed: []
questions: []
---
Limit work in progress the way a pull system does (Toyota; Little's law): when the number of done-but-unmerged tickets reaches a configured limit (default 3; 0 turns it off), `spec next` and `spec next --start` start no new ticket and say why, while stages of tickets already in progress and merges go on. Measured on 2026-12-16: eight tickets started at once finished their stages within hours of each other and then queued at the merge for up to two hours each, and every extra in-flight ticket made the queue longer. Say how `spec plan` and `spec queue` show the hold, and keep a person's direct start of a named ticket possible.
