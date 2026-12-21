---
id: PROP-311
type: proposal
title: Two tickets that touch one unit never wait on each other at once
status: open
stage: null
touches: [PIP-031]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on Clustr (spec 466e75b): PROP-003 (open, back at its spec-writer after review) and PROP-007 (done, reviewed) both change SES-002/R3. `spec merge PROP-007` refused with 'merge PROP-003 first: both change SES-002/R3', while `spec next PROP-003` refused with 'PROP-007 is done; merge ticket/PROP-007 first'. Neither could move until PROP-003's state changed. A done ticket should be mergeable when the other overlapping ticket is not done (or the open one should not wait on it); the two orderings must agree so the pair cannot deadlock.
