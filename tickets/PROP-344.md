---
id: PROP-344
type: proposal
title: Stage waits are counted once, for the right stage, and stay out of briefs
status: open
stage: null
touches: [PIP-064, PIP-012, PIP-002, PIP-060]
violates: []
depends_on: []
changed: []
questions: []
---
Follow-up of PROP-334, from its code review (27 December, two rounds; approved with these left). None of them changes whether a stage starts or waits.

1. The wrong stage. `src/cli/next.ts` (`rememberAnswer`, in `nextOne` and `cmdNext`) writes a wait or a note outside the ticket's start lock, while an admitted start ends the wait under it. A refused request that pauses before writing can open a wait after another request has started the stage, or even recorded it, and those seconds then count for the next stage. Write under the same lock, or tie the write to the stage it was tried for (PIP-064/R1, R2).
2. Counted twice. `src/cli/report.ts` reads the waits, publishes the history and then deletes the file. If it stops in between, or the delete fails, the next stage records the same seconds again. Tie the file to the history it belongs to, so that a recorded stage has used it up even when the delete fails (PIP-064/R2).
3. A missing note. The full and short listings of `spec next` filter the plan's notes against the project's base; the plan and the start use the ticket's own routing base. With two base branches a listing can leave out a note. Take all from one comparison (PIP-002/R9).
4. Briefs. INV-017 says waits are shown only in `spec stats`, but a role's brief shows the latest done records as stored (PIP-012/R13), waits included, and reads IDs from them. Leave waits out of briefs and out of the citation scan, and say so in PIP-012/R13.
5. A test. PIP-060/S24's test should look for the rule's ID on the feature's line under "Merge conflicts" and check that the history has the reopened merge entry with that path.

Prefer one small change that settles 1 and 2 together. If 1 or 2 needs more than a few lines, say so and weigh it: the waits are only statistics.
