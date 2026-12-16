---
id: PROP-117
type: proposal
title: Inline code and text fences in the spec are data, never cites, and a quoted value can hold a double quote
status: done
stage: null
touches: [FMT-005, FMT-008, LNT-008, LNT-017]
violates: []
depends_on: []
changed: [CLI-007, CLI-007/R3, CLI-007/R14, CLI-007/S9, CLI-007/S14, FMT-005, FMT-005/R2, FMT-005/R4, FMT-005/R6, FMT-005/R8, FMT-005/R9, FMT-005/S1, FMT-005/S2, FMT-005/S3, FMT-005/S4, FMT-005/S5, FMT-005/S6, FMT-005/S7, FMT-005/S8, FMT-005/S10, FMT-005/S11, FMT-005/S12, FMT-005/S13, FMT-005/S14, FMT-005/S15, FMT-005/S16, FMT-006/S4, FMT-008, FMT-008/R3, FMT-008/S1, FMT-008/S2, FMT-008/S3, FMT-008/S4, FMT-008/S5, FMT-008/S6, FMT-008/S7, FMT-008/S8, FMT-008/S9, FMT-008/S10, FMT-008/S11, FMT-008/S12, FMT-008/S13, FMT-008/S14, FMT-008/S15, FMT-008/S16, FMT-008/S17, INV-026, LNT-001, LNT-008, LNT-008/R5, LNT-008/R6, LNT-008/S2, LNT-008/S3, LNT-008/S14, LNT-008/S15, LNT-008/S16, LNT-008/S17, LNT-008/S18, LNT-008/S19, LNT-008/S20, LNT-008/S21, LNT-012/S4, LNT-017, LNT-017/R3, LNT-017/S1, LNT-017/S2, LNT-017/S3, LNT-017/S4, LNT-017/S5, LNT-017/S6, LNT-017/S7, LNT-017/S8, LNT-017/S9, PIP-017, PIP-017/R4, PIP-017/S6, format.Rule, format.Rule.text, format.Scenario, format.Scenario.cites, lint.Lint, lint.Lint.checkLegacyCites]
questions:
  - id: Q1
    kind: blocker
    text: "Today an ID inside inline code is a cite. Making inline code data removes links from any existing spec that relies on one. Which way: (a) apply it to format 2, and have lint report as an error every link that disappears so the author rewrites that step; or (b) make it a new formatVersion that a project opts into, with format 2 read as today?"
    default: null
    cites: [FMT-008, FMT-005]
    answer: "(a): apply it to format 2; lint reports every link that disappears as an error. The person left the choice to the agent's recommendation on 2026-11-23."
    raised_by: null
  - id: Q2
    kind: preference
    text: Does an untagged fenced block under a step stay step data whose IDs are cites?
    default: Yes, as today; only fences tagged text or output are data
    cites: [FMT-005]
    answer: null
    raised_by: null
  - id: Q3
    kind: blocker
    text: 'check-report refuses done unless an owning scenario changes for each of CLI-007/R3, CLI-007/R14 and PIP-017/R4, even though the only rule edit is removing backticks. The lead limited changes in both features to those three rule lines. Permit one wording-only scenario edit per rule, or exempt these citation-only edits from the gate. Its changes are kept in git stash "PROP-117 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [CLI-007/R3, CLI-007/S9, CLI-007/R14, CLI-007/S14, PIP-017/R4, PIP-017/S6]
    answer: "Permitted: make one minimal, wording-only edit to the owning scenario of each of CLI-007/R3, CLI-007/R14 and PIP-017/R4 (e.g. CLI-007/S9, CLI-007/S14, PIP-017/S6) so it names the same unit with a bare cite; change no behaviour in those scenarios."
    raised_by: spec-writer
---
Review of 2026-11-10. docs/SELF-HOSTING.md root cause R1 (findings A1, A2, A3, A12, A13, A16, I15), ranked there as the single biggest authoring win and still open after seven batches: the spec language cannot say 'this is literal output'. An ID inside inline code or a fenced output block becomes a cite (six of nine drafting agents hit it; real command output that prints IDs trips L004 and L026); a quoted value cannot hold a double quote, so spec/core/conventions.md teaches writing two single quotes instead, which roles then misread (I15); rules and steps treat quoted IDs differently (A3). What I want: one quoting rule for steps, step data, rules and prose. Inline code, and a fenced block tagged text or output, are data: nothing in them is a cite or is checked as an ID. Inside a quoted value, a backslash and a double quote stand for one double quote. Placeholders in angle brackets (a time, an abbreviated HEAD) are part of the format, not one project's convention. docs/FORMAT.md states the rule once. The two-single-quotes spelling keeps working, since this repository's spec uses it throughout.
