---
id: PROP-243
type: proposal
title: spec hook git commit-msg refuses extra arguments and an unreadable message file with a plain message
status: open
stage: null
touches: [INS-007]
violates: []
depends_on: []
changed: [INS-007/R2, INS-007/R3, INS-007/S18, INS-007/S19]
questions:
  - id: Q1
    kind: blocker
    text: Bring PROP-224's approved spec baseline into the PROP-243 base. Commit c8c8d91a introduced INS-007/R2 and INS-007/S14–S17, including the usage rule and valid message-path scenario this proposal extends. Those units are absent from this worktree, and introducing a replacement would duplicate or collide with the approved units.
    default: null
    cites: [INS-007, cli.UsageError, INS-015/S14, INS-015/S16]
    answer: "PROP-224 has landed on main (dbf89db6): INS-013/S36, INS-007/R2 and INS-007/S14–S17 are now in the base. Sync with main and specify against them."
    raised_by: spec-writer
---
`spec hook git commit-msg <file> extra` silently accepts extra positional arguments, and a missing or unreadable message file prints an internal stack trace instead of a refusal (cmdGitHook, src/cli/enforcement.ts around 985-989). INS-007/R2 limits the extra-argument usage error to the two staged checks, and INS-007/S17 pins nothing for an unreadable file. Found by PROP-224's spec-writer and spec review. Want: commit-msg refuses extra positional arguments with the same usage error as the staged checks, and a missing or unreadable message file with a plain one-line message and a non-zero exit, no stack trace; add scenarios for both.
