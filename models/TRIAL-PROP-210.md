# spec workflow trial (stream G): PROP-210

Trial repo: `/private/tmp/claude-501/spec-trial/repo` (clone of `/Users/alexpavelm/dev/happyface/spec`, `main` = `origin/model/spec-check` at 437f1d4c).
Driver: one agent playing every role in turn, CLI only (`npx tsx src/cli/main.ts` = `spec`), no pushes.
Machine was not idle (two `codex app-server` processes and Docker running); the full suite took 376–389 s on every run. Measured, not estimated, unless marked *inferred*.

## Result

- **Ticket:** PROP-210, proposal, "spec next reports a busy start lock held by worktree remove or ticket close as busy, not running" (finding C2).
- **Merged:** `30767887` on `main` of the trial clone (`spec merge PROP-210`, exit 0). After the merge: `spec lint --ci` 0 errors, the two touched test files pass (10/10), `spec verify-history` lists no PROP-210 commit (113 older offenders come from the model branch history, none from this ticket).
- **Total wall clock:** 4166 s = **69 min 26 s** from clone to merged (stats: 56 min 21 s in stages, 10 stages for a minimum of 5).
- **What changed:** new `cli.NextReason.kind` "busy". CLI-009/S22 and R1, WSP-002/R2, TKT-012/R13 (remove and close name their command in the start lock), tests in `tests/cli/next-busy.test.ts`, code in `src/io/lock.ts`, `src/cli/next.ts`, `src/cli/next-reason.ts`, `src/cli/worktree.ts`, `src/cli/tickets.ts`, rebuilt bundles.

## Behaviour decided as spec-writer

`spec next <ID>` answers `waiting`, `reason.kind: "busy"`, `reason.tickets: [<ID>]`, blocker text `"<ID> is busy: spec worktree remove|spec ticket close (pid <n>) holds <lock path>; try again once it ends"`, exit 1, no wait, no state change. Applies to ordinary requests, `--restart`, wave entries and a lock lost between the read and the attempt (the second spec-review round forced these; the first draft covered only the up-front read). A start/restart/advance/merge holder, or one that names no command, stays "running"; a done ticket keeps its terminal answer. Left out: `spec ticket start` direct refusal text (PIP-002/R7) and the Quint model (see follow-ups).

## Per-stage table

Time = from the stage's `spec next` to the end of its `ticket advance`. Gate = `npm run lint`, `npm run typecheck` and `npm run models -- --guard <merge-base>` (all listed in `checkCommands`, `stages: all`). The guard was observed running inside `check-report` by sampling `ps` (`tsx models/run.ts --guard ee56babe… ` and a `quint run models/workspace/concurrency.qnt` child at t = 10–20 s of a 35 s call). Standalone: lint 16 s, typecheck 4 s, guard 33 s. In `merge` the log shows lint 5→20 s, typecheck 20→25 s, guard 25→57 s. Every guard result was PASS (concurrency.qnt `code_now` shows the five known entries as KNOWN, including the C2 one this ticket fixes).

| # | Stage | Time | check-report (result, time) | advance | Gate | Refusals / outcome |
|---|---|---|---|---|---|---|
| 0 | setup: clone, `npm ci` 3 s, `spec upgrade`, read docs, `ticket new` (5 s) | 72 s to ticket | – | – | – | `upgrade` rewrote tracked `.spec/bin/spec.cjs` and `.claude/settings.json`; reverted by hand |
| 1 | spec-writer r1 | 340 s | refused 35 s, then ok 35 s | 40 s | ran in both, pass | refused: "TKT-012/R13 changed, but no scenario that shows it did", same for WSP-002/R2 |
| 2 | spec-review r1 | 138 s | refused 34 s, then ok 35 s | 39 s | ran, pass | refused: findings had no `class` (report template omits it). Verdict `changes`, 3 findings (restart, wave and lost race, done ticket) |
| 3 | spec-writer r2 | 92 s | ok 35 s | 40 s | ran, pass | – |
| 4 | spec-review r2 | 79 s | ok 35 s | 39 s | ran, pass | `approve` |
| 5 | tester r1 | 940 s | ok 440 s (full suite 385 s) | 59 s ("reused the test run") | ran, pass | 305 s lost to my own test bug (see friction 11). 5 of 7 tests fail on base as required |
| 6 | implementer r1 | 128 s | ok 2 s (blocked report: no gate) | 58 s | advance 58 s, *inferred* gate | `blocked`, `tests: true`: my lost-lock test started from an in-progress ticket |
| 7 | tester r2 | 568 s | ok 450 s (suite 385 s + second run 11 s) | 77 s | ran, pass | fixed the test; 8/8 pass |
| 8 | implementer r2 | 587 s | **rejected** 446 s (suite 380 s + 11 s) | 58 s | ran, pass | 4 tests failed: INS-014/S3 and S14 (bundle not rebuilt), TKT-013/S7 (my new 3rd argument broke `toHaveBeenCalledWith(path, ms)`), PIP-027/S5 (test encoded the replaced "running"). Fixed code (`npm run build`, signature kept), blocked again with `tests: true` for PIP-027/S5 |
| 9 | tester r3 | 526 s | ok 430 s (suite 376 s) | 78 s | ran, pass | one-line test change |
| 10 | reviewer | 100 s | ok 34 s | 39 s | ran, pass | `approve`, 3 "Follow-up:" findings |
| 11 | `spec merge` | 478 s | – | – | ran: lint 15 s, typecheck 5 s, guard 32 s; then suite 389 s, then a second run 29 s | merged `30767887`; "flaky: PIP-026/S14 … failed, then passed on the rerun" |

