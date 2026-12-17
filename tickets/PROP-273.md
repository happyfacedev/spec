---
id: PROP-273
type: proposal
title: Machine load policy is configurable per machine and actually throttles stage and merge test runs
status: open
stage: null
touches: [PIP-009, FMT-015]
violates: []
depends_on: []
changed: []
questions: []
---
D16/I95: testLoad set in spec/config.local.json is ignored (local config accepts only delegation and model availability), so load throttling was never active; stages started at load 57.8 on 12 cores and merges recorded zero load wait. Specify a supported per-machine policy (local config or environment) for testLoad and a worker cap passed to the test command, applied to scoped and full runs, merges included, with the applied values printed in each run's timing line. Cover PROP-262's direct-vitest bypass by routing agent test runs through spec test.
