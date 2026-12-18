---
id: PROP-272
type: proposal
title: Stage full-suite triggers hold only test infrastructure, and every full run records why it ran
status: done
stage: null
touches: [PIP-041, PIP-026]
violates: []
depends_on: []
changed: [PIP-008/S10, PIP-024/S1, PIP-024/S12, PIP-026, PIP-026/R7, PIP-026/R8, PIP-026/R9, PIP-026/S15, PIP-026/S16, PIP-026/S17, PIP-026/S18, PIP-026/S19, PIP-026/S20, PIP-041, PIP-041/R10, PIP-041/S22, pipeline.TestRun, pipeline.TestRun.fullRunReason]
questions: []
---
D16 (2026-12-18 reviews): spec's own fullSuiteGlobs lists 33 product src/** files (about 30% of src), so every implementer record on a pipeline ticket ran the full suite (Fable: ~4 h lost; Astra: all six sampled stage caches full, 51 min). Narrow this project's fullSuiteGlobs to test infrastructure (helpers, fixtures, build, config) and specify a recorded reason for every full run (config edit, glob match, no retained report, selection above half the file time) shown in the stage output and kept with the run, so the fallback rate is measurable. The merge full suite and CI remain the backstop for cross-scope breaks.
