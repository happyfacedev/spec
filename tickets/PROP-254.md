---
id: PROP-254
type: proposal
title: Every stage-config read that decides how much checking a change gets uses the base revision
status: open
stage: null
touches: [PIP-024, PIP-034, PIP-026]
violates: []
depends_on: []
changed: [ADR-083, FMT-002, FMT-002/R18, FMT-002/R19, FMT-002/S29, FMT-002/S30, FMT-002/S31, INS-001, INV-003, INV-016, INV-023, PIP-002, PIP-002/R6, PIP-002/S5, PIP-002/S23, PIP-002/S32, PIP-005, PIP-005/R5, PIP-005/R8, PIP-005/S15, PIP-005/S18, PIP-006, PIP-006/R6, PIP-006/R7, PIP-006/R11, PIP-006/R13, PIP-006/S11, PIP-006/S15, PIP-006/S19, PIP-006/S22, PIP-006/S30, PIP-007, PIP-008, PIP-008/R12, PIP-008/S4, PIP-008/S5, PIP-008/S6, PIP-008/S9, PIP-008/S11, PIP-008/S20, PIP-008/S26, PIP-008/S29, PIP-009, PIP-009/R5, PIP-009/S23, PIP-012, PIP-012/R11, PIP-012/S22, PIP-013, PIP-013/R5, PIP-013/S4, PIP-014, PIP-014/R1, PIP-014/S1, PIP-017, PIP-017/R20, PIP-017/S24, PIP-017/S25, PIP-022, PIP-022/R1, PIP-022/S4, PIP-024, PIP-024/R2, PIP-024/S1, PIP-024/S12, PIP-025/S1, PIP-025/S2, PIP-025/S3, PIP-025/S4, PIP-025/S5, PIP-025/S6, PIP-026, PIP-026/R1, PIP-026/R2, PIP-026/R5, PIP-026/R6, PIP-026/S1, PIP-026/S3, PIP-026/S7, PIP-026/S8, PIP-026/S10, PIP-030, PIP-030/R1, PIP-030/S7, PIP-032, PIP-032/R1, PIP-032/S1, PIP-032/S7, PIP-033, PIP-033/R1, PIP-033/S1, PIP-034, PIP-034/R1, PIP-034/S2, PIP-036, PIP-036/R4, PIP-036/S3, PIP-036/S4, PIP-036/S5, PIP-036/S15, PIP-036/S21, PIP-037, PIP-037/R1, PIP-037/R2, PIP-037/S1, PIP-037/S2, PIP-037/S3, PIP-037/S5, PIP-037/S6, PIP-041, PIP-041/R1, PIP-041/R2, PIP-041/R3, PIP-041/R5, PIP-041/R8, PIP-041/S1, PIP-041/S6, PIP-041/S11, PIP-041/S15, PIP-041/S19, PIP-041/S20, PIP-041/S21, PIP-043, PIP-043/R2, PIP-043/S8, PIP-044/S7, PIP-046, PIP-046/R1, PIP-046/R2, PIP-046/R3, PIP-046/R4, PIP-046/S1, PIP-046/S2, PIP-046/S3, PIP-046/S4, PIP-046/S5, PIP-046/S6, PIP-046/S7, PIP-046/S8, PIP-046/S9, PIP-046/S10, PIP-046/S11, PIP-046/S12, PIP-046/S13, PIP-046/S14, PIP-046/S15, PIP-046/S16, WSP-010/S3, format.Config, format.Config.alwaysRunTestGlobs, format.Config.baseBranch, format.Config.checkCache, format.Config.checkCommands, format.Config.fullSuiteGlobs, format.Config.scenarioTestCommand, format.Config.stageTestCommand, format.Config.testCommand, format.Config.testTimeout, pipeline.StageRecord, pipeline.StageRecord.routingBase, pipeline.StageStartRecord, pipeline.StageStartRecord.routingBase, pipeline.StageStartRecord.routingEvidence]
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
    answer: "Coordinator triage at /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-254-triage.md: the 11 class-B fixture failures are the tester's (fix per the table); the 13 class-A pass in isolation. Then the implementer fixes the 2 class-C items in the same file."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: The full stage check also rejected legacy base diagnostics, merge recovery and model checks. It recorded 29 initial failures and 11 failures in its name-filtered rerun. The required full validation is still open.
    default: null
    cites: [PIP-036/S21, PIP-044/S7, WSP-010/S3, PIP-036/S15, PIP-036/S3, PIP-036/S4]
    answer: "Coordinator triage at /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-254-triage.md classified all 29: A 13 flaky/load (pass alone), B 11 fixture (tester), C 5 code (implementer: add 'could not resolve <base>' after 'base ref <base> does not exist' in stagePolicyProblems; drop the stale StageStartRecord entry from traceability/exports-classified.json), D 0. Route: tester (B + the S21 test deleting the ref after admission), then implementer (C)."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: |-
      Update these twelve fixture cases against the committed base policy and recorded routing evidence.
      1. PIP-008/S20 (advance-record.test.ts, refusal setup). Merge the model and entry count into the existing implementer admission record. Expect routingBase to survive measure cleanup.
      2. PIP-025/S1 (advance-record.test.ts). Preserve routingBase when remembered() injects the model. Include it in the cleanup assertion.
      3. PIP-025/S3 (advance-record.test.ts). Preserve routingBase when editing model metadata. Construct older-pin fixtures as stages whose route was never written, before any admission sidecar exists.
      4. PIP-044/S7 (merge-recovery-suite.ts, part 1). Invalidate the authoritative committed routing source to exercise the uncounted refusal. A ticket-only baseBranch edit leaves the route from committed main usable under PIP-046/R1.
      5. WSP-010/S3 (merge-recovery-suite.ts, part 2). Add a real code edit to the recovery fixture so it meets the risky-change premise and requires the full suite before review.
      6. PIP-036/S15 (model-mismatch.test.ts). Use a linked ticket worktree and keep main checked out in the primary worktree so the real next start can admit the stage.
      7. PIP-036/S21 (stage-base-config.test.ts, missing config). Admit against a valid base, then remove its committed config. Assert the PIP-046/R3 problem followed by the S21 problem.
      8. PIP-036/S21 (stage-base-config.test.ts, invalid config). Admit against a valid base, then corrupt its committed config. Assert the PIP-046/R3 problem followed by the S21 problem.
      9. PIP-036/S21 (stage-base-config.test.ts, implementer hand-off). Admit against a valid base before removing its config. Assert both diagnostics in order, the unchanged stage, and the empty command log.
      10. PIP-002/S32 (ticket-start-rules.test.ts). Preserve the required first routingBase history copy when writing fixture history, or record the first stage through the CLI to reach the intended overlap refusal.
      11. PIP-002/S5 (ticket-start-stash.test.ts). Give TASK-102 previously recorded routing evidence so it can move the checkout during the paused start.
      12. PIP-036/S21 (stage-base-config.test.ts, unresolved ref). Admit against a valid ref, then delete the recorded ref. Assert that both check-report and advance give "base ref <base> does not exist" immediately followed by "could not resolve <base>". Its changes are kept in git stash "PROP-254 implementer: blocked"; the next implementer stage gets them back.
    default: null
    cites: [PIP-008/S20, PIP-025/S1, PIP-025/S3, PIP-044/S7, WSP-010/S3, PIP-036/S15, PIP-036/S21, PIP-002/S32, PIP-002/S5]
    answer: "Owner decision: spec first. The CI-only model guard (npm run models -- --guard main) fails on this branch (I91): (1) invariant 'report checks precede recording' (stage_order.invariants.ts) is VIOLATED on 'bug default -> tester done missing evidence' — decide whether the invariant or the model/code is wrong under PIP-046/R3 and fix the spec side; (2) the surface inventory lists the implementer's sidecar '.git/spec/stages/<ticket>.routing' (src/io/ticket-state.ts:185) as unnamed — specify it as a contract member (the round-3 review follow-up 'retained first-write evidence'); (3) two invariant edits need an accepted ADR approving digests 4baf1d6d… (intake binds a report…) and 93487190… (report checks precede recording) plus models/approvals.json entries — recompute after your edits. Then the tester takes the twelve fixture fixes saved at /Users/alexpavelm/dev/happyface/spec.worktrees/_stage-tasks/PROP-254-fixture-list.md, then the implementer."
    raised_by: implementer
  - id: Q6
    kind: blocker
    text: The grouped report-details tests in advance-scenarios-suite.ts reuse a primary checkout on ticket/TASK-101 after PIP-008/S4, then expect first admission for TASK-102, TASK-103 and PROP-202 to succeed. PIP-046/S6 requires exit 3 and restoration of the previous ticket branch. Give the cases separate fixtures or return the primary checkout to main before each ticket's first start. All three pass individually.
    default: null
    cites: [PIP-046/S6, PIP-008/S5, PIP-008/S6, PIP-008/S9]
    answer: "Tester: give each grouped report-details case in advance-scenarios-suite.ts a primary checkout on main before its ticket's first start (or a fresh fixture), per PIP-046/S6. Sweep ALL test files for shared fixtures that start a second ticket while the primary checkout is on another ticket's branch, and fix every one in this stage."
    raised_by: implementer
  - id: Q7
    kind: blocker
    text: "The shared primary checkout in pipeline.test.ts remains on ticket/BUG-301 after reviewer approval. TASK-103's first start correctly exits 3, and its dependent report cases and the later protected-file case fail in sequence. Start the TASK-103 group from main or give it a fresh fixture. All four cases pass when run together from a fresh fixture. Its changes are kept in git stash \"PROP-254 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-046/S6, PIP-008/S10, PIP-008/S11, PIP-008/S12, PIP-008/S13]
    answer: "Tester: start the TASK-103 group in pipeline.test.ts from main (or a fresh fixture); covered by the Q6 sweep. Then implementer confirms from its stash."
    raised_by: implementer
  - id: Q8
    kind: blocker
    text: 'The tests-only hand-off limit is reached. The shared fixtures in advance-scenarios-suite.ts and pipeline.test.ts (and any like them) must start each ticket from main per PIP-046/S6; a person must send this back to the tester. Its changes are kept in git stash "PROP-254 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [PIP-046/S6, PIP-008/R13]
    answer: "Tester: fix every shared fixture that starts a second ticket while the primary checkout is on another ticket's branch (advance-scenarios-suite.ts report-details group, pipeline.test.ts TASK-103 group, and any others the sweep finds), per PIP-046/S6; see Q6 and Q7. Then the implementer confirms from its stash."
    raised_by: implementer
---
(I34, I53; PROP-249 final review): every stage-config read that decides how much checking a change gets uses the base revision: PIP-024/R2, PIP-034/R1, PIP-026/R1, stage `baseBranch`, testTimeout. An unreadable base config fails closed. Add a lint or guard that flags `?? ws.config` fallbacks in gate code. (From the 2026-12-17 process review: _research/backlog-triage.md and process-log.md.)
