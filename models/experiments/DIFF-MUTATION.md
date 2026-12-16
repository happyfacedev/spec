# Diff mutation at the end of a ticket stage

The candidate check is advisory. Run `spec ticket mutants <ID>` on a ticket worktree
or from the main checkout when the ticket has a registered worktree. The reviewer
brief can show results from that command on the same tree. `check-report` and
`ticket advance` keep their existing admission rules.

## Design

Stryker 9.6.1 accepts source ranges in its `mutate` list. Its incremental report
reuses results against a prior instrumented project and test inventory. The model
configuration uses the command runner, with coverage analysis disabled, and starts
that command for each mutant. A one-off stage needs the baseline and a new test
selection. Incremental reuse cannot pay the cost of the first probe. This
prototype uses the project's installed TypeScript parser and a smaller set of
replacements.

The probe compares a snapshot of the ticket, including staged and uncommitted
edits, with its merge base. Git supplies destination line ranges after rename
detection. Only TypeScript files under `codeGlobs` qualify, with spec, test,
generated and declaration files excluded. A changed operator can tighten or widen
a comparison, invert equality, or exchange conjunction and disjunction. Other
replacements make an if or ternary condition constant, flip a boolean, empty a
literal string or array return, replace a null return, or omit a standalone call.
The entire replacement span must be inside changed lines. A pure rename or
deletion has no destination lines to mutate.

The probe supports the standard Vitest command in this repository. It selects the
changed Vitest files and restricts them to the ticket's named scenarios when those
IDs occur in the files. If only scenario IDs are available, it uses the name
filter. The prototype skips projects with a custom `stageTestCommand`. It copies
the tree and gives each of up to four workers a private index and source tree,
using the installed dependencies and the original repository's Git objects. It
runs the unchanged baseline once with a 45-second limit, then tries one
replacement at a time with a 115-second overall budget. A timeout, missing test,
load error or changed test inventory supplies no survival evidence. A failed
baseline gives no mutation result. This commonly applies to an initial red tester
stage. A test-only stage skips the probe if it has no source changes from the base.

A survivor shows that the selected tests passed against the edit. The command
cannot certify that a survivor changes observable behaviour or that the selected
tests reached the code. Tests against a prebuilt CLI, for example, can pass with
mutated source because the experiment leaves generated bundles as recorded.
PIP-019's human-authored mutations remain useful for behaviours outside the
operator set, such as a different tag, a reordered lock or a Git operation that
would fail after an earlier guard.

## Replay method

The cohort is reconstructed from the ticket snapshot at `41870c80`, the commit
that records ROUNDS.md. It includes all 23 reviewer changes rounds that
`models/rounds/classify.ts` places in type 1, plus the first 20 reviewer approvals
in that cohort's proposal order whose review commits can be recovered. Match
reviews by their recorded timestamp in Git, as historical branches sometimes use
the same ticket ID. For each review, use the last tester or implementer stage
commit in its ancestry and the stage's merge base. Read the recorded config,
tests and source from that commit. The current lockfile's installed TypeScript and
Vitest run the replay. The working checkout and old refs are used only to read
the snapshots and shared Git objects.

A hit requires a surviving edit that realizes a wrong behaviour named in a blocking
type-1 finding. A survivor elsewhere on the same ticket does not count. An alarm
is any report of a survivor on an approved stage, using human approval as the
comparison. This is a conservative proxy for false alarms because human review
may miss a real test gap. A timed-out or red baseline never counts as a clean
pass. Report the denominator of usable approved probes separately from the whole
approved cohort.

```sh
mkdir -p node_modules/.cache/spec-diff-mutation
node --import tsx models/diff-mutation/cohort.ts > node_modules/.cache/spec-diff-mutation/cohort.json
node --import tsx models/diff-mutation/measure.ts node_modules/.cache/spec-diff-mutation/cohort.json
```

The measure script also accepts one-based cohort row numbers for parallel replay.

## Results

