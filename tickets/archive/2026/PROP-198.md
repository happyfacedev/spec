---
id: PROP-198
type: proposal
title: A ticket whose spec stages have started is not held by reach for its next spec stage
status: absorbed
absorbed_into: PROP-186
stage: null
touches: [PIP-031, PIP-012]
violates: []
depends_on: []
changed: []
questions: []
---
Addendum to PROP-186 (2026-12-07). PROP-148 got a spec-review changes verdict. Its spec-writer round 2 then had to wait for PROP-180, a ticket started later, only because PROP-180 reaches a contract member that PROP-148's new feature calls (pipeline.ReviewFinding.spec ← CheckReport). The owner is away; decisions are written here.

What I want: a ticket whose spec stages have already started is not held by reach for its next spec stage. Only a direct edit of the same unit, or a new-number collision, holds it.

Must still hold: an edit that changes an invariant's meaning still reaches every citer for tickets that have not started.
