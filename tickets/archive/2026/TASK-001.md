---
id: TASK-001
type: task
title: Tests remove the temp folders and stop the processes they create
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: []
questions: []
---
Self-hosting finding P78, decided by the person on 2026-11-01. The test helpers (tests/helpers.ts:80 and the many mkdtempSync calls across tests/) create temp git repositories and never remove them: 34,538 spec-* folders had piled up in the temp folder, and Spotlight indexing them helped push test runs past their timeouts. Two `spec-orchestrate-replan-run-*/run.sh` scripts from a test had been running for three days. Make every test remove the temp folders it creates (afterEach/onTestFinished, or a shared helper that registers cleanup), and stop child processes it starts when the test ends, including on failure. No behaviour of spec changes: this is test code only, and every existing test must keep passing. Keep a way to keep a failing test's folder for debugging (e.g. an env var), if cheap.
