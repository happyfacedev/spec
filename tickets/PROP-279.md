---
id: PROP-279
type: proposal
title: Brief diff bases, the reviewer diff and live overlap evidence use the recorded base, not the ticket's config (D13 holes)
status: open
stage: null
touches: [PIP-046, PIP-043]
violates: []
depends_on: []
changed: []
questions: []
---
PROP-254 final-review follow-up 3 (pre-existing): brief.ts picks the reviewer diff base, the spec-review diff base and the default ticketSpecEdits base from the ticket's own ws.config.baseBranch; reviewer-diff.ts reads the base config with its own reader; markRunning builds overlap evidence with ticketGitState(ws.config?.baseBranch). A ticket branch can change what its reviewer is briefed on or how overlap is judged, which D13 forbids. Route them through PIP-046's recorded base and configAt. Also from the same review: a legacy ticket's own history copy can pick the short stage route; and configAt treats formatVersion absent or <2 as unavailable without a stated rule (state it in PIP-046/R3 or FMT-002/R3).
