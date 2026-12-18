---
id: PROP-233
type: proposal
title: A ticket that changes no spec unit does not hold other tickets by overlap
status: absorbed
resolved_by: 2edb5f706ebbab25c1a34d31b2c72167113e381e
stage: null
touches: [PIP-002, TKT-011, PIP-031]
violates: []
depends_on: []
changed: []
questions: []
---
Overlap rules serialize tickets that touch the same units so their spec edits do not collide. A ticket whose recorded stages changed no spec file (for example a tests-lane ticket that only adds tests) has no spec edit to collide with, yet it holds every ticket that touches the same features: on 2026-12-16 PROP-225 (lint spec gaps) waited for PROP-216 (tests only) because both touch LNT-002. Want: such a ticket neither holds nor is held at the spec level; it still serializes with tickets that change the same code or test files, as today. Keep every other overlap rule.
