---
id: PROP-094
type: proposal
title: Stage roles change files through edit tools, not the shell
status: done
stage: null
touches: [INS-015, INS-016, PIP-017]
violates: []
depends_on: []
changed: [INS-014/S4, INS-015, INS-016/R8, INS-016/R16, INS-016/R17, INS-016/R18, INS-016/S6, INS-016/S14, INS-016/S15, INS-016/S16, INV-013, INV-014, PIP-017/R14, PIP-017/S18]
questions:
  - id: Q1
    kind: blocker
    text: syncing ticket/PROP-094 with main conflicts in spec/modules/pipeline/features/PIP-017-task-for-a-delegated-stage.md; a person must merge
    default: null
    cites: []
    answer: "Merged main into ticket/PROP-094 (efa658c): PIP-017 keeps both PROP-094's S18/R14 and PROP-096's S19/S20/R15. main's PROP-092 now owns INV-013, so PROP-094's invariant must be renumbered to INV-014 by the spec-writer."
    raised_by: spec-review
---
Self-hosting finding P58 (docs/SELF-HOSTING.md). Stage subagents still sometimes write files through the shell (heredocs, sed -i, redirects). Those writes skip the after-edit lint hook and the per-role path checks that run on Edit and Write, and leave no diff in the session. Today only this repo's .local.md prompt additions say not to. Make it part of the shipped behaviour: the shipped role prompts say it, and the enforcement hooks refuse, in a stage worktree, a Bash command that plainly writes a tracked file (output redirection, tee, sed -i, perl -pi, a heredoc into a file), with a message naming the edit tools. Commands that write only ignored or temporary paths (build output, test runs) still run. Decide in the spec what counts as plainly writing and keep the check conservative: a missed case is better than refusing a build or test command.
