---
id: PROP-150
type: proposal
title: The test-run waiting notice names the holder's command in plain double quotes
status: open
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: [PIP-009/R4, PIP-009/S14, PIP-009/S15, PIP-009/S20, PIP-009/S26]
questions: []
---
Seen on 2026-11-30: while PROP-136's `ticket advance` waited for PROP-138's run, stderr repeated `spec ticket advance: waiting for a test run to finish: ''spec ticket advance'' on PROP-138 (pid 34211)`. PIP-009/S14 and its neighbours pin exactly that doubled-single-quote form, which reads like an escaping slip, not output meant for a person. The owner is away; decisions are written here. What I want: the notice names each holder's command in double quotes, `waiting for a test run to finish: "spec ticket advance" on PROP-138 (pid 34211)`, in every scenario that pins it (PIP-009/S14, S15, S17, S20 and any other), the unknown-run form unchanged. Wording only.
