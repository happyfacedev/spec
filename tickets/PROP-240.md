---
id: PROP-240
type: proposal
title: A session-start upgrade hint accepts only a plain plugin version, so caller text cannot reach the context
status: open
stage: null
touches: [CLI-001, INS-014]
violates: []
depends_on: []
changed: [CLI-001/R6, CLI-001/R7, CLI-001/S19, CLI-001/S22, CLI-001/S25, CLI-010, CLI-010/R1, CLI-010/S1, CLI-010/S2, CLI-010/S3, CLI-010/S4, CLI-010/S5, INS-014/S9, INV-029]
questions:
  - id: Q1
    kind: blocker
    text: "PIP-033/R1 compares changed tests against the files matching format.Config.testGlobs at the merge base. The committed fixtures/pinned-cli/spec-0ca7c31c.cjs.gz matches fixtures/**, so the proof scanner reports an unverifiable source comparison. The affected tests passed. Repairing the proof comparison requires a change outside the tester's permitted files. Its changes are kept in git stash \"PROP-240 tester: blocked\"; the next tester stage gets them back."
    default: null
    cites: [PIP-033/R1, PIP-033/S15, CLI-001/S19, CLI-001/S22, INS-014/S9]
    answer: "Fixed on main by PROP-248 (merged 5c9a3fc5): the proof comparison now reads only files with a listed test-source extension, so fixtures/pinned-cli/spec-0ca7c31c.cjs.gz no longer blocks a documents claim. The stage start syncs the branch with main; claim the documented scenarios again."
    raised_by: tester
---
appendPluginUpgradeHint (src/cli/run.ts) accepts any SPEC_PLUGIN_VERSION that merely starts with major.minor.patch and writes the whole value into the upgrade hint line of hookSpecificOutput.additionalContext, which Claude Code puts into the model's context. A caller-set value such as '9.9.9' followed by a newline and free text therefore injects text into the session context, and CLI-001/S19's 'exactly one line' holds only for a plain version. Found by PROP-223's spec review and reported by its spec-writer as a defect. Want: accept only a plain major.minor.patch (optionally a pre-release suffix of safe characters) with nothing after it; any other value adds no hint, as an uncomparable version does today. Add scenarios for a value with a newline, trailing text and whitespace. Also decide the related follow-up: `spec hook git` builds its Git environment from the saved incoming environment, so its Git children still receive SPEC_CLI_DELEGATED and SPEC_PLUGIN_VERSION; say whether that is wanted.
