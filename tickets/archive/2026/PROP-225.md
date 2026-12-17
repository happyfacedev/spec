---
id: PROP-225
type: proposal
title: Specify lint code L039 and three role, screen-image and ID-reuse details of lint that no rule states
status: done
stage: null
touches: [LNT-003, LNT-006, LNT-008, LNT-018]
violates: []
depends_on: []
changed: [LNT-003, LNT-003/R13, LNT-003/S31, LNT-003/S32, LNT-003/S33, LNT-006, LNT-006/R4, LNT-006/S20, LNT-008, LNT-008/R7, LNT-008/S22, LNT-018, LNT-018/R1, LNT-018/R6, LNT-018/S7, LNT-018/S8]
questions:
  - id: Q1
    kind: blocker
    text: 'The model guard rejects the stale models/_generated/surface.json after these spec edits. The inventory is outside the spec root and format.Config.specGlobs and falls under testGlobs. The pipeline needs a way to refresh this derived inventory during a spec-only stage. Its changes are kept in git stash "PROP-225 spec-writer: blocked"; the next spec-writer stage gets them back.'
    default: null
    cites: [format.Config.specGlobs, PIP-005/S2, LNT-003/R13, LNT-006/R4, LNT-008/R7, LNT-018/R6]
    answer: "Resolved on main by 93a8dfdc: generated indexes (surface, unowned exports, model impact) are no longer committed or checked for staleness; the surface baseline models/completeness/known-unspecified.json is now in specGlobs, so remove the entries your spec now names; the impact index is computed when needed. Rerun the stage checks; nothing generated needs refreshing."
    raised_by: spec-writer
---
Specify behaviour the code already has and no rule states, so the spec is complete. Change no code. Each item below is current behaviour; write it as rules and scenarios in the owning feature (or a new feature where none fits), and keep each scenario true of today's code.

Feature LNT-003 (lint for CI):
- [K1] `L039` (src/core/findings.ts:42, raised at src/cli/commands.ts:65). The lint.RuleId contract lists L039 (name `inline-ticket-history`), but lint's Owns line says L001 to L038 and no rule or scenario says when it is reported. Today: a warning at `config.json` line 1, 'the file ticket store still has inline stage history in <ticket file>', fix 'run spec migrate tickets, then spec migrate tickets --write'. It needs a file ticket store, a config format not newer than 3, a ticket with inline history that has history entries or (at format 3) any inline history, and is skipped by `--files` unless `config.json` is named. TKT-003/S13 and R10 describe the migration, not the warning. Also update the Owns range in the lint module.

Feature LNT-006 (ID and placement findings):
- [K3] Draft rule: CI validates stage-role Markdown under roles/ and skips roles/_shared.md and files ending in .local.md. Why no rule states it: CI-only role lint is specified, while the treatment of the shared prompt and local role additions is not stated by lint. Code: src/core/lint/index.ts:68 (lintSpec). 4 mutant(s) survived or went uncovered here.

Feature LNT-008 (unresolved reference findings):
- [K3] Draft rule: Accept a screen image path already prefixed with ui/ and resolve it without adding a second ui/ prefix. Why no rule states it: LNT-008/S9 states the path for a relative screen image, but does not state whether an image path already prefixed with ui/ should be prefixed again. Code: src/core/lint/rules.ts:117 (refResolves). 1 mutant(s) survived or went uncovered here.

Feature LNT-018 (IDs reused against the base):
- [K3] Draft rule: For a reuse collision between definitions of different unit kinds, use the generic different-definition diagnostic. Why no rule states it: Lint indexes malformed IDs. Two definitions sharing a malformed ID can have different kinds, and the spec does not state how to quote that collision. Code: src/core/lint/base.ts:82 (baseFindings). 3 mutant(s) survived or went uncovered here.
- [K3] Draft rule: When comparing feature or contract IDs for reuse, compare the feature outside its Behaviour and Rules bodies or the contract head without member sections. Compare those child units by their own IDs. Why no rule states it: The generic text comparison is stated, but the exclusion of already compared scenario, rule and member subunits is not. Code: src/core/lint/base.ts:17 (meaning); src/core/lint/base.ts:20 (meaning); src/core/lint/base.ts:21 (meaning). 6 mutant(s) survived or went uncovered here.

If an item turns out to be wrong behaviour rather than unstated behaviour, do not specify it: report it as a finding.
