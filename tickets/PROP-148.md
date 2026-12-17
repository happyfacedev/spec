---
id: PROP-148
type: proposal
title: A test run waits for the machine's load to fall below a configured threshold before it starts
status: done
stage: null
touches: [PIP-009, FMT-002]
violates: []
depends_on: [PROP-193]
changed: [CLI-008/S16, FMT-002/R17, FMT-002/S28, INS-001, PIP-009/R6, PIP-009/S13, PIP-009/S18, PIP-009/S20, PIP-009/S27, PIP-009/S28, PIP-009/S31, PIP-009/S32, PIP-034/R3, PIP-034/R5, PIP-034/S15, PIP-034/S16, PIP-034/S17, PIP-034/S18, WSP-011/R8, WSP-011/S23, WSP-011/S24, format.Config, format.Config.testLoad, format.TestLoadConfig, format.TestLoadConfig.max1m, format.TestLoadConfig.max5m, format.TestLoadConfig.maxWaitSeconds, pipeline.TestRun, pipeline.TestRun.elapsedSeconds, pipeline.TestRun.endLoad, pipeline.TestRun.loadWaitSeconds, pipeline.TestRun.startLoad, pipeline.TestRunSettings, pipeline.TestRunSettings.SPEC_TEST_LOAD_NOTICE_INTERVAL_MS, pipeline.TestRunSettings.SPEC_TEST_LOAD_POLL_INTERVAL_MS]
questions:
  - id: Q1
    kind: blocker
    text: the spec-review asked for changes 3 times; a person must decide. How should PROP-148 proceed?
    default: null
    cites: []
    answer: "Owner decision: continue with one more spec-writer round. Drop the external-hook clause from PIP-034/S18 and R3, so that only spec's built-in finish hooks skip the load wait; spec marks those calls itself. The rest of the round-3 review is approved."
    raised_by: overseer
  - id: Q2
    kind: blocker
    text: The PIP-034/S16 BUG-301 reuse fixture reports only PRV-002/S3 but expects a sole refusal. Coverage for PRV-002/S1, S2 and S4 is required too.
    default: null
    cites: [PIP-034/S16, PIP-006/S1, PIP-006/S3]
    answer: "A test fixture problem for the tester: make the PIP-034/S16 reuse fixture's report cover PRV-002/S1, S2 and S4 too, so the refusal it expects is the only one."
    raised_by: implementer
  - id: Q3
    kind: blocker
    text: The exhaustive config fixture in detect-config.test.ts lacks a testLoad sample, failing CLI-008/S16, lint and typecheck.
    default: null
    cites: [FMT-002/S28, CLI-008/S16]
    answer: "A test fixture problem for the tester: add a testLoad sample to the exhaustive config fixture in tests/cli/detect-config.test.ts, written so it typechecks and lints both before and after the implementer's change (the implementer's change makes the fixture's type require it). Then hand back to the implementer."
    raised_by: implementer
  - id: Q4
    kind: blocker
    text: "models/completeness/coverage.ts needs the testLoad contract mapping, and exports-classified.json needs the new exports. The generated inventories are stale. The turns and concurrency Quint checks passed. Its changes are kept in git stash \"PROP-148 implementer: blocked\"; the next implementer stage gets them back. Not handed to the tester: npm run lint fails (exit 1): > spec-skill@0.1.0 lint; > eslint . && tsx scripts/gen-role-manifest.ts --check; /Users/alexpavelm/dev/happyface/spec.worktrees/PROP-148/tests/cli/detect-config.test.ts; 305:13  error  Unsafe assignment of an error typed value  @typescript-eslint/no-unsafe-assignment; 310:78  error  Unsafe assignment of an error typed value  @typescript-eslint/no-unsafe-assignment; npm run typecheck fails (exit 2): > spec-skill@0.1.0 typecheck; > tsc --noEmit && tsc --noEmit -p fixtures/chat-mini && tsc --noEmit -p models/tsconfig.json; tests/cli/detect-config.test.ts(301,7): error TS1360: Type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 19 more ...; budgets: { ...; }; }' does not satisfy the expected type '{ tickets: NonNullable<{ adapter: \"files\"; dir: string; archiveOnMerge?: boolean | undefined; } | { adapter: \"command\"; command: string; }>; baseBranch: string; enforce: { edits: boolean; commits: boolean; history: boolean; bypass?: \"person\" | undefined; }; ... 26 more ...; checkCommands: (string | { ...; })[]; }'.; Property 'testLoad' is missing in type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 19 more ...; budgets: { ...; }; }' but required in type '{ tickets: NonNullable<{ adapter: \"files\"; dir: string; archiveOnMerge?: boolean | undefined; } | { adapter: \"command\"; command: string; }>; baseBranch: string; enforce: { edits: boolean; commits: boolean; history: boolean; bypass?: \"person\" | undefined; }; ... 26 more ...; checkCommands: (string | { ...; })[]; }'.; tests/cli/detect-config.test.ts(305,21): error TS7053: Element implicitly has an 'any' type because expression of type '\"delegation\" | \"formatVersion\" | \"name\" | \"projectRoot\" | \"tickets\" | \"baseBranch\" | \"worktrees\" | \"worktreeSetup\" | \"afterMerge\" | \"generated\" | \"dispatchCommand\" | \"maxParallel\" | ... 17 more ... | \"budgets\"' can't be used to index type '{ formatVersion: number; name: string; projectRoot: string; tickets: { adapter: \"files\"; dir: string; }; baseBranch: string; worktrees: string; worktreeSetup: string; afterMerge: string; generated: { ...; }; ... 19 more ...; budgets: { ...; }; }'.; npm run --silent models -- --guard \"${SPEC_CHECK_BASE-$(git merge-base HEAD main)}\" fails (exit 1): Model intent · 6e30ab7c → working tree; Review (no approval needed):; ~ changed models/workspace/concurrency.qnt: variant config \"code_now\"; ~ changed models/workspace/turns.qnt: variant config \"code_now\"; + added models/workspace/concurrency.gate.json: gate invariant \"stepMergeLoad / inv_loadWaitOutsideMergeLock\""
    default: null
    cites: [FMT-002/S28, PIP-009/S31, WSP-011/S23, PIP-036/S3, PIP-036/S4]
    answer: "Resolved on main by 93a8dfdc: generated inventories are no longer committed or checked for staleness, an export reached from a mapped symbol counts as a helper, and the code map moved to traceability/ (the implementer adds format.Config.testLoad there). The next stage's sync brings it in."
    raised_by: implementer
  - id: Q5
    kind: blocker
    text: 'The surface completeness check in models/completeness/coverage.ts flags testLoad.max1m, testLoad.max5m and testLoad.maxWaitSeconds as unnamed. Its configContracts table needs to resolve testLoad to format.TestLoadConfig, where the spec defines all three members. The matcher is under testGlobs. Its changes are kept in git stash "PROP-148 implementer: blocked"; the next implementer stage gets them back.'
    default: null
    cites: [FMT-002/S28, format.Config.testLoad, format.TestLoadConfig, PIP-036/R1]
    answer: "A test-tooling fix for the tester: add testLoad to the configContracts table in models/completeness/coverage.ts so it resolves to format.TestLoadConfig, rerun npm run models, then hand back to the implementer. (The table will be replaced by derivation from the spec separately.)"
    raised_by: implementer
