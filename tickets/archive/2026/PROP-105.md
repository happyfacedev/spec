---
id: PROP-105
type: proposal
title: "Batch 6 review follow-ups: rule-named tests, and older pinned CLIs failing a shell hook"
status: done
stage: null
touches: [PIP-011, INS-016]
violates: []
depends_on: []
changed: [INS-016/R19, INS-016/S17, PIP-011/R5, PIP-011/S8, PIP-022/S2]
questions: []
---
Two follow-up findings from batch 6 reviews. (1) PROP-101's reviewer: two overlap regressions in tests/cli/advance-check-could-not-run.test.ts are named 'PIP-022/R1 …'; a test covers a scenario only when its name starts with a scenario ID, and `spec test` rejects rule IDs, so they cannot be run by ID. Rename them to PIP-022/S2, and decide whether the tester check should flag a test named for a rule (it claims nothing). (2) PROP-094's reviewer (C5): when the plugin launcher delegates a before-edit hook to the project's pinned CLI and that child exits non-zero for a strictly-classified shell payload, the failure passes through; an older pinned CLI that errors while loading its workspace could block every Bash call. Fail open on a non-zero child exit for shell payloads only; Edit/Write keep their failures.
