---
id: PROP-286
type: proposal
title: This project's intent check also runs when a Quint model changes
status: done
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
I133 (2026-12-19): PROP-183's spec-writer weakened inv_all in models/workspace/concurrency.qnt; the intent entry's protocolGlobs in spec/config.json (models/**/*.invariants.ts, models/approvals.json, models/**/*.gate.json, models/known-gaps.json) do not match *.qnt, so the spec-writer stage ran no intent check and the tester's protocol check found it a stage later, with no route back to the spec-writer. Spec-writer: add "models/**/*.qnt" to the intent entry's protocolGlobs and update the PIP-036/R9 adoption test's expected globs in the same ticket's tester stage.
