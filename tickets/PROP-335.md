---
id: PROP-335
type: proposal
title: A review round is fixed in one stage, and the implementer repairs a listed test
status: done
stage: null
touches: [PIP-001]
violates: []
depends_on: []
changed: [ADR-081, ADR-090, INV-003, INV-013, INV-031, PIP-001, PIP-001/R3, PIP-001/R4, PIP-001/R5, PIP-001/R7, PIP-001/S13, PIP-001/S14, PIP-001/S15, PIP-001/S22, PIP-001/S24, PIP-005, PIP-005/R1, PIP-005/R5, PIP-005/R7, PIP-005/S5, PIP-005/S10, PIP-005/S14, PIP-005/S15, PIP-005/S17, PIP-005/S21, PIP-006/S26, PIP-006/S37, PIP-008/R10, PIP-008/R13, PIP-008/R14, PIP-008/S23, PIP-008/S29, PIP-008/S31, PIP-012/S23, PIP-014, PIP-014/R5, PIP-014/S2, PIP-014/S9, PIP-014/S10, PIP-016, PIP-016/R7, PIP-016/S23, PIP-016/S24, PIP-016/S25, PIP-017/R20, PIP-017/R21, PIP-017/S22, PIP-017/S24, PIP-017/S26, PIP-017/S28, PIP-020/S6, PIP-021/R3, PIP-021/R8, PIP-021/S15, PIP-021/S16, PIP-022/S4, PIP-024, PIP-024/S14, PIP-027/S25, PIP-037/S4, PIP-043, PIP-043/R1, PIP-043/S12, PIP-057/S3, PIP-060/R2, PIP-060/S12, PIP-061, PIP-061/R1, PIP-061/R2, PIP-061/R3, PIP-061/R4, PIP-061/R5, PIP-061/S1, PIP-061/S2, PIP-061/S3, PIP-061/S4, PIP-061/S5, PIP-061/S6, PIP-061/S7, PIP-061/S8, pipeline.Report.testEdits, pipeline.ReviewFinding.spec, pipeline.ReviewFinding.tests, pipeline.StageRecord.result, pipeline.StageRecord.testEdits, pipeline.TestEdit, pipeline.TestEdit.path, pipeline.TestEdit.scenario, pipeline.Verdict]
questions:
  - id: Q1
    kind: blocker
    text: 'spec/modules/pipeline/contracts.md merged cleanly but is 609 lines (593 on main, 585 on the ticket), over the 600-line limit, so spec lint fails with L011. It did not conflict, so this stage may not edit it. It must be shortened or split by at least 9 lines outside this stage, then the merge stage started again. Its changes are kept in git stash "PROP-335 merge: blocked"; the next merge stage can read them, and no stage applies them.'
    default: null
    cites: [PIP-060/R2, INV-003, LNT-015/R2]
    answer: Move the group pipeline.TestEdit (10 lines) out of spec/modules/pipeline/contracts.md into a new file spec/modules/pipeline/contracts/test-edits.md, word for word, as contracts/stats.md does for spec stats. Change nothing else. The merged file is then 599 lines and the merge stage can start again.
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'This merge stage joins main at 3434e56e, where the merged spec/modules/pipeline/contracts.md is 609 lines, over the 600-line limit (L011). Main has since moved the test run contracts out (PROP-345, d6faec62), but a restart keeps the old base. The merge stage must start again from the current main. Its changes are kept in git stash "PROP-335 merge: blocked"; the next merge stage can read them, and no stage applies them.'
    default: null
    cites: [PIP-060/R2, INV-003, LNT-015/R2]
    answer: "Main has PROP-345 now, so the merged contracts.md fits. Start the merge stage again from the current main and join the same six files as before. Q1's answer no longer applies: pipeline.TestEdit stays in contracts.md."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-335 proceed?
    default: null
    cites: []
    answer: "Fix the seven findings of the last spec review, each in the leanest form that keeps one clear rule. Finding 5: prefer dropping the shortcut (a tester's passing stage in a fix round never skips the implementer) if that removes more text than it adds. No new scope."
    raised_by: overseer
  - id: Q4
    kind: blocker
    text: the spec-review asked for changes 4 times; a person must decide. How should PROP-335 proceed?
    default: null
    cites: []
    answer: Apply the two findings of the last spec review (PIP-061/R2 and PIP-057/S3) with the reviewer's text or shorter, and make the model's helper skip only an implementer record that gave up the build lane. Nothing else.
    raised_by: overseer
  - id: Q5
    kind: blocker
    text: the spec-review asked for changes 5 times; a person must decide. How should PROP-335 proceed?
    default: null
    cites: []
    answer: Apply the one finding (PIP-057/S3), as short as possible. Nothing else.
    raised_by: overseer
  - id: Q6
    kind: blocker
    text: the reviewer asked for changes 3 times; a person must decide. How should PROP-335 proceed?
    default: null
    cites: []
    answer: "Merge the ticket as reviewed. Both findings of the fourth review become follow-ups outside this ticket: a working event log someone edited by hand (the guards are no security boundary, INS-015), and a fix proof for a scenario that already passed before the ticket's first implementation, which is rare and can go to a person as a question. The next review checks only that the branch joins main and that nothing else changed since that review."
    raised_by: overseer
---
From a Fable 5.2 process review of Clustr's last two days on spec (126 tickets), accepted by Alex on 25 Dec: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/process-review-fable.md (section cited). Section 2. (1) After a reviewer's 'changes', one fix stage: the implementer may change code, tests, and the spec text of the units a spec:true finding cites; the reviewer reads the fix in three groups (spec, tests, code). A fix needing a new scenario, rule or contract member still goes to the spec-writer, decided from the committed diff. (2) A test the fix stage adds or changes on a tests finding gets the proof run of PIP-024/R2 and R3. (3) The implementer may repair a tester-owned test itself, listing each repair with its scenario in its report; spec refuses unlisted test edits; the reviewer's brief shows them as 'Tests the implementer changed', to be ruled on. (4) Optional: the reviewer saves a patch, spec applies it at the fix stage's start, and if the stage ends on exactly that tree with checks passing, no second review runs. Touches PIP-001/R3 R5 R6 R8 R12, PIP-005, PIP-008/R13, PIP-016, PIP-021/R8, implementer and reviewer role prompts.
