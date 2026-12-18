---
id: PROP-280
type: proposal
title: Stage start writes its record before the routing marker, so a failed write never strands a ticket
status: open
stage: null
touches: [PIP-046]
violates: []
depends_on: []
changed: []
questions: []
---
PROP-254 final-review follow-ups 1-2: saveStageStart writes the .routing marker before the start record; if the record write throws, every later check and restart reports missing routingBase and the ticket cannot restart without deleting the file by hand. Write the record first or remove the marker on failure, with a scenario. Also name Git's checkout history (@{-1}, used for a legacy single-tree ticket) in the routingEvidence trust note and test that an expired history gives the ticket-branch refusal.
