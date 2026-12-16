---
id: PROP-065
type: proposal
title: detect reports the local edit mode, and /spec:run warns before backgrounding subagents that cannot edit
status: done
stage: null
touches: [CLI-007]
violates: []
depends_on: []
changed: [CLI-008, CLI-008/R11, CLI-008/S1, CLI-008/S12, CLI-008/S33, CLI-008/S34, CLI-008/S35, INS-014, INS-014/S26, INS-017, INS-017/R1, INS-017/R2, INS-017/R3, INS-017/S1, INS-017/S2, INS-017/S3, INV-008, cli.Detection, cli.Detection.editMode]
questions:
  - id: Q1
    kind: blocker
    text: 'tests/cli/detect-config.test.ts:25 (CLI-008/S1) uses toEqual on the whole detect JSON without editMode, and :148 (CLI-008/S12) expects exactly 8 text lines. R11 and cli.Detection.editMode require editMode in every detect output (JSON key plus an `edit mode:` text line), so both fail. The tester must update them; I may not edit tests. Its changes are kept in git stash "PROP-065 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [CLI-008/R11, CLI-008/S1, CLI-008/S12, cli.Detection.editMode]
    answer: "Yes: the tester updates CLI-008/S1 and S12's tests for editMode."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: 'git stash "PROP-065 implementer: blocked" does not apply to ticket/PROP-065: it conflicts in .spec/bin/spec.cjs, plugin/scripts/spec.cjs. A person must apply it by hand (git stash list names it), then answer to resume.'
    default: null
    cites: []
    answer: Re-stashed without the two generated bundles (.spec/bin/spec.cjs, plugin/scripts/spec.cjs); the implementer rebuilds them.
    raised_by: implementer
---
From the S4 final review (H1): background ticket subagents in Claude Code cannot prompt; in permission mode `default` they are denied Edit/Write in the ticket worktree (verified live 2026-10-31, X141), so a wave started by /spec:run in that mode ends in blocked reports. `spec detect --format json` gains `editMode` (the effective `permissions.defaultMode` from .claude/settings.local.json then .claude/settings.json, or `default`), and the /spec:run and driving instructions say: when the harness is claude-code and editMode is not acceptEdits, warn the person and run subagents in the foreground (or offer `init . --accept-edits`). Setup's Phase 0 skips the accept-edits question when editMode is already acceptEdits.
