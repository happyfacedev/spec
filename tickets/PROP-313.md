---
id: PROP-313
type: proposal
title: A failed Flutter widget-test assertion counts as an assertion
status: open
stage: null
touches: [PIP-010]
violates: []
depends_on: []
changed: []
questions: []
---
Seen on Clustr (Flutter): the Dart JSON reporter marks every failed testWidgets test with result 'error' and first error line 'Test failed. See exception logs above.', even when the cause is an expect TestFailure (the exception log printed before it says 'The following TestFailure was thrown'). src/core/test-report.ts maps result 'error' to failureKind 'error', so PIP-006/R8 refuses correct red tests with 'fails with an error, not an assertion' unless they happen to hit a SPEC-STUB first. Testers then add wrappers that rethrow the failure outside the widget zone. Wanted: classify a Flutter widget-test error whose logged exception is a TestFailure as an assertion.
