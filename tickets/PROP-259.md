---
id: PROP-259
type: proposal
title: Role briefs take their allowed paths from codeGlobs, and config edits a rule names go to a role
status: open
stage: null
touches: [PIP-005, PIP-017]
violates: []
depends_on: []
changed: []
questions: []
---
(I10, I38, I42): role briefs derive their allowed paths from `codeGlobs` (so `models/run.ts`, `roles/*.md` and the build command are listed), and config edits that a spec rule names are routed to a role. The implementer's `npm run build` is still missing from `implementer.local.md`. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
