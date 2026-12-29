---
id: PROP-352
type: proposal
title: A passing full run counts again when only ticket files differ
status: open
stage: null
touches: [WSP-010, PIP-041]
violates: []
depends_on: []
changed: []
questions: []
---
This is PROP-343 again, which ADR-085 had parked. New evidence of 29 December: 10 of the last 15 merges in this repository repeated the full run that the last stage had just passed, 15 to 25 minutes each. Measurements: `/Users/alexpavelm/dev/happyface/clustr-notes/drafts/spec-suite-speed.md`, sections 3 and 5 (P2). Approved by Alex on 29 December.

Measured in Clustr on 27 December. Two cases repeat a full suite on code that just passed one.

1. Merge. The last stage of TASK-073 ran the full suite and passed. `spec merge` then built its candidate, whose tree differed from that one only in files under the tickets folder (the stage's own record), and ran the full suite again: 400 seconds in Clustr, about 900 in this repository. It happens whenever the base has not moved since the stage's run.
2. A docs ticket's coverage. The docs lane needs a full test report for the base tip. A merge leaves one for its merge commit, and the "archive closed tickets" commit that follows moves the tip, so the next docs ticket waits for a whole new run (6 minutes in Clustr) although only ticket files changed.

Wanted: a finished, passing, unfiltered full run counts for another tree when the two trees are equal outside the tickets folder of the same spec root, and the command, the policy taken from the base, the runtime and the environment inputs are the same as spec already compares for reuse. Anything else runs the suite as today: a selected run, a run that failed or ended early, a rerun of only the failing tests, a differing file anywhere else, an unreadable or missing record.

Must hold: the merge still runs every other check on its real candidate (lint, completeness, models, checkCommands), and says in its output which run it counted and from which tree. A project whose tests read its ticket files must not get a wrong pass: decide how that is known, failing closed (this repository's own tests may do so). `--fresh` or the like still forces a run. PROP-301 (one run for several tickets) is written but not built, and must fit beside this.
