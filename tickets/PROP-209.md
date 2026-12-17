---
id: PROP-209
type: proposal
title: verify-history names the merge that carried each offending commit; init says CI checks belong in checkCommands
status: done
stage: null
touches: [INS-015]
violates: []
depends_on: []
changed: [INS-001, INS-001/R2, INS-001/S15, INS-001/S31, INS-015, INS-022, INS-022/R1, INS-022/S1, INS-022/S2, INS-022/S3, INV-030]
questions: []
---
From SPEC-SYSTEM-NOTES 47 (high impact on astro; the spec-side part is small). CI-only checks (codegen drift, analyzer infos) drifted on main for weeks because they were not in checkCommands, and spec's merge gate already runs checkCommands (WSP-011). When verify-history listed an offending commit, it did not say which ticket merge brought it to main, so finding the responsible ticket took manual git archaeology.

What I want:
1. verify-history (INS-015/R*) lists, for each offending commit, the first-parent merge commit on the base branch that brought it in, and that merge's ticket ID from its subject or trailer, when one exists: "<sha> <subject> (merged by <merge sha>, <TICKET>)".
2. spec init's next-steps output, and the docs section on checkCommands, say that every check CI runs on the base should be in checkCommands, so the merge gate catches drift before CI does.

Must still hold: the verify-history verdict and exit codes are unchanged; a commit reached by no merge (a direct commit) is listed as today.

Test seams: a fixture history with a trailerless governed commit on a merged ticket branch.
