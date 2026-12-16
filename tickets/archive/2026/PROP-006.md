---
id: PROP-006
type: proposal
title: A symlinked CLI finds its spec root, and the no-root message says what it needs
status: done
stage: null
touches: [CLI-002]
violates: []
depends_on: []
changed: [CLI-001, CLI-002, CLI-002/R1, CLI-002/R3, CLI-002/S1, CLI-002/S2, CLI-002/S3, CLI-002/S4, CLI-002/S5, CLI-002/S6, CLI-002/S7, CLI-002/S8, CLI-002/S9, CLI-002/S10, CLI-002/S11, CLI-002/S12, CLI-002/S13, CLI-002/S14, CLI-002/S15, CLI-002/S16, CLI-002/S17, CLI-002/S18, CLI-006, CLI-006/S3, cli.NoSpecRoot, cli.Run, cli.Run.launcher]
questions: []
---
Review 2026-10-29. CLI-002#Q1: root resolution follows the launcher's symlink to the real file before looking for the skill folder. CLI-002#Q3: the no-spec-root message says the bundled CLI needs its skill folder to hold skill.json (with specRoot) or config.json.
