---
id: TASK-005
type: task
title: README, ROADMAP and SELF-HOSTING say what is true today
status: done
stage: null
touches: [INS-014]
violates: []
depends_on: []
changed: []
questions: []
---
Review of 2026-11-10. Three hand-written documents describe a state the project left. README.md: the status line (lines 19-24) still reads 'M0-M8 done' and cites eval and probe counts from October. docs/ROADMAP.md: 'Status (Oct 27)'; it lists the Astro adapter as not built although the run skill drives Astro through delegation; it says merging is automatic although spec merge is explicit (DECISIONS X139); its last paragraph names /spec:spec-init twice. docs/SELF-HOSTING.md: the 'Needs a person (parked)' items were decided in batch 6; the pipeline findings and the 'Recommended order of improvements' still describe dispatch, orchestrate, the overseer, dispatchCommand and this repository's afterMerge, all removed or changed since (X139, INS-014/S15), and items 1-3 and 7 of that order are done. What I want: each of the three states today's facts, marks what is history as history (or moves it under a dated heading), and keeps every finding number so older tickets' references still resolve. Add the 2026-11-10 review's measurements to SELF-HOSTING as a new batch entry: CI never green (129 of 129 runs), the suite at 14 min 25 s for 2,046 tests, verify-history at 1 min 58 s, 146.5 agent-hours over 93 tickets with 77% in tester and implementer stages, no model or cost in any record, no ticket in a light lane, and the tickets filed for each. No behaviour changes; plugin/docs holds generated copies, so rebuild them.
