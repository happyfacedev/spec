---
id: PROP-319
type: proposal
title: Let ticket advance record the model that actually ran
status: open
stage: null
touches: [PIP-025/R1, CLI-001]
violates: []
depends_on: []
changed: []
questions: []
---
On a relay without a transcript, `src/cli/report.ts` records the model remembered at stage start. When a provider or model changed between preparation and execution in Clustr, history recorded the configured model instead of the model that ran.

Add `spec ticket advance <TICKET> --model <model>` so the orchestrator can supply the actual model for the stage being recorded. Keep a valid transcript model authoritative, use the explicit model when there is no usable transcript model, and fall back to the remembered model when neither is available. Use the existing recorded-model bounds. Keep cost sourced from the transcript and test a fallback run whose actual and configured models differ.
