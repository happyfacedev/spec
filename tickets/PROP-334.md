---
id: PROP-334
type: proposal
title: Overlap holds a stage only for a done, unmerged ticket
status: open
stage: null
touches: [PIP-002]
violates: []
depends_on: []
changed: []
questions: []
---
From a Fable 5.2 process review of Clustr's last two days on spec (126 tickets), accepted by Alex on 25 Dec: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/process-review-fable.md (section cited). Section 1a. A file-changing stage waits on an overlap only for a conflicting ticket that is done and unmerged ('merge <ID> first'). A conflicting ticket that is running or idle no longer refuses the start; spec plan and spec next print a note 'will merge with <ID>: both change <unit>' so the orchestrator can still choose to hold. PIP-027/R1's merge order stays. A clash shows up at the next sync and goes to the merge stage (PIP-060). Also record each refused or noted wait with its reason so spec stats can report waiting time per reason (section 'One gap worth closing'). Touches PIP-002/R2, TKT-011/R5 and R8, CLI-009. Depends on the unit-by-unit sync merge ticket filed alongside.
