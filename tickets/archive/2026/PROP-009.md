---
id: PROP-009
type: proposal
title: find ranks a glossary term first when the query spells it
status: done
stage: null
touches: [GRF-006]
violates: []
depends_on: []
changed: [GRF-006, GRF-006/R1, GRF-006/S1, GRF-006/S2, GRF-006/S3, GRF-006/S4, GRF-006/S5, GRF-006/S6, GRF-006/S7, GRF-006/S8, GRF-006/S9, GRF-006/S10, GRF-006/S11, GRF-006/S12, GRF-006/S13, graph.FindHit, graph.FindHit.score]
questions: []
---
Review 2026-10-29, GRF-006#Q1: a query whose words together equal a glossary term or alias scores that term as a name match, so "spec find rate limit" ranks the term "Rate limit" first.
