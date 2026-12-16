---
id: PROP-167
type: proposal
title: A decision that cites a contract or invariant counts as a reference to it, so lint does not call that unit unreferenced
status: done
stage: null
touches: [FMT-008, LNT-001]
violates: []
depends_on: []
changed: [FMT-008, FMT-008/R8, FMT-008/S18, FMT-008/S19, FMT-008/S20, FMT-008/S21, FMT-008/S22, FMT-008/S23, FMT-010, FMT-010/R5, FMT-010/S6, GRF-005, GRF-005/R1, GRF-005/S1, GRF-005/S2, GRF-005/S3, GRF-005/S4, GRF-005/S5, GRF-005/S6, GRF-005/S7, GRF-005/S8, GRF-005/S9, GRF-005/S10, GRF-005/S11, GRF-005/S12, GRF-005/S13, GRF-005/S14, GRF-005/S15, GRF-005/S16, GRF-005/S17, GRF-005/S18, GRF-005/S19, LNT-001, LNT-001/S11, LNT-001/S12, format.Decision, format.Decision.explains, graph.Citation, graph.Citation.id, graph.EdgeKind, graph.ShownUnit, graph.ShownUnit.citedBy]
questions: []
---
Seen on PROP-118 (2026-12-05). New ADRs that cite contracts and invariants got 61 L012 'nothing references <unit>' warnings, because only feature and contract cites become backlinks; an ADR's cites do not. The warnings were noise in every later lint run. The owner is away; decisions are written here.

What I want: the derived links (FMT-008) include a decision's cites, so spec show lists the citing ADRs under a unit's backlinks, and L012 does not warn for a unit an active decision cites. Must still hold: a unit cited only by a superseded or removed decision is still unreferenced.
