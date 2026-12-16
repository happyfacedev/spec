# Executable spec for spec: plan and status

Goal: spec runs on itself in a flow state with executable models. Agents write a model change,
machines check it and the code against it, and a person sees only intent questions and a
behaviour diff. It should be faster, more accurate and drift-free compared with prose scenarios
plus five LLM stages.

Branch `model/spec-check` (worktree `spec.worktrees/model-check`). Work streams run on their
own branches off it and are merged here after verification. Nothing reaches `main` except
through the repo's own bypass-ADR or ticket mechanism.

## Principles (from the astro audit, the lab and the GPT-6.3 Astra review)

1. **Checks are checked.** A green result counts only if:
   - it comes with required witnesses: each rule's distinctive outcome is reached;
   - a mutation gate passes: code mutants and model mutants are killed;
   - every observable output is compared.
2. **Drive real entry points.** Conformance goes through the same admission and validation the
   CLI uses. A harness never injects a decision that production code makes.
3. **Safety plus progress.** Every model states what must never happen *and* what must still be
   possible or eventually happen (bounded progress and witnesses), so a do-nothing
   implementation fails.
4. **Rules from the text, not the code.** Models are written from spec rules and neighbouring
   features. Disagreements with code are findings, triaged into model error, spec gap or code bug.
5. **Small and fast.** Split by ownership, summarize history into counters, simulate deep and
   verify shallow. `npm run models` must stay under 60 s. Publish bounds and timeouts.
6. **Raw Quint first, no compiler.** Build a compiler only once ten real models show what the
   repeated boilerplate is. Crash points start as a library convention.
7. **The code is the model where it can be** (Fable 5.2 review). Single-process decision logic
   (pure functions, reducers) is checked by exploring the *real* code through its real entry
   points: exhaustive to a bound, then seeded random for depth. Intent invariants live in a
   separate, append-only file, so there is no second implementation and no adapter.
   - Quint models are only for cross-process and concurrent protocols with crash points, written
     blind to the code.
   - Those models are checked against real runs by passive log validation, or by replay where the
     code is a reducer.
8. **Check strength is a number.** Every gate reports a mutation score (Stryker plus hand
   mutants) and the real-code branches it never reaches. Those branches are listed as "outside
   the checks" and keep their LLM tester or reviewer until the score justifies retiring it.
9. **Invariants are append-only.** Weakening or removing one needs explicit approval and goes at
   the top of the diff. A behaviour diff is a set of before and after example traces, rendered
   deterministically.
10. **No migration.** Existing scenarios stay as pinned examples that models and explorers must
    admit. New checks are added per ticket, where they pay off.

## Streams

