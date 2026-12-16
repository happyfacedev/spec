---
id: PROP-168
type: proposal
title: "Follow-ups from the start-admission and stage-lint tickets: restore-error wording, lint scope and test labels"
status: absorbed
absorbed_into: PROP-205
stage: null
touches: [PIP-002, PIP-027, PIP-029, PIP-030, PIP-004, LNT-014, WSP-004]
violates: []
depends_on: []
changed: []
questions: []
---
Non-blocking follow-ups from the reviews of PROP-141, PROP-152 and PROP-142 (2026-12-05). The owner is away; decisions are written here.

1. PIP-002/R5 and pipeline.StageRefused: name the non-conflict restore error case. The start is refused, the running mark and start record are withdrawn, the ticket keeps its prior status and stage, and the stash and the sync commit stay. Give it its own scenario. Its test currently cites PIP-027/S13, the conflict case.
2. A test for waitForLock's final attempt: a lock released during the last sleep is taken, not reported busy (PIP-002/R7).
3. PIP-030/R1 and S6: a misnamed copy that declares the stage's ID but fails YAML parsing counts as the stage's own file. Pin it in S6.
4. PIP-004's Intent: name the failed tickets command instead of '(spec, own ticket file, ticket store)'.
5. roles/spec-writer.md: 'fix every spec lint error' is scoped to the spec and the stage's own ticket.
6. WSP-004/R1: absorbed or done base tickets are read from the committed base tip, like LNT-014/R6, so stage and merge lint follow WSP-011/R2.
7. Test labels. The draft-isolation test and the renamed-base test in tests/cli/merge-candidate-gate.test.ts cite LNT-014/S18 and S5 but check LNT-014/R6. Give each its own scenario. The PIP-030/S5 mutant is unreachable, so pin a visible difference in S5 or drop the mutation.
8. PIP-029/S4 and S10: say what evidence the tester uses for 'other tickets also edit that file'. Any test file the bug's fix does not own is shared.
