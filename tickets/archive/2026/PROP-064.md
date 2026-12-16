---
id: PROP-064
type: proposal
title: lint refuses a scenario, rule or lint-rule ID reused with a different meaning than on the base branch
status: done
stage: null
touches: [LNT-001, FMT-003, FMT-004]
violates: []
depends_on: []
changed: [CLI-001/S1, FMT-003/S1, FMT-003/S2, FMT-003/S3, FMT-003/S4, FMT-003/S5, FMT-003/S6, FMT-003/S7, FMT-003/S8, FMT-003/S9, FMT-003/S10, FMT-004, FMT-004/S1, FMT-004/S2, FMT-004/S3, FMT-004/S4, FMT-004/S5, FMT-004/S9, INV-001, INV-007, LNT-018, LNT-018/R1, LNT-018/R2, LNT-018/R3, LNT-018/R4, LNT-018/R5, LNT-018/S1, LNT-018/S2, LNT-018/S3, LNT-018/S4, LNT-018/S5, LNT-018/S6, lint.Lint, lint.Lint.base, lint.Lint.ci, lint.RuleCode]
questions:
  - id: Q1
    kind: blocker
    text: "tests/core/lint-cases.test.ts fails 'L035 id-reuse: missing lint case for L035' now that L035 is in the rule table (LNT-018 asks for it). L035 needs git, so lintSpec cannot produce it from a spec overlay: the fix is a PENDING entry (L035: 'CLI level: tests/cli/lint-base.test.ts') in that test file, which the tester owns. npm run check passes otherwise (125 of 126 test files; typecheck, lint and build ok). Its changes are kept in git stash \"PROP-064 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [LNT-018, LNT-001, INV-007]
    answer: "Yes: the tester adds the L035 PENDING entry and the INV-007 rule-table test."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'git stash "PROP-064 implementer: blocked" does not apply to ticket/PROP-064: it conflicts in .spec/bin/spec.cjs, plugin/scripts/spec.cjs. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: "Restored by hand: the stash now holds only the non-generated files (including the two untracked ones); rebuild bundles after it applies."
    raised_by: implementer
---
From the S2b review (docs/PROCESS-LEDGER.md): a change reused scenario IDs (INS-007/S5, LNT-003/S10-S12, WSP-006/S14) and a lint rule ID (L027) for different behaviour, against FORMAT.md's rule that an ID is never reused. Nothing caught it until a human-style review.

`spec lint --base <ref>` (and `--ci`, which uses the configured base branch) compares every scenario, rule and contract ID that exists on both the base and the working tree: when its title changed and the old title is not a wording-only edit (the change must be declared by the ticket's `changed` list or the unit's `retired`/`superseded_by`), lint reports an error naming the base title and the new one. A scenario removed on the working tree must appear in the unit's `retired` list. Lint rule IDs: the rule table records each ID's meaning; changing it is an error. The spec-writer and spec-review checklists reference the check.
