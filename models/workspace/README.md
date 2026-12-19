# Concurrent tickets model

`concurrency.qnt` is an executable Quint model of spec's concurrent-ticket core, in the style of
`models/pipeline/stage_order.qnt`. Written from the rules text first (workspace WSP-001/002/004/006/007/010/011,
cli CLI-007/009, tickets TKT-011/012/013, pipeline PIP-002/025/027/031), then compared with the code (see
`models/FINDINGS.md`, section "concurrency.qnt").

## What is modelled

- 3 tickets, 3 process slots. A command is a process with a program counter; every durable write is its own pc, so a crash
  (`crash`) can land between any two. Dead processes keep their lock files; a lock whose owner is dead is taken over (PIP-002/R7).
- Commands: `spec next` (wave, by ID, direct `ticket start` in the main tree), `ticket advance`, `spec merge`, `worktree add`,
  `worktree remove`, `ticket close`, `spec next --restart`. Environment: a subagent finishes, blocks or dies, writes into its tree;
  the base branch moves; a person checks out another branch; a slot is reused after a crash.
- Locks: per-ticket start lock, repo-wide start lock, merge lock, per-ticket worktree lock. Waits end by `giveUp` (the 60 s,
  15 min and 30 min limits are abstracted to "any time").
- Order relations: start admission (PIP-002/R2), the plan's in-flight hold in priority order (TKT-011/R5, R8), merge order by
  first start (PIP-027/R1), start evidence (PIP-025/R2, PIP-027/S8), merge reopening (WSP-010).

## Abstractions and bounds

- A pipeline of 3 stages: spec-writer (writes), spec-review (read only), implementer (writes). No tester, no reviewer rounds,
  lanes, hand-offs or stashes (stage_order.qnt covers the order).
- Footprints are a symmetric conflict relation chosen at init from 5 shapes; there is no `depends_on`, no gate question except a blocked stage.
- The test gate is a coin flip; the base branch is a counter (max 2); a sync conflict and a dirty tree are coin flips.
  The merge-load profile can reach a second gate on the newly published base. The turn model checks ownership at the gate and its rerun.
- Time is not modelled. A timeout is an action that can fire whenever a process waits.
- Stages that merge are not rebased; merged work is only flagged `merged`.

## How to check (simulation commands)

Run from the repository root. `blind` is the model as written from the rules; `code_now`, `prefix_*` and `fixed_*` are variants (`code_now` includes the C3, C4, C2 and C9 fixes, WSP-001/R7, WSP-002/R4 and CLI-009/S22 (PROP-210, `BUSY_REPORT`; PROP-212, `BUSY_ADVANCE`); `prefix_c3c4` is the code before the first two, `prefix_prop210` the code before PROP-210, `prefix_prop212` the code before PROP-212)
(switches at the bottom of `concurrency.qnt`).

```sh
# one property: run.sh <name> <samples> <steps> <seed> <module> <profile: step | stepSafe>
models/workspace/run.sh inv_mutexMerge 2500 120 1 blind step
models/workspace/run.sh inv_noWaitCycleWave 6000 200 1 blind stepSafe      # violated: C1
models/workspace/run.sh w_mergeLanded 3000 200 1 blind stepSafe            # witness: a violation means reached
models/workspace/check.sh              # each invariant and simulation witness in the diagnostic profile, one line each
models/workspace/bench.sh              # the historical defects (BUG-005, PROP-136, BUG-009, C3, C4, C2): pre-fix variants violate, fixed ones hold
npx quint test models/workspace/scenarios.qnt   # six scripted runs (C1 to C5 and a reopened-then-merged ticket), deterministic
models/repro/*.sh                      # C3, C4, C5 against the real CLI in a temporary repository (exit 0 = bug reproduced; C3 and C4 exit 1 since their fixes)
```

Profiles: `stepSafe` (no process dies, no wait times out; deep runs for the order and merge properties) and `step` (faults).
An invariant that holds is not proved: the numbers are samples (traces x steps, seed 1). `quint verify` (Apalache) is too slow past a few
steps on this state and is not used.

The `code_now` gate requires four reachability witnesses in the default fault profile (`step`, seed 1,
3,000 traces of 150 steps): `w_pendingRerun`, `w_removeRefusedRunning`, `w_raceReportsBusy`, and
`w_raceReportsBusyAdvance`. Each runs separately so one reached witness cannot stop the search for another.
The scripted suite checks `w_mergeLandedAfterReopen` with `mergeReopenedThenLandedTest`.

`npm run models` runs the full suite. `npm run models -- --guard <base>` skips Quint for a diff with no
modelled feature or `models/` change and still runs the explorer and intent guard. Add `--all` to force Quint.
The gate lists required checks that lack a result. Both the gate and `check.sh` report `TIMEOUT` when a
Quint command runs past `QUINT_TIMEOUT_MS` (180,000 ms by default) and `ERROR` for a tool failure.

## What could not be modelled

