# Model findings

Findings from checking spec's own executable models. Each says what was checked, what was found,
and how it was confirmed against the real code.

## Retired stage_order.qnt (PIP-001, PIP-021, WSP-010/R2, TKT-006/R4)

Written from the rules text, not from `src/core/pipeline.ts`.

**Historical checks.**
- Simulation: 40,000 traces of up to 16 steps per invariant.
- Exhaustive (Apalache): `alwaysANextStage` holds to depth 6. The full set is still running at depth 10.
- Conformance: `models/conform/stage_order.conform.ts` replayed 1,500 traces (24,000 steps) through
  the real `planAdvance` and `nextStage`, with **0 mismatches**.
- Mutants: three deliberate mutants were each caught.
  - Review round limit `>` changed to `>=`: 268 mismatching traces.
  - Tests-finding routing removed: 135.
  - Reviewer-mark lane widening removed: 2 (thin coverage of spec findings in random traces).

**F1. Model error, not a spec bug.** The first model let a refused merge reopen the implementer
inside a docs lane, so the ticket ran a stage its lane skips and then hit a dead end. WSP-010/R2
says the reopening widens the lane to full. Lesson: a module's model must take in the rules of
neighbouring features that write the same state.

**F2. Spec question: test first can be skipped after a reviewer widens the lane. Resolved by option (a), see F2 below.** Example:
a proposal in the docs lane runs spec-writer, then spec-review (approve), then reviewer. The
reviewer reports `lane: "full"` with a plain "changes" (no spec or tests mark). The next stage is
the implementer (PIP-001/R3, PIP-021/R3, R4). No tester has run, so code is changed with no
failing test written first, contrary to PIP-001's intent ("behaviour changes are test first").
PIP-021/R8 explicitly allows the implementer after a plain "changes" while the ticket *stays* in
a light lane. No rule covers a ticket the same report moved to full. Confirmed on the real
`nextStage`: `{ stage: 'implementer' }`. Possible resolutions:
- (a) A reviewer `lane: "full"` sends the tester next, as a build stage giving up its lane does
  (PIP-021/R10).
- (b) State the exception in PIP-001.

Invariant: `testFirstAsSpecified`.

## Stage-order explorer

The explorer sends raw reports through the production Markdown/YAML/schema parser, report checks
and refusal intake. It records through `planAdvance` or `planInvalid` and uses `nextStage` to decide
the next stage. BFS enumerates through depth 5 across eight starting configurations. Ninety-six
seeded runs use up to 32 actions each. Pinned traces cover the longer round-limit cases and older
histories. `npm run models -- --details` prints the observed outcome for each example.

| Property | Result |
| --- | --- |
| Breadth-first states | 7,295 |
| Transitions checked across BFS, leaf sweeps, probes and random runs | 66,544 |
| Witnesses | 72 reached |
| Invariants | 45 passed, 1 reports the intended F3 |

The counts are from after the F2, F4 and F5 fixes and the mutation round below. Before that round:
4,234 states, 13,941 transitions, 53 witnesses and 14 invariants passing. Before the fixes: 6,661
states, 17,493 transitions, 43 witnesses, 8 invariants passing and 3 reporting findings. The
mutation scores in [MUTATION.md](MUTATION.md) were re-measured on the fixed code and again after
the round.

Besides the breadth-first actions, every distinct kind of state is also swept once with **leaf
inputs** (`models/explore`): refusal-shaped and odd reports, raw messages, intake cases and
records that the sweep checks and does not explore further. Their expected outcomes are the
append-only `stage_order.admission.invariants.ts`, written from the rule text.

The F2, F4 and F5 tables below show the shapes found *before* their fixes; after them these traces
still run but no invariant reports them. For each group, the table gives the shortest trace found by BFS, the pinned examples or the seeded
runs. Beyond the BFS bound, minimality is relative to those runs. Labels ending in **full** carry a
raw report with `lane: "full"`. A route to the full-lane implementer is the failure point even
before it records a report. A done test within the build stage is the PIP-021/R9 exception while
the lane remains build.

### F2 · Spec gap · widening can route around test first

**Resolved** (spec `492eb1f2`, code `7d64d7da`, explorer `06f9f09d`). PIP-001/R12: where the pipeline
has a tester stage, the implementer is never next while no tester stage has finished done, so the
tester runs instead. The exceptions are a build stage in its lane (PIP-021/R9, whose pipeline has no
tester) and a merge reopening with what resumes it (WSP-010/R2, F3). `nextStage` applies it after
every other routing rule. PIP-021/R3 and R8 point to it, with PIP-001/S37 to S39 and PIP-021/S18.
Open: a tester that follows such a widening is not told to leave a test failing when a light-lane
implementer already ran (PIP-006/R9 counts that record), so test first there rests on the
reviewer. The invariants `test first` and `the implementer waits for a finished tester` check it.

**Rules** PIP-001 intent, R2–R5 and R9, PIP-021/R3–R4, R8–R10.
A plain reviewer change after widening goes straight to the full-lane implementer. Widening can
happen on the same review, on a prior blocked or approving review, or after a legal docs-lane
implementer fix. A blocked implementer in a docs lane can also widen and resume as the full-lane
implementer once a person answers. A blocked reviewer verdict is accepted even though the stage
did not finish. An approve/changes verdict on that blocked record is retained and can affect
later history processing.

| Minimal shape | Shortest example |
| --- | --- |
| proposal docs / widened by reviewer done/changes / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer changes full |
| proposal build / widened by reviewer done/changes / reviewer done/changes | proposal build → spec-writer done → spec-review approve → implementer done → reviewer changes full |
| proposal docs / widened by implementer done / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer changes → implementer done full → reviewer changes |
| proposal docs / widened by implementer blocked / implementer blocked | proposal docs → spec-writer done → spec-review approve → reviewer changes → implementer blocked tests full → answer Q1 |
| proposal docs / widened by reviewer blocked/approve / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer blocked approve full → answer Q1 → reviewer changes |
| proposal docs / widened by reviewer blocked/changes / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer blocked changes full → answer Q1 → reviewer changes |
| proposal docs / widened by reviewer blocked / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer blocked full → answer Q1 → reviewer changes |
| proposal build / widened by reviewer blocked / reviewer done/changes | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked full → answer Q1 → reviewer changes |
| proposal build / widened by reviewer blocked/changes / reviewer done/changes | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked changes full → answer Q1 → reviewer changes |
| proposal build / widened by reviewer blocked/approve / reviewer done/changes | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked approve full → answer Q1 → reviewer changes |
| proposal docs / widened by implementer reopened / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer blocked → answer Q1 → reviewer approve → refused merge → answer Q1 --back reviewer → reviewer changes |
| proposal docs / widened by reviewer done/approve / reviewer done/changes | proposal docs → spec-writer done → spec-review approve → reviewer blocked → answer Q1 → reviewer approve full → refused merge → answer Q1 --back reviewer → reviewer changes |

