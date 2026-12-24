---
id: PROP-327
type: proposal
title: Suggest the docs lane when every changed scenario documents existing behaviour
status: open
stage: null
touches: [PIP-044, PIP-021]
violates: []
depends_on: []
changed: []
questions:
  - id: Q1
    kind: blocker
    text: "The evidence that every changed scenario documents existing behaviour comes from the spec-writer's report, but the first stage record fixes the lane (PIP-021/R2) and no report can make a lane lighter (PIP-021/R4). What should the suggestion lead to: only a note for the next ticket, or a way for a person to move this ticket to the docs lane after its first stage?"
    default: null
    cites: [PIP-021/R2, PIP-021/R4]
    answer: null
    raised_by: null
---
Split from PROP-315, which lets `spec ticket new` set a lane that already exists.

Suggest `docs` when the available evidence says every changed scenario documents existing behaviour. When the evidence only becomes available after filing, surface the suggestion when that evidence is available. The suggestion leaves the lane choice explicit, and the existing docs-lane proof and coverage checks apply.

Clustr's process review reported the need during spec-only work. It was split out because the evidence arrives after the first stage has fixed the lane, so it changes how stages route, while the creation field does not.
