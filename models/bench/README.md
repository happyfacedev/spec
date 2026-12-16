# Blind forward replay

Stream F compares executable models with ordinary tests on historical defects in spec.
An author sees the spec and source from immediately before an implementation fix.
The coordinator replays the author's frozen checks against that revision and the fixed revision.

## Selection

The scored set has 15 cases. Five exercise state within one pipeline or ticket command,
six exercise interactions across processes and four exercise Git or external inputs.
The two calibration cases below are outside the scored set.

| ID | Class | Pre-fix | Fix | Area |
| --- | --- | --- | --- | --- |
| `BUG-001` | stateful | `a8dfbe44` | `c1294e3f` | Stage reports and ticket records |
| `a67b4a8a` | stateful | `b86479db` | `a67b4a8a` | Stage entry and ticket admission |
| `PROP-038#R7F2` | stateful | `f4aef5ee` | `0a371162` | Ticket combination and records |
| `PROP-048#R3F1` | stateful | `1df617a3` | `5b42b4b5` | Stage test checks and role briefs |
| `PROP-060#R6F2` | stateful | `25050324` | `e5e57605` | Stage report intake and review |
| `BUG-003` | cross-process | `525444b4` | `b1ab235c` | Stage start and saved work |
| `PROP-023#R10F1` | cross-process | `b2f85e6a` | `06e8e7ac` | Worktree lifecycle and setup |
| `PROP-055#R3F1` | cross-process | `e203bd6f` | `e5f3fbc6` | Worktree integration and generated outputs |
| `PROP-101#R6F1` | cross-process | `2e5f1c47` | `1427ac62` | Stage intake and persistence |
| `9e850f4e` | cross-process | `bd06850c` | `9e850f4e` | Project discovery and configuration |
| `22395fac` | cross-process | `8c7e10ed` | `22395fac` | Command dispatch and input |
| `BUG-002` | git/environment | `c3437ef6` | `bd2ede05` | Stage scope and working-tree paths |
| `PROP-074#R7F1` | git/environment | `330797b1` | `3f809f63` | Worktree state and stage entry |
| `PROP-102#R6F2` | git/environment | `2c5bf63b` | `0f0db6d0` | Test report intake |
| `TASK-007#R1F1` | git/environment | `24776de1` | `6a713a42` | Repository facts and ticket worktrees |
| `DOC-I18` (calibration) | git/environment | `448bf47f` | `c1110c53` | Ticket creation and serialization |
| `b548033f` (calibration) | git/environment | `06f43a16` | `b548033f` | Project discovery and launcher roots |

Full SHAs, scope files, test paths and grouping are in [cases.json](cases.json).
[VERIFICATION.md](VERIFICATION.md) records the historical suite results, production
units and how the audit rows map to the selected commits.

## Authoring

1. Keep this directory, the audit, the full repository and the other arm's work on
   the coordinator side. Prepare one independent snapshot per scored brief.
   Use neutral directory names because they appear in the rendered brief.
   `SPEC_BENCH_DIR` is the scratch folder for snapshots and replays; `bench.py` and the scoring
   scripts default it to `spec-bench` under the system temp folder.

   ```sh
   models/bench/prepare-blind.sh BUG-001 M $SPEC_BENCH_DIR/author-001
   models/bench/prepare-blind.sh BUG-001 P $SPEC_BENCH_DIR/author-002
   ```

2. Give each fresh agent only its exported workspace and the contents of its
   `BRIEF.md`. Bind the author to that workspace in a separate filesystem sandbox
   or machine with network access disabled. Filesystem isolation must prevent
   reading the coordinator's files, other authors' work, history, shared
   instructions or memory. `prepare-blind.sh` exports files and installs tools.
   The launcher must enforce isolation. Preflight tool availability outside the
   author budget. The workspace includes the historical `spec/`, relevant source,
   scripts, role templates and npm metadata. It has no Git metadata, historical
   tests, ticket files, research audit or results. The historical spec may contain
   scenarios written during the ticket's spec stage. No ticket statement is
   supplied to either arm.
3. Use the same model, reasoning settings and tools for all 30 fresh runs.
   Randomize the launch order. Allow 30 minutes and 20,000 generated model tokens
   per agent, using a single provider's accounting and the same cutoff for both
   arms. Record elapsed time, token use, seeds and any interruption. Provide no
   feedback from the fixed revision. Freeze and retain each submission at cutoff.
4. Arm M either explores the real single-process code against separate intent
   invariants or specifies a cross-process protocol in Quint before consulting
   code, then checks real observations. Arm P writes ordinary unit or property
   tests and can use Vitest and fast-check. Both submit a self-contained
   `bench-checks/` with `run.sh` and use the source's production entry points.
   The CLI can be invoked through the historical npm `spec` script. Run
   `node_modules/.bin/tsc --noEmit` to typecheck the source-only export. A Vitest
   submission can use its own config with `include: ['bench-checks/**/*.test.ts']`
   and invoke `vitest run --config bench-checks/vitest.config.ts`. Quint authors
   can select `--backend=typescript` for offline execution. A bounded Quint
   result needs a check of the real implementation to score.

### Brief audit