| # | Stream | Branch | Status |
|---|---|---|---|
| A | Stage order by real-code exploration (replaces the Quint model): admission, witnesses, append-only invariants, Stryker mutation score vs existing tests, `npm run models` | `model/stage-hardening` | done, merged 80fe13a5: 43/43 witnesses, 1.8 s; F5 code bug found; mutation explorer 54% vs unit tests 48% |
| B | Concurrent tickets (Quint, blind): locks, racing `spec next`, merge order, crash points | `model/concurrency` | done, merged 545bb10f: C1-C8; C3, C4 live bugs reproduced on the real CLI; benchmark rows all as expected (blind model caught 1 of 3 only as a class) |
| C | Fable 5.2 review: fold in | n/a | done: principles 6–10, stream A re-briefed, audit corrected |
| D | Fix F2 (test-first guard), F4 (`--back implementer`), F5 (blocked rounds) in spec, code, tests and explorer | `model/fix-test-first-rounds` | done, merged 63f18c4d: PIP-001/R12, PIP-004/R14, TKT-006/R4; 14 invariants pass, F3 intended |
| E | Models in spec's own gates: checkCommands, role ownership of invariants, append-only guard, behaviour diff | `model/gates` | done, merged be3ce9fa; gate manifests for Quint models a6b47882; full gate 45 s |
| F | Blind forward replay: 15 defects, fresh agent writes checks from pre-bug spec only; a property-test control arm with the same budget. Pass: at least 8 caught, at least 3 more than control | n/a | done: FAIL. Pre-registered score M 1/15, P 1/15 (mostly INVALID from a coverage flaw in the kit); per finding M 4/15, P 3/15; no difference between methods. models/bench/RESULTS.md |
| H | Raise mutation score to at least 80% (explorer inputs for admission, property tests where better), survivors classified | `model/mutation` | started |
| I | Fix live bugs C3 (worktree setup not crash-safe), C4 (remove takes a running tree): rules, code, tests, model | `model/fix-worktree-crash` | done, merged: WSP-001/R7 (setup pending marker), WSP-002/R4 (remove refuses a running stage); repros flipped to no bug; C3, C4 gated |
| K | Triage the 45 benchmark findings on current code | `model/harvest` | done, merged 794c7064: 20 issues; 11 code bugs, 3 spec outdated, 1 arm error, 5 fixed since; repros spot-checked by lead (8/8 as claimed) |
| L | Guard Quint `inv_`/`w_`, variant constants and gate manifests (append-only) | `model/guard-quint` | done, merged 03640279: guard covers Quint inv_/w_, variant config, gate manifests; flags the historical weakening (exit 1); limit: helper defs not followed |
| N1 | Fix 6 report-check bugs (PIP-003/R2, PIP-004/R3, nested project paths, non-ASCII crash, PIP-010/R4, PIP-011/R4) | `model/fix-reports` | done, merged f8ec2acf: 6 bugs fixed, repros flipped; the full suite caught a regression (PIP-004/S11) that the lead fixed in dc1d09d3 |
| N2 | Fix 5 CLI/worktree bugs (CLI-001 precedence, `-h` as an option value, WSP-001 slash, setup output order, non-ASCII record) | `model/fix-cli-worktree` | done, merged 5970a4b6: 5 bugs fixed; 5 repros flipped (verified by lead), 37 targeted tests pass, guard clean |
| G | Workflow trial: model-first tickets vs the current flow, measured | n/a | after E |
| S | Model freshness: `code_now` follows PROP-210, staleness warning for `known` findings, spec unit to model impact index and an "Executable models" brief group (PIP-036) | `model/model-freshness` | done on its branch; the approvals in APPROVALS.md wait for a person |

## Decisions log

- 2026-12-15: Quint is the model layer (lab bake-off). P stays optional.
- 2026-12-15: The GPT-6.3 Astra review was accepted in full after verification: safety-only
  invariants, partial comparison, admission bypassed and a wrong witness were all real.
- 2026-12-15: F2 is resolved toward option (a): a reviewer's `lane: "full"` with a plain
  "changes" sends the tester next, as a build stage giving up its lane does (PIP-021/R10). This
  keeps PIP-001's test-first intent. Pending stream D.
- 2026-12-15: The Fable 5.2 review was accepted after verification. Its explorer of the real code
  ran to depth 6 in 0.6 s and found more test-first variants than the model. Its 14 seeded
  batcher bugs mostly slipped through the lab harness. 42 audit rows are self-contradictory
  (MODEL together with spec-correct-code-wrong).
  - Single-process logic moves to real-code exploration.
  - The Quint stage_order model is retired as an experiment. Its findings F1 and F2 stand.
  - No compiler and no migration until the benchmark passes.
- 2026-12-16: Stream A verified. Protected paths untouched; the run reproduces in 1.8 s; F5 was
  reproduced independently on the real `planAdvance`/`nextStage`. Decisions:
  - F2: a test-first guard in the full lane.
  - F3: intended.
  - F4: refuse `--back implementer` before any tester has finished.
  - F5: count only done review records, and refuse a verdict on a blocked report.
  - Mutation scores are low for both the explorer (54%) and the unit tests (48%). That is the
    target to raise next, mostly in `checkReport`.
- 2026-12-16: Stream D verified (models exit 0, F5 probe fixed on legacy histories, 33 touched tests pass, lint 0 errors; 2 full-suite timeouts are load-related and also on base) and merged. Streams E and H started.
- 2026-12-16: Stream B verified (C3 and C4 repro scripts reproduce on the real CLI, benchmark matrix 14/14 rows as expected) and merged.
  Stream E verified (a weakened invariant fails the guard with exit 1) and merged. Quint models get spec-owned
  `.gate.json` manifests: holding invariants run on the code's variant in the gate, and known findings are listed
  (C2, C5-C7 by design or spec wording, C3-C4 live bugs being fixed in stream I).
