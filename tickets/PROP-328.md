---
id: PROP-328
type: proposal
title: The feature, change and bug commands name the lane in the ticket JSON
status: open
stage: null
touches: [TKT-005]
violates: []
depends_on: []
changed: []
questions: []
---
Two follow-ups from the code review of PROP-315, which let `spec ticket new` take a `lane`.

1. The interview text shared by the feature, change and bug commands lists the ticket JSON keys without `lane`, so an agent running them does not learn that a lane the person chose can be set when filing. Name the key there. The agent passes on a lane only when the person chose one, and never picks one itself (INV-013).
2. No test files a bug that has no violated scenarios and also names a light lane. The code prints both problems, each on its own line, as TKT-005/R6 says; cover it with a test.
