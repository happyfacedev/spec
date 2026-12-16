---
id: PROP-027
type: proposal
title: orchestrate shows --depth and reports what it left unmerged
status: done
stage: null
touches: [WSP-008]
violates: []
depends_on: []
changed: [WSP-008, WSP-008/R2, WSP-008/R3, WSP-008/S1, WSP-008/S2, WSP-008/S3, WSP-008/S4, WSP-008/S5, WSP-008/S6, WSP-008/S7, WSP-008/S8, WSP-008/S9, WSP-008/S10, WSP-008/S11, WSP-008/S12, WSP-008/S13, WSP-008/S14, WSP-008/S15, WSP-008/S16, WSP-008/S17, WSP-008/S18, WSP-008/S19, WSP-008/S20, WSP-008/S21, WSP-008/S22, WSP-008/S23, workspace.Orchestrate, workspace.OrchestrateResult, workspace.OrchestrateResult.notMerged]
questions:
  - id: Q1
    kind: preference
    text: Under what heading should orchestrate list tickets it left unmerged when the wave limit ran out?
    default: "Not merged:"
    cites: []
    answer: null
    raised_by: null
  - id: Q2
    kind: blocker
    text: "PROP-027 asks for --depth in the orchestrate usage text, which is CLI-001 S1. The brief touches only WSP-008, so CLI-001 was not changed. Add CLI-001 to the ticket's touches, then its usage line can name --depth. Its changes are kept in git stash \"PROP-027 spec-writer: blocked\"; the next spec-writer stage gets them back."
    default: null
    cites:
      - CLI-001
      - WSP-008
    answer: Leave CLI-001 unchanged. Finish PROP-027 without the usage-line change; naming --depth in orchestrate's usage line moves to PROP-007, which already changes how --depth is handled and runs after PROP-006 on CLI-001.
    raised_by: spec-writer
---
Review 2026-10-29. WSP-008#Q1: the usage text shows orchestrate's --depth. WSP-008#Q2: every asked ticket that was neither merged nor listed for a person is reported, and the run exits 1.
