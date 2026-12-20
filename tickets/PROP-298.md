---
id: PROP-298
type: proposal
title: A stage runs the tests of features whose code its diff changes
status: done
stage: null
touches: [PIP-041]
violates: []
depends_on: []
changed: [PIP-041, PIP-059, PIP-059/R1, PIP-059/R2, PIP-059/S1, PIP-059/S2, PIP-059/S3]
questions: []
---
From I155 and process review 2026-12-20-2 section 4 item 5 (kept out of PROP-291 by its spec review). Stage test selection runs only the changed scenarios' tests, so a src change that breaks another feature's scenarios surfaces only at merge: PROP-259 changed src/cli/brief.ts and broke PIP-016/S5, PIP-012/S29 and PIP-013/S11 (brief.test.ts, brief-changed.test.ts, brief-spec-review.test.ts) plus PIP-012/S2 (merge-recovery-brief.test.ts), found by the 13-min merge suite and costing a reopened implementer round. Test files reach src through the CLI at run time, not through imports, so PROP-291's helper scan cannot see this. Change: when a stage's diff changes a file under codeGlobs, the stage also selects the tests of the scenarios of every feature whose code it touches, using the traceability code map (traceability/code-map.json: contract -> symbol -> file) or the impact index; fall back to the existing behaviour where the map is silent. Must hold: base policy decides (PIP-046); merge stays full; the R5 time limit still caps selection.
