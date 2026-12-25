---
id: PROP-318
type: proposal
title: List valid citation IDs in the spec-writer checklist prompt
status: open
stage: null
touches: [PIP-007/R6, PIP-017/R5]
violates: []
depends_on: []
changed: []
questions: []
---
A Clustr spec-writer cited `SES-002/R8` in its checklist and the stage check refused it. PIP-007/R6 requires scenario IDs for `outcome: scenarios`, invariant IDs for `outcome: invariant`, and question IDs for `outcome: question`, but `roles/spec-writer.md` asks for `ids` without explaining which kinds are accepted.

Spell out those accepted ID kinds in the spec-writer checklist guidance, with an explicit instruction to cite the scenario that demonstrates a rule instead of citing its `/R<n>` ID in that checklist entry. Include an example of a valid citation. Keep the checklist's current evidence requirements.
