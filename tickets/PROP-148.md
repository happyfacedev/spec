---
id: PROP-148
type: proposal
title: A test run waits for the machine's load to fall below a configured threshold before it starts
status: open
stage: null
touches: [PIP-009, FMT-002]
violates: []
depends_on: [PROP-193]
changed: [FMT-002/R17, FMT-002/S28, INS-001, PIP-009/R6, PIP-009/S13, PIP-009/S18, PIP-009/S20, PIP-009/S27, PIP-009/S28, PIP-009/S31, PIP-009/S32, PIP-034/R3, PIP-034/R5, PIP-034/S15, PIP-034/S16, PIP-034/S17, PIP-034/S18, WSP-011/R8, WSP-011/S23, WSP-011/S24, format.Config, format.Config.testLoad, format.TestLoadConfig, format.TestLoadConfig.max1m, format.TestLoadConfig.max5m, format.TestLoadConfig.maxWaitSeconds, pipeline.TestRun, pipeline.TestRun.elapsedSeconds, pipeline.TestRun.endLoad, pipeline.TestRun.loadWaitSeconds, pipeline.TestRun.startLoad, pipeline.TestRunSettings, pipeline.TestRunSettings.SPEC_TEST_LOAD_NOTICE_INTERVAL_MS, pipeline.TestRunSettings.SPEC_TEST_LOAD_POLL_INTERVAL_MS]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-148 proceed?
    default: null
    cites: []
    answer: "Owner decision: continue with one more spec-writer round. Drop the external-hook clause from PIP-034/S18 and R3, so that only spec's built-in finish hooks skip the load wait; spec marks those calls itself. The rest of the round-3 review is approved."
    raised_by: overseer
---
Field report from astro (notes item 26a) and seen again on this repository on 2026-11-30: with other projects' Flutter test runs on the machine, the 1-minute load average was 26 on 12 cores, and PROP-134's merge was refused by two timing tests that passed on the rerun. Astro's lead started waiting for the 1-minute load below 3.5 and the 5-minute below 4.5 before any record or merge, and records that kept failing on load passed on their first gated try. The owner is away; decisions are written here.

What I want: `spec/config.json` may set `testLoad: { "max1m": <number>, "max5m": <number>, "maxWaitSeconds": <number> }` (each optional; no key means no wait, as today). Before a run of the test command started by one of the five commands that take a test-run turn, after it holds its turn, spec waits while the 1-minute load average is above max1m or the 5-minute above max5m, checking every 15 seconds and printing on stderr every minute "waiting for load <1m>/<5m> to fall below <max1m>/<max5m> (<n>s waited)". After maxWaitSeconds (default 3600) it starts anyway and says so. The test-run result records the load averages at start and end and the seconds waited; refusal and could-not-run messages show the start load when a wait threshold is configured, so a person can tell a refusal under load. On a platform where the load average is not available (os.loadavg() returns zeros), spec never waits.

Must still hold: a wait never skips the test command and never gives a result (INV-002, INV-015); test-run turns and their order are unchanged (INV-016); values out of range (negative, non-numbers) are lint errors.
