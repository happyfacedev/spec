---
id: PROP-257
type: proposal
title: "Model runner and guard edits get the final review: testGlobs owns only tester inputs under models"
status: open
stage: null
touches: [FMT-002, PIP-043, PIP-005]
violates: []
depends_on: []
changed: [FMT-002/S32, INS-015/R1, INS-015/S1, INS-015/S35, PIP-005/R9, PIP-005/S21, PIP-005/S22, PIP-036/R1, PIP-036/S1, PIP-036/S15, PIP-043/S11]
questions: []
---
` ownership**: narrow `testGlobs` to tester-owned model inputs (fault files and fixtures) so runner, guard and completeness edits get the final review. A config-and-ownership change, so it is itself risky under D13. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