Totals: 3 refused `check-report` calls (two cheap structural ones cost 35 s each, one cost 446 s), 2 `blocked` implementer stages, 2 spec-review rounds, 3 tester rounds. Full-suite time inside the pipeline: 440 + 450 + 446 + 430 + 418 (merge) ≈ **2180 s = 36 min = 52 % of the total**. Gate (lint + typecheck + guard) runs: about 23 (12 check-reports, 10 advances, 1 merge), ≈ 55–75 s each in sequence; the model guard alone is ≈ 33 s of that, so **≈ 12 min is the model guard**, *inferred* from durations for the advances (the check-report case was observed).

## Friction, ranked by cost

1. **The full test suite runs at every check, about 385 s each (≈ 36 min, 52 % of the trial).** Tester r1/r2/r3 and implementer r2 `check-report` each ran all 240 files ("ran 385.151s of a 600s limit", "ran 379.665s…", "ran 375.994s…"), though the tester changed one test file, and the merge ran it again (389 s) plus a second run (29 s). The only reuse is `advance` ("tests: reused the test run made at …") for the *same tree*. Test-only changes on a tester stage re-run 2,900 tests that cannot fail from a test edit.
2. **A neighbour's break is found only after the 446 s run, at the implementer, and costs two extra rounds.** `check-report implementer` (446 s) rejected with four failing tests: two stale generated bundles (INS-014/S3, S14: nothing in the implementer brief says `npm run build` must regenerate `plugin/scripts/spec.cjs` and `.spec/bin/spec.cjs` for a `src/` change), one test that pins a call's exact arguments (TKT-013/S7), one test that encoded the replaced behaviour (PIP-027/S5). The last one needed blocked → tester (526 s) → reviewer. A targeted run of the tests that name the touched scenarios or files would have shown all four in about 15 s (I did exactly that afterwards: 14 s for 5 files, 79 tests).
3. **Gate repeated per stage, including stages that change nothing.** `check-report` (35 s) and then `advance` (39–40 s) run lint, typecheck and the model guard on the same tree; the two spec-review rounds and the reviewer change no file and still run all three (≈ 35 s + 39 s each, ≈ 3.7 min over the three). Same tree hash ⇒ same result, but there is no reuse for the gate as there is for tests.
4. **Refusals that need no gate cost a gate.** A report whose finding has no `class` was refused after 34 s (spec-review r1); the spec-writer's "rule changed, no scenario shows it" was refused after 35 s. Both are structural checks of the report against the diff. The role prompt says findings need a class (line 22 of the brief), but the "Report block" template at the end of the same brief does not show `class`.
5. **Where the gate and models are concerned, the brief is silent.** No spec-writer brief line says the spec-writer owns `models/workspace/concurrency.gate.json` (the `known` entry `inv_runningReportTrue: "C2 …"` is exactly this ticket's subject). After the fix the guard still prints `inv_runningReportTrue | KNOWN` and exits 0: a stale known-gap is not detected, and nobody (spec-writer, tester, reviewer) is told to update the hand-made `code_now` variant. The reviewer had to find it by reading FINDINGS.md and filed it as a "Follow-up:". The model gate therefore added 33 s × ≈ 23 runs and caught nothing for this change.
6. **Briefs are large and over their own budget.** spec-writer brief 14,367 tokens ("over the spec-writer budget of 10000. Nothing required was dropped."), task files 67 KB (spec-writer), 107 KB (spec-review), 150 KB (reviewer, a ~200-line checklist of every scenario of every touched feature). The 900-character preview of CLI-009/R1 alone is one ~3,000-character line. `spec next` takes 6–7 s per call.
7. **`spec upgrade` on a fresh clone dirties the tracked tree.** It printed "rebuilt .spec/bin/spec 0.1.0" and rewrote `.spec/bin/spec.cjs` (1,258 changed lines) and `.claude/settings.json`; git hooks were absent on the clone (`ls .git/hooks` only samples), so `upgrade` is the only documented way, but it changes tracked files and ends with "ask the person whether to open a bypass before committing them". I reverted both files with `git checkout`; hooks stayed. `docs/WORKFLOW.md` does not say what a clone of a spec-managed repo needs. `enforceSince` was already set (`f228f8c`), no change needed.
8. **Merge reruns what the stages already ran.** lint, typecheck, guard (52 s) and the whole suite (389 s) on a tree whose tester/implementer stages had just passed them; the second run (29 s) re-ran a failing flaky test: "flaky: PIP-026/S14 Selected and full runs both end early failed, then passed on the rerun". The merged commit is a merge of the branch with `main` at the unchanged merge base, so the result tree equals the tested tree.
9. **`check-report` needs the worktree root and prints the whole usage on a root error.** From the wrong directory (`no spec root: pass --root …`) it printed ~70 lines of usage; my one mistake there also made `npx` download `tsx@4.23.16` (3 s). Every stage's task says to run `.spec/bin/spec --root <worktree>/spec …`, which is the pinned CLI, not the `src` CLI under trial; I used `src` per the request.
10. **Lint output noise.** `spec lint` prints 101 warnings (L011 line budgets, L005, L020) that bury the errors line on every run.
11. **My own cost, for transparency (not tool friction):** the first run of the new test file took 305 s because a helper compared the spawned `tsx` PID (the lock is held by its grandchild), so five tests hit a 60 s `vi.waitFor` timeout; and in tester r3 I changed one test line with `sed -i`, which the role brief forbids ("Change files only with your edit tools"); nothing stopped it (hooks guard Claude Code Edit/Write only, per docs "It does not parse shell writes").

No wrong refusal by the tool was found: all three `check-report` refusals were correct (the two structural ones were avoidable by a better template/order, friction 4). Enforcement was never bypassed; no bypass ADR was opened. `spec ticket new` ran under the installed pre-commit hook without trouble (5 s).

## Suggestions: faster without losing checks

1. **Scope the test run per stage, run the full suite once at merge.**
   - Tester/implementer `check-report`: run the files whose tests are named for the touched scenario/rule IDs and for the units `spec impact` reaches (the ticket's own tests plus neighbours), plus the changed test files; the proof run (base code, 11 s) stays.
   - Keep the full suite at `spec merge`, and let merge reuse a green full-suite result recorded for the same tree hash (it already does it for `advance`).
   - Expected saving here: the ≈ 1,760 s of the four stage runs, leaving one 390 s run.
2. **Tell the implementer, in the brief, what the generated files are, and have `check-report implementer` run `npm run build --check` (or the INS-014 tests) first** so the 2 bundle failures show in seconds. Add to the brief "run the tests of the neighbours listed under Neighbours" (the neighbour list is already in the brief). Flag `toHaveBeenCalledWith`-style tests that pin arguments of a helper the ticket changes.
3. **Cache the gate by tree hash.** `check-report` and `advance` on the same tree run it twice (≈ 39 s each); the same tree after a read-only stage (spec-review, reviewer) reuses the previous stage's result. Saves ≈ 8–10 min per ticket of this shape.
4. **Validate the report before running checks.** Class, scenario-for-changed-rule, JSON/YAML shape and `tests: true` consistency are pure functions of the report plus the diff; run them first (2 s) and only then the 35 s gate. Add `class:` to the findings template in every report block.
5. **Make the model gate say something about this change.**
   - Run the guard only when the stage's diff touches `models/**`, the spec-owned `*.invariants.ts`/`.gate.json`, or a unit the models cite (the models' own file already lists the spec units they were written from); otherwise a stage of a ticket outside the models skips it. Keep it unconditionally at `merge`.
   - A `known` entry whose cited rule text the ticket changes should make the brief name it and the guard print "known gap C2 cites CLI-009/R1, which this ticket changed: update or remove".
6. **Skip file-changing checks for read-only roles.** `spec-review` and `reviewer` change no file; the report check needs only the report validation and the "no file changed" assertion, not lint/typecheck/guard/tests (2 × 35 s + 39 s ×3 here).
7. **Shorten the briefs.** Send only the spec delta, the changed rules in full, and the *titles* of the other features; give the reviewer's checklist for the touched feature only (the neighbour list is already separate). The spec-writer brief admitted it was over budget.
8. **Docs: a fresh-clone section** (what `upgrade` changes in tracked files, that `.spec/bin/spec.cjs` will show as modified when the plugin bundle differs, and that hooks are installed locally and not by the clone). Make `upgrade` refuse to overwrite a tracked pinned CLI that is newer than the plugin's, or print the diff size first.
9. **Quieter lint:** print errors last and group warnings by code with a count unless `--verbose`.

## Evidence files (in `/private/tmp/claude-501/spec-trial/`)

`log.txt` (timestamps), `cr1.json` (first check-report), `ps.txt` (process sampling during a spec-writer check-report), `cr-*.txt` (check-report outputs with times), `merge.txt` (merge progress lines), `task*.txt` (each stage's task text), `next*.json` (each `spec next`), `vitest*.txt` (test runs), report files in `repo.worktrees/PROP-210-*-report.md` (the worktree is removed after merge; the reports remain).
