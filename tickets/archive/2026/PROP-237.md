---
id: PROP-237
type: proposal
title: On a bug, the tester may correct a model's intent check that encodes the bug, with the guard's approval
status: absorbed
resolved_by: ADR-081
stage: null
touches: [PIP-005, PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
Model intent files (`models/**/*.invariants.ts`) are spec files, and only a proposal's spec-writer may change spec files (PIP-005/R2). When a model's intent check was fitted to buggy behaviour, a bug ticket cannot fix the code without breaking the model, and no stage may correct the check: on 2026-12-16 BUG-012's fix breaks the stage-order witness "documented citation beats tests mark", which expects the routing PIP-001/S36 calls wrong. Want: on a bug, the tester may change an intent check only so that it agrees with a scenario the bug's `violates` lists, citing that scenario; the change still needs the guard's approval like any weakening, and the reviewer checks it. Everything else about spec files on bugs stays as it is.
