---
id: PROP-154
type: proposal
title: spec config set takes every key, keeps the file's layout, and needs a bypass for a governed edit on the base
status: done
stage: null
touches: [CLI-008, INS-016]
violates: []
depends_on: []
changed: [CLI-008/R4, CLI-008/R6, CLI-008/S5, CLI-008/S7, CLI-008/S14, CLI-008/S16, CLI-008/S19, CLI-008/S20, CLI-008/S21, CLI-008/S22, CLI-008/S23, CLI-008/S24, CLI-008/S25, CLI-008/S26, CLI-008/S27, CLI-008/S28, CLI-008/S29, CLI-008/S39, FMT-015/S11, FMT-015/S15, FMT-015/S16, FMT-015/S17, FMT-015/S18, INS-015/R21, INS-015/S34, INS-016, INS-016/R8, INS-016/R20, INS-016/R21, INS-016/R22, INS-016/R23, INS-016/S18, INS-016/S19, INS-016/S20, INS-016/S21, INS-016/S22, INS-016/S23, INS-016/S24, INS-016/S25, cli.ConfigSet, cli.ConfigSet.key, cli.ConfigSet.value, cli.ConfigWrite, cli.ConfigWrite.value, format.Decision, format.Decision.title]
questions: []
---
Field report from astro (notes 5, 17, 40), 2026-11-28 to 2026-11-30. The owner is away; decisions are written here.

`spec config set` accepts only testCommand, checkCommands, baseBranch, worktreeSetup, codeGlobs, testGlobs and delegation.*; for protectedGlobs or budgets it printed usage and changed nothing, so a bypass was spent on a commit that carried only its ADR and a second bypass was needed. A config set with no active bypass still rewrote spec/config.json on main, leaving a governed change uncommitted. Setting an array also rewrote it onto one line, giving noisy diffs.

What I want:
1. `config set` accepts every key format.Config accepts (including protectedGlobs, budgets, maxParallel, maxTestRuns, generated, enforce and any key added later), validated by the same schema as lint; an unknown key is refused naming the nearest valid key.
2. It keeps the file's existing layout: a value that was written across several lines is rewritten across several lines in the same indentation; untouched keys keep their bytes.
3. On the base branch, when the config file is governed and no bypass is active, it refuses before writing anything: "spec/config.json is governed on main; open a bypass first: spec bypass \"<reason up to 72 characters>\"". Elsewhere (a ticket worktree, `--local`) it writes as today.
4. `spec bypass --help` and the refusal for a long reason both state the 72-character limit.

Must still hold: `--local` writes only config.local.json; a refused set changes no file; enforcement layers that are off (`enforce.edits: false`) do not refuse.
