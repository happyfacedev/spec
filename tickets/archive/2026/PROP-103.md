---
id: PROP-103
type: proposal
title: Stage roles check their own report with check-report before finishing; the task leaves out the advance command
status: done
stage: null
touches: [PIP-017]
violates: []
depends_on: []
changed: [PIP-017/R2, PIP-017/R4, PIP-017/R7, PIP-017/R16, PIP-017/R17, PIP-017/S6, PIP-017/S10, PIP-017/S21]
questions: []
---
Self-hosting findings P75 and P69. (P75) When a stage subagent saves its report to the advance path and runs `spec check-report <role> <ID>` until it prints 'report ok', the session's `ticket advance` reuses that test run on the same tree: PROP-101's tester and implementer advances took 13-14 s instead of 7-10 min, and a report problem is fixed inside the stage instead of costing one of the three attempts. Today only the session's delegation text asks for it. Put it in this version's shipped role prompts (save the final report to the path the task names, run check-report until 'report ok', then end with the report block). (P69) The task a subagent gets carries the `advance:` line; a Haiku implementer (PROP-097) ran `ticket advance` itself, which the main session also does. Recording a stage is the main session's job: the task should name the report path (for the check above) but not hand the subagent the advance command, or say plainly that the main session records the stage.
