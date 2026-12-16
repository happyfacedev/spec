---
id: PROP-032
type: proposal
title: Run logs show each stage, not only the overseer's summary
status: done
stage: null
touches: [WSP-005]
violates: []
depends_on: []
changed: [WSP-005, WSP-005/R7, WSP-005/S1, WSP-005/S2, WSP-005/S3, WSP-005/S4, WSP-005/S5, WSP-005/S6, WSP-005/S7, WSP-005/S8, WSP-005/S9, WSP-005/S10, WSP-005/S12, WSP-005/S13, WSP-005/S14, WSP-005/S15, WSP-005/S16, WSP-005/S17, WSP-005/S22, WSP-005/S23, WSP-005/S24, workspace.StageEntry, workspace.StageEntry.ended, workspace.StageEntry.problems, workspace.StageEntry.report, workspace.StageEntry.role, workspace.StageEntry.started, workspace.StageEntry.transcript]
questions:
  - id: Q1
    kind: blocker
    text: "The implementer stage ended with an invalid report: tests fail (exit 1): WSP-005/S9 Each run is logged under the repository's git folder. Review the uncommitted changes, then answer to resume."
    default: null
    cites: []
    answer: "Not flaky: your change loses stderr in the run log. WSP-005/S9 fails 3 of 3 runs of tests/cli in this worktree and passes 3 of 3 on main (expected the log to contain to-err). Keep stdout and stderr both piped into the log until the run closes, then finish."
    raised_by: implementer
---
Self-hosting finding I12. Each dispatched run's log records, per stage, the role, the start and end time, the subagent transcript path, and the stage's report or the problems check-report found. Today the log holds only the overseer's final message, so a failed stage has to be diagnosed from transcripts by hand.
