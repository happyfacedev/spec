---
id: PROP-273
type: proposal
title: Machine load policy is configurable per machine and actually throttles stage and merge test runs
status: open
stage: null
touches: [PIP-009, FMT-015]
violates: []
depends_on: []
changed: [ADR-081, FMT-015/R3, FMT-015/S3, INS-001, INV-016, PIP-009/R3, PIP-009/R5, PIP-009/R6, PIP-009/S20, PIP-009/S31, PIP-017/R20, PIP-017/S24, PIP-034/R3, PIP-034/R5, PIP-034/S16, PIP-039/R1, PIP-039/S5, PIP-046/R2, PIP-046/S5, PIP-048, PIP-048/R1, PIP-048/R2, PIP-048/R3, PIP-048/R4, PIP-048/R5, PIP-048/S1, PIP-048/S2, PIP-048/S3, PIP-048/S4, PIP-048/S5, PIP-048/S6, PIP-048/S7, WSP-011/R2, WSP-011/R8, WSP-011/S23, format.Config, format.Config.maxTestRuns, format.Config.testLoad, format.LocalConfig, format.LocalConfig.maxTestRuns, format.LocalConfig.maxWorkers, format.LocalConfig.testLoad, pipeline.TestMachinePolicy, pipeline.TestMachinePolicy.maxTestRuns, pipeline.TestMachinePolicy.maxWorkers, pipeline.TestMachinePolicy.testLoad, pipeline.TestRun, pipeline.TestRun.machinePolicy, pipeline.TestRunSettings, pipeline.TestRunSettings.SPEC_TEST_MAX_WORKERS, pipeline.TestRunTurn, pipeline.TestRunTurn.maxTestRuns]
questions: []
---
D16/I95: testLoad set in spec/config.local.json is ignored (local config accepts only delegation and model availability), so load throttling was never active; stages started at load 57.8 on 12 cores and merges recorded zero load wait. Specify a supported per-machine policy (local config or environment) for testLoad and a worker cap passed to the test command, applied to scoped and full runs, merges included, with the applied values printed in each run's timing line. Cover PROP-262's direct-vitest bypass by routing agent test runs through spec test.
