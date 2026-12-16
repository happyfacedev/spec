# spec workflow trial 3: BUG-011 (plan lists now, next holds for overlap)

Trial repo: `/private/tmp/claude-501/spec-trial3/repo` (clone of `/Users/alexpavelm/dev/happyface/spec`, `main` = `origin/model/spec-check` at `7f9e8414`). Driver: one agent playing tester, implementer and reviewer in turn, CLI only (`npx tsx src/cli/main.ts` = `spec`, through `spec.sh`, which only adds timestamps to `log.txt`), no push. Same method as `models/TRIAL-PROP-210.md` and `models/TRIAL-PROP-212.md`. Measured unless marked *inferred*. The machine was busy (load average 10–15 at times); the full suite took 384–392 s, as in trials 1 and 2.

## Result

- **Ticket:** BUG-011 (existing backlog bug): `spec plan` lists a ticket under now while `spec next` holds it for an overlap with a running ticket (TKT-011/R9, S2).
- **Merged:** `cc9a6874` on `main` of the trial clone (`spec merge BUG-011`, exit 0). After it: `spec lint --ci` 0 errors (104 warnings), the new test file 2/2, `spec verify-history` lists no BUG-011 commit (only older ones from the model branch).
- **Total wall clock: 2197 s = 36 min 37 s** from clone to merged. `spec stats`: 28 min 8 s in stages, 3 stages for a minimum of 3, 0 blocked, 0 reopened, 0 refused, review approved in one round.
- **Unattended:** no person was needed at any point; no bypass, no approval, no refusal, no `blocked` stage.
- **Cause found and fixed:** before a stage starts, `spec next` read the waiting proposal's overlap from the spec on the ticket's own branch (in `startLocked` before the sync, and in the `spec next` preview). A branch that is behind the base branch holds a stale spec, while `spec plan` reads the spec of the checkout it runs in. When the base branch changed which features read a contract after the proposal branched, plan said now and next said waiting (or the reverse). The fix reads the spec committed on the base branch for that check when the branch is behind it (`overlapSpec` in `src/cli/tickets.ts`, used in `src/cli/tickets.ts` and `src/cli/next.ts`); a branch that holds the base tip reads its own as before. The check under the lock after the sync is untouched. I could not rebuild the exact field state (PROP-193 and PROP-148 are not in this repository): the pair as the ticket describes it passes on this base (test 1 documents it), and the stale-branch variant is the one that reproduces the symptom.

## Per-stage table

Time = from the stage's `spec next` to the end of its `ticket advance` (includes my own reading and writing, as in trials 1 and 2). Gate = `npm run lint` (13 s), `npm run typecheck` (5 s), `npm run models -- --guard <merge-base>` (34 s) = 52 s standalone, in `checkCommands`.

| # | Stage | Time | check-report (result, time) | advance | Gate | Refusals / outcome |
|---|---|---|---|---|---|---|
| 0 | setup: clone, `npm ci` 3 s, `spec upgrade` for hooks, revert 2 tracked files, read docs, `spec next` | 27 s to the first `next` | – | – | – | `spec upgrade` rewrote `.spec/bin/spec.cjs` (570 + / 723 −) and `.claude/settings.json` (8 +); reverted with `git checkout`; the three git hooks stay installed |
| 1 | tester | 884 s | ok first time, 446 s (suite 392 s, rest ≈ 54 s = gate, *inferred* from the times) | 6 s ("tests: reused the test run made at …") | ran inside check-report (0 cache hits, *inferred*); advance 6 s, tests reused | none. The second of two tests fails on base as required (plan lists PROP-903 under now, next waits); the first pins the field pair and already passes. About 430 s of my own time went on getting the bug to reproduce (see friction 3) |
| 2 | implementer | 786 s | ok first time, 438 s (suite 384 s) | 6 s (tests reused) | ran, 0 hits (*inferred*) | none. My first design (skip the pre-sync overlap check) broke `CLI-009/S2` in `next-waits.test.ts`; found by my own 24-file targeted run (70 s), not by the 438 s check. Redesigned, re-ran, green |
| 3 | reviewer | 41 s | ok first time, **1 s** | 4 s | **all three commands hit** the cache (tree unchanged, tickets dir excluded; *inferred* from 1 s versus 36 s in trial 2) | `approve`, 2 "Follow-up:" findings |
| 4 | `spec merge` | 447 s | – | – | lint 5→18 s, typecheck →23 s, guard →57 s, then suite 388 s; no reuse | merged `cc9a6874`, no flaky rerun |