| Measure | Target | Observed |
| --- | ---: | ---: |
| Type-1 rounds with a matching survivor | At least 12 of 23 | **0 of 23 confirmed** |
| Approved stages that would get a mutation finding | At most 2 of 20 | **11 of 20 observed (55%)** |
| Wall time per probe in the replay | Under 120 s | Median 57.1 s for type 1, 55.5 s for approvals, maximum 115.2 s |

The six concurrent replay streams ran on macOS arm64 with Node 26.9.0,
Vitest 5.0.5 and TypeScript 5.9.3. The final approved rows overlapped the
full-suite verification run, so these timings include competition for workers.
All 43 probes returned within the limit. The limit stopped some before all the
candidates ran.

No survivor reproduced a wrong behaviour named in the 40 findings across the 23
type-1 rounds. Three rounds produced survivors elsewhere in their diffs
(PROP-117, PROP-152 and PROP-154). For example, PROP-117's weak test was about
recognizing spans delimited by more than one backtick. Its surviving edits were
in lint and parse code, away from the backtick scanner. PROP-154's survivors did
not make the configuration editor refuse the keys the reviewer named.

The type-1 replays resolved 48 of 7,493 candidates (33 killed and 15 survived).
A further 110 attempts were inconclusive. Fourteen stages timed out on the
unchanged baseline and nine stopped on the overall budget. None exhausted its
candidate set. The zero confirmed hits measure what the probe delivered within
the budget. The untried candidates leave open what a longer run or a different
operator set could find.

The approved sample had 102 kills, 83 survivors and 26 inconclusive attempts
across 1,006 generated candidates. Eight probes resolved every candidate,
six hit the overall budget, two timed out on the baseline and four skipped
with no changed code or supported mutants. Seven of the eight complete probes
reported a survivor. Eleven of the 14 probes that produced a kill or survivor
reported a survivor. The 55% figure counts the whole approved cohort and is
a lower bound on interruptions a gate would have caused in that cohort.

The command stays advisory. Its scope and feedback work for small diffs, as
shown by the CLI regression fixture where two of four candidates survive and the
reviewer sees only results for the same tree. The historical stages show that the
generic changes and the available runner time are insufficient for a refusal.

### Stage snapshots

The counts column gives killed, survived and inconclusive attempts in that
order. A budget stop leaves additional candidates untried. A baseline timeout
leaves every candidate untried.

