---
id: PROP-101
type: proposal
title: A test run that times out does not use up one of a report's three attempts
status: done
stage: null
touches: [PIP-008]
violates: []
depends_on: []
changed: [INV-015, PIP-008, PIP-018, PIP-022, PIP-022/R1, PIP-022/S1, PIP-022/S2, PIP-022/S3, PIP-022/S4, pipeline.AdvanceTicket, pipeline.Advanced, pipeline.Advanced.problems, pipeline.CheckCouldNotRun]
questions: []
---
Self-hosting finding P71. PROP-098's tester report was refused as attempt 1 of 3 with 'the test command gave no results: spawnSync /bin/sh ETIMEDOUT' while three or four full test suites ran at once on the machine. The same report was accepted unchanged on the retry. A timeout or a test runner that could not start says nothing about the report, but it counts toward the three attempts after which the ticket blocks and its work is stashed. Make advance tell an environment failure (timeout, no results, runner did not start) apart from a refused report: print that the check could not run and to retry, and do not count it as an attempt. Consider also letting the project set the test-run timeout in config.
