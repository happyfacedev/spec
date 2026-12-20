---
id: TASK-025
type: task
title: PIP-045/S4's test gives each variant its own time limit
status: done
stage: null
touches: [PIP-045]
violates: []
depends_on: []
changed: [PIP-045/S4]
questions: []
---
Test-only fix for red CI on main (D14). Runs 50602209006 (eb0c7ca7, TASK-022) and 50603525832 (PROP-287 PR) both failed only on Node 24: tests/cli/path-evidence.test.ts 'PIP-045/S4 The configured ref determines the base for overlap' timed out at its 120 s limit (146 s). The test loops over two namesContract variants and several base options inside one `it`, so every variant shares one limit: it took 36 s (Node 22) / 55 s (Node 24) at 59ac8194 and 61 s / 146 s now; locally 20.5 s -> 25.2 s. Split the variants into separate tests with the repository's existing partition helper (tests/cli/partitioned-it.ts; see how other files use it) so each variant has its own TIMEOUT, keeping the scenario-ID title convention and every assertion unchanged. No source change.