- Open risk: the concurrency model's `code_now` variant is hand-made, with no conformance to the real
  commands yet. Next is passive log validation of lock and durable-write events from the real CLI tests
  (stream J).
- 2026-12-16: Benchmark kit verified (17 pairs build both sides, 34 briefs leak-checked, calibration CAUGHT/MISSED/INVALID). Threat to validity: author isolation is instructed, not enforced (delegates have filesystem access).
- 2026-12-16: **Benchmark verdict (stream F): the replacement claim is refuted.** Blind agents catch about 25% of
  held-out defects with executable models or with ordinary tests alike.
  - Executable checks stay as additions where they paid off (stage-order explorer, concurrency model, guard, gate).
    The LLM tester and reviewer are not retired. No compiler, no migration.
  - The spec-derived checks of both arms surfaced about 15 spec/code mismatch issues (45 findings). Stream K triages
    them against current code.
  - Next lever: make executable checks *systematically* cover scenarios (a scenario-to-check map plus mutation score)
    rather than leaving coverage to agent luck.
- 2026-12-16: Stream I verified (repros exit 1, 21 worktree tests pass, models exit 0) and merged.
  **Weakening accepted by the lead, pending person approval:** `inv_runningHasWorktree` (concurrency.qnt) now exempts a ticket
  whose main tree a person moved off its branch during a running direct start (`person-left`). Reason: that is the person's
  act, not spec's. It was not caught because the guard reads only `*.invariants.ts`. Stream L extends the guard to Quint
  `inv_`/`w_` definitions and gate `known` lists.
- 2026-12-16: N1 and N2 merged. All 11 benchmark-found code bugs are fixed (11 repros flipped, verified by the lead).
  - The full suite on the merged branch: 2,894 pass, 3 fail.
    - PIP-004/S11 is a real regression from the R3 fix. Decision: a blocker may cite the question it raises.
      Fixed in dc1d09d3.
    - TKT-013/S7 and PIP-025/S6 time out. The load average was 16–45 while stream H ran Stryker.
      **Pending:** re-run both on an idle machine against dc1d09d3 and the pre-merge 9eafdb23 before calling
      them load-only.
  - Open from N1: `stageChanges` (src/io/stash.ts) mixes repo and project paths for the tickets folder. Paths
    containing quotes, tabs or newlines stay quoted in diff headers.
- 2026-12-16: Timeouts settled.
  - PIP-025/S6 passes at normal load, so it was load.
  - **TKT-013/S7 is flaky on `main` itself** (5fec468a: pass, fail, fail; each fail is a 90 s hang) and passed 3/3 on
    dc1d09d3. It is pre-existing, not a regression: I compared against main and bisected, and adjacent commits disagreed.
  - Candidate stream P: make the lock/close test deterministic (fake clock and an injected scheduler for its lock
    waits), the SIM class from the audit.
- 2026-12-16: Stream H merged (explorer mutation score 90.75%, union 92.94%), but the merge exposed self-confirmation.
  - An H oracle encoded the old PIP-003/R2 bug (several problems), fitted to the code. Its intent file
    `*.invariants.more.ts` escaped specGlobs and the guard.
  - Stream O renames and audits every H oracle against the rule text. `npm run models` exits 1 on model/spec-check
    until O lands.
- 2026-12-16: Stream O merged (2e415d29). Every H oracle was audited against the rule text: 19 follow it, 12 add
  unstated behaviour, 0 contradict it after fixing the two (both rule-driven, logged in APPROVALS.md for a person's
  signature). Found OA1–OA7. The guard now covers the renamed file. The full gate takes 34 s, exit 0.
