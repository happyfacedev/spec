---
id: PROP-088
type: proposal
title: A documented scenario's test may fail once the ticket's implementer has run
status: done
stage: null
touches: [PIP-006]
violates: []
depends_on: []
changed: [INV-004, PIP-006, PIP-006/R9, PIP-006/R10, PIP-006/S26, PIP-006/S29, PIP-006/S37, PIP-006/S38, PIP-014, PIP-014/R4, PIP-014/S8, PIP-014/S9]
questions: []
---
Measured on this repo (SELF-HOSTING P60). PROP-083 listed PIP-012/S29 under `documents:` because the build before it always gave the full delta. The ticket's own narrowing code then made S29 breakable, and the reviewer's C4 regression tests for it had to fail first. check-report refused them ('the spec-writer listed PIP-012/S29 under documents as behaviour the code already has'). Routing it cost a blocked tester stage, a spec-writer round that only rewrote the documents list, and a spec review of an unchanged spec. Change: the documents exemption (a documented scenario's tests must pass) applies only until the ticket's first implementer stage. After that, a failing test of a documented scenario is checked like any test-first test.
