---
id: TASK-022
type: task
title: PIP-009/S31's test reads only the first run's call before the waiter can take the turn
status: done
stage: null
touches: [PIP-009]
violates: []
depends_on: []
changed: [PIP-009/S31]
questions: []
---
Test-only fix for red CI on main (run 50588488306 on a7bcf08a, D14 freeze). tests/cli/test-load.test.ts 'PIP-009/S31 Wait for load while holding the test turn' failed: expected [ '2000', '2000' ] to deeply equal [ '2000' ] at the line `expect(f.calls().map(({ timeoutMs }) => timeoutMs)).toEqual(['2000'])`. Since PROP-285 the waiting run is a separate real process (real timers) with SPEC_TEST_RUN_TIMEOUT_MS=2000 inherited; once the first run frees the turn, the waiter can take it and record its own test call before the test reads f.calls(). Fix the assertion to check only the first run's call (filter calls by cwd === realpathSync(repo), or take the first call), and keep every scenario assertion as it is, including the final check that both worktrees ran once in order. No source change.
