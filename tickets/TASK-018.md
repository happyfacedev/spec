---
id: TASK-018
type: task
title: Scenario tests that the proof scanner cannot read get literal titles, so documents claims can be checked
status: open
stage: null
touches: [PIP-048, PIP-033]
violates: []
depends_on: []
changed: []
questions: []
---
Test-only hardening (I80). The documents-claim source check (PIP-048/R2, S3) refuses a claim when a base test file could hold a retitled copy and its titles cannot be read literally. On 2026-12-19 PROP-183's tester could not document WSP-006/S28 and WSP-011/S5, though both covering tests were changed on the branch, because of the base files tests/cli/build-lane-fixture.ts, tests/cli/build-lane-flow.test.ts, tests/cli/ticket-answer-back.test.ts, tests/cli/ticket-lanes-suite.ts, tests/cli/machine-test-turns.test.ts and tests/cli/report-binding.test.ts. Give every scenario test in those files (and any other tests/ file the proof scanner reports as uncertain: run the scanner over tests/ and list them) a complete literal title, keeping each test's assertions and scenario unchanged, so the source comparison is certain. Done when the scanner reports no uncertain file under tests/.
