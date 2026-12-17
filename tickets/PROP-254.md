---
id: PROP-254
type: proposal
title: Every stage-config read that decides how much checking a change gets uses the base revision
status: open
stage: null
touches: [PIP-024, PIP-034, PIP-026]
violates: []
depends_on: []
changed: []
questions: []
---
(I34, I53; PROP-249 final review): every stage-config read that decides how much checking a change gets uses the base revision: PIP-024/R2, PIP-034/R1, PIP-026/R1, stage `baseBranch`, testTimeout. An unreadable base config fails closed. Add a lint or guard that flags `?? ws.config` fallbacks in gate code. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
