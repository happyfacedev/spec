---
id: PROP-135
type: proposal
title: The project config sets the test time limit for stage checks and for merge, and a run reports its time per file
status: done
stage: null
touches: [PIP-009, FMT-002, INV-016]
violates: []
depends_on: []
changed: [CLI-008/S16, FMT-002/R15, FMT-002/S25, FMT-002/S26, INS-001, INV-016, PIP-008/R12, PIP-008/S10, PIP-008/S25, PIP-009/R2, PIP-009/R3, PIP-009/S5, PIP-009/S8, PIP-009/S9, PIP-009/S11, PIP-009/S12, PIP-009/S17, PIP-009/S28, PIP-009/S29, PIP-010/S16, PIP-010/S17, PIP-010/S18, PIP-010/S19, PIP-010/S21, PIP-022/R2, PIP-022/S1, PIP-022/S2, PIP-022/S3, PIP-022/S4, PIP-024/S10, PIP-026/S14, PIP-032/S12, PIP-034, PIP-034/R1, PIP-034/R2, PIP-034/R3, PIP-034/R4, PIP-034/S1, PIP-034/S2, PIP-034/S3, PIP-034/S4, PIP-034/S5, PIP-034/S6, PIP-034/S7, PIP-034/S8, PIP-034/S9, PIP-034/S10, PIP-034/S11, PIP-034/S12, PIP-034/S13, PIP-034/S14, WSP-010/R1, WSP-010/S12, WSP-011/R2, WSP-011/S7, format.Config, format.Config.mergeTestTimeout, format.Config.testTimeout, pipeline.TestRun, pipeline.TestRun.elapsedSeconds, pipeline.TestRun.fileDurations, pipeline.TestRun.limitSeconds, pipeline.TestRunSettings, pipeline.TestRunSettings.SPEC_TEST_RUN_TIMEOUT_MS, pipeline.TestRunSettings.SPEC_TEST_TIMEOUT_MS]
questions:
  - id: Q1
    kind: blocker
    text: tests/cli/test-time-limits.test.ts:66 expects a successful shared config write on protected main without a bypass; the scenario requires a checkout where shared writes are allowed.
    default: null
    cites: [FMT-002/S26, INS-016/S18]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q2
    kind: blocker
    text: tests/cli/merge-recovery.test.ts:414 reads HEAD from the ticket worktree after a successful merge removed it. Capture the ticket tip before merging.
    default: null
    cites: [PIP-034/S3, WSP-006/S8]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: tests/cli/detect-config.test.ts:296 has no sample values for the two new schema keys. Its exhaustive case fails at runtime and also fails project typecheck and lint.
    default: null
    cites: [CLI-008/S16, FMT-002/S26]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: tests/cli/test-runs.test.ts:1180 expects only the no-turn notice, omitting the separate required timing line.
    default: null
    cites: [PIP-009/S28, PIP-034/R3]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: tests/cli/advance-check-could-not-run-suite.ts:306 requires the no-results reason at the start of stderr, before the required test timing can be printed.
    default: null
    cites: [PIP-022/S2, PIP-034/R3]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q6
    kind: blocker
    text: tests/cli/early-run-reports.test.ts:18 and :24 treat the no-results reason as the whole stderr output, excluding the required timing line.
    default: null
    cites: [PIP-010/S16, PIP-010/S17, PIP-010/S18, PIP-010/S19, PIP-010/S21, PIP-034/R3]
    answer: "Agreed: test-only fix for the tester."
    raised_by: implementer
  - id: Q7
    kind: blocker
    text: "tests/cli/stage-selection-inputs.test.ts:316 expects a passing invocation and only one timed-out invocation; the scenario now requires two timed-out invocations after the pass. Not handed to the tester: npm run lint fails (exit 1): > spec-skill@0.1.0 lint; > eslint . && tsx scripts/gen-role-manifest.ts --check; /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-135/tests/cli/detect-config.test.ts; 300:13  error  Unsafe assignment of an error typed value  @typescript-eslint/no-unsafe-assignment; 305:78  error  Unsafe assignment of an error typed value  @typescript-eslint/no-unsafe-assignment; npm run typecheck fails (exit 2): > spec-skill@0.1.0 typecheck; > tsc --noEmit && tsc --noEmit -p fixtures/chat-mini; tests/cli/detect-config.test.ts(296,7): error TS1360: Type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 15 more ...; budgets: { ...; }; }' does not satisfy the expected type '{ tickets: NonNullable<{ adapter: \"files\"; dir: string; } | { adapter: \"command\"; command: string; }>; baseBranch: string; enforce: { edits: boolean; commits: boolean; history: boolean; bypass?: \"person\" | undefined; }; ... 23 more ...; checkCommands: string[]; }'.; Type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 15 more ...; budgets: { ...; }; }' is missing the following properties from type '{ tickets: NonNullable<{ adapter: \"files\"; dir: string; } | { adapter: \"command\"; command: string; }>; baseBranch: string; enforce: { edits: boolean; commits: boolean; history: boolean; bypass?: \"person\" | undefined; }; ... 23 more ...; checkCommands: string[]; }': testTimeout, mergeTestTimeout; tests/cli/detect-config.test.ts(300,21): error TS7053: Element implicitly has an 'any' type because expression of type '\"delegation\" | \"formatVersion\" | \"name\" | \"projectRoot\" | \"tickets\" | \"baseBranch\" | \"worktrees\" | \"worktreeSetup\" | \"afterMerge\" | \"generated\" | \"dispatchCommand\" | \"maxParallel\" | ... 14 more ... | \"budgets\"' can't be used to index type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 15 more ...; budgets: { ...; }; }'."
    default: null
    cites: [PIP-009/S11, PIP-034/R2]
    answer: "Agreed: the listed tests are wrong against the new spec (including the detect-config fixture that breaks lint and typecheck); the implementer's code stands. Tester fixes the tests."
    raised_by: implementer