Totals: 0 refused `check-report`s, 0 blocked stages, 1 round per role, 3 stages (the minimum for a bug). Full-suite time inside the pipeline: 392 + 384 + 388 = **1164 s = 19.4 min = 53 % of the total** (3 runs, trial 2 had 4). Gate: 3 check-reports ran it fresh in 2 and cached in 1, advances ran no gate, merge ran it fresh.

Briefs: `task1/2/3.txt` are 26.6, 30.9 and 52.7 KB (trial 1: 67–150 KB). Warnings: tester 4,195 tokens (budget 4,000), reviewer 9,045 (8,000); the implementer's brief had none. `spec next` took 5–6 s per call.

## The model section (PIP-036) and the guard

BUG-011 touches `TKT-011`, which `models/_generated/impact.json` cites from `concurrency.qnt` (R5, R8, R9) and `scenarios.qnt` (R8). A bug has no spec-writer stage.

| Role | "## Executable models" in its brief? |
|---|---|
| tester | **no** |
| implementer | yes ("Keep `npm run models` green… name a model that no longer matches as a blocker"; the two models, with R5, R8, R9 and R8) |
| reviewer | **no** |

- **Why:** `src/cli/brief.ts:61` reads the index only `r === 'spec-writer' || r === 'implementer'`; every other role gets `models = null`. Stream T1 (`3a158d32`, "Executable models in every role's brief") changed `src/core/brief.ts`, the spec and `tests/core/model-briefs.test.ts` (which builds briefs with a hand-made index) but not this caller. `PLAN.md` says "every role's brief has Executable models"; it does not. The tester, who owns `models/**`, and the reviewer, who must read the guard's Review list, were not told. I ran `npm run models -- --guard` in both stages anyway because PIP-036 says so.
- **Was the model updated: no, and none was owed.** The fix changes how `spec next` picks a spec for its overlap check. `concurrency.qnt` has one conflict relation (`conf`, "PIP-031, TKT-011/R9") shared by plan and next, so it assumes R9 holds and cannot express a plan/next disagreement. The guard on the ticket's real diff printed nothing under Review or Weakenings (no `models/**` change). The model gate ran fresh 5 times (tester and implementer check-reports, merge, and my two manual runs; the reviewer's was cached) and could not have caught this bug.
- **KNOWN-NOW-HOLDS did not fire in the pipeline** (nothing to flag); my manual guard runs printed `Known-invariant staleness: 4 re-checked, none stale`. The `check-report` output hides all gate output, so a role only sees it by running the guard by hand.
- **Guard classification, probed separately** (throwaway worktree off the merged `main`, edits made with the edit tool, removed afterwards; not part of the ticket):

| Edit to the model | Guard section | Exit |
|---|---|---|
| flip one constant in `code_now` (variant config) | "Review (no signature needed): ~ changed … variant config "code_now"" | 0 |
| remove the known entry `inv_noOrphanSync` from `concurrency.gate.json` while it is still violated | "Review: - removed … gate known "inv_noOrphanSync""; the invariant then appears in no run and no known list (it is simply not checked any more) | **0** |
| remove `inv_busyNotRunning` from the gated step run | "Weakenings (approval: an ADR and a signature): … [approval required; 2f1c19d1…]" | 1, table still printed |
| add a known entry for an invariant that holds (`inv_mutexStart`) | Weakening; table prints `KNOWN-NOW-HOLDS` and `WARNING 1 known invariant no longer violated … move it into a gated run (not a failure)` | 1 |

`models/approval-keys.json` is still `[]`, so no weakening can be approved by a pipeline or a person at present.

## Comparison of the three trials

