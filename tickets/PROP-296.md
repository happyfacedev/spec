---
id: PROP-296
type: proposal
title: Briefs offer a tests-only hand-off only where a tester stage exists
status: open
stage: null
touches: [PIP-008, PIP-017, PIP-057]
violates: []
depends_on: []
changed: [PIP-008/R15, PIP-008/S30, PIP-017/R23, PIP-017/S28]
questions: []
---
From process review 2026-12-20-2, section 3 item 4. After PROP-259 and PROP-166: src/core/brief.ts:1055-1070 shows 'Tests-only hand-off N of M' progress even for tasks and build-lane tickets, which have no tester stage, while src/core/report.ts:290-292 rejects tests: true there; TASK-024's actual implementer brief said '1 of 4' (I146 showed check-report rejecting tests: true on a task). Show hand-off progress and advice only when the ticket has a tester stage. Align PIP-008/S30's text with the shipped implementer prompt's tester-owned-diagnostics wording (known drift since PROP-259). Remove direct Vitest advice and the promise of full stage coverage from spec/roles/implementer.local.md:5 and spec/roles/tester.local.md:9, and assert the composed task text against src/cli/next.ts:247. Can mislead a stage into an impossible route (D20 stuck risk).
