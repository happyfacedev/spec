---
id: PROP-253
type: proposal
title: A gate manifest's known text cannot forge a model-failure evidence line, with the PROP-249 final-review follow-ups
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: [PIP-032/S3, PIP-036/R3, PIP-036/R4, PIP-036/R5, PIP-036/R6, PIP-036/R7, PIP-036/R8, PIP-036/S5, PIP-036/S6, PIP-036/S12, PIP-036/S13, PIP-036/S15, PIP-036/S16, PIP-036/S17, PIP-036/S18, PIP-036/S19]
questions: []
---
a newline inside a manifest's `known` text can forge a `SPEC_MODEL_FAILURES` evidence line that hides a tool error. Fix it. Bundle the other PROP-249 final-review items: add `models/completeness/*` to the control list, give a new invariant in an existing run its evidence, state the base-config rule in PIP-036/R4 and S5, and note the old-pinned-bundle upgrade. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