---
Field report from running the astro project through spec (notes items 9, 9a, 9b, 9d). The owner is away; decisions are written here.

The test command is killed at a fixed 600 s (`src/io/test-command.ts`). In astro a change to a widely imported file selects about 20 minutes of tests, so it can never be recorded or merged: retrying never helps, and the merge gate cannot be waived. The env value can only lower the limit. Timeouts also depend on machine load, and nothing shows whether a run was slow because of its size or because of load. One test file alone took 9.5 of the 10 minutes.

What I want:
- `spec/config.json` may set `testTimeout` (seconds, for every stage check, check-report and `spec test`) and `mergeTestTimeout` (seconds, for the merge gate; defaults to `testTimeout`). Both default to 600 and accept 60 to 7200. Lint reports a value out of range. `spec config set` accepts both keys.
- The config is committed and reviewed, so it may raise the limit; `SPEC_TEST_RUN_TIMEOUT_MS` still only lowers whichever limit applies. Update INV-016 so it says exactly this: environment values only lower, the reviewed config sets the base.
- A run that hits the limit (ETIMEDOUT) is retried once, automatically, before it is reported as a check that could not run. The notice says "timed out after <n>s; retrying once".
- Every run's result records its elapsed seconds, and, when the report carries them (vitest/jest JSON, JUnit, Dart/Flutter events), each test file's duration. The could-not-run and refused messages state the elapsed time and the limit ("ran 612s of a 600s limit"). When one file used more than half the limit, the result warns: "<file> took <n>s, more than half of the <limit>s test limit; split it".

Must still hold: with neither key set, behaviour is exactly as today apart from the one retry and the added timing lines; a timed-out run is never a pass (INV-002, INV-015); test-run turns (maxTestRuns) are unchanged; the timing is data only and decides nothing. PIP-009 is at 223 of 250 lines; put new scenarios in a new pipeline feature if needed.
