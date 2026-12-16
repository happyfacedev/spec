---
id: PROP-074
type: proposal
title: A blocked stage's stash comes back without conflicts in generated files
status: done
stage: null
touches: [WSP-009]
violates: []
depends_on: [PROP-071]
changed: [PIP-002, PIP-002/R4, PIP-002/R5, PIP-002/S18, PIP-002/S22, PIP-008, PIP-008/R9, PIP-008/S10, WSP-009, WSP-009/R5, WSP-009/R6, WSP-009/S5, WSP-009/S6]
questions:
  - id: Q1
    kind: blocker
    text: "tests: true. tests/cli/advance-scenarios.test.ts:232 (PIP-008/S10 'a changed generated file is put back as HEAD has it and is not in the stash') expects `git status --porcelain --untracked-files=all` to be ''. After a refused report the CLI itself leaves ' M tickets/TASK-101.md' (the blocked status and question are written there, nothing is committed). The scenario and PIP-008/R9 say only that nothing outside the tickets folder is left uncommitted, and the sibling test at line 207 resets 'tickets' by hand for the same reason. Received: ' M tickets/TASK-101.md\\n'; every other assertion in that test holds. The assertion should filter out the tickets folder, as WSP-009/S5 'nonTicket' does. Its changes are kept in git stash \"PROP-074 implementer: blocked\"; the next implementer stage gets them back."
    default: null
    cites: [PIP-008/S10, PIP-008/R9, WSP-009/R5]
    answer: "Yes: the tester filters the tickets folder out of that status assertion, as WSP-009/S5's nonTicket does."
    raised_by: implementer
---
Seen three times (PROP-064, PROP-065, PROP-066; SELF-HOSTING P25/D16). When a stage ends blocked, advance stashes its changes, including the rebuilt bundles under the `generated` globs. While the ticket waits, `spec next` syncs the branch with main, which rebuilds the same bundles. When the stage starts again, popping the stash conflicts on every generated file, and the person has to restore the non-generated files by hand and rebuild. Stashing a blocked stage leaves files under the generated globs out of the stash, and restoring it rebuilds them with the generated command when one is set. No generated file conflicts when the stage comes back.
