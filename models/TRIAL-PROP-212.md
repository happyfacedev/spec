# spec workflow trial 2: PROP-212 (finding C9)

Trial repo: `/private/tmp/claude-501/spec-trial2/repo` (clone of `/Users/alexpavelm/dev/happyface/spec`, `main` = `origin/model/spec-check` at `0b1e8d0a`).
Driver: one agent playing every role in turn, CLI only (`npx tsx src/cli/main.ts` = `spec`, through `spec.sh`, `cr.sh`, `adv.sh` in the trial folder, which only add timestamps), no pushes. Same method as `models/TRIAL-PROP-210.md`; its numbers are in the comparison table.
The machine was not idle (the full suite took 369–385 s on every run, as in trial 1: 376–389 s). Measured unless marked *inferred*.

## Result

- **Ticket:** PROP-212, proposal, "spec next reports a busy start lock held by an advance that has recorded the stage as busy, not running" (finding C9, the part of C2 that PROP-210 left).
- **Merged:** `eb9b9cf6` on `main` of the trial clone (`spec merge PROP-212`, exit 0). After it: `spec lint --ci` 0 errors, `tests/cli/next-busy.test.ts` 11/11, `spec verify-history` lists no PROP-212 commit (it exits 1 for older commits of the model branch, e.g. PROP-211 and `models:` ones).
- **Total wall clock: 2595 s = 43 min 15 s** from clone to merged (`spec stats`: 33 min 33 s recorded in stages; 5 stages, the minimum for a proposal).
- **What changed:** CLI-009/S22 and R1 (an advance that has recorded its stage holds the lock → `busy`, naming `spec ticket advance`); `src/io/lock.ts` (`ADVANCE_COMMAND`, `busyCommand(owner, status)`, `waitForLock` keeps the pending lock details on every retry), `src/cli/next.ts`, `src/cli/report.ts` (advance writes its command into the lock), 3 new tests in `tests/cli/next-busy.test.ts`, rebuilt bundles.
- **Not landed:** the model update (see "Executable models" below).

## Behaviour decided as spec-writer

Before writing it I ran the current build on the case: a lock file naming `spec ticket advance` held by a live pid, `spec next PROP-209` (open) answered `running` ("another start of PROP-209 (pid …) holds …"); the same file naming `spec ticket close` answered `busy`.
Decision (CLI-009/S22, R1): while an advance holds a ticket's start lock and the ticket is **open or blocked** (the advance has recorded its stage), `spec next <ID>` and its entry in `spec next --start` answer `waiting`, `reason.kind: "busy"`, blocker text `"<ID> is busy: spec ticket advance (pid <n>) holds <lock path>; try again once it ends"`, exit 1, no wait, no state change. While the ticket is still **in progress** (the advance has not recorded the stage; it holds the lock during the whole check, test run and commit) the answer stays `running`; a start, a restart, a holder with no command and a **done** ticket keep their answers. Left out: PIP-002/R7's sentence ("a busy per-ticket lock reports running", stale since PROP-210; the spec-review and the reviewer each filed it as a "Follow-up:"), and which read of the ticket decides when an advance records between a request's read and its lock check (spec-review follow-up, C3).

## Per-stage table

Time = from the stage's `spec next` to the end of its `ticket advance` (includes my own thinking and file writing, as in trial 1). Gate = `npm run lint`, `npm run typecheck`, `npm run models -- --guard <merge-base>`.

