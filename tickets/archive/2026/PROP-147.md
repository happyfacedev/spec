---
id: PROP-147
type: proposal
title: A retired scenario leaves the ticket's changed list, and PIP-023/S3 names every case with no selected run
status: absorbed
absorbed_into: PROP-166
stage: null
touches: [PIP-008, PIP-023]
violates: []
depends_on: []
changed: []
questions: []
---
Two small issues from PROP-115 (2026-11-30). The owner is away; decisions are written here.

1. PROP-115's spec-writer retired WSP-010/S11 in a later round, but the ticket's `changed` list kept it. The tester was then expected to name a mutation for a scenario that no longer exists, while the report validator refuses IDs that are not scenarios. What I want: when a recorded spec stage retires a scenario or rule, recording removes that ID from the ticket's `changed` list, and the tester's required-mutation list never contains a retired ID.

2. PIP-023/S3 says selected-run coverage needs the full report when there are "no in-project paths to select", but PIP-026/R1-R2 also run only the full command when any changed path lies outside the project root. What I want: PIP-023/S3 says "when there is no selected run (no changed path, or any changed path outside the project root)". Wording only, behaviour unchanged.
