---
id: PROP-243
type: proposal
title: spec hook git commit-msg refuses extra arguments and an unreadable message file with a plain message
status: open
stage: null
touches: [INS-007]
violates: []
depends_on: []
changed: []
questions: []
---
`spec hook git commit-msg <file> extra` silently accepts extra positional arguments, and a missing or unreadable message file prints an internal stack trace instead of a refusal (cmdGitHook, src/cli/enforcement.ts around 985-989). INS-007/R2 limits the extra-argument usage error to the two staged checks, and INS-007/S17 pins nothing for an unreadable file. Found by PROP-224's spec-writer and spec review. Want: commit-msg refuses extra positional arguments with the same usage error as the staged checks, and a missing or unreadable message file with a plain one-line message and a non-zero exit, no stack trace; add scenarios for both.