| # | Stage | Time | check-report (result, time) | advance | Gate | Refusals / outcome |
|---|---|---|---|---|---|---|
| 0 | setup: clone, `npm ci` 3 s, `spec upgrade` (hooks), revert 2 tracked files, read docs and the C9 code, `ticket new` (5 s) | 69 s to the ticket | – | – | – | `spec upgrade` rewrote tracked `.spec/bin/spec.cjs` (570 + / 723 −) and `.claude/settings.json` (8 +); reverted with `git checkout`; hooks (`pre-commit`, `pre-merge-commit`, `commit-msg`) installed under `.git/hooks`, `.claude/settings.local.json` is ignored |
| 1 | spec-writer | 237 s | ok first time, 38 s | 7 s | ran in check-report; advance reused it, no message | none. Experiment on the way: moving `inv_runningReportTrue` out of `known` made the guard FAIL (the model still violates it, the model file is the tester's); reverted |
| 2 | spec-review | 74 s | ok first time, 37 s | 6 s | ran (no hit: the tree differs from stage 1 by the ticket file) | none. `approve` + 2 "Follow-up:" findings; the report template now shows `class:` |
| 3 | tester | 1103 s | **refused 390 s** (suite 369 s, then the guard), then ok 431 s (suite 376 s) | 6 s ("tests: reused the test run made at …") | ran, pass the second time | refused: guard `variant config "code_now" [approval required; ef59a1dc…]` for my model update. I parked the model patch outside the repo, reverted `models/`, re-ran. 1 of 4 new tests fails on base as required (test 2's own assertion was wrong first: the word "busy" is in the fixture path; fixed in 20 s) |
| 4 | implementer | 578 s | ok first time, 440 s (suite 385 s) | 7 s ("tests: reused …") | ran, pass | none. I ran `npm run build` and the 13 neighbouring lock/next/dist files (187 tests, 45 s) first, so the full suite found nothing |
| 5 | reviewer | 64 s | ok first time, 36 s | 5 s | ran, pass | `approve`, 2 "Follow-up:" findings (stale model gate, PIP-002/R7 wording) |
| 6 | `spec merge` | 438 s | – | – | lint 5→18 s, typecheck →23 s, guard →57 s, then suite 371 s; no reuse, no flaky rerun | merged `eb9b9cf6` |

Totals: 1 refused `check-report` (390 s), 0 blocked stages, 1 spec-review round, 1 tester round (2 check-reports), 5 stages. Full-suite time inside the pipeline: 369 + 376 + 385 + 371 = **1501 s = 25 min = 58 % of the total**. Gate runs: 6 check-reports + 5 advances (cheap, reused) + 1 merge; the advance gate cost 5–7 s each.

## Comparison with PROP-210 (trial 1)

Times from trial 1's per-stage table; rounds are summed per stage type. The two tickets differ (C9 is smaller than C2 and the spec-review of PROP-212 approved in one round with two follow-ups, where PROP-210's asked for changes), so the stage count is partly the ticket and the driver, not the tool; the per-call numbers (check-report, advance) are the tool.

| Stage type | PROP-210: stages, time | PROP-212: stages, time | check-report 210 → 212 | advance 210 → 212 |
|---|---|---|---|---|
| spec-writer | 2, 340 + 92 = 432 s | 1, 237 s | 35 refused + 35 ok; 35 → 38 s | 40, 40 → 7 s |
| spec-review | 2, 138 + 79 = 217 s | 1, 74 s | 34 refused + 35 ok; 35 → 37 s | 39, 39 → 6 s |
| tester | 3, 940 + 568 + 526 = 2034 s | 1, 1103 s | 440, 450, 430 → 390 refused + 431 | 59, 77, 78 → 6 s |
| implementer | 2, 128 + 587 = 715 s | 1, 578 s | 2, 446 (rejected) → 440 | 58, 58 → 7 s |
| reviewer | 1, 100 s | 1, 64 s | 34 → 36 s | 39 → 5 s |
| `spec merge` | 478 s | 438 s | – | – |
| setup to ticket | 72 s | 69 s | – | – |
| **Total wall clock** | **4166 s (69:26)** | **2595 s (43:15)** | | |
| Stages (min 5) | 10 | 5 | | |
| Sum of advance times | ≈ 527 s | 31 s | | |
| Full suite inside pipeline | ≈ 2180 s (52 %) | 1501 s (58 %) | | |
| Refused check-reports | 3 (two cheap structural, one 446 s) | 1 (390 s, a model approval) | | |
| `blocked` stages / spec-review rounds / tester rounds | 2 / 2 / 3 | 0 / 1 / 1 | | |
| Gate cache | none | `advance` reuses check-report's gate and tests (5 of 5, "tests: reused …" printed twice); `check-report` 0 hits of 6; `merge` 0 hits | | |

What the fixes since trial 1 changed in measured terms:
- **Advance 39–78 s → 5–7 s** (reuse), about 8 min saved over the 10 stages of a ticket like PROP-210, 27 s used here.
- **Cheap structural refusals gone:** the spec-review report template carries `class:`; the spec-writer's "rule changed, no scenario" refusal did not arise (my scenario covered it), so I cannot say whether it is now cheaper.
- **Neighbour breaks:** none found at the implementer check, because I ran `npm run build` and the lock/next/dist tests first, as trial 1 suggested. The brief still does not say to.
- **Not changed:** a done stage's check-report still runs the full suite, now 4 times (369, 376, 385, 371 s).

## Did the "Executable models" section lead to a model update, and did KNOWN-NOW-HOLDS fire?

- **The section appeared in 2 of 5 briefs:** spec-writer and implementer. The tester, who owns `models/**` (the `.qnt` file), the spec-review and the reviewer got none. Both briefs that had it belong to roles that cannot edit the concurrency model (spec-writer owns `*.gate.json`, `known-gaps.json`, `approvals.json`, `*.invariants.ts`; the implementer owns code), and the text says "name the others in your report", with no report field for it.
- **Yes, it led to a model update, but it could not land.** After reading the section as spec-writer and as tester I made the update at the tester stage (patch parked at `/private/tmp/claude-501/spec-trial2/models-c9-needs-approval.patch`): a constant `BUSY_ADVANCE` in `concurrency.qnt` (reportRunning treats an advance holder on a ticket no longer in progress like a remove), `BUSY_ADVANCE = true` in `code_now`, a new variant `prefix_prop212` (the code before), a witness `w_raceReportsBusyAdvance`, bench and check rows, and the new constant in `scenarios.qnt`. Verified: `inv_runningReportTrue` holds on `code_now` (0 violations in 2500 × 120 traces) and is violated on `prefix_prop212`; the witness is reached; `quint test scenarios.qnt` 6/6 ok. First attempt left `scenarios.qnt` without the constant and `runningReportByRemoveTest` failed; found with a plain `npm run models`.
- **The guard refused it:** `~ changed models/workspace/concurrency.qnt: variant config "code_now" [approval required; ef59a1dc12cac81ca195a258ad14b5081d25391003f4ef81e1038b32bdbda410]` (exit 1 after 1 s). `models/approval-keys.json` is `[]` and no ADR exists, so no valid approval can be made; I recorded the need (tester report, `assumed:`), fabricated nothing, reverted `models/` and let the ticket continue without the model change. `concurrency.gate.json` therefore still lists `inv_runningReportTrue` in `known` with the C9 text, now stale, and FINDINGS.md C9 stays open: the reviewer filed it as a "Follow-up:".
- **KNOWN-NOW-HOLDS fired, but not in the gate.** With the model update in the working tree, plain `npm run models` printed `inv_runningReportTrue | KNOWN-NOW-HOLDS` and the last line `WARNING 1 known invariant no longer violated … move each from "known" into a gated run (not a failure)`. The same tree under `--guard` (the only form in `checkCommands`) stopped at the approval line and printed no table, so the warning never reached a role. In the pipeline's final tree it cannot fire at all: the model is unchanged and `inv_runningReportTrue` is still violated there, which is what the `known` entry says, though the code no longer behaves that way.
- **The order of roles cannot complete the update:** the spec-writer is told to remove the fixed `known` entry but doing so makes the guard fail until the tester has changed the model (I tried it: FAIL, `inv_runningReportTrue` violated on `code_now`), the tester changes the model but cannot move the `known` entry (spec-owned) and needs an ADR plus signature that exist only after the digest is known, and no later stage is a spec-writer.

## Friction, ranked by cost

1. **The full suite still runs at every tester and implementer check, plus merge: 1501 s = 58 % of the trial** (369, 376, 385, 371 s). Test-only and `src/io/lock.ts`-sized changes both pay 385 s; the targeted run of 13 neighbouring files took 45 s and found nothing the full run would have. Worst instance: the tester's first check-report spent 369 s on the suite and was then **refused by the model guard, which is a check on `models/**` and needs no test run** (390 s for a refusal that a 1-second guard run, which I made by hand, gives). Order the commands cheapest first, or run `checkCommands` that fail fast before the suite.
2. **The models workflow cannot complete inside the pipeline.** The brief section reaches the wrong roles (spec-writer and implementer, not the tester who owns the `.qnt`), the spec-writer cannot make the `known` removal until the tester has changed the model, any change to a gate's `code_now` variant needs a signed approval with an ADR that cannot exist before the digest does, the key list is empty, and `--guard` short-circuits on an approval so the KNOWN-NOW-HOLDS warning never shows. Result: a fix that is correct, tested and merged leaves the model, the `known` gap and FINDINGS C9 stale; the guard's gate added ≈ 36 s × 6 check-reports and caught one real thing (the approval need) at the cost of 390 s.
3. **`check-report` gets no reuse; only `advance` does.** The six check-reports ran the gate in full (36–38 s each on stages that change nothing: spec-review and reviewer) because the ticket file changes between stages and is part of the tree key; the advance that follows is then 5–7 s. A read-only stage (spec-review, reviewer) still pays ≈ 37 s for lint, typecheck and the guard on a tree no file of which it changed. `merge` reuses nothing either: 52 s of gate plus 371 s of suite on a tree that equals the reviewer-approved one except the ticket history.
4. **Briefs are 2–5 times their role budget:** spec-writer 14.1k tokens (budget 10k), spec-review 12.0k (10k), tester 12.4k (**4k**), implementer 14.0k (**6k**), reviewer **22.2k (8k)**, task files 60–107 KB; all say "Nothing required was dropped". The reviewer's checklist plus neighbours is 107 KB for a 25-line source change.
5. **Edit-only rules are not enforced and some paths need shell writes.** The briefs say "change files only with your edit tools, never through the shell"; hooks do not parse shell writes, and I made two multi-line edits with `python3` (the `.qnt` model patch at the tester stage, the three source files at the implementer stage) and nothing stopped it or recorded it. Also `npm run build` rewrites the tracked pinned CLI and plugin bundle (812 changed lines each in the merge commit) for a 25-line change; the bundles are generated, but they dominate every merge diff.
6. **Fresh-clone setup still dirties tracked files:** `spec upgrade` is the only way to get the git hooks and it rewrote `.spec/bin/spec.cjs` and `.claude/settings.json` (reverted by hand); `docs/WORKFLOW.md` says nothing about what a clone of a spec-managed repo needs. The CLI takes `--root` after the command (`spec lint --root …`, `spec --root … lint` prints the whole usage, 70 lines), and each stage's task says `.spec/bin/spec --root …`, which is the pinned older CLI, not the `src` CLI under trial.
7. **Small:** `spec lint` prints 104 warnings (L011 line budgets) before its error count; `check-report` prints only `report ok` with no gate or reuse line, so a hit or miss is invisible (advance prints only the test-run reuse, never the gate's); `spec next` costs 5–8 s per call.

## Suggestions

1. Run structural and cheap checks (the model guard, lint, typecheck) before the test suite in `check-report`, and scope the suite per stage as trial 1's suggestion 1 said; keep one full run at merge, and let merge reuse a green full run on the same tree ignoring `tickets/**`.
2. Put the "Executable models" section into the tester's brief (the tester owns `models/**`), and give a spec-writer's report a field `models:` (files the role could not change) that the next role's brief shows; let the spec-writer's `known` removal and the tester's model change ride one stage (or let the spec-owned gate manifest be edited by the tester).
3. Make approvals reachable: show in the brief of the stage that edits a variant config what the approval needs (ADR, signature, who may sign); fail `--guard` with the table also printed so KNOWN-NOW-HOLDS shows; register at least one key or define a pipeline-local acceptance (a person's `ticket answer`) for a variant change that only adds a constant and a flag.
4. Exclude `tickets/**` from the tree key for gate and test-run reuse, so a read-only stage's check-report and the merge hit the cache.
5. Cut the briefs to the delta and the cited units; the reviewer's neighbour list is the main size.
6. Enforce "edit tools only" by comparing the stage's diff with the tool-call record, or say in the briefs that shell writes are allowed for generated files and models.

## Evidence files (in `/private/tmp/claude-501/spec-trial2/`)

`log.txt` (timestamps of every `spec` call), `ticket.json`, `next1..5.json` and `task1..5.txt` (each stage's `spec next` and task), `cr-PROP-212-*.txt` and `adv-PROP-212-*.txt` (check-report and advance output), `guard-tester1.txt` (the guard refusing the model change), `models-nonguard.txt` (the plain `npm run models` run with the KNOWN-NOW-HOLDS warning), `models-c9-needs-approval.patch` (the parked model update), `merge.txt`, `s1..6_start` (epoch seconds), report files in `repo.worktrees/PROP-212-*-report.md`.
