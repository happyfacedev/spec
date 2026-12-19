---
id: PROP-246
type: proposal
title: A merge refused for failing tests keeps the failing tests' output and says where
status: absorbed
absorbed_into: PROP-183
stage: null
touches: [WSP-007]
violates: []
depends_on: []
changed: []
questions: []
---
On 2026-12-17 `spec merge PROP-181` was refused twice with only the test's name ("tests fail (a run that runs the tests of a file leaves none)"). The assertion output that names the leftover folders was lost, so neither failure could be diagnosed and no later run reproduced it. When a merge is refused because tests fail, keep the full output of the failing run, and of the rerun when there is one, in a file under the project's spec state, and name that file and the failing tests' first assertion lines in the refusal. Keep at most the latest few kept outputs per ticket.