| | PROP-210 (trial 1) | PROP-212 (trial 2) | BUG-011 (trial 3) |
|---|---|---|---|
| Ticket type | proposal | proposal | bug (existing backlog ticket) |
| `main` at start | `437f1d4c` | `0b1e8d0a` | `7f9e8414` |
| Total wall clock | 4166 s (69:26) | 2595 s (43:15) | **2197 s (36:37)** |
| Stages (minimum) | 10 (5) | 5 (5) | 3 (3) |
| Time in stages (`spec stats`) | 56:21 | 33:33 | 28:08 |
| Setup to first stage | 72 s | 69 s | 27 s |
| `blocked` stages / spec-review rounds / tester rounds | 2 / 2 / 3 | 0 / 1 / 1 | 0 / – / 1 |
| Refused `check-report`s | 3 (35, 35, 446 s) | 1 (390 s, model approval) | **0** |
| `check-report` time, read-only role | 34–35 s | 36–38 s | **1 s** (reviewer) |
| `check-report`, tester | 440, 450, 430 s | 390 refused + 431 s | 446 s |
| `check-report`, implementer | 2 + 446 (rejected) s | 440 s | 438 s |
| `advance` | 39–78 s each | 5–7 s | 4–6 s |
| Suite runs in the pipeline / their time | 5 / ≈ 2180 s (52 %) | 4 / 1501 s (58 %) | 3 / 1164 s (53 %) |
| Gate cache | none | `advance` reuses (5 of 5), `check-report` 0 of 6, merge 0 | `advance` reuses tests (2 of 2); `check-report` 1 hit (reviewer, all three commands, *inferred*) of 3; merge 0 |
| Merge | 478 s | 438 s | 447 s |
| Brief size (task file) | 67 / 107 / 150 KB | 60–107 KB | 27 / 31 / 53 KB |
| Briefs holding "Executable models" | 0 of 10 (not built yet) | 2 of 5 (spec-writer, implementer) | **1 of 3 (implementer only)**; tester and reviewer missed it (bug at `src/cli/brief.ts:61`) |
| Model updated | no (not in scope) | needed; could not land (guard demanded a signature) | not needed; model cannot express the bug |
| KNOWN-NOW-HOLDS fired in the gate | no | no (only outside `--guard`) | no (nothing to flag); probed: prints with `--guard` |
| Person needed | no | no, but a model approval was impossible | no |
| Shell writes against the "edit tools only" rule | 1 (`sed -i`) | 2 (`python3`) | 5, all on a scratch test file I deleted before the stage was recorded (2 heredocs, 3 `python3 -I` edits; friction 3) |

## Friction, ranked by cost

