---
id: PROP-244
type: proposal
title: A reach overlap holds a ticket only when the change can alter what the other ticket's feature relies on
status: absorbed
resolved_by: 2edb5f706ebbab25c1a34d31b2c72167113e381e
stage: null
touches: [TKT-011, PIP-002]
violates: []
depends_on: []
changed: []
questions: []
---
Measured on this repository on 2026-12-17: 84 of the 91 waits in `spec plan` were reach overlaps ("X works on F, which Y reaches" through a shared contract), and only 7 were two tickets changing the same feature. Hub contracts such as pipeline.StageRefused, pipeline.Report.findings and pipeline.RunTests link almost every ticket, so 41 of 47 waiting tickets sat in wave 3 and tickets ran nearly one at a time; the median ticket took 7 hours from first stage to merge. First measure which reach waits guard a real conflict: replay the merged history and count, for each reach wait, whether the two changes ever met in a rule, scenario or contract member that one changed and the other's units cite. Then narrow the reach rule so that a ticket waits only when its recorded change alters a contract member that the other ticket's units cite, or when its scope is not yet recorded. Keep explicit dependencies, same-feature overlaps and the merge conflict path unchanged, and keep the plan's after lines explaining each remaining wait.
