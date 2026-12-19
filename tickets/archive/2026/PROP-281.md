---
id: PROP-281
type: proposal
title: This project's stages run the model intent guard when model intent files change
status: done
stage: null
lane: docs
touches: [PIP-036]
violates: []
depends_on: []
changed: [PIP-036, PIP-036/R9]
questions: []
---
Follow-up to PROP-275 (I122: ship a feature before adopting it). PROP-275 shipped the "intent" stage check entry but deferred this repository's own adoption because the pinned CLI rejected stages "intent" until it merged. It is merged and pinned now.

Spec-writer: add to spec/config.json checkCommands, before the protocol entry, exactly:
  { "command": "npm run --silent models -- --guard \"$SPEC_CHECK_BASE\" --intent-only", "stages": "intent", "protocolGlobs": ["models/**/*.invariants.ts", "models/approvals.json", "models/**/*.gate.json", "models/known-gaps.json"] }
and restore the sentence PROP-275 dropped from PIP-036's overview: "This project's stages check changes to model intent against the stage base." No code or test change; the entry runs in about 2 s (checked on main 09b5e6a3 against 282b74e9: exit 0).
