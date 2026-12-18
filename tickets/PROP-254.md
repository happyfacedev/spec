---
id: PROP-254
type: proposal
title: Every stage-config read that decides how much checking a change gets uses the base revision
status: blocked
stage: null
touches: [PIP-024, PIP-034, PIP-026]
violates: []
depends_on: []
changed: [FMT-002, FMT-002/R18, FMT-002/R19, FMT-002/S29, FMT-002/S30, FMT-002/S31, INS-001, INV-003, INV-016, INV-023, PIP-002, PIP-002/R6, PIP-002/S23, PIP-005, PIP-005/R5, PIP-005/R8, PIP-005/S15, PIP-005/S18, PIP-006, PIP-006/R6, PIP-006/R7, PIP-006/R11, PIP-006/R13, PIP-006/S11, PIP-006/S15, PIP-006/S19, PIP-006/S22, PIP-006/S30, PIP-007, PIP-008, PIP-008/R12, PIP-008/S26, PIP-008/S29, PIP-009, PIP-009/R5, PIP-009/S23, PIP-012, PIP-012/R11, PIP-012/S22, PIP-013, PIP-013/R5, PIP-013/S4, PIP-014, PIP-014/R1, PIP-014/S1, PIP-017, PIP-017/R20, PIP-017/S24, PIP-017/S25, PIP-022, PIP-022/R1, PIP-022/S4, PIP-024, PIP-024/R2, PIP-024/S1, PIP-024/S12, PIP-026, PIP-026/R1, PIP-026/R2, PIP-026/R5, PIP-026/R6, PIP-026/S1, PIP-026/S3, PIP-026/S7, PIP-026/S8, PIP-026/S10, PIP-030, PIP-030/R1, PIP-030/S7, PIP-032, PIP-032/R1, PIP-032/S1, PIP-032/S7, PIP-033, PIP-033/R1, PIP-033/S1, PIP-034, PIP-034/R1, PIP-034/S2, PIP-036, PIP-036/R4, PIP-036/S5, PIP-037, PIP-037/R1, PIP-037/R2, PIP-037/S1, PIP-037/S2, PIP-037/S3, PIP-037/S5, PIP-037/S6, PIP-041, PIP-041/R1, PIP-041/R2, PIP-041/R3, PIP-041/R5, PIP-041/R8, PIP-041/S1, PIP-041/S6, PIP-041/S11, PIP-041/S15, PIP-041/S19, PIP-041/S20, PIP-041/S21, PIP-043, PIP-043/R2, PIP-043/S8, PIP-046, PIP-046/R1, PIP-046/R2, PIP-046/R3, PIP-046/R4, PIP-046/S1, PIP-046/S2, PIP-046/S3, PIP-046/S4, PIP-046/S5, PIP-046/S6, PIP-046/S7, PIP-046/S8, PIP-046/S9, PIP-046/S10, PIP-046/S11, PIP-046/S12, PIP-046/S13, PIP-046/S14, PIP-046/S15, PIP-046/S16, format.Config, format.Config.alwaysRunTestGlobs, format.Config.baseBranch, format.Config.checkCache, format.Config.checkCommands, format.Config.fullSuiteGlobs, format.Config.scenarioTestCommand, format.Config.stageTestCommand, format.Config.testCommand, format.Config.testTimeout, pipeline.StageRecord, pipeline.StageRecord.routingBase, pipeline.StageStartRecord, pipeline.StageStartRecord.routingBase]
questions:
  - id: Q1
    kind: blocker
    text: The brief requires preserving PIP-041/S20, which requires an unfiltered test run and stage-tree evidence after the committed config read fails. Its fixture makes the same commit the base tip and merge base and removes the config blob. Neither revision can supply format.Config.testCommand or format.Config.testTimeout. Authorize updating S20 and its companion fallback rules for fail-closed behaviour, or specify an authoritative config source for that run.
    default: null
    cites: [PIP-041/S20, PIP-041/R5, PIP-026/R1, PIP-034/R1, format.Config.testCommand, format.Config.testTimeout, FMT-002/S30, PIP-043/S8]
    answer: "Owner decision (D13, fail closed): when the base revision's committed config is missing, unreadable or invalid, the stage refuses with a configuration problem and runs NO test command. It must not fall back to the branch's own config for testCommand or testTimeout. Update PIP-041/S20 and R5, FMT-002/S30, and any companion fallback rule (PIP-026/R1, PIP-034/R1) to that behaviour. PIP-043/S8 already fails closed for review policy; make test policy consistent with it."
    raised_by: spec-writer
  - id: Q2
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-254 proceed?
    default: null
    cites: []
    answer: "Owner decision: one more narrow spec round, scoped to the single open finding. For the first admission (and a legacy check) when the primary checkout holds the ticket's own branch after a direct spec ticket start (PIP-002/S17, R6): read baseBranch and the committed base config from the tip of the branch the tree was on BEFORE the switch, if that was not a ticket branch; if it was a ticket branch, refuse with the PIP-005/S22 could-not-run outcome and restore the previous branch (extend PIP-002/R6's restore list). Add one scenario: start a ticket from the main tree on main (the S17 flow) ending with routingBase written to main's tip. Nothing else in this round; the two follow-ups stay follow-ups. If the next review finds anything beyond this, record it as a follow-up and approve."
    raised_by: overseer
  - id: Q3
    kind: blocker
    text: The PIP-008/S20 and PIP-025/S1 and S3 fixtures overwrite or remove a new admission record to simulate older model metadata. PIP-046/R1 requires that record to retain routingBase and refuses its loss. Set model metadata without erasing routingBase and use a genuinely legacy stage for the older-pin cases.
    default: null
    cites: [PIP-008/S20, PIP-025/S1, PIP-025/S3, PIP-046/R1, PIP-046/S14]
    answer: null
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: The full stage check also rejected legacy base diagnostics, merge recovery and model checks. It recorded 29 initial failures and 11 failures in its name-filtered rerun. The required full validation is still open.
    default: null
    cites: [PIP-036/S21, PIP-044/S7, WSP-010/S3, PIP-036/S15, PIP-036/S3, PIP-036/S4]
    answer: null
    raised_by: implementer
---
(I34, I53; PROP-249 final review): every stage-config read that decides how much checking a change gets uses the base revision: PIP-024/R2, PIP-034/R1, PIP-026/R1, stage `baseBranch`, testTimeout. An unreadable base config fails closed. Add a lint or guard that flags `?? ws.config` fallbacks in gate code. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