| Ticket | Review | Stage commit | Base | Seconds | Killed / survived / inconclusive | Status |
| --- | --- | --- | --- | ---: | --- | --- |
| PROP-094 | changes 1 | `f7ead8f7` | `e0beb0b5` | 115.1 | 1 / 0 / 15 | budget reached |
| PROP-101 | changes 1 | `890e7368` | `7d82a31c` | 115.1 | 4 / 0 / 16 | budget reached |
| PROP-113 | changes 1 | `c377023c` | `c95c4d27` | 115.1 | 0 / 0 / 4 | budget reached |
| PROP-113 | changes 2 | `2c607d5a` | `5a9839ea` | 47.8 | 0 / 0 / 0 | baseline timeout |
| PROP-114 | changes 1 | `7361d342` | `49886a5b` | 115.1 | 3 / 0 / 4 | budget reached |
| PROP-116 | changes 1 | `da936474` | `8f9699ed` | 47.9 | 0 / 0 / 0 | baseline timeout |
| PROP-131 | changes 1 | `a2ca43fb` | `8cc08069` | 48.5 | 0 / 0 / 0 | baseline timeout |
| PROP-131 | changes 2 | `464b2cec` | `8cc08069` | 48.3 | 0 / 0 / 0 | baseline timeout |
| PROP-138 | changes 1 | `fd8a790a` | `0c74226b` | 115.2 | 0 / 0 / 32 | budget reached |
| PROP-137 | changes 1 | `eab8c941` | `2909450c` | 57.3 | 0 / 0 / 0 | baseline timeout |
| PROP-139 | changes 1 | `f59f98c8` | `05289b15` | 48.3 | 0 / 0 / 0 | baseline timeout |
| PROP-119 | changes 1 | `454aad43` | `069437b5` | 56.7 | 0 / 0 / 0 | baseline timeout |
| PROP-117 | changes 1 | `3be02f41` | `05289b15` | 115.0 | 21 / 11 / 7 | budget reached |
| PROP-152 | changes 2 | `fceb8fa0` | `adcc2d37` | 115.2 | 3 / 1 / 4 | budget reached |
| PROP-154 | changes 1 | `74c30f74` | `6fd0d8fc` | 115.2 | 1 / 3 / 4 | budget reached |
| PROP-173 | changes 1 | `8fcc076a` | `bade201d` | 48.8 | 0 / 0 / 0 | baseline timeout |
| PROP-173 | changes 2 | `a2576ac1` | `7145ba8e` | 56.7 | 0 / 0 / 0 | baseline timeout |
| PROP-127 | changes 1 | `bec6f001` | `7145ba8e` | 115.2 | 0 / 0 / 24 | budget reached |
| PROP-127 | changes 2 | `f112ca52` | `7145ba8e` | 54.0 | 0 / 0 / 0 | baseline timeout |
| PROP-149 | changes 1 | `c9710a0f` | `1ae20bb0` | 53.7 | 0 / 0 / 0 | baseline timeout |
| PROP-149 | changes 2 | `1780fd1e` | `41fa53d5` | 61.9 | 0 / 0 / 0 | baseline timeout |
| PROP-170 | changes 1 | `d3340f8f` | `7868d2c0` | 57.1 | 0 / 0 / 0 | baseline timeout |
| PROP-193 | changes 1 | `56bff1a4` | `dc96b06a` | 56.0 | 0 / 0 / 0 | baseline timeout |
| PROP-095 | approve | `907a1e2e` | `0a4dd663` | 41.0 | 1 / 0 / 0 | finished |
| PROP-092 | approve | `8d6ad16a` | `1b65edda` | 62.1 | 0 / 0 / 0 | baseline timeout |
| PROP-094 | approve | `c501cc73` | `2db92657` | 61.6 | 0 / 0 / 0 | baseline timeout |
| PROP-097 | approve | `6fa5e95a` | `1b65edda` | 0.0 | 0 / 0 / 0 | no code lines changed |
| PROP-096 | approve | `9881e23f` | `e77b4361` | 73.1 | 4 / 2 / 0 | finished |
| PROP-099 | approve | `316f37c5` | `0a4dd663` | 1.5 | 0 / 0 / 0 | no supported mutations on changed lines |
| PROP-098 | approve | `108ae1a5` | `191b04e9` | 115.2 | 8 / 0 / 4 | budget reached |
| PROP-100 | approve | `d5ffaf14` | `8f4bb12d` | 80.3 | 0 / 18 / 0 | finished |
| PROP-101 | approve | `1427ac62` | `2db92657` | 115.1 | 5 / 2 / 4 | budget reached |
| PROP-103 | approve | `7d10d58e` | `8a084a7b` | 1.1 | 0 / 0 / 0 | no supported mutations on changed lines |
| PROP-104 | approve | `53e938e1` | `8a084a7b` | 35.6 | 7 / 3 / 0 | finished |
| PROP-102 | approve | `0f0db6d0` | `5d16d223` | 115.0 | 9 / 7 / 4 | budget reached |
| PROP-106 | approve | `a81ef79c` | `7124c83f` | 40.5 | 11 / 7 / 0 | finished |
| PROP-105 | approve | `bca3a401` | `5d16d223` | 115.0 | 8 / 4 / 4 | budget reached |
| PROP-107 | approve | `8710d01c` | `7124c83f` | 49.4 | 25 / 14 / 0 | finished |
| PROP-110 | approve | `1aeb61b7` | `ff9924d2` | 14.5 | 14 / 10 / 0 | finished |
| PROP-111 | approve | `3eca9525` | `ff9924d2` | 31.2 | 2 / 6 / 0 | finished |
| PROP-108 | approve | `780e0609` | `c0512786` | 115.0 | 4 / 0 / 4 | budget reached |
| PROP-109 | approve | `ef71867b` | `9c4e2df4` | 1.3 | 0 / 0 / 0 | no supported mutations on changed lines |
| PROP-112 | approve | `1d9a0f49` | `5cdcf55d` | 115.2 | 4 / 10 / 6 | budget reached |
