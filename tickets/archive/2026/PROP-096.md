---
id: PROP-096
type: proposal
title: A Claude Code stage loop in accept-edits mode needs no approval for the worktree CLI or the report file
status: done
stage: null
touches: [PIP-017, INS-003, INS-014]
violates: []
depends_on: [PROP-067]
changed: [CLI-007/R14, CLI-007/S1, CLI-007/S14, INS-014/R9, INS-014/R11, INS-014/S16, INS-014/S26, INS-014/S28, PIP-017/R2, PIP-017/R4, PIP-017/R15, PIP-017/S2, PIP-017/S4, PIP-017/S6, PIP-017/S19, PIP-017/S20, cli.Next, cli.Next.advance]
questions: []
---
Found by the plugin live check on 2026-11-01 (Claude Code 2.1.312, headless, trusted project, --permission-mode acceptEdits, sonnet stages, fixture chat-mini, one TASK through /spec:run). The edit itself went through, but two things needed approvals a person would have to click every stage. (1) The implementer subagent ran the worktree's CLI by absolute path (`<repo>.worktrees/TASK-001/.spec/bin/spec test`), which the relative allow rule `Bash(.spec/bin/spec *)` does not match; with haiku it instead chained `cd <worktree> && .spec/bin/spec test`, which Claude Code refuses as a compound command (and flags as cd-before-git for `git status`). The task text says 'cd there first' (PIP-017/S1) while the role rules forbid `&&`, so models mix them. (2) The main session had nowhere it was allowed to write the report file: /spec:run says to save it in 'the session scratch directory (or mktemp)', but a plain Claude Code session has no scratch directory it may write without approval, and `mktemp` needs approval too. Fix both so a person in accept-edits mode clicks nothing during a stage: e.g. tell the subagent to run `cd <worktree>` as its own command first, and/or have setup add an allow rule for the worktree CLI path to the personal settings PROP-067 writes; and give the report file a place inside the project or the worktrees folder that accept-edits already covers (or a stdin form the allow rule matches). Decide the details in the spec; keep the default edit mode's behaviour (it stops with clear options, which the live check showed works).
