---
id: PROP-257
type: proposal
title: "Model runner and guard edits get the final review: testGlobs owns only tester inputs under models"
status: done
stage: null
touches: [FMT-002, PIP-043, PIP-005]
violates: []
depends_on: []
changed: [FMT-002/S32, INS-015/R1, INS-015/S1, INS-015/S35, PIP-005/R9, PIP-005/S21, PIP-005/S22, PIP-036/R1, PIP-036/S1, PIP-036/S15, PIP-043/S11]
questions:
  - id: Q1
    kind: blocker
    text: 'The committed base assigns models/APPROVALS.md and models/workspace/README.md to testGlobs. Updating their ownership prose requires a tester-stage edit under the current base. Its changes are kept in git stash "PROP-257 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [FMT-002/S32, PIP-005/R9, PIP-036/R1]
    answer: "Owner decision: defer the two guide edits (models/APPROVALS.md, models/workspace/README.md) to a follow-up after this ticket merges; their replacement text is saved at /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-257-guide-text.md. Implementer: finish without them and report done."
    raised_by: implementer
---
` ownership**: narrow `testGlobs` to tester-owned model inputs (fault files and fixtures) so runner, guard and completeness edits get the final review. A config-and-ownership change, so it is itself risky under D13. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
