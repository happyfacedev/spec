---
id: PROP-008
type: proposal
title: A broken skill.json is a user error naming the file
status: done
stage: null
touches: [CLI-005]
violates: []
depends_on: []
changed: [CLI-005, CLI-005/R1, CLI-005/R4, CLI-005/S1, CLI-005/S2, CLI-005/S3, CLI-005/S4, CLI-005/S5, CLI-005/S6, CLI-005/S7, CLI-006/S1, CLI-006/S2, CLI-006/S3, CLI-006/S4, CLI-006/S5, CLI-006/S6, cli.InvalidSkillPointer, cli.InvalidSkillPointer.file]
questions:
  - id: Q1
    kind: blocker
    text: "The implementer stage ended with an invalid report: SPEC-STUB is still in README.md, docs/WORKFLOW.md, docs/field-guide.html, roles/implementer.md, roles/tester.md, src/core/brief.ts, src/core/report.ts, src/core/stubs.ts, src/generated/assets.ts; replace every stub with the real code. Review the uncommitted changes, then answer to resume."
    default: null
    cites: []
    answer: "False positive: the stub check matched SPEC-STUB in spec's own code and docs (I7). Fixed on main in b90b8c7 (ADR-001); the branch now has the fix. Resume the implementer stage; its uncommitted code is kept."
    raised_by: implementer
---
Review 2026-10-29, CLI-005#Q3: a skill.json that is not valid JSON makes commands fail with a message naming the file and exit 2, with no stack trace, instead of an internal error.