---
Field report from astro (notes item 26a) and seen again on this repository on 2026-11-30: with other projects' Flutter test runs on the machine, the 1-minute load average was 26 on 12 cores, and PROP-134's merge was refused by two timing tests that passed on the rerun. Astro's lead started waiting for the 1-minute load below 3.5 and the 5-minute below 4.5 before any record or merge, and records that kept failing on load passed on their first gated try. The owner is away; decisions are written here.

What I want: `spec/config.json` may set `testLoad: { "max1m": <number>, "max5m": <number>, "maxWaitSeconds": <number> }` (each optional; no key means no wait, as today). Before a run of the test command started by one of the five commands that take a test-run turn, after it holds its turn, spec waits while the 1-minute load average is above max1m or the 5-minute above max5m, checking every 15 seconds and printing on stderr every minute "waiting for load <1m>/<5m> to fall below <max1m>/<max5m> (<n>s waited)". After maxWaitSeconds (default 3600) it starts anyway and says so. The test-run result records the load averages at start and end and the seconds waited; refusal and could-not-run messages show the start load when a wait threshold is configured, so a person can tell a refusal under load. On a platform where the load average is not available (os.loadavg() returns zeros), spec never waits.

Must still hold: a wait never skips the test command and never gives a result (INV-002, INV-015); test-run turns and their order are unchanged (INV-016); values out of range (negative, non-numbers) are lint errors.
