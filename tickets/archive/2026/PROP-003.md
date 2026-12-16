---
id: PROP-003
type: proposal
title: gaps says why tests did not run and stops claiming they did
status: done
stage: null
touches: [ADP-003]
violates: []
depends_on: []
changed: [ADP-003, ADP-003/R2, ADP-003/S1, ADP-003/S2, ADP-003/S3, ADP-003/S4, ADP-003/S5, ADP-003/S6, ADP-003/S7, ADP-003/S8, ADP-003/S9, ADP-003/S10]
questions:
  - id: Q1
    kind: blocker
    text: The Bash tool is denied for this session, so spec test, npm run typecheck and npm run lint cannot run; the change cannot be verified and nothing was edited
    default: null
    cites:
      - ADP-003/R2
      - ADP-003/S4
      - ADP-003/S9
      - ADP-003/S10
    answer: "Bash was not off: only commands outside the allowed list were refused (bare spec, git -C). Use the full spec path and npm/npx commands; read-only git is now allowed (6136eae). Resume."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: "npm run lint fails on tests/cli/find-untested-scenarios.test.ts lines 54 and 57 (no-confusing-void-expression: deprecateCnv002 and emitWidgetMade are void arrow shorthands). Fixing them edits a test file, which the implementer may not change. The tester must add braces to both arrows. The code change, which I reverted, passes all 9 ADP-003 tests and the full suite of 520."
    default: null
    cites:
      - ADP-003/S5
      - ADP-003/S9
      - ADP-003/S10
    answer: "Fixed by a person commit (c67ed31): eslint --fix on the test file, no behaviour change. Redo the reverted change and finish."
    raised_by: implementer
---
Review 2026-10-29. ADP-003#Q1: when the test command fails or writes no report, gaps prints the reason, as spec test does. ADP-003#Q2: with --no-tests or a failed run, the closing line says the tests were not checked instead of "every scenario tested".
