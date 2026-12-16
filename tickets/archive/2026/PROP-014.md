---
id: PROP-014
type: proposal
title: A misconfigured hook exits 1 so the session goes on
status: done
stage: null
touches: [INS-007]
violates: []
depends_on: []
changed: [INS-006, INS-007, INS-007/R1, INS-007/S1, INS-007/S2, INS-007/S3, INS-007/S4, INS-007/S5, install.UnknownHarness, install.UnknownHookEvent]
questions: []
---
Review 2026-10-29, INS-007#Q1: an unknown harness or event exits 1 with its message, like unreadable input, instead of 2, which Claude Code treats as blocking. Blocking an edit on purpose keeps exit 2.
