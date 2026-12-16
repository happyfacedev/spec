---
id: PROP-067
type: proposal
title: Setup keeps the worktrees folder out of the committed Claude settings
status: done
stage: null
touches: [INS-003]
violates: []
depends_on: []
changed: [INS-003, INS-003/R3, INS-003/R5, INS-003/S15, INS-003/S16, INS-003/S17, INS-003/S18, INS-003/S20, INS-003/S21, INS-003/S22, INS-003/S23, INS-003/S24, INS-014/R11, INS-014/R12, INS-014/S28, INS-014/S29, install.LocalClaudeSettings, install.LocalClaudeSettings.permissions, install.Permissions, install.Permissions.additionalDirectories]
questions:
  - id: Q1
    kind: external
    text: "C8 not verified live: whether Claude Code 2.1.31x merges permissions.additionalDirectories from .claude/settings.local.json for background subagents writing in a sibling worktree. The local claude run failed on a subscription billing error and no API key is available. Needs a rerun in a trusted project with settings.local.json additionalDirectories ['../<repo>.worktrees'] and no entry in settings.json: a subagent Write inside the worktrees folder should succeed, and one outside it should be denied. Its changes are kept in git stash \"PROP-067 spec-writer: blocked\"; the next spec-writer stage gets them back."
    default: null
    cites: [INS-003/R5, INS-003/S15, INS-014/S28, INS-014/R11, install.LocalClaudeSettings]
    answer: "Verified live 2026-11-01 on Claude Code 2.1.312 (headless, acceptEdits, account 1). settings.local.json permissions.additionalDirectories ['../repo.worktrees'] with no entry in settings.json: a background Task subagent's Write inside repo.worktrees succeeded; a Write outside it was refused. Control without settings.local.json: the same background Write was denied. So settings.local.json alone grants it; proceed with the settings.local.json design."
    raised_by: spec-writer
---
Found while merging S3 into the plugin integration (C2, environment axes). `spec init` and `spec upgrade` write `permissions.additionalDirectories: ["../<checkout folder>.worktrees"]` into the committed `.claude/settings.json`. The path depends on each person's checkout folder name, so in any clone whose folder name differs, every init or upgrade leaves `.claude/settings.json` modified on the base branch, and `spec merge` then refuses: "main has uncommitted changes: .claude/settings.json" (reproduced by the INS-016/S2 pull tests; tests/cli/enforcement.test.ts installFixtureHooks undoes the rewrite until this lands). Write the worktrees folder to the personal `.claude/settings.local.json` instead (as `--accept-edits` already does for defaultMode), or a path that does not depend on the checkout name, and leave the committed settings unchanged when only that entry would differ. Verify live that Claude Code merges `additionalDirectories` from settings.local.json for subagents in sibling worktrees (C8).
