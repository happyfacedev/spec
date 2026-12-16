---
id: PROP-102
type: proposal
title: An XML test report with no JUnit test cases is not a test result
status: done
stage: null
touches: [PIP-010]
violates: []
depends_on: [PROP-101]
changed: [PIP-009, PIP-010/R3, PIP-010/S6, PIP-010/S12, PIP-010/S13, PIP-010/S14, PIP-023, PIP-023/R1, PIP-023/S1, PIP-023/S2, PIP-023/S3, PIP-023/S4, pipeline.NoTestResults]
questions: []
---
Found by PROP-101's reviewer. PIP-010/R3 reads any report text starting with '<' as JUnit XML, and parseTestReport (src/core/test-report.ts) returns the testcases it finds. XML that is not a JUnit report (a different root, an HTML error page, a truncated file) therefore reads as zero tests, and an implementer stage whose test command exits 0 can pass with no real test result, against INV-002's intent. Make a report whose XML holds no JUnit testsuite/testcase structure a report with no results (pipeline.NoTestResults, with a clear error), and decide what an empty but valid JUnit report (a testsuite with zero testcases) means. After PROP-101, such a run is a 'check that could not run' rather than an accepted stage.