### F3 · Intended · merge recovery may open full implementation without a tester

**Rules** WSP-010/R2, PIP-001/R4 and R9, PIP-021/R3–R4.
Merge recovery names the implementer and widens when the lane skips that role. A reviewer's prior
widening approval can already have put the ticket in full. The explorer checks this exception
against the general test-first invariant so the hand-off of responsibility stays visible.

| Minimal shape | Shortest example |
| --- | --- |
| proposal docs / widened by implementer reopened / merge reopening | proposal docs → spec-writer done → spec-review approve → reviewer approve → refused merge |
| proposal docs / widened by reviewer done/approve / merge reopening | proposal docs → spec-writer done → spec-review approve → reviewer approve full → refused merge |
| proposal build / widened by reviewer done/approve / merge reopening | proposal build → spec-writer done → spec-review approve → implementer done → reviewer approve full → refused merge |

### F4 · Spec gap · `--back implementer` can precede testing after widening

**Resolved** (spec `492eb1f2`, code `7d64d7da`, explorer `06f9f09d`). TKT-006/R4: `--back implementer`
is refused while the ticket's pipeline has a tester stage and none has finished
("<ID> runs a tester stage and none has finished: tests come first, so go back to tester, not
implementer"); nothing changes. TKT-006/S22 shows it. A `reopened` implementer entry already in a
history (from before this rule) is read as PIP-001/R4 says and keeps its next stage. The explorer
calls the same `backRefusal` as the CLI and checks `--back implementer waits for a finished tester`.

**Rules** TKT-006/R4, PIP-001 intent and R4, PIP-021/R3–R4, R8–R10.
The command accepts an earlier finished implementer stage even when it ran in a light lane. A
build implementer that reports done with `lane: "full"` also qualifies as a finished stage for
`--back`, although it gave up its build and the tester has not finished. The rules do not state
how the test-first obligation interacts with this explicit human action.

| Minimal shape | Shortest example |
| --- | --- |
| proposal build / widened by reviewer blocked/approve / --back implementer | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked approve full → answer Q1 --back implementer |
| proposal build / widened by reviewer blocked/changes / --back implementer | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked changes full → answer Q1 --back implementer |
| proposal build / widened by reviewer blocked / --back implementer | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked full → answer Q1 --back implementer |
| proposal build / widened by implementer done / --back implementer | proposal build → spec-writer done → spec-review approve → implementer done full → tester blocked → answer Q1 --back implementer |
| proposal docs / widened by implementer done / --back implementer | proposal docs → spec-writer done → spec-review approve → reviewer blocked → answer Q1 → reviewer changes → implementer done full → answer Q1 --back implementer |
| proposal build / widened by reviewer done/approve / --back implementer | proposal build → spec-writer done → spec-review approve → implementer done → reviewer blocked → answer Q1 → reviewer approve full → answer Q1 --back implementer |

### F5 · Code bug · counted blocked verdicts can exhaust a granted round immediately

**Resolved** (spec `492eb1f2`, code `7d64d7da`, explorer `06f9f09d`). Two parts. PIP-001/R3 and R7:
only a done review with verdict "changes" is a round, so older histories that hold blocked records
with a verdict read correctly (PIP-001/S40; the explorer pins such histories). PIP-004/R14: a
blocked reviewer or spec-review report that sets a verdict or findings is refused with "a blocked
review sets no verdict and no findings: ..." (PIP-004/S31), so new histories never hold them. The
invariants `a blocked review judges nothing` and `an answer leaves a runnable stage or a question`
check both, and the old F5 reproductions are now refused at the first blocked report.

**Rules** PIP-001/R2, R3 and R7, PIP-002/R8 and S29, TKT-006/R2.
Admission accepts a blocked review with verdict `changes`. Resuming it follows R2, while a later
done review counts all the earlier blocked changes toward its limit. After three blocked changes,
one done changes creates the first round-limit question at count four. Answering it grants one
extra round and marks the ticket open. The gate is ready and `nextStage` still says blocked at
four changes against a limit of three, matching the start refusal in PIP-002/S29. The bug is how
the ticket arrives at that state through ordinary report intake and answering. No new question
exists for the next grant. Both review roles reach this state.

| Minimal shape | Shortest example |
| --- | --- |
| spec-review counted blocked verdicts before asking a person | proposal default → spec-writer done → spec-review blocked changes → answer Q1 → spec-review blocked changes → answer Q2 → spec-review blocked changes → answer Q3 → spec-review changes → answer Q4 |
| reviewer counted blocked verdicts before asking a person | task default → implementer done → reviewer blocked changes → answer Q1 → reviewer blocked changes → answer Q2 → reviewer blocked changes → answer Q3 → reviewer changes → answer Q4 |
## concurrency.qnt (PIP-002/R2, R7, PIP-027, TKT-011/R5, R8, WSP-001, 002, 006, 007, 010, 011, TKT-012/R13, TKT-013/R6)

Written from the rules text only, before `src/` or any fix commit was read. Model: `models/workspace/concurrency.qnt`
(see `models/workspace/README.md`). Candidates below are what the checker found, recorded **before** triage against the code.
Each has a replayable scripted run in `models/workspace/scenarios.qnt` (`npx quint test models/workspace/scenarios.qnt`).

### Candidates from the blind model (untriaged)

**C1. Start and merge wait on each other (wave mode).** Invariants `inv_noWaitCycleWave`, `inv_everyTicketCanMoveWave`.
Rules: TKT-011/R5 and R8, CLI-007/R3, PIP-027/R1, PIP-002/R2.
Trace in words (`waveCycleTest`): tickets 1 and 2 overlap. Ticket 2 starts first, so it is the older. It records its spec-writer stage and
sits between stages. Ticket 1, the younger but with the lower ID, is admitted while ticket 2 is idle (PIP-002/R2 only holds a start
while a conflicting ticket *runs*), and runs all its stages to done. Its merge is refused, "merge 2 first" (PIP-027/R1: an earlier-started
overlapping branch is unmerged). Ticket 2's next stage (implementer) is file-changing; the plan puts it after ticket 1, because ticket 1 is
"in flight" (recorded stages, unmerged, "whatever its status") and ahead in the order asked, which is by ID (TKT-011/R5, R8). Ticket 1 leaves
"in flight" only when merged. So `spec next` with no ID never offers ticket 2, and ticket 1 never merges. A by-ID `spec next 2` admits
ticket 2 (ticket 1 does not run), which is the only way out; `inv_noWaitCycleDirect` and `inv_everyTicketCanMoveDirect` hold.
Looks like the BUG-005 class (see benchmark). Two orders disagree: first-start order for merges, ID order for the plan's "in flight" hold.

**C2. "running" is reported when the busy start lock belongs to a remove or a close.** *Resolved by PROP-210, see "C2 resolved" below; one part of it stays as C9.* Invariant `inv_runningReportTrue` (`runningReportByRemoveTest`).
Rules: CLI-009/R1 and S6, PIP-002/R7. The rule says a busy per-ticket lock gives a "running" wait, but the lock is also taken by
`worktree remove` (WSP-002/R2) and `ticket close` (TKT-012/R13). Ticket open, nothing starting, `spec next` says "running".
Stricter reading, `inv_runningReportStrict`: even a winning start reports "running" to the loser before the winner has marked the ticket
(CLI-009/R1 allows it: "concurrently starting"). I treat that one as the rule's intent, not a candidate.

**C9. A busy start lock held by an advance is reported "running" after the advance has written the stage.** *Resolved by PROP-212 (merge `eb9b9cf6`; CLI-009/S22 and R1 now answer "busy" for it), see "C9 resolved" below.* Found when `code_now` followed PROP-210:
`inv_runningReportTrue` still fails there, only through this holder. CLI-009/S22 keeps "running" for a start, a restart, an advance and a holder that names no
command. An advance takes the start lock, records the stage (the ticket is `open` or `done` from then on) and releases the lock one step later; a
`spec next <ID>` that arrives in that gap is told "running" for a ticket that is not running. Transient, a retry answers truthfully; no state is lost. Recorded
as a known finding, not a defect: the invariant is kept as the rule's intent, and the spec question is whether an advance's holder should answer "busy" too
(a PROP-210 follow-up). With the advance counted as a starting holder in a scratch copy the invariant holds in 4,000 traces at three seeds.
PROP-212 answered the question: an advance that has recorded its stage answers "busy" (`busy`, naming `spec ticket advance`); one that has not (the ticket still `in_progress`) still answers "running".

**C3. A crash between making a worktree and writing its setup marker is never repaired.** *Resolved, see "C3 and C4 resolved" below.* Invariant `inv_noHalfWorktree` (`halfWorktreeTest`).
Rules: WSP-001/R2, R5, R6. The `.failed` marker is written only when setup fails. An add (or a start) killed after the directory is
made and before setup ends leaves a worktree with neither `.failed` nor `setup/<ID>.txt`; the next add answers "already at" and never runs
worktreeSetup. Spec gap, or the code writes a marker first.

**C4. `spec worktree remove` can take the tree of a running stage.** *Resolved, see "C3 and C4 resolved" below.* Invariant `inv_runningHasWorktree` (`removeRunningTest`).
Rules: WSP-002/R1 only refuses a tree with uncommitted changes; a stage that has just started has none. The start lock is released after
the start, so remove does not wait for the running stage. Spec gap.

**C5. A start killed between the running mark and the start record leaves a ticket whose start order is unknown.** Invariant
`inv_noHalfStart` (`startCrashBeforeRecordTest`). Rules: PIP-002/R2, PIP-025/R2, PIP-027/S8. With no start record and no recorded stage, every
overlapping ticket's file-changing start and merge is refused ("first-stage start evidence is unavailable") until a person runs
`spec next <ID> --restart`. Recovery exists (CLI-007/R10) but only after "the session confirms no subagent is running", which the start
that died cannot say. A by-design manual recovery; recorded so the choice is explicit.

**C6. A start killed after the running mark and before the delegate leaves a ticket "running" with no subagent.** Invariant `inv_runningHasAgent`.
Same recovery as C5. A racing `spec next` says "running" until a person restarts.

**C7 (observation, specified).** `inv_noOrphanSync`: a direct start refused at admission after something switched the main tree off the
ticket's branch keeps its sync commit (PIP-002/R6, PIP-027/S12 say so and append "Could not undo the sync"). Not a defect.

### Triage against the code (done after the list above was fixed)

| # | Verdict | Where in the code | Still present on `model/concurrency`? |
|---|---|---|---|
| C1 | **Model error** (the wide reading of "in flight") and a **spec gap** | `src/core/plan.ts`: `inFlight` (line 501) excludes `done`, and `waitFor` (522) returns null for a done ticket, so a done younger ticket never holds an older one's start. The scripted cycle does not exist in the code. | No cycle in the code. The gap is live: TKT-011/R8 says "whatever its status", R1 and the code exempt done tickets, and PIP-027/R1 gives the exemption (merge order versus start) no text. An open proposal, PROP-177, already says so. |
| C2 | **Spec gap** (wording), matches the spec | `src/cli/next.ts` `decideNext`: any live holder of `spec/start/<ID>.lock` gave a "running" wait with "another start of … holds …". `src/io/lock.ts` says the lock is "shared by start, restart, advance, close and worktree removal". | **Fixed** by PROP-210 (merge 30767887; spec c32a4da5, d0cad3eb; code e1557795, c7999770): CLI-009/S22, `reason.kind: "busy"` for a remove or a close. Before the fix: yes. The advance holder stays "running" (C9). |
| C3 | **Code bug** (and a spec gap: WSP-001/R5 only marks failure) | `src/cli/worktree.ts` `addLocked`: `git worktree add` (line ~80), then `clearSetupState`, then setup, and only afterwards `markSetupFailed` or `saveSetupPaths`. `src/io/ticket-state.ts` `setupFailed` is true only with the marker. | **Fixed** (524728db spec, fc2d0b3a code): WSP-001/R7 and `markSetupPending`; `models/repro/worktree_setup_crash.sh` now exits 1. Before the fix: **yes**, the script killed the spec process inside `worktreeSetup` and the next add printed "already at" and never ran setup. |
| C4 | **Spec gap, partly mitigated by git** | `src/cli/worktree.ts` `removeLocked`: no look at the ticket's status or stage. | **Fixed** (524728db spec, fc2d0b3a code): WSP-002/R4 and `removeLocked`; `models/repro/remove_running_worktree.sh` now exits 1. Before the fix: **yes, when tickets live outside the repository** (WSP-002/S6, S7); with in-repo ticket files the uncommitted running mark made git refuse by accident. |
| C5 | **Spec gap / by design**, atomicity left open | `src/cli/tickets.ts` `markRunning`: `ws.store.update(... in_progress)` then `saveStageStart(...)`. | Yes. `models/repro/start_crash_evidence.sh`: with the mark and no start record, `spec next PROP-201` returns error "PROP-202: first-stage start evidence is unavailable" (and `spec plan` lists PROP-201 under Needs a person with that text) until `spec next PROP-202 --restart`. |
| C6 | **By design** | `markRunning` returns, then the session delegates. A death between leaves "running" with no subagent. | Yes; recovery is `--restart` (CLI-007/R10). |
| C7 | **Specified** | `switchBack` and `sync.undo` in `startLocked`. | n/a |
| C8 | **New, from reading the code: spec gap** | `src/cli/merge.ts` `syncMergeBranch` (line ~321) takes the ticket's **start lock** (`tryLock`, no wait) while holding the merge lock. | Yes. Lock order merge, then start. Close takes start, then merge, also without waiting, so there is no deadlock, but a merge is refused ("another start of <ID> holds …") whenever an advance or start of that ticket runs. WSP-006/R8 says add and remove never take the merge lock "so the two locks cannot deadlock"; the rules say nothing of merge taking the start lock. Not in the model (see README). |

What the model checked and found nothing wrong with: mutual exclusion of the four locks, no two writers on overlapping tickets, one subagent
per ticket, merge order of overlapping tickets, no lock-wait cycle between processes, takeover of every lock from a dead owner, a start
refusing a stage that was recorded since it read the ticket (`inv_startsOnlyWhatItRead`).

### Checks and witnesses (blind model, seed 1; `models/workspace/check.sh`)

Hold (no violation in 2,500 to 3,000 traces of 120 to 200 steps): mutual exclusion of the per-ticket start, repo start, merge and worktree locks,
no leaked lock, no two writers on overlapping tickets, one subagent per ticket, a start only starts the stage it read, merge order of overlapping
tickets, no lock-wait cycle between processes, no leftover merge candidate behind a live lock, and (direct mode) no wait cycle between tickets.
Violated: `inv_noWaitCycleWave`, `inv_everyTicketCanMoveWave` (C1), `inv_runningReportTrue` (C2; on `code_now` since PROP-210 only the advance holder of C9, fixed by PROP-212: holds on `code_now` since; `inv_busyNotRunning` holds there too), `inv_noHalfWorktree` (C3, fixed since: holds on `code_now`), `inv_runningHasWorktree` (C4, fixed since: holds on `code_now`),
`inv_noHalfStart` (C5), `inv_runningHasAgent` (C6), `inv_noOrphanSync` (C7), `inv_runningReportStrict` (specified).
Witnesses reached: both racers arrive, the loser reports running, the loser re-reads after the lock, a crash while holding each of the four locks,
a takeover of each, an older and a younger overlapping ticket running together, a start refused for overlap, a merge refused behind an older ticket,
a merge landed, a merge refused by its gate and reopened, a reopened ticket then merged (scripted), an already-merged cleanup, a close that finds a busy
lock, a restart. The witness for a start `--restart` and for a reopened landing are reached with another profile or a scripted run, as `check.sh` says.

### Benchmark: three historical defects (read after the blind model and the triage above)

Variants are instances of the same model with switches (`concurrency.qnt`, bottom): `prefix_*` encodes the code before the fix, `fixed_*` after it,
`code_now` the code on this branch. `models/workspace/bench.sh` runs the matrix.

| Defect | Caught by the blind model? | Pre-fix variant | Fixed variant |
|---|---|---|---|
| **BUG-005** start wait and merge-order hold between an older and a younger ticket (0d35bc81, f6de1033) | **The class, yes (C1).** The blind model reads TKT-011/R8 ("in flight, whatever its status") with PIP-027/R1 and finds the cycle with `inv_noWaitCycleWave` and `inv_everyTicketCanMoveWave`, as a deterministic scripted run. It was not caught as the code behaved: the code (`plan.ts` 501, 522) never let a done ticket hold a start, so C1 was triaged as a model error plus a spec gap (PROP-177). | `prefix_bug005`: both invariants **violated**. | `fixed_bug005` (the younger may merge ahead of an older open ticket that has a file-changing next stage): both hold; the witness `w_youngerMergedFirst` is reached, so the fix trades PIP-027/R1's order for liveness. |
| **PROP-136 round 15, finding 2** a request that waited for the start lock answered "running" without reloading the ticket | **The class, partly.** `inv_runningReportTrue` (running is reported only if the ticket runs or its lock holder is a start) fired in the blind model, but on another path (C2: lock held by a remove). The waiting hook path is not in the rules text, so the blind model had no such step. | `prefix_prop136`: `inv_noRunningAfterWait` **violated** (the winner is refused, the ticket stays open, the waiter says running). | `fixed_prop136`: holds. |
| **BUG-009** a refused start switches the tree back although the tree is no longer on that ticket's branch (9c3ab4b5) | **No.** The blind model has the main tree's branch and a person who checks out another branch, but the rules say nothing about a refused direct start restoring the previous branch, so the model had no rollback to get wrong. (It also did not flag the earlier form of the bug, a refused start leaving the tree on the ticket branch; `inv_noOrphanSync` fired only for the sync commit.) | `prefix_bug009` (always switch back): `inv_noClobber` **violated**. | `fixed_bug009` (switch back only while the tree is on the ticket's branch): holds. |

Reading of the three fixes that matters for the specs: BUG-005's cycle exists only if a *done* ticket holds a start, which the code does not do on this
branch (9970284d, PROP-170, dropped the number reservation of done proposals and the exemption together, renumbering colliding IDs at sync instead, PIP-035); the spec still has the ambiguity (C1). BUG-009's rollback and PROP-136's
reload are behaviours the rules do not state at all (PIP-002/R6 states only the sync undo; CLI-009/R1 states only that a busy lock is "running"), so a model
written from the rules can state the invariant but cannot find the bug without a model of the step.

### C3 and C4 resolved (model/fix-worktree-crash)

Decisions of the lead, implemented as the specs WSP-001/R7 (S23-S25) and WSP-002/R4 (S13) in 524728db and the code in fc2d0b3a:

- **C3.** `spec worktree add` writes `spec/setup/<ID>.pending` (the worktree's path, atomically) before it asks git to make the worktree, and removes it only after the setup outcome is recorded: success (`.txt` and no `.failed`) or failure (`.failed`). An add, and a stage start (`spec next`), that finds the ticket's worktree at the path the marker names runs `worktreeSetup` again, as for a failed setup. A marker naming another path is ignored; an add git refuses removes the file it wrote; `worktree remove` and the merge cleanup delete it with the `.failed` file. `src/io/ticket-state.ts`: `markSetupPending`, `setupPending`, `setupUnfinished`, `clearSetupPending`, `clearSetupMarkers`. Note that, before this change, a stage start never looked at the setup state of an existing worktree (only `worktree add` did, `stageCheckout` skipped `addWorktree`); a start now calls the add when the checkout's setup failed or never finished.
- **C4.** `spec worktree remove` reads the ticket (through the store, so tickets outside the repository and in a tracker are covered) after it holds the ticket's start lock and the worktree lock, and refuses while the ticket is `in_progress` with a stage: `<ID> has its <stage> stage running; wait for it to finish and record it with spec ticket advance <ID>, then run spec worktree remove <ID> again`, exit 1. There is no `--force`. `cmdWorktree` is async for it. WSP-002/S6 used a running ticket by accident (the scenario says nothing about status); its test now uses an open ticket.
- **Model.** `concurrency.qnt` has two variant parameters, `SETUP_PENDING` (an add leaves `wt: "pending"` instead of `"made"`, and a start or add runs setup again for `failed` and `pending`) and `REMOVE_GUARD` (remove under the start lock keeps a running ticket's tree). `code_now` sets both; `blind` and the historical variants keep both false; `prefix_c3c4` is the code before the fix. Two model corrections were needed for `inv_runningHasWorktree` to say what it means: a restart finds the stage's checkout like any start and makes the worktree when the ticket has none and the main tree has left its branch (`rstP`), and the invariant lets a ticket's checkout be gone when a person took the main tree off its running direct start (`checkout` records `("person-left", t)`), which is the person's act, not spec's. Neither correction hides C4: `blind` and `prefix_c3c4` still violate the invariant through the remove.
- **Results** (seed 1, 2500 traces of 120 steps, profile `step`): `inv_noHalfWorktree` and `inv_runningHasWorktree` hold on `code_now`; both are violated on `blind` and on `prefix_c3c4`; the witnesses `w_pendingRerun` and `w_removeRefusedRunning` are reached on `code_now`. C3 and C4 left the `known` list of `models/workspace/concurrency.gate.json` and both invariants are in its gated run. `models/workspace/bench.sh` has the six new lines.
- **Replay on the real CLI.** `models/repro/worktree_setup_crash.sh` and `models/repro/remove_running_worktree.sh` exited 0 (bug reproduced) before the code change and exit 1 (no bug) after it.

### C2 resolved (model/model-freshness)

PROP-210 fixed C2 in the code and the spec (CLI-009/S22): `spec next` reports a start lock held by `spec worktree remove` or `spec ticket close` as "busy", not "running". The model gate had not noticed: `inv_runningReportTrue` stayed in the gate's `known` list and the guard exited 0 (trial friction 5, [TRIAL-PROP-210.md](TRIAL-PROP-210.md)).

- **Model.** `concurrency.qnt` has a variant parameter `BUSY_REPORT`. With it a request that meets a remove or a close holding the ticket's start lock notes `rep:busy` (`rep:done` for a done ticket, which keeps its done answer) and reports no "running"; without it the request reports "running" and the model flags `runningForRemoveClose`. `code_now` sets it; `blind` and the older variants keep it false; `prefix_prop210` is the code before PROP-210 (`code_now` otherwise).
- **New invariant** `inv_busyNotRunning` (CLI-009/R1, S22: a remove or a close is never reported as "running", whatever the ticket's state), new witness `w_raceReportsBusy`. The invariant is gated in the `step` run of `concurrency.gate.json`.
- **Results** (seed 1, 2500 traces of 120 steps, profile `step`): `inv_busyNotRunning` holds on `code_now` and is violated on `blind`, `prefix_c3c4`, `prefix_bug009`, `prefix_prop136` and `prefix_prop210`; `w_raceReportsBusy` is reached on `code_now`. `models/workspace/bench.sh` has the rows.
- **`inv_runningReportTrue` still failed on `code_now`**, and only because of an advance holder (C9). It stayed `known`, with that reason, and was not weakened to make it hold. C9 is resolved below.
- **`inv_runningReportStrict`** stays `known`, now with its own reason (it was filed under C2): the loser of a start race reports "running" before the winner marks the ticket, which CLI-009/R1 allows ("concurrently starting"). Still violated on `code_now`.
- **Staleness check.** `npm run models` now re-checks every `known` invariant of a Quint gate in a cheap profile (300 traces of 120 steps, seed `0x5902`, five at once). One that is no longer violated is shown as `KNOWN-NOW-HOLDS` in the table and in a last `WARNING` line, a warning and not a failure: it says to move the invariant from `known` into a gated run. Checked by adding `inv_busyNotRunning`, which holds, to `known` on purpose: the table showed `KNOWN-NOW-HOLDS`, the last line was the warning and the exit code stayed 0.
- **Approvals.** The changes that needed one under the rules of that time are in [APPROVALS.md](APPROVALS.md), "Reviewed, no signature needed": a variant config change and a reworded known reason are review-visible only now.

## Mutation survivors

Candidate findings from the mutants that neither the explorer nor the unit tests kill (details and
the equivalent ones in [MUTATION.md](MUTATION.md)). Each is a question for the rules: the code
decides, no rule says. None changes a verdict of the explorer; each leaves a mutant alive because
the rules give the check nothing to assert. Mutant IDs refer to the unchanged sources at this
branch.

### M1 · Rule gap · when the finish hook keeps a refused report

**Resolved** in `39d8773e` (PIP-018/R9, S4): The finish hook records through `ticket advance`, so it keeps the third refused message exactly as session intake does; `finishReport`'s default mode (the fourth refusal) has no production caller, only the model explorer's `terminal: default` case.

PIP-018/R3 says session intake returns attempts 1 through 3 and keeps the third refused message.
`finishReport` has a second mode, the default of its `terminalOnThirdRefusal` argument (the finish
hook), that keeps the message only on the fourth refusal (`attempt > MAX_BOUNCES`). No rule states
it. **Question:** does the hook keep the third refused message too, or the fourth, and where is that
written? Mutants `finish-report.ts` 323, 382–385.

### M2 · Rule gap · a task's spec-writer checklist

**Resolved** in `6f72d441` (PIP-007/R5, S28): A proposal's and a bug's done spec-writer owes the checklist; a task's does not, since a task has no spec stage (PIP-005/R2).

PIP-007/R5 asks every done spec-writer report for its case checklist, with no type named. The code
asks for it unless the ticket is a task (`ticket.data.type !== 'task'`), and a task has no spec
stage (PIP-005/R2), so the exception is only reachable in a direct check. **Question:** state R5 for
proposals and bugs, or drop the exception. A bug's spec-writer is refused for its stage already
(PIP-005/S9). Mutant `report.ts` 1547.

### M3 · Rule gap · an unclosed or one-line report fence

**Resolved** in `14039294` (PIP-003/R9, S22): An unclosed report fence runs to the end of the message and is read as closed; a block with no body is an empty report, refused by R2.

PIP-003 reads a report from "a fenced block" and says nothing of a block whose closing fence is
missing (the message ends inside it) or one whose only line is the opening fence. The code reads an
unclosed block to the end of the message and a one-line block as an empty report. **Question:** is an
unclosed fence a valid report block? Mutants `report.ts` 983, 985, 986, 987.

### M4 · Rule gap · glossary terms as cited IDs

**Resolved** in `ea61dbad` (PIP-004/R3, S10): A glossary term is a citable ID, but only a term spelled in an ID shape can be written in a report; any other is "not a valid ID".

PIP-004/R3: every ID in `changed`, in a blocker's cites or in a finding's cites is a unit of the
spec, the ticket itself, or one of its questions. `checkReport` also accepts a glossary term. The
schema admits an ID only in the shapes `classifyId` knows, so a term counts only when it has one of
those shapes. **Question:** may a report cite a term, and which? Mutants `report.ts` 1220, 1222.

### M5 · Rule gap · an empty spec or tickets prefix

**Resolved** in `0b298ae3` (PIP-005/R6, S16): An empty spec or tickets prefix holds no path by position; only `specGlobs` names spec files then.

`under(path, prefix)` treats an empty prefix as matching no path. PIP-005 speaks of "the spec root"
and "the tickets folder"; a spec folder at the project root has an empty prefix, and then no changed
path is a spec file, so the implementer, tester and reviewer path rules do not see spec changes.
**Question:** may the spec root be the project root, and what are its spec files? Mutants
`report.ts` 1094, 1096.

### M6 · Rule gap · what a round-limit question cites

**Resolved** in `47dc4918` (PIP-001/R13, S8, S21): The round-limit question cites no ID.

PIP-001/S8 and S21 give the round-limit question's kind, raiser and text. `planAdvance` gives it no
citation. **Question:** should it cite the stage or the unit under review? Mutant `advance.ts` 278.

### M7 · Question · the implementer and files that are not code

**Resolved** in `da836402` (PIP-005/R7, S17): The implementer may change any file that is not spec, a protected file, or (where R1 holds) a test file.

PIP-005/S1 is titled "The implementer changes code only", but its rules refuse an implementer's
change to spec files and, on a ticket with a tester, to test files (R1); a path under none of them
(`docs/readme.md`) passes. The new assertions pin the refused paths and say nothing of the rest. No
mutant survives for it. **Question:** may the implementer change files that are neither code,
tests nor spec?


## Oracle audit

Findings from checking the oracles of `models/pipeline/stage_order.admission.invariants.ts` against the rule text they cite
(table and method in [ORACLE-AUDIT.md](ORACLE-AUDIT.md)). Each is a place where the oracle states something the text does not, and the code
agrees with the oracle. Nothing here is confirmed as a bug; each is a question for the rules. Reproductions:
`npx tsx models/repro/oracle_audit.ts` (exits 0: OA1 to OA3 now agree with the rule text, which `model/hygiene` wrote or the code was fixed to; its expectations state the new text).
The two oracles that contradicted the text (PIP-003/R2, PIP-006/R13) are fixed in the oracle and are described there, not here.

### OA1 · Candidate code bug or spec gap · a tester hunk of blank lines in code

**Resolved** in `1ccb1b2b` (PIP-006/R6, S13): A tester hunk that adds only blank lines and removes nothing needs no SPEC-STUB line; the rule says so.

PIP-006/R6: "On a proposal, every hunk the tester makes to a file under `codeGlobs` and not under `testGlobs` adds a line holding 'SPEC-STUB'".
`unmarkedChanges` (src/core/stubs.ts) skips a hunk that adds only blank lines and removes nothing ("A blank line between stubs changes nothing").
**Reproduction:** `unmarkedChanges([{ path: 'src/a.ts', hunks: [{ removed: [], added: ['', '  '] }] }])` returns `[]`: a tester stage whose only
change to a code file adds blank lines is accepted, where the text refuses it. **Question:** is the exemption intended (then say so in R6) or not
(then drop it)? Oracle: I11, `paths.*` (`stubs`).

### OA2 · Candidate code bug · a padded Follow-up is not checked for gap words

**Resolved** in `aefb7b8e, folded into PIP-004/S29 by 3f427354` (PIP-004/R5, S29): "Follow-up:" is recognised after leading whitespace; the rule says so.

PIP-004/R5: "A finding whose text starts with 'Follow-up:' is optional by definition and is not checked for these words".
`approvalGap` (src/core/report.ts) trims the start of each finding before testing the prefix.
**Reproduction:** `approvalGap({ summary: 'ok', findings: [{ cites: ['EXP-001/S1'], text: '  Follow-up: the retry path is missing', class: 'C1' }] })` returns `null`;
the text "  Follow-up: ..." does not start with "Follow-up:", so "missing" should refuse the approval. A YAML plain scalar cannot start with a space, a quoted one can.
Low weight. Oracle: I13, `gap.padded-follow-up`.

### OA3 · Spec ambiguity · gap words inside other words

**Resolved** in `b9889875, folded into PIP-004/S18 by 3f427354` (PIP-004/R5, S18): The gap words match whole words (code fixed): "does nothing" and "dismissing" are not gaps.

PIP-004/R5 refuses an approval whose summary or finding "holds, in any case, one of the words" "does not", "doesn't", "not implemented", "missing" or "TODO".
The code tests substrings: "the retry does nothing wrong" holds "does not", and "dismissing the idea" holds "missing".
**Reproduction:** `approvalGap({ summary: 'the retry does nothing wrong; dismissing the idea', findings: [] })` returns `'does not'`.
**Question:** are these words or substrings? The oracle names whole phrases only, so it neither asserts nor denies it. Found while reading R5 for I13.

### OA4 · Oracle defect (latent) · the changed list is sorted with the wrong order

**Resolved** in `8af5452d` (PIP-008/R3): The oracle sorts the changed list with `compareIds`; the invariant edit is listed in [APPROVALS.md](APPROVALS.md) as pending a person's signed approval.

I18 (`recordProblems`) sorts the expected `changed` list with the default string order. `planAdvance` uses `compareIds`, and PIP-008/R3 states no order.
**Reproduction:** `['PRV-001/S2', 'PRV-001/S10'].sort()` is `[S10, S2]`; `.sort(compareIds)` is `[S2, S10]`. No fixture carries a two-digit number, so nothing fails.
**Fix to make through approval:** compare the lists as sets. That changes the invariant, so it needs the same approval as any other change and is not done here.

### OA5 · Spec gap · does a bug's spec-writer owe a checklist

**Resolved** in `6f72d441` (PIP-007/R5, S28, PIP-005/S9): A bug's done spec-writer owes the checklist beside the stage problem (PIP-005/S9 now says its report holds a complete one); a task's does not.

PIP-007/R5: "A done spec-writer report holds exactly one ChecklistItem for each of C1, C2, C3, C4, C5, C6 and C8"; PIP-005/S9: for a bug's spec-writer
"the only problem is 'only proposals change the spec; BUG-301 is a bug'"; PIP-007/S10: "a bug or a task in any stage ... none of these checks runs".
The code asks for the checklist of a bug and not of a task (M2 covers the task). **Reproduction:** the explorer case `offstage.no-checklist` (models/pipeline/stage_order.faults.ts), judged on a bug by I14: the code refuses the report
for the stage and for seven missing checklist entries, which S9 does not mention.
**Question:** which of R5, S9 and S10 wins for a bug? Oracle: I14.

### OA6 · Spec gap · a blocked reviewer that leaves files changed

**Resolved** in `c6f0dc8c` (PIP-004/R2, R15, S32): A blocked reviewer that leaves changed files is refused, as the spec review is; oracles I12 (`review.paths-blocked`) and the blocked-stage invariant (`blockers.blocked-keeps-changes`) follow.

INV-003: "The spec review, the reviewer and the overseer change nothing ... every other blocked stage's changes ... are stashed, never committed";
PIP-004/R2: "A blocked stage ... may leave uncommitted changes for `ticket advance` to keep"; PIP-007/S21 refuses a blocked **spec-review** that left a file changed and says
nothing of a blocked reviewer. The code accepts a blocked reviewer with changed files and refuses a blocked spec-review.
**Reproduction:** the explorer cases `review.paths-blocked` (reviewer accepted, spec-review refused). **Question:** may a blocked reviewer leave changes? Oracle: I12.

### OA7 · Spec text out of date · PIP-006's intent about check commands

**Resolved** in `82086816` (PIP-006 Intent, R7, R13): The Intent now says an all-stage check command runs for every done role.

PIP-006's Intent still says "`check-report` also runs [checkCommands] for a done tester or implementer", and R7 limits string commands to those roles,
while R13 (commit `f53467b1`) runs a `format.StageCheckCommand` for every done role. R7 and R13 are consistent; the Intent sentence reads as the whole truth.
Noticed while fixing I17. **Question:** say in the Intent that an all-stage entry runs for every done role.

## C9 resolved (PROP-212, merge `eb9b9cf6`; model update on `model/model-flow`)

PROP-212 changed CLI-009/S22 and R1: while an advance that has **recorded its stage** holds a ticket's start lock (the ticket is `open`, `blocked` or `done`), `spec next <ID>` answers `waiting`, `busy`, naming `spec ticket advance`; while the ticket is still `in_progress` the answer stays "running". The model followed it in the parked trial patch (`models/repro/c9-model-update.patch`), applied here:

- **Model.** `concurrency.qnt` has a variant parameter `BUSY_ADVANCE`: a request that meets an advance holder on a ticket that is no longer `in_progress` notes `rep:busyAdvance` (`rep:done` for a done ticket) and reports no "running". `code_now` sets it; `prefix_prop212` is the code before PROP-212 (`code_now` otherwise); `blind`, `scenarios.qnt` and the other variants keep it false.
- **New witness** `w_raceReportsBusyAdvance` (a request met an advance that had recorded its stage and answered busy), reached on `code_now` (3000 traces of 150 steps).
- **`inv_runningReportTrue` moved from `known` into the gated `step` run** of `concurrency.gate.json`. Seeds `0x5902`, `0x359f`, `0x84b9`, 2500 traces of 120 steps, profile `step` (`models/workspace/run.sh`): it holds on `code_now` at all three and is violated on `prefix_prop212` at all three. The invariant was not weakened; its body is unchanged.
- **Guard.** Both gate moves and the variant change are review-visible, none needs a signature (APPROVALS.md). The trial showed why the rules changed: the same update was refused by the old guard (trial 2, friction 2).

## turns.qnt (PIP-009/R3, R4, R5, S14–S28, INV-016, PIP-032/R6, PIP-034/R2, WSP-006/R5)

Model: `models/workspace/turns.qnt` (see `models/workspace/README.md`, "Test-run turns model"). Replays: `python3 -I models/repro/test_run_turns.py`
from the repository root, which bundles the real CLI and runs six scenarios in disposable Git repositories (exit 0 and six lines when all
reproduce). The first commit of the model (`0f6c1270`) was written from the rules alone; `turns.qnt` was then extended with the gate protocol
of `src/io/test-run-turn.ts` (`code_now`). T1 to T5 are the model's `known` entries (T2 has two), each with a scripted run in `turns.qnt`.
T6 is not a finding: see below.

**Status (2026-12-19).** BUG-014 fixed T2 to T5 in the code; `code_now` models the fixes and the gate has no `known` entry left (ADR-087).
The replays now check that each trace is prevented. PROP-285 specifies that a run never waits on a record naming its own pid (PIP-039/S17);
its replay, `changed_acquisition_replaces_own_record`, fails until that ticket's code lands.

| # | Verdict | Rule | Repro line |
|---|---|---|---|
| T1 | **Spec gap** | PIP-009/R3, S25 | `T1 reproduced: maxTestRuns=1, two live test commands after rm -rf, one live record` |
| T2 | **Code bug** | PIP-009/R3 | `T2 reproduced: maxTestRuns=1, two live test commands and two live records after stale-gate takeover` |
| T3 | **Code bug** | PIP-009/R3, S25 | `T3 reproduced: removal between write and rename starts the command without restoring the folder` |
| T4 | **Code bug** | PIP-009/R4, S25 | `T4 reproduced: a pre-boot gate naming a live unrelated PID blocks silently until its removal` |
| T5 | **Code bug** | PIP-009/R3, S24 | `T5 reproduced: SIGTERM releases the turn while a detached test descendant is still alive` |
| T6 | **Not a bug** (as specified) | PIP-009/R5 | `T6 confirmed: the checkout limit of 2 admits a run while a holder from a checkout with limit 1 is active` |

### T1 · Spec gap · a turn freed by a person before its run starts the command

Invariant `inv_startHasRecord` (known), scripted `missingRecordAtStartTest`, `newWaiterRecordDeletedTest`.
Rule text, PIP-009/R3: "removing the file frees the turn"; "A run that finds the folder gone, also while it waits (a person removed it, which
frees every turn), makes it again once before deciding anything"; S25: "when the person instead removes the whole folder … the waiting run makes it
again, takes the turn with a record of its own there". Nothing says what a run does whose own record is gone **before its test command starts**.
Interleaving (the repro): holder H ends and unlinks its record; waiter F takes the gate, counts no holder, publishes its record and releases the gate;
a person runs `rm -rf .git/spec-test-runs` (F's record goes with it); F reaches `mkdtempSync(spec-tests-)` in `invoke` and starts its command with no
record (`runTestCommandWithTurn` keeps `heldRecord` as a path and never reads it again); waiter S now counts no holder, publishes, and starts. Two live
commands at `maxTestRuns` 1, one record. The second admission is exactly what R3 and S25 promise (the turn is free). What is open is F: it started
without a turn, and R3's "first takes a turn" does not say whether a freed turn must be taken again. A removal that runs while a run publishes (the
rm enumerates after the publication; `w_rmDeletesNewWaiter`) is the same gap, because no rule says the removal is atomic.
`inv_capacity` used to be listed for this and was too strong: it counted a run whose record a person removed while it ran, which the rules free on
purpose (the notice of S25 tells the person to remove records). It now ignores a run whose record a person removed (`freed`), so it holds apart from
T2. Fix direction (a spec change first, then code): state either (a) a run looks for its own record immediately before it starts its test command
and takes a turn again when it is gone (a removal after the start stays an override), or (b) that a removed turn is an override whenever it happens
and the limit may then be exceeded. The code for (a): one `existsSync(heldRecord)` and a loop before `execute()`.

### T2 · Code bug · a stale-gate reclaimer can displace a live gate; two runs take the last turn

Invariants `inv_gateExcludes`, `inv_recordCapacity` (known); `inv_capacity` fails the same way but only a scripted run reaches it
(`reclaimerDisplacesLiveGateTest`, `displacedLiveGatePrefixTest`). Rule, PIP-009/R3: "two runs that ask at the same moment never both take the last
free turn" and "At most format.Config.maxTestRuns runs hold a turn at once". Interleaving (`src/io/test-run-turn.ts` `reclaimStaleGate`, line 312),
with a gate left by a dead process: F and R both read the gate as stale. F renames it away, removes it and takes a new gate (owner F), counts no
holder, and stops before publishing. R then executes its rename of the **path** `.turn-gate`, which is now F's live gate, and stops before it checks
the owner again. A third run T takes the free path, counts no holder, publishes. R's check finds the gate live and renames it back, which fails
because T's gate is there. F and T both publish: two valid records, two commands. The stale decision and the rename are two steps, and a rename
by path cannot tell the stale gate from its replacement. Fix direction: stop relying on the gate alone for the count: after publishing, count the
valid records again (oldest first by mtime) and withdraw when over the limit; or make the reclaim name the directory it judged, for example by a token
in the gate's owner file that the reclaimer's rename must still find after it.

### T3 · Code bug · a removal between the temporary record and its rename skips the folder restore

Invariant `inv_restoreBeforeFallback` (known), scripted `directoryRemovedBetweenWriteAndRenameTest`. Rule, PIP-009/R3: "A run that finds the
folder gone, also while it waits (a person removed it, which frees every turn), makes it again once before deciding anything"; S25: the run "makes
it again, takes the turn with a record of its own there, and prints no 'no turn can be kept' line". Interleaving: the gate holder writes
`.tmp-<pid>` (`writeRecord`, line 255), a person removes the folder, `renameSync(temporary, path)` (line 267) fails with ENOENT inside the gate's action,
the error reaches the outer `catch` (line 718), which finds the folder unreadable and writes the "no turn can be kept" line, then runs the test
command with no turn. The restore exists at two other places (`mkdtempSync` and the gate rename, lines 354 and 367) and is never tried here. Fix
direction: ENOENT from the action recreates the folder once (the flag `restoredMissingDirectory` already exists) and retries the whole acquisition.

### T4 · Code bug · a leftover gate whose owner PID was reused blocks every run silently

Invariant `inv_prebootGateCanBeReaped` (known), scripted `staleGateWithReusedPidTest`. Rule, PIP-009/S25: "a record whose file was last modified before
the machine last started … is free and taken over, so a process number reused after a restart does not hold a turn" (R3 says the same); R4: a run
that must wait prints its notice. The gate is the code's own device and is in no rule, so this is the part of the verdict that could be read as a spec
gap; it is a bug because the two observable promises break: `staleGate` (line 297) looks at the owner PID only (`processAlive`), so a gate whose owner
PID names an unrelated live process after a reboot is never stale; and the wait for the gate (the `await wait(pollIntervalMs)` branch of `underGate`)
prints nothing, because the notice is written only once a run has the gate and finds holders. The run waits for ever, silently, and the remedy the
notice would give (remove a turn file) does not apply to a gate. Fix direction: apply the record rule to the gate (owner file modified before boot is
stale) and print the notice, naming the gate directory, once a run has waited on the gate for a notice interval.

### T5 · Code bug · an interrupt frees the turn while a detached descendant of the test command lives

Invariant `inv_interruptStopsDescendants` (known), scripted `interruptLeavesDescendantTest`; the model of the detached process is the `orphan` flag. Rule,
PIP-009/R3: "a run interrupted by Ctrl-C, SIGTERM or SIGHUP first stops its test command and every process that command started"; S24: "No process of
the stopped test command is still running once the merge's test command has started". Interleaving: the test command starts a process with
`detached: true` (its own session), the run gets SIGTERM, `stop` signals the command's process group (`signalGroup(child.pid, …)`, line 517) and waits
for that group, `finally` removes the record, the waiter starts. The detached process is still running, so two test commands run at `maxTestRuns` 1.
Only SIGKILL is a known limit in R3. The timeout path already follows descendants across groups (`stopTimedOutTree` in `src/io/test-process-tree.ts`);
the interrupt path does not use it. Fix direction: stop the interrupted command with the same tree walk and release the turn only when the tree is gone.
Processes that reparent to init before the walk are out of reach; the rule's "every process" should say so.

### T6 · Not a bug · the checkout limit applies to the run that asks

Scripted `mixedCheckoutLimitsTest` (a holder of a checkout with limit 1 and a run of a checkout with limit 2 both run). PIP-009/R5: "each run reads it from the
config of the checkout or worktree it runs in". The code admits a run when the holders it sees number fewer than the limit it read: a run with limit 2
joins one holder. That is the rule as written; a later run of the limit-1 checkout waits until no holder is left. R3's "at most maxTestRuns runs hold a
turn" reads per run when the values differ. The model's first capacity invariant used one global limit and so flagged the scenario; the random profile
never mixes limits (every `overrides` entry is 0), and the scripted test records the reading. Optional wording: add to R5 that with different values the
limit of the run that asks decides.

### What the model checks, and what it cannot

The rules-only model (`blind`, no gate, one atomic admission) holds `inv_capacity`, `inv_recordCapacity` and the four gated invariants in 2,000 traces of 80
steps (seed 1) and violates only `inv_startHasRecord`: T1 follows from the rules before any code is read. T2 to T5 appear only in `code_now`; they
are the gate (T2, T4), the folder restore (T3) and the process group (T5).

Holds (`npm run models`, seed `0x5902`): a record exists only while its folder does, no record stays after a run is done, no run holds a record while it waits,
a nested run takes no record. Witnesses reached: a waiter after a release, after a reap of a dead holder, after a folder restore. Scripted (16 runs plus the
three prefix checks): the races above, a reap of preboot and malformed records, a limit of 2, nested reruns, a stopped waiter. Not modelled: time and the
notice text, the read of `SPEC_TEST_RUN_PARENT` beyond a live parent, the unreadable-folder fallback's wait (`waitWithoutTurn`), lock-file permissions, the five
command names, the timeout retry's cleanup, a SIGKILL'd holder's descendants (a known limit of R3), and pid reuse beyond the preboot and live-unrelated cases.
Random sampling does not reach T2's double record in 300 traces from the plain starts, so `init` also starts at reachable prefixes of each race
(setups 8 to 13; each is replayed from the plain start by a scripted run that checks the state is equal), as the README says.