- 2026-12-16: Stream Q started with the lead's decisions on OA1–OA7, M1–M7, `stageChanges` and quoted paths:
  - **Code fixes:** whole-word gap words, a blocked reviewer with changes is refused, `stageChanges` nested paths,
    NUL-delimited paths.
  - **Spec text:** the current, sensible behaviour written down as rules.
  - **Oracle:** OA4 change logged for approval.
- Lesson recorded: a guard that only diffs against a base cannot see changes inside a file the base never had.
  O's in-branch oracle edits were invisible to the standard gate and are recorded against `e89ab3b0`. Future
  streams should commit intent files first, then change them in a separate commit, so the guard sees the change.
- 2026-12-16: Stream P merged (1384966d). TKT-013/S7's hang was a **test-fixture deadlock**: an `fs.watch` readiness
  wait missed the hook's ready file while the hook blocked on a FIFO under the start lock. It is now fixed with
  persistent ready/release files. Stream P ran it 30/30, the lead 10/10. Stream P2 applies the same fix to the other
  watcher and FIFO tests (PIP-025/S6, WSP-002/S8, two suites) through one shared helper. It is the audit's SIM class,
  found in spec's own tests.
- 2026-12-16: Stream P2 merged (cde5facc). A shared `fileBarrier` test helper now covers TKT-013/S7, PIP-025/S6 and
  WSP-002/S8. **PIP-025/S6 was a latent hang**: 1 timeout in 10 runs alone, and 9/9 timeouts under concurrent load
  before the fix; 0/20 after the fix (the lead ran 5/5). Earlier I blamed load; it was this fixture deadlock. No
  readiness watchers or blocking FIFO releases remain in the tests. src/ is untouched.
- 2026-12-16: Stream Q merged (252366cc): OA1–OA7, M1–M7, stageChanges, odd-path quoting. Two more real bugs were found
  while testing (quoted diff headers skipped, newline paths not globbed). Three oracle changes are logged for approval.
  **The full suite is green on model/spec-check: 240 files, 2,935 passed, 0 failed, 1 skipped.**
- Next: stream G, a workflow trial. One real ticket goes through spec's own pipeline, in an isolated clone whose
  `main` is model/spec-check, with the model gate active, measured. Then a landing package (bypass ADR draft); the
  person approves and signs.
- 2026-12-16: **Stream G workflow trial** (models/TRIAL-PROP-210.md). PROP-210, the C2 fix, went through spec's own
  pipeline with the model gate active: 10 stages, about 69 min, gate PASS every stage, 3 refusals and all correct.
  Merged here (4f8c4230). Measured friction:
  - the full suite at every stage check is 52% of the time;
  - neighbour breakage surfaced late (stale bundles), costing 2 rounds;
  - the gate is duplicated by check-report and advance, including read-only roles;
  - structural refusals pay for a full gate first;
  - the model gate is blind to a fixed known gap (C2 stays KNOWN).
  Streams R (speed without losing checks) and S (model freshness) follow.
- 2026-12-16: Stream S merged. The concurrency model follows PROP-210 (`inv_busyNotRunning` gated). Known gaps that start
  holding are flagged `KNOWN-NOW-HOLDS`. Briefs carry an "Executable models" section (PIP-036). New finding **C9**: an
  advance holder still reports "running". Three guard items await a person's signature (reworded known reasons and the
  strengthening of `code_now`). The lead fixed one issue: the gate rewrote `_generated/impact.json`; it now fails
  when the index is stale and only `--write-impact` writes it.
- 2026-12-16: Stream R merged (PROP-211): fail fast, gate cache keyed by command, base, tree (`git add -A` into a
  temporary index) and config; generated-output preflight; complete report templates. Timings: structural refusal
  34.5 s → 0.35 s, implementer check plus advance 67 → 34 s, reviewer 70.6 → 0.9 s. The full stage suite is kept
  (impact selection caught only 2 of 4 late failures).
  **The full suite after the merge: 14 consistent failures in 7 files.** R ran only targeted tests. Cause: fail-fast
  splits one set of problems over several refusals. That counts against the PIP-018 refusal limit and costs rounds.
  Decision: fail fast only on structural problems; everything else reports all problems together. Stream R2 is
  fixing it. **model/spec-check is red until R2 lands.**
  Lesson: every stream that touches src/ must run the full suite before handing over. This is now in every brief.
