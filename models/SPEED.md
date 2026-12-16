# Stage-check speed

## Fixture ticket timings

I ran the source CLI before the change at `09fb93e4` and after it on the same Apple M4 Pro.
Each run prepared a fresh chat-mini `TASK-101` fixture and used the command ticket adapter so
implementer and reviewer shared the same Git tree. Its all-stage command ran the real
`npm run --silent models -- --guard model/spec-check` in the spec checkout while that ref still
pointed to `09fb93e4`. The fixture's test
command returned a small passing report to isolate stage and model-gate time. Times are wall-clock
seconds measured from CLI startup to exit, excluding stage setup.

| Fixture operation | Before | After |
| --- | ---: | ---: |
| Structurally refused check-report | 34.54 s | 0.35 s |
| Implementer check-report, then advance on its unchanged tree | 67.18 s (33.51 + 33.67) | 34.32 s (33.69 + 0.63) |
| Reviewer check-report, then advance on the same tree as the implementer | 70.57 s (34.87 + 35.70) | 0.89 s (0.35 + 0.54) |

After the change, only the implementer's valid check-report ran the guard. On a project with
tracked ticket records, starting or advancing a stage can change the Git tree. A reviewer
starting on that new tree runs the guard once, and its own advance can reuse the result.
Editing roles can always obtain a fresh result with check-report.

When a code-changing stage's rebuild would change generated files, the preflight restores the
prior copies and refuses with the exact command to run. The role runs that command and submits
again. The generated files then go through the ordinary stage path checks and commit.

## Fail-fast scope (PIP-037/R1)

The first change above refused a report before any command whenever any pure check found a problem.
That also held back the stage's own work problems, so a path problem and a failing test took two
refusals, and each refusal counts toward PIP-018's limit. PIP-037/R1 now stops before the commands only for
a structural problem, one about the report's own fields. A problem about the stage's work runs the full
check, so one refusal lists it with the test and check-command results.

I measured both on the same Apple M4 Pro, source CLI via `tsx`, three runs each, each on a fresh chat-mini
`TASK-101` implementer fixture. The test command copied a passing report, and the all-stage check
command ran the real `npm run --silent models -- --guard model/spec-check` in this checkout. "Before"
is `ee4e6e37`, the tree with the early refusal for every pure problem; "after" is this change. Times are
wall-clock seconds of `spec check-report implementer TASK-101` from process start to exit.

| Refused report | Before | After |
| --- | ---: | ---: |
| Structural: a done report that lists a blocker | 0.38 s (0.58, 0.38, 0.35) | 0.33 s (0.35, 0.33, 0.33) |
| Path problem: the implementer edited a spec file | 0.32 s (0.34, 0.32, 0.32) | 37.27 s (37.27, 37.25, 37.67) |

Each cell gives the median, then the three runs. A structural refusal is as fast as before: no command starts. A path-problem
refusal now pays for the test command and the guard, about 37 s here, which is close to the 34.5 s of a
refusal before the first change (09fb93e4). It buys the whole answer in one refusal: the path problem
together with any failing test or check command. Splitting them over two refusals costs a round and one
of the three attempts PIP-018/R3 allows, which is worse than the seconds saved.

## PROP-210 impact selection

I measured both runs on an Apple M4 Pro with Node 26.9.0 and Vitest 5.0.5. Both used the same
source, tests, stale bundles and Git history at `dd9381d8`, the last recorded tree before the
trial's late implementer refusal. Both ran with the project's normal worker settings.

The selection started from the paths in `git diff --name-only 30767887^1 30767887`. It included
changed test files, files that directly imported a changed module, and files that cited a
scenario in the ticket's `changed` list at the refusal. Imports and citations in local test
helpers and shared suites counted for the test files that pulled them in. The scenarios were
`CLI-009/S22`, `TKT-012/S14` and `WSP-002/S8`. Adding the final ticket's `PIP-027/S5`
produced the same set. A dependency expressed as a shell command or a data path, such as a
bundle read by a test, was outside this selector.

| Run | Files | Tests | Wall time | Four trial failures caught |
| --- | ---: | ---: | ---: | ---: |
| Full suite | 241 | 2,944 | 350.55 s | 4 of 4 |
| Impact selection | 31 | 414 | 105.91 s | 2 of 4 |

The selected run caught `TKT-013/S7` (lock argument shape) and `PIP-027/S5` (overlapping
review). It missed `INS-014/S3` and `INS-014/S14` (stale bundles). The full run reproduced all
four and one additional assertion about the same stale bundles.

