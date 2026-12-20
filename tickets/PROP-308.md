---
id: PROP-308
type: proposal
title: Installed role prompts that lag the pinned CLI are reported
status: open
stage: null
touches: [PIP-017]
violates: []
depends_on: []
changed: []
questions: []
---
From process review 2026-12-20-5: this repository's installed spec/roles/implementer.md and tester.md lack four instructions the shipped roles/*.md have (run only the ticket's scenario tests, run applicable checkCommands, list only unit IDs under changed, never run package managers); nothing reports this except running `spec init --update-roles`. Have `spec gaps` (and session-start) report each installed role prompt that differs from the pinned CLI's shipped prompt beyond the project's .local.md additions, one line per prompt with the exact `spec init . --update-roles` command. Then update this repository's installed prompts through the ticket.