- 2026-12-16: Stream R2 merged (cb65024b). Fail-fast is limited to structural problems through a `PROBLEM_CLASSES`
  table with a test per class. **The full suite is green: 246 files, 3,001 passed, 0 failed.** LANDING.md refreshed.
  Next: a second workflow trial (C9) to measure the speed work against TRIAL-PROP-210.
- 2026-12-16: **Second workflow trial (PROP-212, C9):** 2,595 s vs 4,166 s; 5 stages vs 10; advance 5–7 s vs 39–78 s
  (cache). Merged here (eb9b9cf6). Blockers found:
  - the model update could not land, because the guard required a person's signature even for strengthening a
    variant, the brief missed the tester, and ownership ordered known-entry removal wrongly;
  - the full suite is 58% of the time;
  - check-report and merge get no cache hits;
  - briefs are 3–5× over budget;
  - shell writes are not enforced (known limitation).
  Decisions:
  - **T1, model flow:**
    - Signatures only for real weakenings: an inv_/w_ body loosened or removed, a known gap added, a gated
      invariant removed, samples or steps lowered.
    - Variant config changes, known-entry removals and gate additions are *review-visible*, not signed.
    - Gate manifests become tester-owned, protected by the guard.
    - "Executable models" goes in every role's brief.
    - `--guard` still prints the table.
    - Apply the parked C9 model patch.
  - **T2, speed:**
    - Exclude the tickets dir from the check-command cache tree key (a `checkCache: strict` opt-out).
    - Find why check-report gets 0 hits.
    - Re-evaluate tester-stage selection (the implementer and merge keep the full suite).
- 2026-12-16: Stream T1 merged (d4b46d66).
  - The guard signs only for weakenings; everything else is a "Review" list.
  - Gate manifests are test-owned.
  - Every role's brief has "Executable models".
  - `--guard` prints the full table.
  - C9's model update is applied: `inv_runningReportTrue` is gated and holds on code_now, violated on prefix_prop212.
  - The full suite was green on the T1 branch (3,010 passed).
  - Lead decision: an edited witness body in an intent file is a weakening (approval), consistent with Quint.
    Test added.
