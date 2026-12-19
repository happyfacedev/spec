---
id: TASK-020
type: task
title: PIP-036/S23's intent-check tests pass on the first run under load
status: absorbed
absorbed_into: BUG-018
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
Test-only hardening. tests/cli/intent-checks.test.ts (or wherever PIP-036/S23 lives) 'PIP-036/S23 An unapproved weakening refuses the stage against its comparison base' failed and then passed on the flaky rerun in four stage and merge runs on 2026-12-19 (PROP-191 x3, PROP-283), both its '(command exit 3)' and '(unstaged)' variants. Find the nondeterminism (timing, shared temp state, parallel fixtures, git index locks) and make it pass reliably under load without changing its assertions or scenario. Verify with 10 runs while another suite runs.
