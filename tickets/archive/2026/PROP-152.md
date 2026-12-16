---
id: PROP-152
type: proposal
title: A stage check never fails on another ticket's file, and a ticket closed into a new one lints in every worktree
status: done
stage: null
touches: [WSP-004, LNT-014, PIP-004]
violates: []
depends_on: []
changed: [LNT-014, LNT-014/R6, LNT-014/S5, LNT-014/S18, LNT-014/S19, LNT-014/S20, PIP-002/S26, PIP-004, PIP-004/R4, PIP-004/S14, PIP-027/S5, PIP-030, PIP-030/R1, PIP-030/S1, PIP-030/S2, PIP-030/S3, PIP-030/S4, PIP-030/S5, PIP-030/S6, PIP-030/S7, WSP-011/S1]
questions: []
---
Field report from astro (notes 36, 45), 2026-11-30 and 2026-12-01. The owner is away; decisions are written here.

In a ticket worktree, spec lint reads other tickets from main's live state but resolves the IDs they reference against the branch's own tickets folder. Closing TASK-001 into PROP-139 (created on main after the branches were cut) made every older branch's lint fail with "L020 TASK-001: absorbed_into PROP-139, which is not a ticket", refusing every `ticket advance` and `check-report` until each branch synced. The lead merged main into 52 branches by hand, and two closes had to be undone with bypasses.

What I want:
1. Lint resolves ticket references against one consistent view: the same overlaid set of tickets it reads (every tree sees every ticket, WSP-004), so a ticket that exists on main or in any live worktree is a ticket wherever lint runs.
2. The lint a stage check runs (check-report, ticket advance, and their check commands as spec runs them) refuses only for findings in the spec and in the stage's own ticket file. A finding in another ticket's file is printed as a warning line ("warning: TASK-001: ... (another ticket; not this stage's problem)") and never refuses this stage or costs an attempt.

Must still hold: `spec lint` and `spec lint --ci` run on their own still report every finding in every ticket file as today; a stage still cannot record a broken spec or a broken own ticket file.