- 2026-12-16: Stream T2 merged (7f9e8414). The cache key leaves out the in-repo tickets dir (`checkCache: "strict"`
  opt-out). Read-only check-report: 1.34 s → 0.30 s. Merge stays fresh by WSP-011/R2. The tester keeps the full suite
  (PIP-026/R4). **The full suite is green: 246 files, 3,018 passed, 0 failed.**
  Next: trial 3 on the real backlog bug BUG-011 (plan vs next drift, model-touching via TKT-011) to prove a
  model-touching ticket flows with no person; stream V reviews the backlog for tickets this branch resolved or made
  obsolete (as a recommendation; closing is the person's call).
- 2026-12-16: **Trial 3 (BUG-011, a real backlog bug):** 36:37 wall, 3 stages, 0 refusals, no person; merged here
  (3d46cdab). Read-only check-report took 1 s (cache). The full suite is still 53%. The cause was `spec next` reading
  the stale branch spec while `spec plan` reads the checkout's.
  Two holes found and fixed by the lead (e9bff1b3, fdbf6651):
  - `src/cli/brief.ts` gave the models section only to spec-writer and implementer; T1's "every role" was false
    and my verification only read core tests;
  - removing a gate known entry without gating its invariant silently stopped checking it, so it is now a weakening.
  Lead process slip: the fix commit was made before lint passed (the commit did not depend on the check); corrected
  in a follow-up. Rule: commits are chained on passing checks.
- Running: three independent reviews (Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon) of the whole process
  (REVIEW_BRIEF_2.md).

- 2026-12-16: Stream X (BUG-013). Git children discover their target checkout from its directory,
  including Git run by worktree setup, generators, checks and tests. The Git hook entry keeps the
  invoking checkout's Git environment when inspecting that checkout (INS-015/R4). Tests clear
  Git's repository variables in global setup and in workers. The models, reproduction scripts
  and evals that start Git in their own checkouts use the same target-directory rule.

## Review 2 synthesis (2026-12-16; Fable 5.2, GPT-6.3 Astra, Gemini 4 Neon in reviews2/)

Verified by the lead:
- **Rounds dominate.** spec stats: 1,374 stages vs a minimum of 739 overall. Recent 27 proposals: median 10 stages
  (min 5), median 2.5 h, 57% of stages rework, 0.63 person answers each. Spec review approves first time only 33%
  (2.4 rounds); code review 58%.
- **A mixed gate manifest (`"test": true`) skipped all 19 Quint invariants with exit 0.** Fixed (eb300ea2), and the
  fix was verified with the reviewer's probe.
- **The brief caller and known-removal holes:** already fixed (e9bff1b3).
- The full suite on the tip: 3,021 passed.

Priorities:
1. **Land:** approval by accepted ADR listing the digest (no keys); rehearse landing on a clone with zero
   unexplained approvals (stream U2).
2. **Cut rounds:** mine spec-review and reviewer findings; deterministic writer-side checks for the most frequent
   catchable findings (stream U3).
3. **Cheap checks first:**
   - checkCommands before the test suite;
   - the Quint gate only when a ticket touches modelled units or models/**;
   - load-robust gate runs;
   - gate accounting: required checks vs executed, witnesses gated (stream U1).
4. **The full suite under 180 s** with no test dropped (stream U4, after U1–U3).
5. **The plan/next residual disagreement** (stream U5).
6. Later:
   - a real baseline with one agent per stage (`/spec:run`);
   - diff-scoped mutation at the tester and implementer checks;
   - briefs back within budget;
   - a model-changing bug flow, which needs a decision on where a failing invariant lives for a bug.
- 2026-12-16: **Person decision (Alex): restructure ticket storage.** Measured:
  - astro has 348 tickets (4.7 MB) and spec 238 (3.0 MB); 77–84% of ticket text is stage history;
  - 46–68% of all commits rewrite ticket files;
  - 119 of astro's 182 ADRs are bypass records.
  Design:
  - split each ticket into a small markdown definition and an append-only `tickets/<ID>.events.jsonl` (union merge);
  - archive done tickets under `tickets/archive/<year>/`, so active scans exclude them;
  - bypasses go to `.spec/bypasses.jsonl` (plus the commit trailer), so ADRs hold real decisions only;
  - an optional generated index;
  - git text stays the source of truth.
  Stream W implements it with a migration tool and before/after measurements.
- 2026-12-16: Stream U1 merged (0f3517d3):
  - checkCommands before tests (PIP-037/R1, PIP-009/R3); a failing guard shows in 0.33 s instead of 5.4 s, with
    tests still reported in the same refusal;
  - the Quint gate is scoped to modelled units (PIP-036/R2–R3), verified by the lead at 29 s with load 32–58;
  - accounting: 28/28 required checks;
  - full suite on the U1 branch: 3,026 passed.
  **Open:** a model-touching ticket's gate took 211 s under load. Next lever: the Quint rust backend (`--backend=rust`)
  or smaller profiles for gated runs.
- 2026-12-16: Stream U2 merged (5a31fc78): approvals by accepted ADR listing the digest, no keys. The landing rehearsal
  on a clone: verify-history clean, check green, and the guard against real main demands exactly 7 approvals, covered
  by the draft ADR-076/077 in models/landing/.
  **Incident (caused by the lead):** the 04:05 TKT-013/S7 bisect ran spec's tests under `git bisect run`, which exports
  `GIT_DIR`. The test setup's `git init`/`git config` followed it into the real repository: `core.bare=true` and
  `user.name/email=test`. Verified root cause in a throwaway repo. The lead restored the config (backup kept);
  107 model/* commits are authored "test", so `.mailmap` maps them to alexpavelm (a rewrite before landing is the
  person's choice). Stream X fixes the spec bug (GIT_* inheritance in tests and CLI).
  Lesson: never run a repo's test suite under git-exporting contexts in a linked worktree; use throwaway clones.

## Stream U3: fewer review rounds (2026-12-16, branch model/rounds)

models/ROUNDS.md mines the 704 findings of the last 60 proposals. Verified by replaying 148 historical spec-writer stages:
- Only about 5% of blocking findings are decidable from the stage's own files; tests that cannot fail (23 reviewer rounds) and
  code defects dominate and need mutants or a run.
- Two checks pass a false-positive bar (PIP-038: `changed` against the branch's edits, C1 `na` against `spec impact`):
  2 of 71 approved stages refused (0 of 15 first-round). Rounds saved on the mined set: 0 strictly (6 of 338 findings).
  Ten other candidates were measured and rejected, with numbers, in ROUNDS.md; no third check cleared the bar.
- The levers left: a mutation check of the ticket's changed lines, follow-ups that never force a round (366 of 704
  findings), and a cap on spec-review rounds.
- 2026-12-16: Merged W (ticket storage, format 3), X (GIT_* isolation, BUG-013) and U3 (PIP-038 hygiene checks; rounds
  saved ≈0: review findings need judgment). Spec's own tickets migrated: 238 definitions, 1,397 events,
  196 archived; stats identical except BUG-011 (the live old worktree vs the archived done copy, an open rule
  question). Hand-resolved X×W conflicts in ticket-store.ts and INS-015 (X's R4, W's R5). **The full suite is green:
  252 files, 3,055 passed.**
  Corrections recorded:
  - brief bloat does not come from ticket history (W measured);
  - delegates bypassed the pipeline for PROP-211 and BUG-013 (fix: future spec changes go through the pipeline with
    one agent per stage).
  Next:
  - Y: diff-scoped mutation at the tester and implementer checks (the top reviewer blocker, "tests that cannot fail");
  - Z: find the real source of brief bloat and cut briefs to budget;
  - later: the Quint rust backend, flaky PIP-009/S25, the archived-vs-live ticket rule.
- 2026-12-16: **Stream Y (diff-scoped mutation): rejected, not merged** (branch `model/diff-mutation` kept as an
  experiment; report in models/experiments/DIFF-MUTATION.md). It caught 0/23 historical weak-test rounds (every probe hit
  the baseline timeout), raised false alarms on 11/20 approved stages (55%), and took about 57 s median. Even as
  advisory it would add noise and tokens to reviewer briefs. Root cause: spec's tests are integration-heavy (CLI
  subprocesses), so a per-ticket mutation baseline is too slow. **Prerequisite: a faster suite** (stream U4,
  under 180 s, in-process CLI runs), then retry.

## Stream Z: briefs back within budget (2026-12-16, branch model/briefs)

models/BRIEFS.md measures 76 briefs (16 tickets, every role) by section: 14 of 76 were within 1.2 times their budget;
all 76 now are (tester 25.9k → 3.3k mean, implementer 26.8k → 5.3k, reviewer 37.0k → 7.6k counted, spec-writer
27.3k → 8.7k, spec review 31.2k → 9.6k).
- **Where the tokens went:** features in scope 37%, contracts 19%, invariants 9%, the ticket 8%. The ticket's
  own `changed:` list (a spec-writer's claim) drove the scope: PROP-193 listed 128 units and 30 features, its branch changed
  70 units in 9. Brief growth did not come from ticket history; it came from scope read from that list, from invariants
  quoted for every cited contract, from the reviewer's checklist repeating every unit, and from a "never cut" set the
  ladder could not go below.
- **Not the reviewer's diff:** generated bundles are already out of it (PIP-016); they are two listing entries, about 285
  tokens. The inline patches have their own 22,500-token budget and are not counted.
- **Cuts:** the branch's delta stands in for `changed:` (PIP-013/R8, R10), invariants and decisions by title unless named
  (PIP-012/R5), checklist and re-verify without repeats (PIP-012/R9, R10), the ticket's records without their lists
  (PIP-012/R13), rule titles clipped (PIP-014/R8), and steps 9 to 16 below the old ladder (PIP-013/R9).
- **Open:** the reviewer's inline diff budget; the generated-file entries' replay commands; `spec lint --ci` against the
  rewritten `main` reports L035 for the rules this branch changes (0 errors against its own base).
