---
id: PROP-253
type: proposal
title: A gate manifest's known text cannot forge a model-failure evidence line, with the PROP-249 final-review follow-ups
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
a newline inside a manifest's `known` text can forge a `SPEC_MODEL_FAILURES` evidence line that hides a tool error. Fix it. Bundle the other PROP-249 final-review items: add `models/completeness/*` to the control list, give a new invariant in an existing run its evidence, state the base-config rule in PIP-036/R4 and S5, and note the old-pinned-bundle upgrade. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
