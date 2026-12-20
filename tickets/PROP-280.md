---
id: PROP-280
type: proposal
title: Stage start writes its record before the routing marker, so a failed write never strands a ticket
status: open
stage: null
touches: [PIP-046]
violates: []
depends_on: []
changed: [PIP-046/R1, PIP-046/S21]
questions: []
---
PROP-254 final-review follow-up: On main, stage start writes the routing marker before the start record. If saving the record fails, the marker makes later checks and restarts refuse for missing routingBase, and recovery requires deleting the marker by hand.

Write the stage-start record first, then the routing marker. If saving the record fails, leave the marker unchanged. If writing the marker fails after the record is saved, a later start or restart repairs the routing evidence without manual cleanup. Cover both write failures in one scenario.
