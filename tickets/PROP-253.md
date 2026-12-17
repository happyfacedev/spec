---
id: PROP-253
type: proposal
title: A gate manifest's known text cannot forge a model-failure evidence line, with the PROP-249 final-review follow-ups
status: blocked
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: [PIP-032/S3, PIP-036/R3, PIP-036/R4, PIP-036/R5, PIP-036/R6, PIP-036/R7, PIP-036/R8, PIP-036/S5, PIP-036/S6, PIP-036/S12, PIP-036/S13, PIP-036/S15, PIP-036/S16, PIP-036/S17, PIP-036/S18, PIP-036/S19]
questions:
  - id: Q1
    kind: blocker
    text: S6 and S12 require spec/config.json to add the protocol control globs listed in src/core/protocol-controls.json. The implementer brief reserves spec edits for the spec-writer.
    default: null
    cites: [PIP-036/S6, PIP-036/S12, PIP-036/R8]
    answer: null
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: The wrapper permits editing the governed runner, but the project's models/** test glob classifies models/run.ts and models/quint.ts as tester-owned under PIP-005/R1. Recording the runner changes needs a coordinator decision.
    default: null
    cites: [PIP-005/R1, PIP-036/R3, PIP-036/R7]
    answer: null
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: tests/models/quint.test.ts still expects 4/5 checks and MISSING inv_holds after a violation. R3 requires the follow-up check, which completes the fifth result.
    default: null
    cites: [PIP-036/S4, PIP-036/S16, PIP-036/R3]
    answer: null
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: 'tests/cli/check-commands.test.ts changes the command on the ticket and expects that command on advance. Change the command at the base tip to test cache invalidation under S19. Its changes are kept in git stash "PROP-253 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-037/S3, PIP-036/S19]
    answer: null
    raised_by: implementer
---
a newline inside a manifest's `known` text can forge a `SPEC_MODEL_FAILURES` evidence line that hides a tool error. Fix it. Bundle the other PROP-249 final-review items: add `models/completeness/*` to the control list, give a new invariant in an existing run its evidence, state the base-config rule in PIP-036/R4 and S5, and note the old-pinned-bundle upgrade. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
