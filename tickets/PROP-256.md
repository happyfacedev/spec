---
id: PROP-256
type: proposal
title: Landing checks that committed generated files match a fresh build
status: open
stage: null
touches: [WSP-012]
violates: []
depends_on: []
changed: [WSP-012/S1, WSP-012/S3, WSP-012/S4, WSP-012/S7, WSP-012/S8, WSP-012/R5]
questions: []
---
When the base revision configures a generated-files command, landing checks that the candidate's committed generated files match a fresh build using the base revision's command and globs (I40). This repository's globs cover both committed CLI bundle trees (`.spec/bin/**`, `plugin/scripts/**`). (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)

Generated paths are exempt from risk review, so the check also runs for generated-only changes. A mismatch or incomplete check leaves the batch unpublished and its tickets unclosed. A project with no configured generated-files command skips the check.
