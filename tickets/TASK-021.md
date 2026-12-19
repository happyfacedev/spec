---
id: TASK-021
type: task
title: The model runner fails closed without a protocol entry, and CI compares model intent with the previous push
status: open
stage: null
touches: [PIP-036]
violates: []
depends_on: []
changed: []
questions: []
---
Repo infrastructure, not spec behaviour (I119), split from PROP-256 by its spec review on 2026-12-19.
1. models/run.ts checkProtocolGlobs passes silently when spec/config.json or its protocol entry is missing; make it fail closed (exit non-zero with a message naming the missing entry).
2. .github/workflows/ci.yml compares model intent against the first parent; compare against github.event.before instead. Use the first parent when `before` is all zeros (branch creation), and the merge base when `before` is missing or not an ancestor (force push).
Implementer owns both; tests for item 1 go next to the existing model runner tests.