**Recommendation.** Keep the full stage suite. The selection used 30% of full-suite time and
missed half of the trial failures. The generated-output preflight moves the two stale-bundle
failures ahead of the suite. For any future scoping trial, include dependencies invoked through
subprocesses and data paths, and measure missed failures across several tickets before replacing a
full stage run.

## PROP-212 stage cache scope

The six trial check-reports ran the all-stage model gate. Four were editing checks, one
spec-writer, two tester and one implementer. Those roles require fresh commands on
check-report, so they never read a kept success. The first tester attempt also failed
the guard, so it left no guard success to use. The other two reports were the read-only
spec-review and reviewer. Their command slot, project and spec roots, config and
`SPEC_CHECK_BASE` matched the preceding stage. Only the tree key differed. The history
diffs from `27a5ef98` to `8fc50b5d` and from `02952836` to `d39d482d` each name only
`tickets/PROP-212.md`. The advances checked the same inputs as their reports before
recording the next ticket state, so they hit.

I reproduced this with the source CLI at `0c0e3e1f` and with the new cache policy. Each
measurement used a fresh chat-mini `TASK-101` Git fixture with a tracked file ticket store.
The all-stage command slept for one second and recorded its invocations and the supplied
base outside the fixture. The test command independently slept for one second and copied
a passing report. The implementer and reviewer ran in the same checkout. The reviewer
started after the implementer's advance, with only ticket contents changed. The repeated
reviewer check used the exact same tree as the first reviewer check.

| Fixture operation | Before | After | Gate / test runs before → after |
| --- | ---: | ---: | --- |
| Implementer check-report | 2.417 s | 2.479 s | 1 / 1 → 1 / 1 |
| Implementer advance on the checked tree | 0.446 s | 0.446 s | 0 / 0 → 0 / 0 |
| Reviewer check-report after advance and start | 1.342 s | 0.302 s | 1 / 0 → 0 / 0 |
| Repeat reviewer check-report on the exact same tree | 0.317 s | 0.304 s | 0 / 0 → 0 / 0 |
| Reviewer advance after its check | 0.409 s | 0.373 s | 0 / 0 → 0 / 0 |
| Merge | 2.729 s | 2.649 s | 1 / 1 → 1 / 1 |

Merge has no stage cache lookup. In both the trial and the fixture, the merged commit's
tree equals the tree at the completed review commit. The tree seen by the reviewer at
check-report is one ticket-history update earlier. A stage gate entry also records the
stage checkout's project and spec roots, while merge checks a temporary candidate.
For tests, the reviewer has no test-run entry of its own. The implementer's kept result
belongs to its stage role and spec root. Even if those cache inputs could be matched,
WSP-011/R2 requires the candidate's gate to run lint, the base revision's check commands
and then full tests. WSP-010/R1 requires a fresh unfiltered first test run on the
candidate, using the base revision's command and rerun policy. PIP-034/R1 and R2 give
merge its own limit and timeout handling. This is the reason the fixture still spends
both command seconds at merge and the trial spent 371.372 s on merge tests.

## PROP-212 tester selection

I ran Vitest 5.0.5 on Node 26.9.0 from a scratch copy of the trial clone's recorded tester
tree, `e4af92c0`. The net change from its merge base `c7b60a1a` includes the CLI-009 spec
file, the ticket record and `tests/cli/next-busy.test.ts`. I measured a runner that selects
changed test files from PIP-026/R2's path arguments. Both commands used the project's
normal worker settings and emitted JSON reports. The full rerun overlapped the tail of
other local verification and was slower than the trial's original 375.667 s tester run.

| Run | Files | Tests | Passed | Failed | Skipped | Wall time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Selected changed test file | 1 | 11 | 10 | 1 | 0 | 6.66 s |
| Full tester tree | 246 | 3,005 | 3,003 | 1 | 1 | 427.14 s |

Both reports found the same required CLI-009/S22 assertion. An advance that had already
recorded its stage still reported `running` on the pre-fix code. There were no additional
failures in the full results. A tester configured for selection still runs the full
suite and uses its results for evidence under PIP-026/R4. The two measured commands add up to 433.80 s of test time, or
6.66 s of extra work for identical failure coverage in this trial. The trial's earlier
refusal was from the model guard, which runs independently of test selection.

**Recommendation.** Keep the full tester gate. Use the small selection for preflight
feedback on the expected red test. A single ticket with one red assertion cannot
establish that a selected file inventory covers the tester's full evidence checks.
