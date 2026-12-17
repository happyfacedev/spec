---
id: PROP-254
type: proposal
title: Every stage-config read that decides how much checking a change gets uses the base revision
status: blocked
stage: null
touches: [PIP-024, PIP-034, PIP-026]
violates: []
depends_on: []
changed: []
questions:
  - id: Q1
    kind: blocker
    text: The brief requires preserving PIP-041/S20, which requires an unfiltered test run and stage-tree evidence after the committed config read fails. Its fixture makes the same commit the base tip and merge base and removes the config blob. Neither revision can supply format.Config.testCommand or format.Config.testTimeout. Authorize updating S20 and its companion fallback rules for fail-closed behaviour, or specify an authoritative config source for that run.
    default: null
    cites: [PIP-041/S20, PIP-041/R5, PIP-026/R1, PIP-034/R1, format.Config.testCommand, format.Config.testTimeout, FMT-002/S30, PIP-043/S8]
    answer: null
    raised_by: spec-writer
---
(I34, I53; PROP-249 final review): every stage-config read that decides how much checking a change gets uses the base revision: PIP-024/R2, PIP-034/R1, PIP-026/R1, stage `baseBranch`, testTimeout. An unreadable base config fails closed. Add a lint or guard that flags `?? ws.config` fallbacks in gate code. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