- Time and real timeouts; test output; the content of specs, diffs and footprints (a fixed conflict relation stands in, so the PIP-031/TKT-011 reach rules are not checked).
- `depends_on`, gate questions other than a blocked stage, lanes, review rounds, stashes and their restore conflicts, renumbering at sync (PIP-035), `afterMerge`.
- Merge taking the ticket's start lock during its candidate sync (C8, found only by reading the code); the temporary merge worktree; the Git index lock.
- Real process identity: pid reuse and a dead-owner check that races with a live process are assumed away (a lock is open if its owner is dead).
- A person confirming that no subagent runs before `--restart`: modelled as always possible when the subagent is dead or absent.
- A person pulling the main tree off the branch of a ticket whose stage runs there: the environment does it (`checkout`), records `("person-left", t)`, and `inv_runningHasWorktree` does not blame spec for that ticket afterwards; a restart of such a ticket makes its worktree in one step.
- The pending-setup marker and the worktree being made are one step in the model (`wt: "pending"`); a kill between writing the marker and git making the directory leaves a marker with no worktree, which the code ignores.

## Keeping the model current

A model that no longer describes the code, or a known finding that the code has fixed, is a stale check. Three things keep that from going unnoticed:

- **Variants follow the code.** `code_now` is the code as it is on the branch. A change to a modelled feature adds or flips a variant parameter (a `const` at the top of `concurrency.qnt`, set in `code_now` and, as the old value, in the older variants), keeps the older variant that shows the defect (`prefix_*`), and adds a `bench.sh` row. PROP-210 is the example: `BUSY_REPORT`, `prefix_prop210`, `inv_busyNotRunning`, `w_raceReportsBusy`; PROP-212 is the second: `BUSY_ADVANCE`, `prefix_prop212`, `w_raceReportsBusyAdvance`, and `inv_runningReportTrue` moved from `known` into the gated run (C9 resolved). The tester makes this change (the Quint model and the gate manifest are test-owned), the spec-writer the invariant files.
- **A fixed finding leaves `known`.** `concurrency.gate.json` lists open findings under `known`. `npm run models` re-checks each of them in a cheap profile (300 traces of 120 steps, seed `0x5902`, run in parallel) and prints `KNOWN-NOW-HOLDS` for one that is no longer violated, in the table and in a last `WARNING` line. It is a warning, not a failure. Move such an invariant into a gated run of the gate manifest and remove its `known` entry (a removed `known` entry needs no approval; it is listed under "Review" by the guard, see [APPROVALS.md](../APPROVALS.md)). The cheap profile can miss a rare violation, so confirm with the gate's `full` command (`check.sh code_now`) before moving it.
- **Briefs name the models.** The impact index maps each spec unit a model cites (a rule ID in a `//` comment of a `.qnt` file or an intent file, the `rule` of an invariant or witness in `*.invariants.ts`) to the model files. `src/io/model-impact.ts` computes it from the models and the spec whenever a brief or the guard needs it, so no spec or model edit can leave it stale and nothing is committed. `npm run models -- --write-impact` writes the same index to `models/_generated/impact.json`, a local report that git ignores and nothing reads. Every role's brief then holds "## Executable models" for a ticket that touches a cited feature (PIP-036), naming the files and saying what that role does about them (the spec-writer updates the invariants, the tester the variant, gate and witnesses, the implementer keeps `npm run models` green, the reviewers check the change against the spec). So cite the rule IDs a model is written from in its comments.

# Test-run turns model

`turns.qnt` is an executable Quint model of the repository-wide turns for the test command (PIP-009/R3, R4, R5, S14 to S28, PIP-039/R1, R2,
INV-016; PIP-032/R6, PIP-034/R2, WSP-006/R5 and WSP-011/R8 for reruns and retries). `0f6c1270` is the model as written from the rules alone (`blind`, no gate);
the file then gained the protocol of `src/io/test-run-turn.ts` (`code_now`). Findings T1 to T6 are in `models/FINDINGS.md`, "turns.qnt".
Run `python3 -I models/repro/test_run_turns.py` from the repository root to replay them against a fresh bundle of the real CLI.

## What is modelled

- Three processes (PIDs 1 to 3) ask for a turn; a turn is the file `spec-test-runs/<pid>` (a record: valid, old = written before boot, or
  malformed). Every durable write is its own action, so a crash, a removal or a second run can land between any two.
- The gate: a private candidate directory, its owner file, the rename onto `.turn-gate`, the stale-gate reclaim, the count under the gate,
  the temporary record, its rename, the holder's check that its token is still in the gate, and the gate's removal in two steps (owner file,
  then directory). With `TURN_REPAIRS` (BUG-014) the reclaim checks that the gate it judged stale is still in place, then moves it away and
  removes it; the check and the move are two steps, so a live gate can still be moved, and its holder gives its turn back at its token check.
  A gate left before boot is stale. A folder removed under the gate is made again once per gate attempt before a fallback.
  Before `TURN_REPAIRS` the reclaim renamed whatever was at the path away, checked the owner and renamed it back.
