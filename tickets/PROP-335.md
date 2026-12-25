---
id: PROP-335
type: proposal
title: A review round is fixed in one stage, and the implementer repairs a listed test
status: open
stage: null
touches: [PIP-001]
violates: []
depends_on: []
changed: []
questions: []
---
From a Fable 5.2 process review of Clustr's last two days on spec (126 tickets), accepted by Alex on 25 Dec: /private/tmp/claude-501/-Users-alexpavelm-astro/61d80cfc-34d3-4306-9b4f-52cc918a5405/scratchpad/process-review-fable.md (section cited). Section 2. (1) After a reviewer's 'changes', one fix stage: the implementer may change code, tests, and the spec text of the units a spec:true finding cites; the reviewer reads the fix in three groups (spec, tests, code). A fix needing a new scenario, rule or contract member still goes to the spec-writer, decided from the committed diff. (2) A test the fix stage adds or changes on a tests finding gets the proof run of PIP-024/R2 and R3. (3) The implementer may repair a tester-owned test itself, listing each repair with its scenario in its report; spec refuses unlisted test edits; the reviewer's brief shows them as 'Tests the implementer changed', to be ruled on. (4) Optional: the reviewer saves a patch, spec applies it at the fix stage's start, and if the stage ends on exactly that tree with checks passing, no second review runs. Touches PIP-001/R3 R5 R6 R8 R12, PIP-005, PIP-008/R13, PIP-016, PIP-021/R8, implementer and reviewer role prompts.
