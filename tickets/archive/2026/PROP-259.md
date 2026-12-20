---
id: PROP-259
type: proposal
title: Role briefs take their allowed paths from codeGlobs, and config edits a rule names go to a role
status: done
stage: null
touches: [PIP-005, PIP-017]
violates: []
depends_on: []
changed: [PIP-005, PIP-006/R6, PIP-006/S15, PIP-008/S30, PIP-012/S2, PIP-012/S29, PIP-013/S11, PIP-016/S5, PIP-017, PIP-017/R21, PIP-017/R22, PIP-017/R23, PIP-017/R24, PIP-017/S26, PIP-017/S27, PIP-017/S28, PIP-017/S29]
questions: []
---
(I10, I38, I42): role briefs derive their allowed paths from `codeGlobs` (so `models/run.ts`, `roles/*.md` and the build command are listed), and config edits that a spec rule names are routed to a role. The implementer's `npm run build` is still missing from `implementer.local.md`. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)

From PROP-264: Writer, tester and reviewer briefs carry the checklist learned on 2026-12-17

(I21, I24, I27, I29, I39, I43, I45): check each pinned shape against the pinned CLI in a fixture; for every Then, name the wrong implementation that would fail it; search for the old mechanism when removing a rule; search for rules that state a routing the new feature overrides; give the exact merge-base diff command in review briefs; mention code-map traceability for a new contract. Role files only. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
