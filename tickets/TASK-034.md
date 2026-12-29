---
id: TASK-034
type: task
title: The model baseline knows the file for a kept stage
status: open
stage: null
touches: [PIP-060]
violates: []
depends_on: []
changed: []
questions: []
---
From the review of PROP-347. PROP-346 (commit 8613b601) added the file `.git/spec/stages/<ticket>.kept` in `src/io/ticket-state.ts`. The full model run names it as listed neither in the spec nor in the model baseline.

Wanted: the full model run is clean again, with the file listed where the others of its kind are. If that changes an existing check of a model, or needs an accepted decision, stop: the owner has to approve it first.