A second pass ran `python3 models/bench/check-briefs.py`. All 34 briefs passed.
It checked case-specific terms taken from the fix and commit message, fix and
parent SHA prefixes, audit row IDs and normalized five-word phrases from
changed production lines and fix messages. It verified that all cited feature
IDs exist at the pre-fix revision and that the paired briefs differ only in
their method paragraph. A manual read checked that the module descriptions name
the area without describing the failure, expected counterexample, or fix.
Keyword checks cannot establish absence of semantic hints.

## Replay

The coordinator needs Git, Bash, Node compatible with the repository's lockfiles,
npm and Python 3.12 or later. npm installs from the historical lockfiles and
the kit's lockfile for Quint, fast-check and c8. Historical worktrees are
detached, freshly created under `$SPEC_BENCH_DIR/` and removed
when the command finishes. Run only reviewed submissions. Worktree Git metadata
is shared with the coordinator repository, and the runner does not sandbox code.

```sh
models/bench/run-arm.sh BUG-001 M /path/to/frozen/submission
models/bench/run-arm.sh 'PROP-023#R10F1' P /path/to/frozen/submission
```

The runner invokes the identical `bash bench-checks/run.sh` payload on each
revision, with a 120-second limit per checkout, a fixed `BENCH_SEED=1729`,
local npm executables on PATH and separate temporary fixture directories.
The authors print `BENCH_CASE <name>` after a production observation and
`BENCH_FINDING <name>` for an observed assertion mismatch. Exit 10 reports
findings, exit 0 reports a pass, and other exits are execution failures.
Assertions should accumulate so both sides attempt the same case set.
Checks can capture unexpected CLI exits as product observations when
their fixture and command ran successfully. Timeouts of the check runner
are execution failures.

| Result | Required evidence |
| --- | --- |
| CAUGHT | Pre-fix reports at least one finding, fixed passes, and both report the same case IDs and execute a common scoped production file. |
| MISSED | Both pass with the same case IDs and a common executed scoped production file. |
| INVALID | A setup or runtime error, timeout, malformed result, changed tracked files, missing production coverage, mismatched case IDs, or a failure on the fixed revision. |

The process exits 0 for CAUGHT and MISSED and 2 for INVALID. Save stdout and
stderr off the authoring workspace. Case IDs and file coverage are automated
checks of comparability. Before awarding CAUGHT, verify from the frozen source
and its logs that the assertion exercises the same inputs and entry point on
both revisions and observes one of the selected behaviors. Reject revision
checks, hard-coded source inspection, fixtures that change across revisions,
and findings that depend on unrelated changes. Verify that Arm M's result
comes from its explorer invariants or Quint conformance check. For suspected
flakiness, rerun the identical payload on fresh worktrees before adjudicating.

## Scoring

Count a grouped change once per arm, even if a submission detects several of its
related findings. INVALID scores zero. Report the paired 15-by-2 results and
invalid reasons. Stream F passes when M catches at least 8 of 15, catches at
least 3 more than P, and the sum of M's check lines is no more than half the
sum of M's covered code lines across the 15 cases.

Count all nonblank UTF-8 lines in the frozen submission, including the launcher,
invariants, models, helpers and fixtures. With Node V8 coverage remapped by c8,
count nonblank source lines reported as executed in each listed production
file. For files hit on both revisions use the smaller of the two per-file
counts, then sum across files. The runner prints those counts and the ratio
inputs for each case. Use zero coverage credit for INVALID submissions and
include their authored check lines. If replay cannot measure size, count
the frozen submission with the same nonblank-line rule. Report individual
ratios alongside the aggregate.

## Calibration

```sh
models/bench/run-arm.sh DOC-I18 M models/bench/calibration/caught
models/bench/run-arm.sh b548033f P models/bench/calibration/missed
```

| Case | Check | Pre-fix | Fix | Result | Checks / covered lines |
| --- | --- | --- | --- | --- | --- |
| `DOC-I18` | Ticket title round-trips through production serialization and parsing | Exit 10, invalid YAML | Exit 0, title preserved | CAUGHT | 20 / 55 |
| `b548033f` | Calls root resolution and discards the result | Exit 0 | Exit 0 | MISSED | 7 / 50 |

Both checks were written with knowledge of the selected revisions. Neither
contributes to the thresholds. No scored authoring run was launched.

## Threats to validity

- This is a purposive sample of diagnosed, buildable defects with identifiable
  fixes and a historical spec. It overrepresents observable, reproducible
  behavior and underrepresents broad changes and defects with weak written intent.
- Tester-first histories often contain targeted pre-fix spec amendments.
  Authors may infer likely checks from those scenarios, even with no test files
  or ticket statements. Both arms receive the same input.
- The method comparison includes the cost of building an explorer or connecting
  Quint to real behavior. Agent familiarity, provider variability and the
  chosen time and token caps can move results. A single pair per defect
  is sensitive to author variance and the chosen features.
- Grouped fixes and shared modules make observations correlated. The replay
  establishes a before/after result on these revisions. Manual attribution
  still matters, especially where a fix chain includes an unrelated test change.
- macOS, the installed Git and Node versions, scheduling and bounded traces
  affect which external failures are reachable. Publish the environment,
  bounds, witnesses and seeds with the results.
- Source line counts depend on TypeScript source maps, module initialization and
  formatting. They approximate how much code runs within the prescribed files.
  Branch depth and assertion strength require separate evidence.
