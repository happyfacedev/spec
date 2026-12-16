---
id: PROP-071
type: proposal
title: "One generated key: its rebuild command is optional, and generatedGlobs is folded into it"
status: done
stage: null
touches: [FMT-002, WSP-009, WSP-006]
violates: []
depends_on: []
changed: [FMT-002, FMT-002/R8, FMT-002/R9, FMT-002/R12, FMT-002/S1, FMT-002/S17, FMT-002/S19, FMT-002/S22, INS-001, LNT-003, LNT-003/R11, LNT-003/R12, LNT-003/S26, LNT-003/S27, LNT-003/S28, PIP-002, PIP-002/R6, PIP-002/S24, WSP-006, WSP-006/R2, WSP-006/R4, WSP-006/S5, WSP-009, WSP-009/R1, WSP-009/R2, WSP-009/R4, WSP-009/S4, format.Config, format.Config.generated, format.Config.generatedGlobs, format.GeneratedConfig, format.GeneratedConfig.command, format.GeneratedConfig.globs, lint.RuleCode]
questions:
  - id: Q1
    kind: blocker
    text: syncing ticket/PROP-071 with main conflicts in spec/modules/lint/_module.md, spec/modules/lint/contracts.md; a person must merge
    default: null
    cites: []
    answer: "Merged main by hand: kept L035 (LNT-018) and L036 (this ticket) in lint.RuleCode and the module's Owns list."
    raised_by: tester
---
Decision D3 (2026-10-31). The plugin integration left two keys for one idea: `generated` (globs plus a rebuild command, WSP-009) and `generatedGlobs` (take one side of a conflict, no rebuild, FMT-002/R9). Make `generated.command` optional: without it, a conflict under `generated.globs` takes one side as `generatedGlobs` does today; with it, the files are rebuilt as WSP-009 says. `generatedGlobs` stays accepted for old configs, is read as `generated.globs` without a command, and lint warns that it is replaced by `generated` (a new warning, like L028 for legacy dispatch keys). Keep S3's history rules working: every generated path still counts as generated for enforcement, and L034's afterMerge check reads the merged key.
