---
id: PROP-300
type: proposal
title: A check-report reuses a kept test run for the same inputs
status: done
stage: null
touches: [PIP-037, PIP-008, PIP-026]
violates: []
depends_on: []
changed: [CLI-001/S1, GRF-005/S18, PIP-004, PIP-004/S28, PIP-006/S23, PIP-006/S24, PIP-006/S25, PIP-006/S28, PIP-008/S26, PIP-009/S4, PIP-010/S22, PIP-011/S1, PIP-011/S2, PIP-011/S3, PIP-011/S4, PIP-011/S5, PIP-011/S6, PIP-011/S7, PIP-011/S8, PIP-019/S8, PIP-022/S9, PIP-023/S1, PIP-023/S3, PIP-024/S2, PIP-024/S3, PIP-024/S4, PIP-024/S5, PIP-024/S6, PIP-024/S7, PIP-024/S8, PIP-024/S10, PIP-024/S11, PIP-024/S13, PIP-024/S16, PIP-026/S3, PIP-026/S4, PIP-026/S5, PIP-026/S6, PIP-026/S11, PIP-032/S4, PIP-032/S8, PIP-032/S9, PIP-032/S10, PIP-032/S11, PIP-032/S13, PIP-032/S16, PIP-033/S2, PIP-033/S4, PIP-037/R1, PIP-037/R2, PIP-037/S3, PIP-037/S8, PIP-041/S10, PIP-041/S31, PIP-041/S32, PIP-046/S7, PIP-066, PIP-066/R1, PIP-066/R2, PIP-066/S1, PIP-066/S2, PIP-066/S3, PIP-066/S4, PIP-066/S5, PIP-066/S6, PIP-066/S7, PIP-066/S8, PIP-066/S9, PIP-066/S10, PIP-066/S11, pipeline.CheckReport, pipeline.CheckReport.fresh]
questions: []
---
From process review 2026-12-20-3 section 6 item 3. PIP-037/R2 makes every fresh check-report of an editing role run the stage's tests again, so a delegate's own passing check-report and the relay's pre-check run the same tests twice before the advance reuses one: PROP-290's tester paid about 33 min, PROP-292's about 5. Change: check-report reuses a kept run under the same match the advance uses and prints the reuse line; `--fresh` forces a new run; a refused check still follows PROP-292's keep rules (no reusable evidence from a skipped full run).