1. **The tester and reviewer briefs carry no "Executable models" section** (`src/cli/brief.ts:61` passes the index only to the spec-writer and implementer; `PLAN.md` T1 claims every role). The role that owns `models/**` is the one that was not told; the reviewer was not told to read the guard's Review list. Trial 2's friction 2 ("the brief section reaches the wrong roles") is therefore only half fixed, and the T1 test (`tests/core/model-briefs.test.ts`) checks `buildBrief` with an index handed in, not the CLI path that reads it. Cost here: nothing, because no model change was owed; for a ticket that needs one, the tester would not know.
2. **The full suite still runs at every tester and implementer check and at merge: 1164 s = 53 %** (392, 384, 388 s) for a 90-line test file and a 20-line source change. The tester stage touched one new test file; the implementer's own 24 targeted files (overlap, next, plan, start, sync, dist, cli: 241 tests, 70 s) caught the one regression I made, and the full run found nothing more. The merge repeated lint, typecheck and the guard (52 s) and the suite (388 s) on the tree the reviewer approved.
3. **The tester has no sanctioned way to find out whether the bug reproduces.** The ticket's exact pair (a running proposal editing a feature, a waiting proposal adding a member to a contract it reads) **passes on this base**; the symptom appears only when the base branch moved after the waiting proposal branched, which the ticket does not say. Finding it took three fixture variants and one 48-row matrix run, about 430 s, in a repository where every other role instruction says "edit tools only, one shell command, no cd". A scratch test needs a file under `tests/`; I made it with a heredoc (twice) and edited it with `python3 -I` (three times): five shell writes the role brief forbids, nothing stopped them, and the file was deleted before the stage was recorded. The tester brief has no outcome for "does not reproduce" except `blocked`.
4. **Model gate: blind to this bug class and open at one point.** `concurrency.qnt` takes plan and next as one `conf` relation, so it passes for every BUG-011 state; the guard cost 34 s five times and could say nothing. Separately, removing a known entry for an invariant that is still violated is a Review line with exit 0, and the invariant is then checked nowhere (probe 2 above). And `approval-keys.json` is `[]`, so the weakening path ends in a failure no one can clear.
5. **`check-report` says nothing about the gate or the cache** (`report ok`, plus the test line). I could tell the reviewer's 1 s from a cache hit only by comparing with trial 2's 36 s, and the tester's and implementer's gate cost (≈ 54 s each) only by subtraction. The check-run cache directory holds one tree's entries at a time, so the earlier ones are gone by the end.
6. Smaller:
   - **Fresh clone:** `spec upgrade` is still the only way to install git hooks and it dirties `.spec/bin/spec.cjs` and `.claude/settings.json` (reverted); `docs/WORKFLOW.md` has no fresh-clone paragraph.
   - **`--root`:** a relative `--root` after a `cd` in my wrapper printed the 70-line usage instead of "no spec root".
   - **Pinned CLI:** each stage's task says `.spec/bin/spec`, the older pinned CLI, not the `src` CLI under trial.
   - **Bundles:** the merge commit holds ≈ 750 deleted and 885 added lines for a 20-line change (both bundles); they are left out of the reviewer's diff, which is an improvement.
   - **Briefs:** the tester brief is 195 tokens and the reviewer brief 1,045 tokens over budget ("Nothing required was dropped").
   - **Lint:** 104 warnings before the error count.

## What worked since trial 2

- No refused check at all; the T2 fail-fast and structural checks never fired because nothing was malformed.
- A read-only stage costs seconds: reviewer `check-report` 1 s, `advance` 4 s (trial 2: 36 s and 5 s).
- Briefs are 2–3 times smaller than in trial 1.
- The guard prints its table with `--guard`, classifies by kind (Review versus Weakenings) and prints KNOWN-NOW-HOLDS next to it.
- The pipeline from `next` to merge needed no hand work beyond the role work itself.

## Verdict: can a model-touching ticket now flow end to end without a person?

**Partly. A ticket that touches modelled units, and needs no model change, did: tester, implementer, reviewer and merge ran in 36 min with no refusal, no blocked stage and no approval, and the model gate stayed green throughout. A ticket that must change a model has not been run through the pipeline, and four things stand in its way:**

1. The tester's and the reviewer's briefs do not carry the models section (friction 1), so the owner of the model is not told to change it. A one-line fix (`src/cli/brief.ts:61` reads the index for every role, plus a CLI-level test) closes this.
2. The classification itself works as T1 intended (probes: variant change and known removal are Review, exit 0; a removed gated invariant or an added known gap is a weakening, exit 1; KNOWN-NOW-HOLDS prints with `--guard`), but I proved it on probes, not on a real model-changing ticket, so the order of roles (tester changes the model and the gate manifest in one stage) is still untested end to end.
3. A real weakening cannot be completed in a pipeline: no approval key is registered.
4. The Review class lets a known entry be deleted while its invariant is still violated, which silently drops the check (exit 0).

Beyond those, a model gate that cannot see the bug class (friction 4) adds time without information for tickets like this one; scoping it to tickets whose diff or brief reaches `models/**` would give 34 s × several back per ticket.

## Evidence files (in `/private/tmp/claude-501/spec-trial3/`)

`log.txt` (timestamped `spec` calls), `next1..3.json` and `task1..3.txt` (each stage's `spec next` and task), `cr-tester1.txt`, `cr-impl1.txt`, `cr-rev1.txt`, `adv-*.txt`, `merge.txt`, `probe1..4.txt` (guard output for the four model probes), `s1..4_start/_end` (epoch seconds), `t0`, report files in `repo.worktrees/BUG-011-*-report.md`, the test in `repo/tests/cli/plan-next-agree.test.ts` (merged).
