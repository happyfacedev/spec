---
id: PROP-030
type: proposal
title: Dispatch caps how many tickets run at once
status: done
stage: null
touches: [WSP-005, WSP-008, FMT-002, INS-001]
violates: []
depends_on: []
changed: [FMT-002/R5, FMT-002/S14, WSP-005/R8, WSP-005/S16, WSP-005/S25, WSP-005/S26, WSP-005/S27, WSP-008/R7, WSP-008/S19, WSP-008/S20, WSP-008/S21, format.Config, format.Config.maxParallel, workspace.Dispatch, workspace.Dispatch.max, workspace.Orchestrate, workspace.Orchestrate.max]
questions:
  - id: Q1
    kind: preference
    text: What should maxParallel default to when it is not set?
    default: no cap, as today
    cites: []
    answer: null
    raised_by: null
---
Self-hosting finding I11. A new optional config key maxParallel (a whole number of 1 or more), and a --max <n> flag on dispatch and orchestrate that overrides it, cap how many tickets one wave starts. The tickets the plan could start beyond the cap wait for the next wave, in plan order, and are reported as waiting for a free slot. Without either, every startable ticket starts, as today.