- With `REPLACE_OWN_RECORD` (PROP-285, PIP-039/R1) a run never counts or waits on a record that names its own pid; its new record replaces
  it. Every other run still counts that record.
- Waiters publish a request with an independent registration tied to the process incarnation. Admission compares eligible requests by
  merge priority and publication order. A lost or corrupted request can be republished. A pinned CLI can still take an unordered turn.
- Each first invocation, retry and rerun checks its held record before launch. A lost turn sends the invocation back through admission.
  Nested runs, the initial folder fallbacks, stopping a waiter, clean completion, interruption and crashes retain their previous behavior.
- The person: removes a record (`unlinkRecord`, any time), removes the whole folder as a non-atomic recursive removal (`beginRemoval`, the
  deletion of the gate, a candidate or a temporary record, then `removeFolder`).

## Bounds and abstractions

- Limit 1 or 2 (3 processes). A PID is a process; a reused PID is the spare PID 1 with a live unrelated process (`seed` `reused`, `preboot`).
- Time is not modelled: a gate left empty ages in one step (`ageEmptyGate`), a boot is the `old` form of a record. The 30 s candidate and 2 s
  gate-age limits are "at any time". Notice text, poll and notice intervals, and the order of holders in a notice are not modelled.
- A person's removal of a record frees the turn (PIP-009/R3). `freed` marks such a run, and `inv_capacity` ignores it.
  `inv_startHasRecord` checks authorization for ordering-aware runs. Removal can still occur after authorization and before spawn.
- A detached descendant of the test command is one flag (`orphan`). With `TURN_REPAIRS` `interrupt` stops it before the release; before, it
  stayed alive (T5). A process that outlives the bounded wait after SIGKILL, or reparents before the tree walk, is not modelled.
- Publication uses an increasing logical stamp, so the model never produces equal millisecond stamps. It distinguishes merges and other commands.
  Ticket and location fields and the remaining load time are omitted. The per-checkout limit is `overrides`, set by `mixedCheckoutLimitsTest` (T6).
- The explorer also starts at reachable prefixes of the races, because uniform sampling cannot reach the late writes of a race in 120 steps:
  `init` setup 7 (an old gate), 8 (a holder and a waiter), 9 (between the temporary write and its rename, with a removal running), 10 (admitted,
  removal running), 11 (a candidate ready while a removal deletes the gate), 12 (a live gate displaced by a late reclaimer) and 13 (two
  temporary records after the displacement; picks 15 to 17 repeat it; both have a `TURN_REPAIRS` form and an older one), and 14 (a holder and two ordered waiters).
  A scripted run reaches each of setups 8 to 14 from a plain start and
  checks the state is equal to `racePrefix`, so a prefix is never a state the protocol cannot reach.

## Variants and how to check

`blind` is the model without the gate (`EXPLICIT_GATE = false`: an admission is one atomic action, which is what the prose of R3 promises) and
`code_now` is the model with the gate, request ordering, pre-launch ownership checks, the BUG-014 repairs and PROP-285's own-record rule.
`prefix_prop230` preserves the old admission and launch behavior. The `turns` scripted module runs the current variant; `turns_before_bug014`
keeps the traces of T2 to T5 and the self-wait as the code had them (`quint test --main=turns_before_bug014`). Run from the repository root:

```sh
npx quint test models/workspace/turns.qnt --seed=0x5902 --backend=typescript      # the scripted runs, one per finding and witness
npx quint run models/workspace/turns.qnt --main=code_now --step step --invariant inv_recordCapacity --max-samples 300 --max-steps 120 --seed 0x5902
npx quint run models/workspace/turns.qnt --main=code_now --step stepReap --invariant w_waiterAfterReap --max-samples 220 --max-steps 80 --seed 0x5902   # a witness: a violation means reached
npx quint run models/workspace/turns.qnt --main=blind --step step --invariant inv_capacity --max-samples 2000 --max-steps 80 --seed 1
```

`turns.gate.json` gates `inv_startHasRecord` and `inv_orderedAdmission` with the existing invariants, and checks that a later merge takes the
released turn after an earlier stage polls. It also checks the release, reap, restore and load-wait witnesses and runs the scripted suite.
No `known` finding remains. BUG-014 fixed T2 to T5: `inv_recordCapacity`, `inv_restoreBeforeFallback`, `inv_prebootGateCanBeReaped` and
`inv_interruptStopsDescendants` are in the gated `step` run. `inv_gateExcludes` was retired (ADR-087): the gate is no longer exclusive, and
`inv_recordCapacity` counts only records whose holder passed its token check. `reclaimedLiveGateTest` and `removedGateGivesTurnBackTest` show the
give-back. Fixing a finding in the code means flipping the model with it (a gate-protocol change in `code_now`, the old behaviour kept in a
scripted module or `prefix_*` variant, as in the concurrency model) and moving its invariant from `known` into the gated run.
