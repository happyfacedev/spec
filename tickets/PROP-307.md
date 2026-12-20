---
id: PROP-307
type: proposal
title: A dry run shows what a stage check would run
status: open
stage: null
touches: [PIP-041, PIP-026, PIP-037, CLI-001]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-5 (draft A). PROP-291's helper scan passed all fixture tests while selecting nothing on the real repo (I172-I175); nothing showed it until the owner ran a probe by hand. `spec check-report <role> <TICKET> --plan` runs no test and takes no test turn; for the stage tree and the proof tree it prints the mode (selected or full), the reason (PIP-026/R7's words), files selected out of the inventory, their file-seconds against the half limit, helper importers, uncertain tests, code-linked files and scan time; `--format json` gives the same. `spec next` adds one line to an editing task when the ticket's diff already forces the full suite. This becomes the acceptance number for selection tickets (PROP-303) and lets a delegate see the cost of editing a shared helper before it does.
